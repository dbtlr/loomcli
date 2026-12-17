//! The install result: Loom's members, the author's members merged after them, and the install
//! text view.

use loomcli_core::{ViewContext, nowrap};
use serde::Serialize;
use serde_json::{Map, Value};

use super::backend::Backend;
use super::children::Installed;
use super::messages;
use super::status::{
    NotePhrases, ServiceFile, ServiceLogs, ServiceSession, aligned_rows, log_rows, note_rows,
    notes_of, output_rows,
};
use crate::encode::stringify;

/// The manager that supervises the unit.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
#[non_exhaustive]
pub enum ServiceManager {
    /// A systemd user unit, on Linux.
    Systemd,
    /// A launchd user agent, on macOS.
    Launchd,
}

/// How `install` activated the unit.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
#[non_exhaustive]
pub enum ServiceActivation {
    /// Started now, after a start window that passed.
    Started,
    /// A launchd agent installed with no login session: it starts at the user's next login.
    AtLogin,
}

/// What `install` installed and how it activated it: Loom's members of the install result, in the
/// order its JSON lists them.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[non_exhaustive]
pub struct ServiceInstall {
    /// The settings' label.
    pub label: String,
    /// The unit file's path.
    pub unit: String,
    /// The manager that supervises the unit.
    pub manager: ServiceManager,
    /// Whether this run wrote the unit file, `false` when it was unchanged.
    pub written: bool,
    /// Started now, or starts at the user's next login.
    pub activation: ServiceActivation,
    /// Whether the start window ended with a running process; `false` for `at-login`.
    pub running: bool,
    /// The final reading's process, when the manager reports one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pid: Option<u64>,
    /// The user's login session, when the session read answered.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub session: Option<ServiceSession>,
    /// Sentences about the user's session.
    pub notes: Vec<String>,
    #[serde(skip)]
    pub(super) note_phrases: NotePhrases,
    /// The configured stdout and stderr file, when set, as `status` reads it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub output: Option<ServiceFile>,
    /// Where logs go, when the logging plugin provides its file fact, as `status` reads it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub logs: Option<ServiceLogs>,
    /// The command that reports on the service, such as `notes service status`.
    #[serde(rename = "statusCommand")]
    pub status_command: String,
}

/// The result `install` sends: Loom's members, then the members the `installed` callback added,
/// in the order its map holds them. Its JSON is one object, the author's members after Loom's.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[non_exhaustive]
pub struct ServiceInstallResult {
    /// Loom's members.
    #[serde(flatten)]
    pub install: ServiceInstall,
    /// The author's members, with every name a member of [`ServiceInstall`] takes dropped.
    #[serde(flatten)]
    pub extras: Map<String, Value>,
}

/// Every member name [`ServiceInstall`] declares, present or omitted. A unit test serializes a
/// result with every member present and compares its keys with this list.
pub(super) const RESERVED_MEMBERS: [&str; 12] = [
    "label",
    "unit",
    "manager",
    "written",
    "activation",
    "running",
    "pid",
    "session",
    "notes",
    "output",
    "logs",
    "statusCommand",
];

impl ServiceInstall {
    /// Loom's install result, from what `install` did and the destinations read once it did it.
    pub(super) fn of(
        installed: &Installed<'_>,
        output: Option<ServiceFile>,
        logs: Option<ServiceLogs>,
        status_command: String,
    ) -> Self {
        let (notes, note_phrases) = notes_of(&installed.session.notes);
        let prepared = &installed.prepared;
        let reading = installed.reading.as_ref();
        Self {
            label: prepared.unit.label.to_owned(),
            unit: prepared.unit.path.to_string_lossy().into_owned(),
            manager: match prepared.backend {
                Backend::Systemd => ServiceManager::Systemd,
                Backend::Launchd => ServiceManager::Launchd,
            },
            written: installed.written,
            activation: if reading.is_some() {
                ServiceActivation::Started
            } else {
                ServiceActivation::AtLogin
            },
            running: reading.is_some_and(|reading| reading.running),
            pid: reading.and_then(|reading| reading.pid),
            session: installed.session.session,
            notes,
            note_phrases,
            output,
            logs,
            status_command,
        }
    }
}

impl ServiceInstallResult {
    /// Loom's result with the author's members after it. A reserved name the author returns is
    /// dropped, so Loom's value stands even where Loom omits the member.
    pub(super) fn merged(install: ServiceInstall, mut extras: Map<String, Value>) -> Self {
        extras.retain(|key, _| !RESERVED_MEMBERS.contains(&key.as_str()));
        Self { install, extras }
    }
}

/// An author's member that prints as a text row: a string as it is, and a number or a boolean as
/// JavaScript's `String()` writes it.
fn scalar_text(value: &Value) -> Option<String> {
    match value {
        Value::String(text) => Some(text.clone()),
        Value::Number(_) | Value::Bool(_) => stringify(value, false).ok(),
        _ => None,
    }
}

/// The install text view: the headline, then `unit`, `output`, each `log`, each `note`, each scalar
/// member the author added, and `next`, the names padded to the longest name plus two spaces.
/// Loom's words and paths are escaped and paths kept whole; the author's names and values are
/// printed as the author gives them, as a probe's rows are.
pub(super) fn install_text(result: &ServiceInstallResult, context: &ViewContext) -> String {
    let install = &result.install;
    let at_login = install.activation == ServiceActivation::AtLogin;
    let headline = if at_login {
        messages::installed_at_login(&install.label)
    } else {
        messages::installed_started(&install.label, install.pid)
    };
    let unit_row = messages::installed_unit_row(&install.unit, install.written);
    let mut rows: Vec<(String, String)> = vec![(
        context.localize(&messages::UNIT_LABEL),
        nowrap(&context.style.escape(&context.localize(&unit_row))),
    )];
    rows.extend(output_rows(install.output.as_ref(), context));
    rows.extend(log_rows(install.logs.as_ref(), context));
    rows.extend(note_rows(&install.notes, &install.note_phrases, context));
    rows.extend(
        result
            .extras
            .iter()
            .filter_map(|(key, value)| Some((key.clone(), scalar_text(value)?))),
    );
    let next = messages::installed_next(&install.status_command, at_login);
    rows.push((
        context.localize(&messages::NEXT_LABEL),
        context.style.escape(&context.localize(&next)),
    ));
    format!(
        "{}\n{}",
        context.style.escape(&context.localize(&headline)),
        aligned_rows(&rows)
    )
}
