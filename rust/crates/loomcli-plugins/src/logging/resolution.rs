//! Applies the operator's overrides to the logging file fact.

use std::ffi::OsStr;
use std::io::ErrorKind;
use std::path::{Path, PathBuf, is_separator};

use loomcli_core::inputs::display_word;
use loomcli_core::{DirectoryFacts, LogLevel};

use super::directory::{LogPlacement, resolve_native_log_file};
use super::error::LoggingError;
use super::extension::{DeclaredLogFile, LogVariable, LoggingFilesFacts};
use super::place::{LogPlaceChoices, LogPlaceContext, choices_of};
use super::system_service::{SystemService, system_service_of, variable_prefix};

/// Who a new log file belongs to and who may read it, each member `None` where the folder or the
/// umask decides. In a system service, `user` is the account and `mode` is always present.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
#[non_exhaustive]
pub struct LogProtection {
    /// The user ID that owns each file and folder root creates.
    pub user: Option<u32>,
    /// The group ID of each new file and folder.
    pub group: Option<u32>,
    /// The permission bits of each new log file.
    pub mode: Option<u32>,
}

/// A file destination after applying the host and the operator's variables.
#[derive(Debug)]
#[non_exhaustive]
pub struct ResolvedLogFile {
    /// The threshold applied to this file.
    pub level: LogLevel,
    /// The absolute path, or the error that names the missing variable.
    pub path: Result<PathBuf, LoggingError>,
    /// Who the file belongs to and who may read it, when the plugin creates it.
    pub protection: LogProtection,
}

/// An operator variable whose value could not take effect.
#[derive(Debug, PartialEq, Eq)]
#[non_exhaustive]
pub struct RejectedLogVariable {
    /// The name of the variable.
    pub variable: String,
    /// The value as supplied by the host, with each byte outside UTF-8 as `\xFF`.
    pub value: String,
}

/// The overrides that could not take effect.
#[derive(Debug, Default, PartialEq, Eq)]
#[non_exhaustive]
pub struct RejectedLogVariables {
    /// The rejected level override, when supplied and unusable.
    pub level: Option<RejectedLogVariable>,
    /// The rejected path override, when supplied and unusable.
    pub file: Option<RejectedLogVariable>,
}

/// The logging files for a host and any rejected operator overrides.
#[derive(Debug)]
#[non_exhaustive]
pub struct ResolvedLogFiles {
    /// Each file destination in declaration order.
    pub files: Vec<ResolvedLogFile>,
    /// Variables that left the declared settings in effect.
    pub rejected: RejectedLogVariables,
}

/// Resolves the file fact for an application and host, without creating files or directories.
///
/// The level variable can override every file's level. The file variable can redirect the first
/// file. A rejected value leaves the corresponding declared setting in effect. A `place` in the fact
/// stands for the author's function in the process that built the graph, which this calls. The number
/// means nothing in any other process, so clear `place` in a fact that came from one before you
/// resolve it. Where `<APP>_SYSTEM_SERVICE` in the host's environment
/// names an account, the files are that system service's.
#[must_use]
pub fn resolve_logging_files(
    facts: &LoggingFilesFacts,
    application: &str,
    host: &DirectoryFacts,
) -> ResolvedLogFiles {
    resolve_files(facts, application, host, None).0
}

/// What [`resolve_logging_files`] answers, and whether the host describes a system service. The
/// service plugin names the platform's log folder it reads, which a test replaces.
pub(crate) fn resolve_files(
    facts: &LoggingFilesFacts,
    application: &str,
    host: &DirectoryFacts,
    logs: Option<&Path>,
) -> (ResolvedLogFiles, bool) {
    if facts.files.is_empty() {
        let resolved = ResolvedLogFiles {
            files: Vec::new(),
            rejected: RejectedLogVariables::default(),
        };
        return (resolved, false);
    }
    let system = system_service_of(application, host);
    let placed = Placed {
        application,
        placement: LogPlacement::of(host, application, system.as_ref(), logs),
        system: system.as_ref(),
    };
    let (level, rejected_level) =
        read_override(&facts.level_env, "LOG_LEVEL", application, host, |value| {
            value.to_str().and_then(written_level)
        });
    let (mut operator, rejected_file) =
        read_override(&facts.file_env, "LOG_FILE", application, host, |value| {
            placed.operator_path(value)
        });
    let files = facts.files.iter().map(|declared| {
        // The first file alone takes the operator's path.
        placed.file(declared, level.unwrap_or(declared.level), operator.take())
    });
    let resolved = ResolvedLogFiles {
        files: files.collect(),
        rejected: RejectedLogVariables {
            level: rejected_level,
            file: rejected_file,
        },
    };
    (resolved, system.is_some())
}

/// The bits of a system service's log: the account's alone, and the group's to read when one is
/// named.
const PRIVATE_MODE: u32 = 0o600;
const GROUP_MODE: u32 = 0o640;

