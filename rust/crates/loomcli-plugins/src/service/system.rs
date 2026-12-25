//! What an application's callbacks receive and return for a system service: the account, the
//! install's options, the program, and the paths Loom chose.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use loomcli_core::{Error, FromInputValue, Host};

use super::InstallContext;

/// The account a system service runs as, from the platform's user database.
#[derive(Clone, Debug, PartialEq, Eq)]
#[non_exhaustive]
pub struct ServiceAccount {
    /// The account's name in the user database.
    pub name: String,
    /// Its home folder, by its exact bytes.
    pub home: PathBuf,
}

/// The validated options of the `install` run, read by declared name: every global option, the
/// application's and its plugins', and every option of `service install`, one a plugin adds to it
/// included.
#[derive(Clone, Copy)]
pub struct InstallOptions<'a> {
    context: &'a InstallContext,
}

impl<'a> InstallOptions<'a> {
    pub(super) fn of(context: &'a InstallContext) -> Self {
        Self { context }
    }

    /// The option `name`, read as `T`, as [`Context::option`](loomcli_core::Context::option) reads
    /// it: `Option<V>` for one value, `Vec<V>` for several, `bool` for a Boolean option, and an
    /// unsigned integer for a counted option.
    ///
    /// # Errors
    ///
    /// The `input-read` fault, for a name the run does not declare or a `T` its declaration does
    /// not produce. `system` and `account` are declared when the application allows a system
    /// service.
    pub fn option<T: FromInputValue>(&self, name: &str) -> Result<T, Error> {
        self.context.option(name)
    }
}

/// What the `environment` callback receives beside the host.
#[non_exhaustive]
pub struct EnvironmentContext<'a> {
    /// The validated options of the `install` run, read by name.
    pub options: InstallOptions<'a>,
    /// The account a system service runs as, `None` for a user service.
    pub account: Option<&'a ServiceAccount>,
}

/// The program that ran `install`, which the unit runs unless the `system` callback returns
/// another.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[non_exhaustive]
pub struct SystemProgram<'a> {
    /// The first word of the program.
    pub path: &'a Path,
    /// The first folder or file an account other than root can change on the way to a file of the
    /// program, `None` when only root can change them all. The files are the first word and each
    /// later word that is an absolute path, such as a script a runtime runs.
    pub changeable: Option<&'a Path>,
}

/// What the `system` callback receives before a system service is installed: the facts of the run,
/// and the paths Loom chose.
#[non_exhaustive]
pub struct SystemContext<'a> {
    /// The run's host.
    pub host: Arc<Host>,
    /// The account the service will run as.
    pub account: &'a ServiceAccount,
    /// The validated options of the `install` run, read by name.
    pub options: InstallOptions<'a>,
    /// The program that ran `install`.
    pub program: SystemProgram<'a>,
    /// The output file Loom chose, `None` when the output setting is unset.
    pub output: Option<&'a Path>,
    /// The folder Loom chose for the service to run from.
    pub working_directory: &'a Path,
}

/// The paths a `system` callback returns in place of the ones Loom chose. Each is absolute, and one
/// left unset keeps Loom's choice, so the default keeps them all.
///
/// ```
/// use loomcli_plugins::service::SystemChoices;
///
/// let choices = SystemChoices::new().output("/srv/notes/notes.log");
/// assert_ne!(choices, SystemChoices::default());
/// ```
#[derive(Clone, Debug, Default, PartialEq, Eq)]
#[must_use]
pub struct SystemChoices {
    pub(super) output: Option<PathBuf>,
    pub(super) working_directory: Option<PathBuf>,
    pub(super) program: Option<PathBuf>,
}

impl SystemChoices {
    /// Keeps every path Loom chose.
    pub fn new() -> Self {
        Self::default()
    }

    /// Sets the file for stdout and stderr.
    pub fn output(mut self, path: impl Into<PathBuf>) -> Self {
        self.output = Some(path.into());
        self
    }

    /// Sets the folder the service runs from.
    pub fn working_directory(mut self, path: impl Into<PathBuf>) -> Self {
        self.working_directory = Some(path.into());
        self
    }

    /// Sets the program the unit runs, followed by the `run` words, in place of every word of the
    /// one that ran `install`.
    pub fn program(mut self, path: impl Into<PathBuf>) -> Self {
        self.program = Some(path.into());
        self
    }
}
