//! The launchd backend: `launchctl` in the user's `gui/<uid>` domain, or in `system`.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::Duration;

use loomcli_core::Error;

use loomcli_core::FatalError;

use super::backend::{
    InstallStart, Reading, Scope, SessionReading, StartMethod, StateCall, Unit, Unreadable, decimal,
};
use super::manager::{Answer, Call, READ_LIMIT, Read, SUCCEEDED};
use super::messages;
use super::stability::StartVerb;
use super::status::ServiceSession;

/// `launchctl`'s code for a service or domain that is not loaded.
const NOT_LOADED: i32 = 113;

/// `launchctl`'s code for a `gui/<uid>` domain it cannot find: an account with no login session.
const NO_SUCH_DOMAIN: i32 = 112;

/// `launchctl`'s code on macOS 15 for a `gui/<uid>` domain of an account with no login session.
const UNSUPPORTED_DOMAIN: i32 = 125;

/// The codes a `print` answers when nothing is loaded: a service that is not loaded, and a domain
/// with no login session, which loads nothing.
pub(super) const NOT_LOADED_CODES: [i32; 3] = [NOT_LOADED, NO_SUCH_DOMAIN, UNSUPPORTED_DOMAIN];

/// `bootout`'s code for a service with no such process, which is not loaded.
const NO_SUCH_PROCESS: i32 = 3;

/// `bootout`'s code for an unload already in progress.
const IN_PROGRESS: i32 = 36;

/// `bootout`'s codes that are no failure: not loaded, a domain with no login session, and an
/// unload already in progress.
const UNLOADED: [i32; 6] = [
    SUCCEEDED,
    NO_SUCH_PROCESS,
    IN_PROGRESS,
    NOT_LOADED,
    NO_SUCH_DOMAIN,
    UNSUPPORTED_DOMAIN,
];

/// The codes of a `print` that answers whether an agent is loaded.
const LOADED_OR_NOT: [i32; 4] = [SUCCEEDED, NOT_LOADED, NO_SUCH_DOMAIN, UNSUPPORTED_DOMAIN];

/// How long the unload wait pauses between two `print` calls, with no deadline.
const POLL_INTERVAL: Duration = Duration::from_millis(250);

/// The plist's file extension.
const EXTENSION: &str = ".plist";

/// The service's launchd domain: the user's login session, or the system.
fn domain(unit: &Unit<'_>) -> String {
    match unit.scope {
        Scope::User => format!("gui/{}", unit.uid),
        Scope::System { .. } => "system".to_owned(),
    }
}

/// The launchd service target of one label in the service's domain.
fn target(unit: &Unit<'_>, label: &str) -> String {
    format!("{}/{label}", domain(unit))
}

/// One `launchctl` call about `label`, its failure pointing at that service's own report.
fn launchctl(unit: &Unit<'_>, label: &str, args: &[&str]) -> Call {
    Call {
        program: "launchctl",
        args: args.iter().map(|word| (*word).to_owned()).collect(),
        report: Some(format!("launchctl print {}", target(unit, label))),
    }
}

/// Whether `label`'s agent is loaded: `print` exits 0 when it is, and 112, 113, or 125 when not.
async fn is_loaded(unit: &Unit<'_>, label: &str) -> Result<bool, Error> {
    let call = launchctl(unit, label, &["print", &target(unit, label)]);
    let (code, _) = unit.manager.expect_read(&call, &LOADED_OR_NOT).await?;
    Ok(code == SUCCEEDED)
}

/// Unloads `label`'s agent, then polls `print` every 250 milliseconds until it is not loaded, with
/// no deadline; the run signal ends the wait.
async fn unload(unit: &Unit<'_>, label: &str) -> Result<(), Error> {
    let call = launchctl(unit, label, &["bootout", &target(unit, label)]);
    unit.manager.expect_change(&call, &UNLOADED).await?;
    while is_loaded(unit, label).await? {
        unit.manager.pause(POLL_INTERVAL).await?;
    }
    Ok(())
}

/// Enables the label's agent, because launchd refuses to load one that is disabled.
async fn enable(unit: &Unit<'_>) -> Result<(), Error> {
    let call = launchctl(unit, unit.label, &["enable", &target(unit, unit.label)]);
    unit.manager.expect_change(&call, &[SUCCEEDED]).await
}

