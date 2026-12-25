//! The agent hooks plugin: adds the application's own commands to the hooks Claude Code and Codex
//! run at events of their own, such as the start of a session, reports whether they are there, and
//! removes them.
//!
//! [`agent_hooks()`] contributes the `hooks` Command group with three children. `hooks install`
//! adds one entry for each event and matcher to each agent's user-level file, `settings.json` for
//! Claude Code and `hooks.json` for Codex, and records it in the installation record. `hooks
//! status` reports how each entry stands, and `hooks uninstall` removes only the entries the record
//! lists. The files are the operator's, so an install keeps every other byte of them and leaves an
//! entry the operator changed.
//!
//! Each child has the views `text`, its default, and `json`. The rows are
//! [`AgentHookChange`] for `install` and `uninstall`, and [`AgentHookStatus`] for `status`. The
//! children work on Linux and macOS.
//!
//! A hook runs the application with the words it is given, so the example's agent runs
//! `notes guide --hook` when a session starts.
//!
//! ```
//! use loomcli_core::{Application, Command, Context};
//! use loomcli_plugins::agent_hooks::{AgentHook, AgentHookFilteredEvent, agent_hooks};
//!
//! #[derive(loomcli_core::Inputs)]
//! struct Guide {
//!     /// Print the short form a session starts with.
//!     #[option]
//!     hook: bool,
//! }
//!
//! // What guide prints at the start of a session, the agent adds to the session's context.
//! let guide = Command::new("guide")
//!     .description("Print how to use notes.")
//!     .inputs::<Guide>()
//!     .action(|context: Context<Guide>| async move {
//!         let text = if context.inputs.hook {
//!             "Run notes list first."
//!         } else {
//!             "Run notes list, then notes show <id>."
//!         };
//!         context.out.print(text).await
//!     });
//!
//! let application = Application::new("notes")
//!     .description("Keep notes.")
//!     .plugins([agent_hooks([AgentHook::matching(
//!         AgentHookFilteredEvent::SessionStart,
//!         "startup",
//!         ["guide", "--hook"],
//!     )])])
//!     .command(guide);
//! # let _ = application;
//! ```

mod agents;
mod change;
mod commands;
mod entry;
mod file;
mod hook;
mod install;
pub(crate) mod messages;
mod status;
mod survey;
mod types;
mod uninstall;
pub mod views;
mod wording;

use loomcli_core::Plugin;

pub use hook::AgentHook;
pub use types::{
    AgentHookAgent, AgentHookChange, AgentHookChangeKind, AgentHookEvent, AgentHookFilteredEvent,
    AgentHookState, AgentHookStatus,
};

/// The three children of `hooks`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Child {
    Install,
    Status,
    Uninstall,
}

impl Child {
    /// The child's name, as a sentence repeats it.
    fn word(self) -> &'static str {
        match self {
            Child::Install => "install",
            Child::Status => "status",
            Child::Uninstall => "uninstall",
        }
    }
}

/// The agent hooks plugin, which adds these hooks to each agent in the order given. Hooks that share
/// an event and a matcher become one entry of the agent's file, and a hook listed twice counts once.
/// Install the plugin once.
pub fn agent_hooks(hooks: impl IntoIterator<Item = AgentHook>) -> Plugin {
    commands::plugin(hooks.into_iter().collect())
}
