//! The completion plugin: shell completion scripts, the hidden protocol they call, and installing,
//! updating, and removing them.
//!
//! `completion()` contributes one Command, `completion`, with a child per shell that prints its
//! script (`bash`, `zsh`, `fish`, `nu`, `powershell`), `install`, `update`, and `uninstall`, and the
//! hidden `__complete` the scripts call. The templates come from the reference. The four Cobra
//! derivatives are under the Apache License, Version 2.0 (see `licenses/`). Loom wrote the
//! Nushell template. `__complete` reads the partial command line with core's `locate`, so an offered
//! word never disagrees with the parser, and writes one word per line then `:` and the directive.
//! Installing goes through the installed-files module, one plugin's file per shell,
//! `completion.<shell>.json`, in the application's installation record.
//!
//! An application that installs the plugin and a self-update passes `refresh_completion` as the
//! self-update's refresh step, so the new binary rewrites the recorded scripts.

pub mod extension;

#[cfg(feature = "completion")]
mod answer;
#[cfg(feature = "completion")]
mod completer;
#[cfg(feature = "completion")]
mod install;
#[cfg(feature = "completion")]
mod judge;
#[cfg(feature = "completion")]
pub(crate) mod messages;

/// The verb of a command that changes files.
#[cfg(feature = "completion")]
#[derive(Clone, Copy, PartialEq, Eq)]
enum Verb {
    Install,
    Update,
    Uninstall,
}

#[cfg(feature = "completion")]
impl Verb {
    pub(super) fn word(self) -> &'static str {
        match self {
            Verb::Install => "install",
            Verb::Update => "update",
            Verb::Uninstall => "uninstall",
        }
    }
}

#[cfg(feature = "completion")]
mod named;
#[cfg(feature = "completion")]
mod paths;
#[cfg(feature = "completion")]
mod plugin;
#[cfg(feature = "completion")]
mod profile;
#[cfg(feature = "completion")]
mod run;
#[cfg(feature = "completion")]
mod scripts;
#[cfg(feature = "completion")]
mod shells;
#[cfg(feature = "completion")]
mod startup;
#[cfg(feature = "completion")]
mod uninstall;
#[cfg(feature = "completion")]
mod update;
#[cfg(feature = "completion")]
mod values;

#[cfg(feature = "completion")]
pub use completer::{CompleterContext, CompletionValue};
#[cfg(feature = "completion")]
pub use plugin::{Completion, RefreshContext, completion, refresh_completion};

/// The plugin's parts for the crate's integration tests, which cannot reach a private module, and
/// the seam `loomcli-testing`'s `completer_context` builds on. Hidden, and not part of the plugin's
/// own contract: authors reach these parts through `loomcli-testing`.
#[cfg(feature = "completion")]
#[doc(hidden)]
pub mod test_support {
    pub use super::answer::answer;
    pub use super::completer::completer_context;
    pub use super::scripts::{
        bash_script, fish_script, nu_script, powershell_script, zsh_installed_script, zsh_script,
    };
    pub use super::shells::{Shell, startup_line};
    pub use super::startup::{denies_write, owned_by_another};
    pub use crate::shell_quoting::{
        fish_quoted, identifier, nu_quoted, posix_quoted, powershell_quoted,
    };
}

/// Why PowerShell could not answer with its profile, as the failure sentence states it.
#[cfg(feature = "completion")]
#[derive(Clone)]
#[non_exhaustive]
pub enum ProfileFault {
    /// The shell could not start.
    NotStarted,
    /// The shell exited with a failure code.
    Exited(i32),
    /// The shell reported an invalid profile path.
    Reported(String),
}
