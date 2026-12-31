//! What every child does first: the checks that come before it reads or writes anything else, and
//! the service, the manager, and the record they lead to, the user's own or the system's.

use std::fs;
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};

use loomcli_core::{Env, Error, FatalError, Host, Log, RunSignal};

use super::backend::Flags;
use super::backend::{Backend, Scope, Unit, normalized};
use super::command_phrases::system_command;
use super::manager::{Manager, OnShutdown};
use super::output_file::FOLDER_MODE;
use super::places::{PlacesByManager, ROOT, SystemPlaces};
use super::system_logs::{SystemLog, system_logs};
use super::{Child, Service, messages};
use crate::installation::{
    InstallationError, PluginRecord, RecordModes, exists, home_of, record_directory,
};
use crate::logging::extension::LoggingFilesFacts;

/// The plugin's file in the installation record, `service.json`.
const RECORD_NAME: &str = "service";

/// The modes of a system service's record, whatever the umask.
const RECORD_MODES: RecordModes = RecordModes {
    file: 0o600,
    folder: FOLDER_MODE,
};

/// The folders a system service's programs are looked for in, before the run's own `PATH`.
const SYSTEM_PATH: &str = "/usr/bin:/bin:/usr/sbin:/sbin";

/// What every child reads from its action context.
pub(super) struct ChildRun<'a> {
    pub(super) child: Child,
    pub(super) name: &'a str,
    pub(super) description: Option<&'a str>,
    pub(super) label: &'a str,
    /// The logging plugin's file fact, when it is installed.
    pub(super) log_files: Option<LoggingFilesFacts>,
    pub(super) scope: Scope,
    /// Where a system service lives, when the author allows one.
    pub(super) system: Option<&'a PlacesByManager>,
    pub(super) host: &'a Host,
    pub(super) signal: &'a RunSignal,
    pub(super) on_shutdown: OnShutdown<'a>,
    pub(super) log: &'a Log,
    pub(super) flags: Flags,
}

/// Where the service lives: under the user's home, or in the system's folders.
#[derive(Clone, Copy)]
pub(super) enum Place<'a> {
    User { home: &'a Path },
    System { places: &'a SystemPlaces },
}

/// What the checks found: the run's unit, its backend, its place, and its record.
pub(super) struct Prepared<'a> {
    pub(super) unit: Unit<'a>,
    pub(super) backend: Backend,
    pub(super) place: Place<'a>,
    pub(super) record: PluginRecord,
    /// The system's places on this platform, when the author allows a system service.
    pub(super) system: Option<&'a SystemPlaces>,
}

/// The managers' environment: the host's, which on Linux gains `/run/user/<uid>` for an absent
/// `XDG_RUNTIME_DIR`, because `sudo -u` drops it and `systemctl --user` needs it.
fn user_env(host: &Host, uid: u32) -> Env {
    let mut env = host.env.clone();
    if host.platform == "linux" && !env.contains_key("XDG_RUNTIME_DIR") {
        env.insert("XDG_RUNTIME_DIR".to_owned(), format!("/run/user/{uid}"));
    }
    env
}

/// The host's environment with the system's program folders first, so root runs the system's copy.
fn system_env(host: &Host) -> Env {
    let mut env = host.env.clone();
    let path = match env.get("PATH") {
        Some(own) if !own.is_empty() => format!("{SYSTEM_PATH}:{own}"),
        _ => SYSTEM_PATH.to_owned(),
    };
    env.insert("PATH".to_owned(), path);
    env
}

/// The user ID that owns the folder `home` leads to through any link, or root when none can be read.
pub(super) fn home_owner(home: &Path) -> u32 {
    fs::metadata(home).map_or(ROOT, |metadata| metadata.uid())
}

impl<'a> ChildRun<'a> {
    /// The run's user id, or the platform refusal where the process has none.
    fn user_id(&self) -> Result<u32, FatalError> {
        self.host
            .uid
            .ok_or_else(|| FatalError::new(messages::platform(self.name, &self.host.platform)))
    }

    /// Whose agent a child acts on: the run's own user, or, for root on macOS, the owner of the
    /// home, which `sudo` keeps there. launchd loads that home's agents in its owner's domain, not
    /// in root's.
    fn service_user(&self, home: &Path) -> Result<u32, FatalError> {
        let uid = self.user_id()?;
        if uid == ROOT && self.host.platform == "darwin" {
            return Ok(home_owner(home));
        }
        Ok(uid)
    }

