//! What a run's service is, and the two backends that act on it: systemd on Linux and launchd on
//! macOS.

use super::Child;
use std::path::{Component, Path, PathBuf};

use loomcli_core::{Error, Host, MessageText};

use super::manager::{Answer, Call, Manager, READ_LIMIT, Read, SUCCEEDED};
use super::status::ServiceSession;
use super::unit::{UnitNames, UnitValues};
use super::{launchd, systemd};

/// Whose service a child acts on: the user's own, or the system's, with the account it runs as when
/// the run knows it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) enum Scope {
    User,
    System { account: Option<String> },
}

impl Scope {
    pub(super) fn is_user(&self) -> bool {
        *self == Scope::User
    }
}

/// One run's service: who runs it, its label, where its unit lives, and how its calls run.
pub(super) struct Unit<'a> {
    /// The application's name.
    pub(super) name: &'a str,
    pub(super) label: &'a str,
    pub(super) scope: Scope,
    /// The user id the service belongs to: the process's, or the home's owner for root on macOS.
    pub(super) uid: u32,
    /// The unit file's path.
    pub(super) path: PathBuf,
    pub(super) manager: Manager<'a>,
    /// The spellings a suggested Command types.
    pub(super) flags: Flags,
}

/// How the application spells the options a suggested `service` Command types: each child's
/// `system`, and `install`'s `account`.
#[derive(Clone, Debug)]
pub(super) struct Flags {
    pub(super) system: Vec<(Child, String)>,
    pub(super) system_cli: bool,
    pub(super) account: String,
    pub(super) account_cli: bool,
}

impl Flags {
    /// Whether an operator can type the Command of a system service's `child`, which for an install
    /// names the account too.
    pub(super) fn types_system(&self, child: Child) -> bool {
        self.system_cli && (child != Child::Install || self.account_cli)
    }

    /// The `system` option of `child`, under the declared name when the child has none.
    pub(super) fn system_of(&self, child: Child) -> &str {
        self.system
            .iter()
            .find(|(held, _)| *held == child)
            .map_or("--system", |(_, spelling)| spelling.as_str())
    }
}

/// What a manager reports about the unit, before status reads the session.
pub(super) struct Reading {
    pub(super) state: String,
    pub(super) running: bool,
    pub(super) pid: Option<u64>,
    pub(super) restarts: Option<u64>,
    pub(super) last_exit_code: Option<u64>,
    pub(super) first_launch_pending: bool,
    pub(super) unreadable: Option<Unreadable>,
}

impl Reading {
    pub(super) fn stopped(state: &str) -> Self {
        Self {
            state: state.to_owned(),
            running: false,
            pid: None,
            restarts: None,
            last_exit_code: None,
            first_launch_pending: false,
            unreadable: None,
        }
    }
}

/// A state read the manager could not report, with the facts its failure or note names.
pub(super) struct Unreadable {
    pub(super) call: StateCall,
    pub(super) answer: Read,
}

/// A bounded state read, with the manager and target as its failure names them.
pub(super) struct StateCall {
    pub(super) command: Call,
    pub(super) manager: &'static str,
    pub(super) target: String,
}

impl StateCall {
    /// The command whose report a failure of the read points at.
    pub(super) fn report(&self) -> &str {
        self.command.report.as_deref().unwrap_or_default()
    }
}

/// What a session read found: the session when it answered, and the note it adds.
#[derive(Default)]
pub(super) struct SessionReading {
    pub(super) session: Option<ServiceSession>,
    pub(super) notes: Vec<MessageText>,
}

/// How `install` started the unit: now, by a call the start window confirms, with the session
/// when the manager read it first, or left for the next login with the session that showed none.
pub(super) enum InstallStart {
    Now {
        method: StartMethod,
        session: Option<SessionReading>,
    },
    AtLogin {
        session: SessionReading,
    },
}

/// Whether the accepted start call was a launchd bootstrap.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum StartMethod {
    Bootstrap,
    Start,
}

/// The two managers a platform selects between.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Backend {
    Systemd,
    Launchd,
}

impl Backend {
    /// The backend of a platform, or none for a platform with neither manager.
    pub(super) fn of(platform: &str) -> Option<Self> {
        match platform {
            "linux" => Some(Backend::Systemd),
            "darwin" => Some(Backend::Launchd),
            _ => None,
        }
    }

    /// The name of the label's unit file.
    pub(super) fn unit_file(self, label: &str) -> String {
        match self {
            Backend::Systemd => systemd::unit_name(label),
            Backend::Launchd => launchd::unit_file(label),
        }
    }

    /// The path of a user's unit under the home folder and the environment.
    pub(super) fn user_unit(self, label: &str, home: &Path, host: &Host) -> PathBuf {
        let folder = match self {
            Backend::Systemd => systemd::user_units(home, host),
            Backend::Launchd => launchd::user_units(home),
        };
        normalized(&folder.join(self.unit_file(label)))
    }

