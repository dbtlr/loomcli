//! What `status` reports: Loom's members, the author's members merged after them, and the status
//! text view.

use std::fs;
use std::path::{Path, PathBuf};

use loomcli_core::inputs::display_word;
use loomcli_core::{
    CommandGraph, DirectoryFacts, Error, Host, MessageText, PhrasedData, TextPhrases, ViewContext,
    localized_text, nowrap, read_extension,
};
use serde::Serialize;
use serde_json::{Map, Value};

use super::backend::{Reading, SessionReading};
use super::members::{member_rows, unreserved};
use super::messages;
use super::system_logs::SystemLog;
use crate::aligned_rows::aligned_rows;
use crate::logging::extension::{LOGGING_FILES, resolve_logging_files};
use crate::wording::shown;

/// The user's login session, as the session read reported it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[non_exhaustive]
pub struct ServiceSession {
    /// Whether the user has a login session the manager runs the unit in.
    #[serde(rename = "loggedIn")]
    pub logged_in: bool,
    /// On systemd, whether the user's units outlive their sessions, when `loginctl` reports it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lingering: Option<bool>,
}

impl ServiceSession {
    /// A session read's answer.
    pub(super) fn new(logged_in: bool, lingering: Option<bool>) -> Self {
        Self {
            logged_in,
            lingering,
        }
    }
}

/// A file destination `status` inspected before calling the service manager.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[non_exhaustive]
pub struct ServiceFile {
    /// The file's absolute path.
    pub path: String,
    /// Whether the destination exists. Console output requires a regular file.
    pub exists: bool,
}

/// The generated unit's default console capture.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
#[non_exhaustive]
pub enum ServiceConsoleCapture {
    /// systemd sends console output to journald.
    Journald,
    /// launchd discards console output.
    None,
}

/// Log files resolved for the status host, or for a system service from its unit, or the manager's
/// capture when it handles console output.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
#[non_exhaustive]
pub enum ServiceLogs {
    /// The logging plugin's files in declaration order.
    Files {
        /// Each file's path and existence.
        files: Vec<ServiceFile>,
    },
    /// The manager's console capture when the logging plugin declares no files and output is unset.
    Manager {
        /// Where the manager sends console output.
        capture: ServiceConsoleCapture,
    },
}

/// What `status` read from the service manager and the file system: Loom's members of the status
/// result, in the order its JSON lists them.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[non_exhaustive]
pub struct ServiceStatus {
    /// The settings' label.
    pub label: String,
    /// The unit file's path.
    pub unit: String,
    /// The account a system service runs as, `None` for a user service.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub account: Option<String>,
    /// Whether a file is at the unit's path.
    pub installed: bool,
    /// Whether the manager reports a running process.
    pub running: bool,
    /// The manager's state word, `activating`, `restarting`, `not installed`, `not loaded`, or `unknown`.
    pub state: String,
    /// The running process, when the manager reports one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pid: Option<u64>,
    /// How often the manager started the process again, when it reports a count.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub restarts: Option<u64>,
    /// The code the last process exited with, when the manager reports one.
    #[serde(rename = "lastExitCode", skip_serializing_if = "Option::is_none")]
    pub last_exit_code: Option<u64>,
    /// The user's login session, when the session read answered for an installed unit.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub session: Option<ServiceSession>,
    /// Sentences about the user's session, an unreadable state, and an installed system service, in
    /// English. A view prints each through [`localized_text`].
    pub notes: Vec<String>,
    #[serde(skip)]
    pub(super) phrases: TextPhrases,
    /// The configured stdout and stderr file, when set.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub output: Option<ServiceFile>,
    /// Where logs go, when the logging plugin provides its file fact.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub logs: Option<ServiceLogs>,
}

impl PhrasedData for ServiceStatus {
    fn text_phrases(&self) -> &TextPhrases {
        &self.phrases
    }
}

/// The result `status` sends: Loom's members, then the members the `status` callback added, in the
/// order its map holds them. Its JSON is one object, the author's members after Loom's.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[non_exhaustive]
pub struct ServiceStatusResult {
    /// Loom's members.
    #[serde(flatten)]
    pub status: ServiceStatus,
    /// The author's members, with every name a member of [`ServiceStatus`] takes dropped.
    #[serde(flatten)]
    pub extras: Map<String, Value>,
}

