//! The launchd backend: `launchctl` in the user's `gui/<uid>` domain.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::Duration;

use loomcli_core::Error;

use super::backend::{Reading, StartMethod, StateCall, Unit, decimal, normalized};
use super::manager::{Answer, Call, READ_LIMIT, Read, SUCCEEDED};
use super::messages;

/// `launchctl`'s code for a service or domain that is not loaded.
pub(super) const NOT_LOADED: i32 = 113;

/// `bootout`'s code for a service with no such process, which is not loaded.
const NO_SUCH_PROCESS: i32 = 3;

/// `bootout`'s code for an unload already in progress.
const IN_PROGRESS: i32 = 36;

/// `bootout`'s codes that are no failure: not loaded, and an unload already in progress.
const UNLOADED: [i32; 4] = [SUCCEEDED, NO_SUCH_PROCESS, IN_PROGRESS, NOT_LOADED];

/// How long the unload wait pauses between two `print` calls, with no deadline.
const POLL_INTERVAL: Duration = Duration::from_millis(250);

/// The plist's file extension.
const EXTENSION: &str = ".plist";

/// The user's launchd domain.
fn domain(unit: &Unit<'_>) -> String {
    format!("gui/{}", unit.uid)
}

/// The launchd service target of one label in the user's domain.
fn target(unit: &Unit<'_>, label: &str) -> String {
    format!("{}/{label}", domain(unit))
}

/// One `launchctl` call about `label`, its failure pointing at that service's own report.
fn launchctl(unit: &Unit<'_>, label: &str, args: &[&str]) -> Call {
    Call {
        program: "launchctl",
        args: args.iter().map(|word| (*word).to_owned()).collect(),
        report: format!("launchctl print {}", target(unit, label)),
    }
}

/// Whether `label`'s agent is loaded: `print` exits 0 when it is and 113 when it is not.
async fn is_loaded(unit: &Unit<'_>, label: &str) -> Result<bool, Error> {
    let call = launchctl(unit, label, &["print", &target(unit, label)]);
    let (code, _) = unit
        .manager
        .expect_read(&call, &[SUCCEEDED, NOT_LOADED])
        .await?;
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

/// Loads the plist at the unit's path into the user's domain.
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

/// Kickstarts a loaded agent, or bootstraps one that is not loaded.
async fn kickstart_or_bootstrap(unit: &Unit<'_>, kill: bool) -> Result<StartMethod, Error> {
    if is_loaded(unit, unit.label).await? {
        kickstart(unit, kill).await
    } else {
        bootstrap(unit).await
    }
}

/// The unit's path: `<home>/Library/LaunchAgents/<label>.plist`.
pub(super) fn unit_path(label: &str, home: &Path) -> PathBuf {
    normalized(
        &home
            .join("Library")
            .join("LaunchAgents")
            .join(format!("{label}{EXTENSION}")),
    )
}

/// Enables the agent, unloads it, and loads it again, changed or not, so launchd always runs the
/// plist on disk. An earlier install that stopped between its write and its bootstrap is finished
/// this way.
pub(super) async fn install(unit: &Unit<'_>) -> Result<StartMethod, Error> {
    let call = launchctl(unit, unit.label, &["enable", &target(unit, unit.label)]);
    unit.manager.expect_change(&call, &[SUCCEEDED]).await?;
    unload(unit, unit.label).await?;
    bootstrap(unit).await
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

pub(super) async fn start(unit: &Unit<'_>) -> Result<StartMethod, Error> {
    kickstart_or_bootstrap(unit, false).await
}

pub(super) async fn stop(unit: &Unit<'_>) -> Result<(), Error> {
    unload(unit, unit.label).await
}

pub(super) async fn restart(unit: &Unit<'_>) -> Result<StartMethod, Error> {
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

/// The note a domain with no login session adds, or none for any other answer.
pub(super) async fn session_notes(
    unit: &Unit<'_>,
) -> Result<Vec<loomcli_core::MessageText>, Error> {
    let call = Call {
        program: "launchctl",
        args: vec!["print".to_owned(), domain(unit)],
        report: String::new(),
    };
    let answer = unit.manager.read(&call, READ_LIMIT).await?;
    Ok(match answer {
        Read::Answered(Answer::Exited { code, .. }) if code == NOT_LOADED => {
            vec![messages::no_session(unit.label).into()]
        }
        _ => Vec::new(),
    })
}

pub(super) fn state_call(unit: &Unit<'_>) -> StateCall {
    let name = target(unit, unit.label);
    StateCall {
        command: launchctl(unit, unit.label, &["print", &name]),
        manager: "launchctl",
        target: name,
    }
}
