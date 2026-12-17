//! What `status` reports: the state the manager and the file system gave, the probe's rows, and
//! the text view that prints them.

use std::fs;
use std::path::PathBuf;

use loomcli_core::{
    CommandGraph, DirectoryFacts, Error, Host, MessageText, ViewContext, nowrap, read_extension,
    width,
};
use serde::Serialize;

use super::backend::{Reading, SessionReading};
use super::messages;
use crate::logging::extension::{LOGGING_FILES, resolve_logging_files};
use crate::wording::shown;
use loomcli_core::Phrase;

/// The spaces between the longest row name and every row's value.
const GUTTER: usize = 2;

/// The rows' indent under the first line.
const INDENT: &str = "  ";

/// One row `status` adds under the unit, from the author's probe.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[non_exhaustive]
pub struct ServiceDetail {
    /// The row's name, such as `health`.
    pub name: String,
    /// The row's text, written as the author gives it.
    pub value: String,
}

impl ServiceDetail {
    /// A row.
    pub fn new(name: impl Into<String>, value: impl Into<String>) -> Self {
        Self {
            name: name.into(),
            value: value.into(),
        }
    }
}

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

/// What `status` read from the service manager and the file system.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[non_exhaustive]
pub struct ServiceState {
    /// The settings' label.
    pub label: String,
    /// The unit file's path.
    pub unit: String,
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
    /// Sentences about the user's session and an unreadable state.
    pub notes: Vec<String>,
    #[serde(skip)]
    pub(super) note_phrases: NotePhrases,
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

/// Log files resolved for the status host, or the manager's capture when it handles console output.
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

/// The result `status` sends: the state, the probe's rows, and configured destinations.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[non_exhaustive]
pub struct ServiceStatus {
    /// The settings' label.
    pub label: String,
    /// The unit file's path.
    pub unit: String,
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
    /// Sentences about the user's session and an unreadable state.
    pub notes: Vec<String>,
    #[serde(skip)]
    pub(super) note_phrases: NotePhrases,
    /// The probe's rows, or none.
    pub details: Vec<ServiceDetail>,
    /// The configured stdout and stderr file, when set.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub output: Option<ServiceFile>,
    /// Where logs go, when the logging plugin provides its file fact.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub logs: Option<ServiceLogs>,
}

/// Where `status` read the state: the label, the unit's path, and whether a file is there.
pub(super) struct Subject<'a> {
    pub(super) label: &'a str,
    pub(super) unit: &'a std::path::Path,
    pub(super) installed: bool,
}

impl ServiceState {
    /// The state `status` reports for what the manager answered and the session read found.
    pub(super) fn of(subject: &Subject<'_>, reading: &Reading, session: &SessionReading) -> Self {
        let (notes, note_phrases) = notes_of(&session.notes);
        Self {
            label: subject.label.to_owned(),
            unit: subject.unit.to_string_lossy().into_owned(),
            installed: subject.installed,
            running: reading.running,
            state: reading.state.clone(),
            pid: reading.pid,
            restarts: reading.restarts,
            last_exit_code: reading.last_exit_code,
            session: session.session,
            notes,
            note_phrases,
        }
    }
}

impl ServiceStatus {
    /// The result `status` sends: the state, then the probe's rows.
    pub(super) fn of(state: &ServiceState, details: Vec<ServiceDetail>) -> Self {
        Self {
            label: state.label.clone(),
            unit: state.unit.clone(),
            installed: state.installed,
            running: state.running,
            state: state.state.clone(),
            pid: state.pid,
            restarts: state.restarts,
            last_exit_code: state.last_exit_code,
            session: state.session,
            notes: state.notes.clone(),
            note_phrases: state.note_phrases.clone(),
            details,
            output: None,
            logs: None,
        }
    }
}

/// Inspects the configured console output without creating it.
pub(super) fn output_of(path: PathBuf) -> ServiceFile {
    ServiceFile {
        exists: fs::metadata(&path).is_ok_and(|metadata| metadata.is_file()),
        path: path.to_string_lossy().into_owned(),
    }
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
        return Ok((!has_output).then_some(ServiceLogs::Manager {
            capture: if host.platform == "linux" {
                ServiceConsoleCapture::Journald
            } else {
                ServiceConsoleCapture::None
            },
        }));
    }
    let directories = DirectoryFacts::new(host.env.clone(), &host.home, &host.platform);
    let resolved = resolve_logging_files(&facts, &graph.name, &directories);
    let mut files = Vec::with_capacity(resolved.files.len());
    for file in resolved.files {
        // A log file resolves whenever the home is absolute, and the service's own checks have
        // already refused a home that is not, so this error reaches no run.
        let path = file.path?;
        files.push(ServiceFile {
            exists: path.exists(),
            path: path.to_string_lossy().into_owned(),
        });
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

/// One `note` row per note, localized through its phrase when the phrase still reads as the note.
pub(super) fn note_rows(
    notes: &[String],
    phrases: &NotePhrases,
    context: &ViewContext,
) -> Vec<(String, String)> {
    let quoted = |text: &str| context.style.escape(&shown(text));
    notes
        .iter()
        .enumerate()
        .map(|(index, note)| {
            let phrase = phrases
                .0
                .get(index)
                .and_then(Option::as_ref)
                .filter(|phrase| phrase.text() == note);
            let value =
                phrase.map_or_else(|| quoted(note), |phrase| quoted(&context.localize(phrase)));
            (context.localize(&messages::NOTE_LABEL), value)
        })
        .collect()
}

/// The rows under a headline, each name padded to the longest name plus two spaces.
pub(super) fn aligned_rows(rows: &[(String, String)]) -> String {
    let column = rows.iter().map(|(name, _)| width(name)).max().unwrap_or(0) + GUTTER;
    let mut text = String::new();
    for (name, value) in rows {
        let padding = " ".repeat(column - width(name));
        text.push_str(&format!("{INDENT}{name}{padding}{value}\n"));
    }
    text
}

/// Renders the summary and aligned rows. File paths stay whole and the probe rows appear as given.
pub(super) fn status_text(status: &ServiceStatus, context: &ViewContext) -> String {
    let quoted = |text: &str| context.style.escape(&shown(text));
    let mut rows: Vec<(String, String)> = vec![(
        context.localize(&messages::UNIT_LABEL),
        nowrap(&quoted(&status.unit)),
    )];
    rows.extend(output_rows(status.output.as_ref(), context));
    rows.extend(log_rows(status.logs.as_ref(), context));
    rows.extend(
        status
            .details
            .iter()
            .map(|detail| (detail.name.clone(), detail.value.clone())),
    );
    rows.extend(note_rows(&status.notes, &status.note_phrases, context));
    format!(
        "{}: {}\n{}",
        quoted(&status.label),
        quoted(&summary_of(status, context)),
        aligned_rows(&rows)
    )
}

/// The notes as English text, and the phrase each one came from, for a view to localize.
pub(super) fn notes_of(notes: &[MessageText]) -> (Vec<String>, NotePhrases) {
    (
        notes
            .iter()
            .map(|note| note.english().into_owned())
            .collect(),
        NotePhrases(notes.iter().map(|note| note.phrase().cloned()).collect()),
    )
}

/// Phrase metadata has no bearing on equality, which compares the public English notes.
#[derive(Clone, Debug, Default)]
pub(super) struct NotePhrases(Vec<Option<Phrase>>);

impl PartialEq for NotePhrases {
    fn eq(&self, _: &Self) -> bool {
        true
    }
}

impl Eq for NotePhrases {}