/// Every member name [`ServiceStatus`] declares, present or omitted. A unit test serializes a
/// result with every member present and compares its keys with this list.
pub(super) const RESERVED_MEMBERS: [&str; 13] = [
    "label",
    "unit",
    "account",
    "installed",
    "running",
    "state",
    "pid",
    "restarts",
    "lastExitCode",
    "session",
    "notes",
    "output",
    "logs",
];

/// Where `status` read the state: the label, the unit's path, its account, and whether a file is
/// there.
pub(super) struct Subject<'a> {
    pub(super) label: &'a str,
    pub(super) unit: &'a std::path::Path,
    pub(super) account: Option<String>,
    pub(super) installed: bool,
}

impl ServiceStatus {
    /// Loom's status result, from what the manager answered, what the session read found, and the
    /// destinations read before either.
    pub(super) fn of(
        subject: Subject<'_>,
        reading: &Reading,
        session: &SessionReading,
        output: Option<ServiceFile>,
        logs: Option<ServiceLogs>,
    ) -> Self {
        let (notes, phrases) = notes_of(&session.notes);
        Self {
            label: subject.label.to_owned(),
            unit: subject.unit.to_string_lossy().into_owned(),
            account: subject.account,
            installed: subject.installed,
            running: reading.running,
            state: reading.state.clone(),
            pid: reading.pid,
            restarts: reading.restarts,
            last_exit_code: reading.last_exit_code,
            session: session.session,
            notes,
            phrases,
            output,
            logs,
        }
    }
}

impl ServiceStatusResult {
    /// Loom's result with the author's members after it, the reserved names dropped.
    pub(super) fn merged(status: ServiceStatus, extras: Map<String, Value>) -> Self {
        let extras = unreserved(extras, &RESERVED_MEMBERS);
        Self { status, extras }
    }
}

/// Inspects the configured console output without creating it.
pub(super) fn output_of(path: PathBuf) -> ServiceFile {
    ServiceFile {
        exists: fs::metadata(&path).is_ok_and(|metadata| metadata.is_file()),
        path: path.to_string_lossy().into_owned(),
    }
}

/// A log file, with whether it is there.
fn presence_of(path: &Path) -> ServiceFile {
    ServiceFile {
        exists: path.exists(),
        path: display_word(path.as_os_str()),
    }
}

/// Where a unit that names no output sends its console output: the manager's capture.
fn manager_capture(host: &Host) -> ServiceLogs {
    ServiceLogs::Manager {
        capture: if host.platform == "linux" {
            ServiceConsoleCapture::Journald
        } else {
            ServiceConsoleCapture::None
        },
    }
}

/// Where a system service's logs go: the files its unit's variables give it, or the capture of a
/// unit that names no output, and nowhere for a unit the run could not read.
pub(super) fn system_logs_of(
    graph: &CommandGraph,
    host: &Host,
    files: Option<&[SystemLog]>,
    is_unit_read: bool,
    has_output: bool,
) -> Result<Option<ServiceLogs>, Error> {
    if let Some(files) = files.filter(|files| !files.is_empty()) {
        let files = files.iter().map(|file| presence_of(&file.path)).collect();
        return Ok(Some(ServiceLogs::Files { files }));
    }
    let facts = read_extension(&graph.root, &LOGGING_FILES)?;
    let is_captured =
        is_unit_read && !has_output && facts.is_some_and(|facts| facts.files.is_empty());
    Ok(is_captured.then(|| manager_capture(host)))
}

/// Resolves the logging plugin's file fact against the status host without creating files.
pub(super) fn logs_of(
    graph: &CommandGraph,
    host: &Host,
    has_output: bool,
) -> Result<Option<ServiceLogs>, Error> {
    let Some(facts) = read_extension(&graph.root, &LOGGING_FILES)? else {
        return Ok(None);
    };
    if facts.files.is_empty() {
        return Ok((!has_output).then(|| manager_capture(host)));
    }
    let directories = DirectoryFacts::from(host);
    let resolved = resolve_logging_files(&facts, &graph.name, &directories);
    let mut files = Vec::with_capacity(resolved.files.len());
    for file in resolved.files {
        // A log file resolves whenever the home is absolute, and the service's own checks have
        // already refused a home that is not, so this error reaches no run.
        files.push(presence_of(&file.path?));
    }
    Ok(Some(ServiceLogs::Files { files }))
}

