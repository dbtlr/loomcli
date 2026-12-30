//! The systemd backend: `systemctl` for the unit, with `--user` for a user's, and `loginctl` for a
//! user's lingering.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use loomcli_core::{Error, Host};

use super::backend::{Reading, Scope, SessionReading, StateCall, Unit, decimal};
use super::manager::{Answer, Call, READ_LIMIT, Read, SUCCEEDED};
use super::messages;
use super::status::ServiceSession;
use crate::installation::absolute_variable;
use crate::installation::{InstallationError, exists};

/// `systemctl stop`'s code for a unit that is not loaded.
const NOT_LOADED: i32 = 5;

/// The unit name systemd knows the label's unit by.
pub(super) fn unit_name(label: &str) -> String {
    format!("{label}.service")
}

/// The service's manager as a sentence names it. A system service's calls leave out `--user`.
fn manager_name(unit: &Unit<'_>) -> &'static str {
    match unit.scope {
        Scope::User => "systemctl --user",
        Scope::System { .. } => "systemctl",
    }
}

/// One `systemctl` call to the service's manager, its failure pointing at the status of `name`.
fn systemctl(unit: &Unit<'_>, name: &str, args: &[&str]) -> Call {
    Call {
        program: "systemctl",
        args: unit
            .scope
            .is_user()
            .then_some("--user")
            .into_iter()
            .chain(args.iter().copied())
            .map(str::to_owned)
            .collect(),
        report: Some(format!("{} status {name}", manager_name(unit))),
    }
}

/// Reloads the manager's units, its failure pointing at the label's unit.
pub(super) async fn reload(unit: &Unit<'_>) -> Result<(), Error> {
    let call = systemctl(unit, &unit_name(unit.label), &["daemon-reload"]);
    unit.manager.expect_change(&call, &[SUCCEEDED]).await?;
    Ok(())
}

/// Runs one `systemctl` call about the label's unit.
pub(super) async fn unit_call(unit: &Unit<'_>, verb: &str) -> Result<(), Error> {
    let name = unit_name(unit.label);
    unit.manager
        .expect_change(&systemctl(unit, &name, &[verb, &name]), &[SUCCEEDED])
        .await?;
    Ok(())
}

/// The folder of the user's units: `<config>/systemd/user`.
pub(super) fn user_units(home: &Path, host: &Host) -> PathBuf {
    let config = absolute_variable(host, "XDG_CONFIG_HOME")
        .map_or_else(|| home.join(".config"), Path::to_path_buf);
    config.join("systemd").join("user")
}

/// Installs the unit: reloads when its file changed, then enables and restarts it.
pub(super) async fn install(unit: &Unit<'_>, written: bool) -> Result<(), Error> {
    if written {
        reload(unit).await?;
    }
    unit_call(unit, "enable").await?;
    unit_call(unit, "restart").await
}

/// Stops a recorded unit and disables it while its file is there.
pub(super) async fn retire(unit: &Unit<'_>, path: &Path) -> Result<(), Error> {
    let name = path
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    unit.manager
        .expect_change(
            &systemctl(unit, &name, &["stop", &name]),
            &[SUCCEEDED, NOT_LOADED],
        )
        .await?;
    if exists(path).map_err(InstallationError::from)? {
        unit.manager
            .expect_change(&systemctl(unit, &name, &["disable", &name]), &[SUCCEEDED])
            .await?;
    }
    Ok(())
}

/// The values one `systemctl show` output holds, by property name.
fn shown_properties(stdout: &str) -> HashMap<String, String> {
    let mut properties = HashMap::new();
    for line in stdout.split('\n') {
        if let Some((key, value)) = line.split_once('=')
            && !key.is_empty()
        {
            properties.insert(key.to_owned(), value.trim().to_owned());
        }
    }
    properties
}

/// Converts the main process's exit or signal to an exit code. Result can report success for a restart.
fn last_exit_of(properties: &HashMap<String, String>) -> Option<u64> {
    let status = decimal(properties.get("ExecMainStatus")?)?;
    match properties.get("ExecMainCode")?.as_str() {
        "1" | "exited" => Some(status),
        "2" | "3" | "killed" | "dumped" => status.checked_add(128),
        _ => None,
    }
}

/// Reads the active state, a pending automatic restart, and the main process's facts.
pub(super) fn read_shown(stdout: &str, installed: bool) -> Reading {
    let properties = shown_properties(stdout);
    let active = properties
        .get("ActiveState")
        .map_or("unknown", String::as_str);
    if !installed && active == "inactive" {
        return Reading::stopped("not installed");
    }
    if active == "unknown" {
        return Reading::stopped(active);
    }
    let pid = properties
        .get("MainPID")
        .and_then(|value| decimal(value))
        .filter(|&pid| pid > 0);
    let restarting = active == "activating"
        && properties
            .get("SubState")
            .is_some_and(|value| value.starts_with("auto-restart"));
    Reading {
        running: active == "active" && pid.is_some(),
        pid,
        restarts: properties.get("NRestarts").and_then(|value| decimal(value)),
        last_exit_code: last_exit_of(&properties),
        ..Reading::stopped(if restarting { "restarting" } else { active })
    }
}

/// The `State` values of a user logind counts as logged in.
const LOGGED_IN_STATES: [&str; 2] = ["active", "online"];

/// `Linger` as a flag, or none for any other value.
fn lingering_of(value: Option<&str>) -> Option<bool> {
    match value {
        Some("yes") => Some(true),
        Some("no") => Some(false),
        _ => None,
    }
}

/// The session `loginctl show-user` reports, and the note `Linger=no` adds. A read that fails in
/// any way gives no session and no note, and so does one with no `State` line, except for the
/// note.
pub(super) async fn read_session(unit: &Unit<'_>) -> Result<SessionReading, Error> {
    let call = Call {
        program: "loginctl",
        args: vec![
            "show-user".to_owned(),
            unit.uid.to_string(),
            // Unlike systemctl, loginctl reads a comma as part of the name, prints nothing and exits 0.
            "--property=State".to_owned(),
            "--property=Linger".to_owned(),
        ],
        report: Some(String::new()),
    };
    let Read::Answered(Answer::Exited {
        code: SUCCEEDED,
        stdout,
    }) = unit.manager.read(&call, READ_LIMIT).await?
    else {
        return Ok(SessionReading::default());
    };
    let properties = shown_properties(&stdout.text);
    let lingering = lingering_of(properties.get("Linger").map(String::as_str));
    let notes = if lingering == Some(false) {
        vec![messages::linger(unit.label).into()]
    } else {
        Vec::new()
    };
    let session = properties
        .get("State")
        .map(|state| ServiceSession::new(LOGGED_IN_STATES.contains(&state.as_str()), lingering));
    Ok(SessionReading { session, notes })
}

pub(super) fn state_call(unit: &Unit<'_>) -> StateCall {
    let name = unit_name(unit.label);
    StateCall {
        command: systemctl(
            unit,
            &name,
            &[
                "show",
                &name,
                "--property=ActiveState,SubState,MainPID,NRestarts,Result,ExecMainCode,ExecMainStatus",
            ],
        ),
        manager: manager_name(unit),
        target: name,
    }
}