    /// The unit with its manager, which runs each call in `env`.
    fn unit(&'a self, uid: u32, env: Env, path: PathBuf) -> Unit<'a> {
        Unit {
            name: self.name,
            label: self.label,
            scope: self.scope.clone(),
            uid,
            path,
            manager: Manager {
                name: self.name,
                env,
                host: self.host,
                signal: self.signal,
                on_shutdown: self.on_shutdown,
                log: self.log,
            },
            flags: self.flags.clone(),
        }
    }

    fn prepare_user(&'a self, backend: Backend) -> Result<Prepared<'a>, FatalError> {
        let (host, name) = (self.host, self.name);
        let home = home_of(&host.home).ok_or_else(|| FatalError::new(messages::home(name)))?;
        let uid = self.service_user(home)?;
        let record =
            record_directory(name, host).map_err(|_| FatalError::new(messages::home(name)))?;
        let path = backend.user_unit(self.label, home, host);
        Ok(Prepared {
            unit: self.unit(uid, user_env(host, uid), path),
            backend,
            place: Place::User { home },
            record: PluginRecord::new(record, RECORD_NAME).with_log(self.log),
            system: self.system.map(|places| places.of(backend)),
        })
    }

    /// Every child that changes the system service runs as root.
    fn prepare_system(
        &'a self,
        backend: Backend,
        places: &'a SystemPlaces,
    ) -> Result<Prepared<'a>, FatalError> {
        let uid = self.user_id()?;
        if self.child != Child::Status && uid != ROOT {
            let sentence = messages::system_needs_root(self.name, self.child.word());
            return Err(FatalError::new(sentence));
        }
        let record = places.records.join(self.name).join("installation");
        let path = places.units.join(backend.unit_file(self.label));
        Ok(Prepared {
            unit: self.unit(uid, system_env(self.host), path),
            backend,
            place: Place::System { places },
            record: PluginRecord::new(record, RECORD_NAME)
                .with_log(self.log)
                .with_modes(RECORD_MODES),
            system: Some(places),
        })
    }

    /// The checks every child makes, in order, before it reads or writes anything else: the
    /// platform, which selects the backend, and then an absolute home, or root for a system
    /// service.
    pub(super) fn prepare(&'a self) -> Result<Prepared<'a>, FatalError> {
        let platform = &self.host.platform;
        let backend = Backend::of(platform)
            .ok_or_else(|| FatalError::new(messages::platform(self.name, platform)))?;
        match (&self.scope, self.system) {
            (Scope::System { .. }, Some(places)) => {
                self.prepare_system(backend, places.of(backend))
            }
            _ => self.prepare_user(backend),
        }
    }
}

impl Prepared<'_> {
    /// The log files the variables of a system service's unit give it, and none for a user's.
    pub(super) fn system_logs(
        &self,
        log_files: Option<&LoggingFilesFacts>,
        environment: &Env,
    ) -> Option<Vec<SystemLog>> {
        let Place::System { places } = self.place else {
            return None;
        };
        let platform = &self.unit.manager.host.platform;
        system_logs(log_files, self.unit.name, environment, platform, places)
    }

    /// The configured output's path for a user service, a relative one under the user's home,
    /// without looking at the file system. A system service's output is in its unit.
    pub(super) fn user_output(&self, settings: &Service) -> Option<PathBuf> {
        let Place::User { home } = self.place else {
            return None;
        };
        Some(normalized(&home.join(settings.output.as_deref()?)))
    }

    /// Whether anything is at the unit's path: a file, a link, a directory, or any other kind.
    pub(super) fn is_installed(&self) -> Result<bool, Error> {
        Ok(exists(&self.unit.path).map_err(InstallationError::from)?)
    }

    /// Whether the system service is the one installed, for a child that acts on the user's.
    pub(super) fn is_system_instead(&self) -> Result<bool, Error> {
        let (Place::User { .. }, Some(system)) = (self.place, self.system) else {
            return Ok(false);
        };
        if self.is_installed()? {
            return Ok(false);
        }
        let path = system.units.join(self.backend.unit_file(self.unit.label));
        Ok(exists(&path).map_err(InstallationError::from)?)
    }

    /// Refuses a child that would act on the user's service when only the system's is installed.
    pub(super) fn refuse_system_instead(&self, child: Child) -> Result<(), Error> {
        if self.is_system_instead()? {
            let sentence = if self.unit.flags.system_cli {
                let command = system_command(self.unit.name, child, &self.unit.flags);
                messages::installed_as_system(self.unit.label, command)
            } else {
                messages::system_service_only(self.unit.label)
            };
            return Err(FatalError::new(sentence).into());
        }
        Ok(())
    }
}