    /// The unit file's text.
    pub(super) fn render(self, values: &UnitValues<'_>) -> String {
        match self {
            Backend::Systemd => super::unit::systemd_unit(values),
            Backend::Launchd => super::unit::launchd_plist(values),
        }
    }

    /// The account and the output a rendered unit names, each absent when it names none.
    pub(super) fn named_in(self, unit: &str) -> UnitNames {
        match self {
            Backend::Systemd => super::unit::named_in_unit(unit),
            Backend::Launchd => super::unit::named_in_plist(unit),
        }
    }

    /// Loads and starts the unit once its file is in place, `written` when the file changed, or
    /// leaves it for the next login when the manager has no session to load it in.
    pub(super) async fn install(
        self,
        unit: &Unit<'_>,
        written: bool,
    ) -> Result<InstallStart, Error> {
        match self {
            Backend::Systemd => systemd::install(unit, written)
                .await
                .map(|()| InstallStart::Now {
                    method: StartMethod::Start,
                    session: None,
                }),
            Backend::Launchd => launchd::install(unit).await,
        }
    }

    /// Stops a recorded unit, and disables it where the manager does, before its file is removed.
    pub(super) async fn retire(self, unit: &Unit<'_>, path: &Path) -> Result<(), Error> {
        match self {
            Backend::Systemd => systemd::retire(unit, path).await,
            Backend::Launchd => launchd::retire(unit, path).await,
        }
    }

    /// What the manager needs once recorded files are removed.
    pub(super) async fn after_removal(self, unit: &Unit<'_>) -> Result<(), Error> {
        match self {
            Backend::Systemd => systemd::reload(unit).await,
            Backend::Launchd => Ok(()),
        }
    }

    pub(super) async fn start(self, unit: &Unit<'_>) -> Result<StartMethod, Error> {
        match self {
            Backend::Systemd => systemd::unit_call(unit, "start")
                .await
                .map(|()| StartMethod::Start),
            Backend::Launchd => launchd::start(unit).await,
        }
    }

    pub(super) async fn stop(self, unit: &Unit<'_>) -> Result<(), Error> {
        match self {
            Backend::Systemd => systemd::unit_call(unit, "stop").await,
            Backend::Launchd => launchd::stop(unit).await,
        }
    }

    pub(super) async fn restart(self, unit: &Unit<'_>) -> Result<StartMethod, Error> {
        match self {
            Backend::Systemd => systemd::unit_call(unit, "restart")
                .await
                .map(|()| StartMethod::Start),
            Backend::Launchd => launchd::restart(unit).await,
        }
    }

    pub(super) fn name(self) -> &'static str {
        match self {
            Backend::Systemd => "systemd",
            Backend::Launchd => "launchd",
        }
    }

    pub(super) fn state_call(self, unit: &Unit<'_>) -> StateCall {
        match self {
            Backend::Systemd => systemd::state_call(unit),
            Backend::Launchd => launchd::state_call(unit),
        }
    }

    /// Reads just the unit. The status action reads the session after choosing its final reading.
    pub(super) async fn read(self, unit: &Unit<'_>, installed: bool) -> Result<Reading, Error> {
        let call = self.state_call(unit);
        let answer = unit.manager.read(&call.command, READ_LIMIT).await?;
        Ok(match answer {
            Read::Answered(Answer::Exited {
                code: SUCCEEDED,
                stdout,
            }) => match self {
                Backend::Systemd => systemd::read_shown(&stdout.text, installed),
                Backend::Launchd => launchd::read_printed(&stdout.text),
            },
            Read::Answered(Answer::Exited { code, .. })
                if self == Backend::Launchd && launchd::NOT_LOADED_CODES.contains(&code) =>
            {
                Reading::stopped(if installed {
                    "not loaded"
                } else {
                    "not installed"
                })
            }
            _ => Reading {
                unreadable: Some(Unreadable { call, answer }),
                ..Reading::stopped("unknown")
            },
        })
    }

    /// The user's session and its note, from a bounded read that fails nothing but a cancelled
    /// run. A system service needs none, so nothing is read for one.
    pub(super) async fn read_session(self, unit: &Unit<'_>) -> Result<SessionReading, Error> {
        if !unit.scope.is_user() {
            return Ok(SessionReading::default());
        }
        match self {
            Backend::Systemd => systemd::read_session(unit).await,
            Backend::Launchd => launchd::read_session(unit).await,
        }
    }
}

/// Reads the manager's unsigned decimal values, which can be absent.
pub(super) fn decimal(value: &str) -> Option<u64> {
    value
        .bytes()
        .all(|byte| byte.is_ascii_digit())
        .then(|| value.parse().ok())
        .flatten()
}

/// A path with `.` parts folded away and each `..` removed with the part before it, as a path join
/// reads it, without reading the file system.
pub(super) fn normalized(path: &Path) -> PathBuf {
    let mut folded = PathBuf::new();
    for component in path.components() {
        match component {
            Component::CurDir => {}
            Component::ParentDir => {
                folded.pop();
            }
            other => folded.push(other.as_os_str()),
        }
    }
    folded
}