/// Where a run's files go: the application, the facts paths resolve from, and its system service.
struct Placed<'a> {
    application: &'a str,
    placement: LogPlacement<'a>,
    system: Option<&'a SystemService>,
}

impl Placed<'_> {
    fn resolve(&self, file: Option<&OsStr>) -> Result<PathBuf, LoggingError> {
        resolve_native_log_file(file, self.application, &self.placement)
    }

    /// One file as the settings, the author's `place`, and then the operator's path resolve it.
    fn file(
        &self,
        declared: &DeclaredLogFile,
        level: LogLevel,
        operator: Option<PathBuf>,
    ) -> ResolvedLogFile {
        let own = self.resolve(declared.file.as_deref().map(OsStr::new));
        let host = self.placement.host;
        let choices = choices_of(declared.place, || LogPlaceContext {
            system: self.system.is_some(),
            uid: self.system.map_or(host.uid(), |system| Some(system.uid)),
            home: self.placement.home.to_path_buf(),
            env: host.env().clone(),
            platform: host.platform().to_owned(),
            path: own.as_ref().ok().cloned(),
        });
        let protection = self.protection(declared, &choices);
        let path = match (operator, choices.file) {
            (Some(path), _) => Ok(path),
            (None, Some(file)) => self.resolve(Some(OsStr::new(&file))),
            (None, None) => own,
        };
        ResolvedLogFile {
            level,
            path,
            protection,
        }
    }

    /// The author's protection, where a system service's log always belongs to its account.
    fn protection(&self, declared: &DeclaredLogFile, choices: &LogPlaceChoices) -> LogProtection {
        let group = choices.group.or(declared.group);
        let mode = choices.mode.or(declared.mode);
        match self.system {
            None => LogProtection {
                user: choices.user.or(declared.user),
                group,
                mode,
            },
            Some(system) => LogProtection {
                user: Some(system.uid),
                group,
                mode: mode.or(Some(if group.is_some() {
                    GROUP_MODE
                } else {
                    PRIVATE_MODE
                })),
            },
        }
    }

    /// The operator's file, or `None` for a value that names no appendable file. A system service's
    /// path is taken as written, because `install` and `status` resolve it as another user.
    fn operator_path(&self, value: &OsStr) -> Option<PathBuf> {
        let bytes = value.as_encoded_bytes();
        let names_directory = bytes
            .last()
            .is_some_and(|byte| is_separator(char::from(*byte)));
        if names_directory || bytes.contains(&0) {
            return None;
        }
        let path = self.resolve(Some(value)).ok()?;
        (self.system.is_some() || appendable(&path)).then_some(path)
    }
}

fn read_override<T>(
    binding: &LogVariable,
    suffix: &str,
    application: &str,
    host: &DirectoryFacts,
    parse: impl FnOnce(&OsStr) -> Option<T>,
) -> (Option<T>, Option<RejectedLogVariable>) {
    let derived;
    let variable = match binding {
        LogVariable::Application => {
            derived = format!("{}_{suffix}", variable_prefix(application));
            derived.as_str()
        }
        LogVariable::Named(name) => name,
        LogVariable::Disabled => return (None, None),
    };
    // A value outside UTF-8 is never blank.
    let Some(value) = host
        .env_os(variable)
        .filter(|value| value.to_str().is_none_or(|text| !trim_env(text).is_empty()))
    else {
        return (None, None);
    };
    match parse(value) {
        Some(result) => (Some(result), None),
        None => (
            None,
            Some(RejectedLogVariable {
                variable: variable.to_owned(),
                value: display_word(value),
            }),
        ),
    }
}

fn trim_env(value: &str) -> &str {
    // Keep the reference's JavaScript trim set, including BOM and excluding NEL.
    value.trim_matches(|ch: char| ch == '\u{feff}' || (ch.is_whitespace() && ch != '\u{85}'))
}

fn written_level(value: &str) -> Option<LogLevel> {
    match trim_env(value).to_ascii_lowercase().as_str() {
        "trace" => Some(LogLevel::Trace),
        "debug" => Some(LogLevel::Debug),
        "info" => Some(LogLevel::Info),
        "warn" => Some(LogLevel::Warn),
        "error" => Some(LogLevel::Error),
        _ => None,
    }
}

/// Whether a path can receive an append, judged without creating the file or its directory.
fn appendable(path: &Path) -> bool {
    for (index, ancestor) in path.ancestors().enumerate() {
        match std::fs::metadata(ancestor) {
            Ok(metadata) => {
                return metadata.is_dir() == (index > 0) && writable(ancestor, &metadata);
            }
            Err(error) if error.kind() == ErrorKind::NotFound => {}
            Err(_) => return false,
        }
    }
    false
}

#[cfg(unix)]
fn writable(path: &Path, _: &std::fs::Metadata) -> bool {
    rustix::fs::access(path, rustix::fs::Access::WRITE_OK).is_ok()
}

#[cfg(not(unix))]
fn writable(_: &Path, metadata: &std::fs::Metadata) -> bool {
    !metadata.permissions().readonly()
}