/// Loads the plist at the unit's path into the service's domain.
async fn bootstrap(unit: &Unit<'_>) -> Result<StartMethod, Error> {
    let path = unit.path.to_string_lossy();
    let call = launchctl(unit, unit.label, &["bootstrap", &domain(unit), &path]);
    unit.manager.expect_change(&call, &[SUCCEEDED]).await?;
    Ok(StartMethod::Bootstrap)
}

/// Runs `kickstart` on the label's agent, with `-k` to kill a running process first.
async fn kickstart(unit: &Unit<'_>, kill: bool) -> Result<StartMethod, Error> {
    let target = target(unit, unit.label);
    let args: Vec<&str> = ["kickstart"]
        .into_iter()
        .chain(kill.then_some("-k"))
        .chain([target.as_str()])
        .collect();
    unit.manager
        .expect_change(&launchctl(unit, unit.label, &args), &[SUCCEEDED])
        .await?;
    Ok(StartMethod::Start)
}

/// The read of the user's `gui/<uid>` domain, which answers whether there is a login session.
fn domain_call(unit: &Unit<'_>) -> StateCall {
    let name = domain(unit);
    StateCall {
        command: Call {
            program: "launchctl",
            args: vec!["print".to_owned(), name.clone()],
            report: Some(format!("launchctl print {name}")),
        },
        manager: "launchctl",
        target: name,
    }
}

/// The session a domain read's code shows, or none for a code that names no session.
fn session_of(unit: &Unit<'_>, code: i32) -> Option<SessionReading> {
    if code == SUCCEEDED {
        return Some(SessionReading {
            session: Some(ServiceSession::new(true, None)),
            notes: Vec::new(),
        });
    }
    NOT_LOADED_CODES.contains(&code).then(|| SessionReading {
        session: Some(ServiceSession::new(false, None)),
        notes: vec![messages::no_session(unit.label).into()],
    })
}

/// The session and its note, from a bounded domain read that fails nothing but a cancelled run.
pub(super) async fn read_session(unit: &Unit<'_>) -> Result<SessionReading, Error> {
    let call = domain_call(unit);
    Ok(match unit.manager.read(&call.command, READ_LIMIT).await? {
        Read::Answered(Answer::Exited { code, .. }) => session_of(unit, code).unwrap_or_default(),
        _ => SessionReading::default(),
    })
}

/// The session check `install`, `start`, and `restart` make before they start the agent: a
/// bounded domain read whose every answer but a session or none fails the child, with the
/// sentences a state read after a start fails with.
async fn require_session_read(unit: &Unit<'_>, verb: StartVerb) -> Result<SessionReading, Error> {
    let call = domain_call(unit);
    let answer = unit.manager.read(&call.command, READ_LIMIT).await?;
    if let Read::Answered(Answer::Exited { code, .. }) = &answer
        && let Some(session) = session_of(unit, *code)
    {
        return Ok(session);
    }
    Err(Unreadable { call, answer }.start_failure(unit, verb).into())
}

/// Fails `start` or `restart` with the plain sentence when there is no login session. A system
/// service needs none, so launchd is not asked.
async fn require_session(unit: &Unit<'_>, verb: StartVerb) -> Result<(), Error> {
    if !unit.scope.is_user() {
        return Ok(());
    }
    let reading = require_session_read(unit, verb).await?;
    if reading.session.is_some_and(|session| session.logged_in) {
        Ok(())
    } else {
        Err(FatalError::new(messages::no_session_to_start(unit.label, verb.word())).into())
    }
}

/// Kickstarts a loaded agent, or bootstraps one that is not loaded. A system service is enabled
/// first, so one an earlier `launchctl disable` disabled starts.
async fn kickstart_or_bootstrap(unit: &Unit<'_>, kill: bool) -> Result<StartMethod, Error> {
    if is_loaded(unit, unit.label).await? {
        return kickstart(unit, kill).await;
    }
    if !unit.scope.is_user() {
        enable(unit).await?;
    }
    bootstrap(unit).await
}

/// Enables, unloads, and loads the agent, so launchd runs the plist on disk.
async fn reload(unit: &Unit<'_>) -> Result<StartMethod, Error> {
    enable(unit).await?;
    unload(unit, unit.label).await?;
    bootstrap(unit).await
}

/// The name of the label's plist.
pub(super) fn unit_file(label: &str) -> String {
    format!("{label}{EXTENSION}")
}

/// The folder of the user's agents: `<home>/Library/LaunchAgents`.
pub(super) fn user_units(home: &Path) -> PathBuf {
    home.join("Library").join("LaunchAgents")
}

