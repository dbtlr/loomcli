//! Where the log file is: the default directory per platform, and how a `file` setting resolves.

use std::ffi::OsStr;
use std::path::{Component, Path, PathBuf};

use loomcli_core::{ApplicationDirectory, DirectoryFacts, DirectoryLookup, application_directory};

use super::error::LoggingError;
use super::system_service::{SystemService, system_service_of};

const HOME_PREFIX: &[u8] = b"~/";

/// The facts a log file resolves from.
pub(super) struct LogPlacement<'a> {
    pub(super) host: &'a DirectoryFacts,
    /// The home a `~/` path starts from: the host's, or a system service's account's.
    pub(super) home: &'a Path,
    /// A system service's own folder, in place of the platform's default one.
    pub(super) directory: Option<PathBuf>,
}

impl<'a> LogPlacement<'a> {
    /// The place `host` describes, where a system service's account stands in for the run's own
    /// user. `logs` replaces the platform's log folder.
    pub(super) fn of(
        host: &'a DirectoryFacts,
        application: &str,
        system: Option<&'a SystemService>,
        logs: Option<&Path>,
    ) -> Self {
        Self {
            host,
            home: system.map_or(host.home(), |system| &system.home),
            directory: system.map(|system| {
                system_directory(application, &system.account, host.platform(), logs)
            }),
        }
    }
}

/// The folder of a system service's log, under the platform's log folder or the one given.
pub(crate) fn system_directory(
    application: &str,
    account: &str,
    platform: &str,
    logs: Option<&Path>,
) -> PathBuf {
    let logs = logs.unwrap_or(Path::new(if platform == "darwin" {
        "/Library/Logs"
    } else {
        "/var/log"
    }));
    normalized(&logs.join(application).join(account))
}

/// `path` with `.` and `..` segments and repeated separators resolved lexically, as the
/// reference's `path.join` normalizes its result.
fn normalized(path: &Path) -> PathBuf {
    let mut parts: Vec<Component<'_>> = Vec::new();
    for component in path.components() {
        match component {
            Component::CurDir => {}
            Component::ParentDir => match parts.last() {
                Some(Component::Normal(_)) => {
                    parts.pop();
                }
                Some(Component::RootDir | Component::Prefix(_)) => {}
                _ => parts.push(component),
            },
            other => parts.push(other),
        }
    }
    parts.iter().collect()
}

/// The log file: `<application>.jsonl` in the default directory without a `file` setting; a `file`
/// that starts with `~/` under the home directory (extra slashes after it do not leave home, as in
/// Node's `join`), an absolute one as written, and any other inside
/// the default directory. Nothing resolves against the working directory. A path the destination's
/// variables cannot give is the failure that names the missing variable. For a system service, the
/// default directory is its account's folder in the platform's log folder, and the home its account's.
pub fn resolve_log_file(
    file: Option<&str>,
    application: &str,
    facts: &DirectoryFacts,
) -> Result<PathBuf, LoggingError> {
    let system = system_service_of(application, facts);
    let placement = LogPlacement::of(facts, application, system.as_ref(), None);
    resolve_native_log_file(file.map(OsStr::new), application, &placement)
}

/// The log file of a `file` in its native bytes, such as the operator's variable, under the rules
/// of [`resolve_log_file`].
pub(super) fn resolve_native_log_file(
    file: Option<&OsStr>,
    application: &str,
    placement: &LogPlacement<'_>,
) -> Result<PathBuf, LoggingError> {
    let under_home = file
        .filter(|file| file.as_encoded_bytes().starts_with(HOME_PREFIX))
        .and_then(|file| Path::new(file).strip_prefix("~").ok());
    if let Some(rest) = under_home {
        if !placement.home.is_absolute() {
            return Err(LoggingError::unresolved("HOME"));
        }
        return Ok(normalized(&placement.home.join(rest)));
    }
    if let Some(file) = file.filter(|file| Path::new(file).is_absolute()) {
        return Ok(PathBuf::from(file));
    }
    let default = format!("{application}.jsonl");
    let name = file.unwrap_or(OsStr::new(&default));
    Ok(normalized(
        &default_directory(application, placement)?.join(name),
    ))
}

/// The directory a platform keeps an application's logs in, as core's `Logs` lookup resolves it, or
/// a system service's own.
fn default_directory(
    application: &str,
    placement: &LogPlacement<'_>,
) -> Result<PathBuf, LoggingError> {
    if let Some(directory) = &placement.directory {
        return Ok(directory.clone());
    }
    match application_directory(ApplicationDirectory::Logs, application, placement.host) {
        DirectoryLookup::Path(directory) => Ok(directory),
        DirectoryLookup::Variable(variable) => Err(LoggingError::unresolved(&variable)),
        _ => Err(LoggingError::unresolved("HOME")),
    }
}
