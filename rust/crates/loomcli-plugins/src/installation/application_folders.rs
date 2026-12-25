//! The folders the installing plugins read from the host, and the refusals of a host that cannot
//! name one: the operator's home folder, `host.home`, and the installation record's directory. The
//! skills, completion, and manpage plugins share them, so each says the same thing. The refusals of
//! a path outside UTF-8 stand beside them: a file or a child program would take such a path as text
//! that names another file.

use std::path::{Path, PathBuf};

use loomcli_core::{
    ApplicationDirectory, DirectoryFacts, DirectoryLookup, FatalError, Host, application_directory,
};

use super::messages;

/// The refusal of a home folder that is not an absolute path, which exits 1:
/// `<name> cannot find your home folder because HOME is not an absolute path. Set HOME to an
/// absolute path, then run the command again.`
#[must_use]
pub fn home_refusal(name: &str) -> FatalError {
    FatalError::new(messages::home_not_absolute(name))
}

/// The absolute path a variable of the host's environment holds, by its exact bytes, or none.
#[must_use]
pub fn absolute_variable<'a>(host: &'a Host, variable: &str) -> Option<&'a Path> {
    host.env_os(variable)
        .map(Path::new)
        .filter(|path| path.is_absolute())
}

/// The home folder, `host.home` or a log destination's `home`, when it is an absolute path by the
/// running process's rules, or none.
#[must_use]
pub fn home_of(home: &Path) -> Option<&Path> {
    home.is_absolute().then_some(home)
}

/// The host's home folder, or the [`home_refusal`] of one that is not absolute.
///
/// # Errors
///
/// The refusal, naming the application `name`, when `host.home` is not an absolute path.
pub fn required_home<'a>(name: &str, host: &'a Host) -> Result<&'a Path, FatalError> {
    home_of(&host.home).ok_or_else(|| home_refusal(name))
}

/// The words that start this application again, for a plugin that writes them into a file.
///
/// # Errors
///
/// The refusal, which exits 1 and names the application `name`, when a word is outside UTF-8. A
/// literal U+FFFD is text.
pub fn required_program<'a>(name: &str, host: &'a Host) -> Result<&'a [String], FatalError> {
    match host
        .program_os()
        .iter()
        .find(|word| word.to_str().is_none())
    {
        Some(word) => Err(FatalError::new(messages::program_not_utf8(
            name,
            Path::new(word),
        ))),
        None => Ok(&host.program),
    }
}

/// The path of a program as text, for a plugin that writes a command into a file.
///
/// # Errors
///
/// The refusal [`required_program`] makes, when the path is outside UTF-8.
#[cfg(feature = "service")]
pub(crate) fn required_program_path<'a>(name: &str, path: &'a Path) -> Result<&'a str, FatalError> {
    path.to_str()
        .ok_or_else(|| FatalError::new(messages::program_not_utf8(name, path)))
}

/// A path as text, for a plugin that writes it into a file or passes it to a child program.
///
/// # Errors
///
/// The refusal, which exits 1 and names the application `name`, when the path is outside UTF-8. A
/// literal U+FFFD is text.
pub fn required_text<'a>(name: &str, path: &'a Path) -> Result<&'a str, FatalError> {
    path.to_str()
        .ok_or_else(|| FatalError::new(messages::path_not_text(name, path)))
}

/// The installation record's directory of the application `name`, or the refusal of an
/// environment that cannot name one: `<name> cannot find its installation record because
/// <variable> is not an absolute path. Set <variable> to an absolute path, then run the command
/// again.`
///
/// # Errors
///
/// The refusal, which exits 1, naming the variable the directory needs.
pub fn record_directory(name: &str, host: &Host) -> Result<PathBuf, FatalError> {
    match application_directory(
        ApplicationDirectory::Installation,
        name,
        &DirectoryFacts::from(host),
    ) {
        DirectoryLookup::Path(path) => Ok(path),
        DirectoryLookup::Variable(variable) => Err(FatalError::new(
            messages::record_directory_not_absolute(name, &variable),
        )),
        // A lookup core adds later names no directory this module can write to.
        _ => Err(home_refusal(name)),
    }
}