/// Checks for a login session, then enables the agent, unloads it, and loads it again, changed or
/// not, so launchd always runs the plist on disk. An earlier install that stopped between its write
/// and its bootstrap is finished this way. With no login session it starts nothing: launchd
/// loads the plist at the next login, and `RunAtLoad` starts it. A system service needs no session.
pub(super) async fn install(unit: &Unit<'_>) -> Result<InstallStart, Error> {
    if !unit.scope.is_user() {
        return Ok(InstallStart::Now {
            method: reload(unit).await?,
            session: None,
        });
    }
    let session = require_session_read(unit, StartVerb::Install).await?;
    if !session.session.is_some_and(|session| session.logged_in) {
        return Ok(InstallStart::AtLogin { session });
    }
    Ok(InstallStart::Now {
        method: reload(unit).await?,
        session: Some(session),
    })
}

/// Unloads the agent a recorded plist names.
pub(super) async fn retire(unit: &Unit<'_>, path: &Path) -> Result<(), Error> {
    let file = path
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    let label = file.strip_suffix(EXTENSION).unwrap_or(&file);
    unload(unit, label).await
}

/// Checks for a login session, then kickstarts a loaded agent or bootstraps one that is not.
pub(super) async fn start(unit: &Unit<'_>) -> Result<StartMethod, Error> {
    require_session(unit, StartVerb::Start).await?;
    kickstart_or_bootstrap(unit, false).await
}

pub(super) async fn stop(unit: &Unit<'_>) -> Result<(), Error> {
    unload(unit, unit.label).await
}

/// Checks for a login session, then kickstarts a loaded agent with `-k` or bootstraps one that is
/// not.
pub(super) async fn restart(unit: &Unit<'_>) -> Result<StartMethod, Error> {
    require_session(unit, StartVerb::Restart).await?;
    kickstart_or_bootstrap(unit, true).await
}

/// The members of `print`'s top level, one tab in, by name.
fn top_level(stdout: &str) -> HashMap<String, String> {
    let mut members = HashMap::new();
    for line in stdout.split('\n') {
        let Some(rest) = line.strip_prefix('\t') else {
            continue;
        };
        let Some((name, value)) = rest.split_once('=') else {
            continue;
        };
        let Some(name) = name.strip_suffix(' ') else {
            continue;
        };
        let Some(value) = value.strip_prefix(' ') else {
            continue;
        };
        if name.is_empty() || name.contains('\t') {
            continue;
        }
        members
            .entry(name.to_owned())
            .or_insert_with(|| value.trim().to_owned());
    }
    members
}

/// Reads a loaded agent's state, process and run history from the top level of `print`.
pub(super) fn read_printed(stdout: &str) -> Reading {
    let members = top_level(stdout);
    let state = members.get("state").map_or("unknown", String::as_str);
    if state == "unknown" {
        return Reading::stopped(state);
    }
    let pid = members
        .get("pid")
        .and_then(|value| decimal(value))
        .filter(|&pid| pid > 0);
    let runs = members.get("runs").and_then(|value| decimal(value));
    let exit = members.get("last exit code").and_then(|value| {
        decimal(
            value
                .split(|character: char| !character.is_ascii_digit())
                .next()?,
        )
    });
    let signal = members.get("last terminating signal").and_then(|value| {
        decimal(
            value
                .rsplit(|character: char| !character.is_ascii_digit())
                .next()?,
        )
    });
    let last_exit_code = exit.or_else(|| signal?.checked_add(128));
    let scheduled = state == "spawn scheduled";
    let restarting = scheduled && (runs.unwrap_or(0) > 0 || last_exit_code.is_some());
    let reported_state = if restarting {
        "restarting"
    } else if scheduled {
        "activating"
    } else {
        state
    };
    let running = !matches!(reported_state, "activating" | "restarting")
        && (reported_state == "running" || pid.is_some());
    Reading {
        running,
        pid,
        restarts: runs.map(|count| count.saturating_sub(1)),
        last_exit_code,
        first_launch_pending: !running
            && !matches!(reported_state, "restarting" | "failed")
            && runs == Some(0)
            && last_exit_code.is_none(),
        ..Reading::stopped(reported_state)
    }
}

pub(super) fn state_call(unit: &Unit<'_>) -> StateCall {
    let name = target(unit, unit.label);
    StateCall {
        command: launchctl(unit, unit.label, &["print", &name]),
        manager: "launchctl",
        target: name,
    }
}