/// The summary after the label: running with its pid, running, an installed agent waiting for the
/// next login, or the state word.
fn summary_of(status: &ServiceStatus, context: &ViewContext) -> String {
    let waits_for_login = status.session.is_some_and(|session| !session.logged_in);
    if status.installed && status.state == "not loaded" && waits_for_login {
        return context.localize(&messages::NOT_LOADED_AT_LOGIN);
    }
    if status.state == "restarting" {
        return match (status.last_exit_code, status.restarts) {
            (Some(code), Some(count)) => format!("restarting (exit {code}, restarts {count})"),
            (Some(code), None) => format!("restarting (exit {code})"),
            (None, Some(count)) => format!("restarting (restarts {count})"),
            (None, None) => status.state.clone(),
        };
    }
    if !status.running {
        return status.state.clone();
    }
    match status.pid {
        Some(pid) => format!("running (pid {pid})"),
        None => "running".to_owned(),
    }
}

/// The `account` row of a system service.
pub(super) fn account_rows(
    account: Option<&str>,
    context: &ViewContext,
) -> Option<(String, String)> {
    account.map(|account| (context.localize(&messages::ACCOUNT_LABEL), shown(account)))
}

/// The `output` row of a configured stdout and stderr file, kept whole.
pub(super) fn output_rows(
    output: Option<&ServiceFile>,
    context: &ViewContext,
) -> Vec<(String, String)> {
    output
        .map(|output| {
            let row = messages::output_row(&output.path, output.exists);
            (
                context.localize(&messages::OUTPUT_LABEL),
                nowrap(&context.style.escape(&context.localize(&row))),
            )
        })
        .into_iter()
        .collect()
}

/// One `log` row per log file, each kept whole, or one naming the manager's console capture.
pub(super) fn log_rows(logs: Option<&ServiceLogs>, context: &ViewContext) -> Vec<(String, String)> {
    match logs {
        Some(ServiceLogs::Files { files }) => files
            .iter()
            .map(|file| {
                let row = messages::log_file_row(&file.path, file.exists);
                (
                    context.localize(&messages::LOG_LABEL),
                    nowrap(&context.style.escape(&context.localize(&row))),
                )
            })
            .collect(),
        Some(ServiceLogs::Manager { capture }) => {
            let row = messages::manager_log_row(*capture);
            vec![(
                context.localize(&messages::LOG_LABEL),
                context.style.escape(&context.localize(&row)),
            )]
        }
        None => Vec::new(),
    }
}

/// One `note` row per note, in the run's language.
pub(super) fn note_rows(
    data: &impl PhrasedData,
    notes: &[String],
    context: &ViewContext,
) -> Vec<(String, String)> {
    notes
        .iter()
        .map(|note| {
            (
                context.localize(&messages::NOTE_LABEL),
                shown(&localized_text(data, note, context)),
            )
        })
        .collect()
}

/// The status text view: `<label>: <summary>`, then `unit`, `account`, `output`, each `log`, each
/// `note`, and each scalar member the author added. Manager words and paths are escaped and paths kept whole.
pub(super) fn status_text(result: &ServiceStatusResult, context: &ViewContext) -> String {
    let status = &result.status;
    let mut rows: Vec<(String, String)> = vec![(
        context.localize(&messages::UNIT_LABEL),
        nowrap(&shown(&status.unit)),
    )];
    rows.extend(account_rows(status.account.as_deref(), context));
    rows.extend(output_rows(status.output.as_ref(), context));
    rows.extend(log_rows(status.logs.as_ref(), context));
    rows.extend(note_rows(status, &status.notes, context));
    rows.extend(member_rows(&result.extras));
    format!(
        "{}: {}\n{}",
        shown(&status.label),
        shown(&summary_of(status, context)),
        aligned_rows(&rows)
    )
}

/// The notes as English text, and the phrases behind them.
pub(super) fn notes_of(notes: &[MessageText]) -> (Vec<String>, TextPhrases) {
    (
        notes
            .iter()
            .map(|note| note.english().into_owned())
            .collect(),
        notes
            .iter()
            .filter_map(|note| note.phrase().cloned())
            .collect(),
    )
}
