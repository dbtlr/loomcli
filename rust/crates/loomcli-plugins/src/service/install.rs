//! The install result: Loom's members, the author's members merged after them, and the install
//! text view.

use loomcli_core::{MessageText, PhrasedData, TextPhrases, ViewContext, nowrap};
use serde::Serialize;
use serde_json::{Map, Value};

use super::backend::Backend;
use super::children::Installed;
use super::members::{member_rows, unreserved};
use super::messages;
use super::status::{
    ServiceFile, ServiceLogs, ServiceSession, account_rows, log_rows, note_rows, notes_of,
    output_rows,
};
use crate::aligned_rows::aligned_rows;

/// The manager that supervises the unit.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
#[non_exhaustive]
pub enum ServiceManager {
    /// systemd, on Linux.
    Systemd,
    /// launchd, on macOS.
    Launchd,
}

/// How `install` started the unit.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
#[non_exhaustive]
pub enum ServiceStart {
    /// Started now, after a start window that passed.
    Now,
    /// A launchd agent installed with no login session: it starts at the user's next login.
    AtLogin,
}

/// What `install` installed and how it starts: Loom's members of the install result, in the
/// order its JSON lists them.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[non_exhaustive]
pub struct ServiceInstall {
    /// The settings' label.
    pub label: String,
    /// The unit file's path.
    pub unit: String,
    /// The account a system service runs as, `None` for a user service.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub account: Option<String>,
    /// The manager that supervises the unit.
    pub manager: ServiceManager,
    /// Whether this run wrote the unit file, `false` when it was unchanged.
    pub written: bool,
    /// Started now, or starts at the user's next login.
    pub start: ServiceStart,
    /// Whether the start window ended with a running process; `false` for `at-login`.
    pub running: bool,
    /// The final reading's process, when the manager reports one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pid: Option<u64>,
    /// The user's login session, when the session read answered.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub session: Option<ServiceSession>,
    /// Sentences about the user's session, a root service whose program others can change, and a log
    /// the account cannot keep as the application set it, in English. A view prints each through [`localized_text`](loomcli_core::localized_text).
    pub notes: Vec<String>,
    #[serde(skip)]
    pub(super) phrases: TextPhrases,
    /// The configured stdout and stderr file, when set, as `status` reads it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub output: Option<ServiceFile>,
    /// Where logs go, when the logging plugin provides its file fact, as `status` reads it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub logs: Option<ServiceLogs>,
    /// The command that reports on the service, such as `notes service status`. A system
    /// service without CLI input for its system option uses the manager's own status command.
    #[serde(rename = "statusCommand")]
    pub status_command: String,
}

impl PhrasedData for ServiceInstall {
    fn text_phrases(&self) -> &TextPhrases {
        &self.phrases
    }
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
pub(super) const RESERVED_MEMBERS: [&str; 13] = [
    "label",
    "unit",
    "account",
    "manager",
    "written",
    "start",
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
        let plan = &installed.plan;
        let mut notes = installed.session.notes.clone();
        notes.extend(plan.notes.iter().cloned().map(MessageText::from));
        let (notes, phrases) = notes_of(&notes);
        let prepared = &plan.prepared;
        let reading = installed.reading.as_ref();
        Self {
            label: prepared.unit.label.to_owned(),
            unit: prepared.unit.path.to_string_lossy().into_owned(),
            account: plan
                .account
                .as_ref()
                .map(|account| account.facts.name.clone()),
            manager: match prepared.backend {
                Backend::Systemd => ServiceManager::Systemd,
                Backend::Launchd => ServiceManager::Launchd,
            },
            written: installed.written,
            start: if reading.is_some() {
                ServiceStart::Now
            } else {
                ServiceStart::AtLogin
            },
            running: reading.is_some_and(|reading| reading.running),
            pid: reading.and_then(|reading| reading.pid),
            session: installed.session.session,
            notes,
            phrases,
            output,
            logs,
            status_command,
        }
    }
}

impl ServiceInstallResult {
    /// Loom's result with the author's members after it, the reserved names dropped.
    pub(super) fn merged(install: ServiceInstall, extras: Map<String, Value>) -> Self {
        let extras = unreserved(extras, &RESERVED_MEMBERS);
        Self { install, extras }
    }
}

/// The install text view: the headline, then `unit`, `account`, `output`, each `log`, each `note`,
/// each scalar member the author added, and `next`. Loom's words and paths are escaped and paths kept whole.
pub(super) fn install_text(result: &ServiceInstallResult, context: &ViewContext) -> String {
    let install = &result.install;
    let at_login = install.start == ServiceStart::AtLogin;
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
    rows.extend(account_rows(install.account.as_deref(), context));
    rows.extend(output_rows(install.output.as_ref(), context));
    rows.extend(log_rows(install.logs.as_ref(), context));
    rows.extend(note_rows(install, &install.notes, context));
    rows.extend(member_rows(&result.extras));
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
