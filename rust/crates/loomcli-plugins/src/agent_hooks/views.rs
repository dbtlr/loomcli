//! The agent hooks plugin's declared row view.
//!
//! `hooks status` sends each [`AgentHookStatus`] through the declared row view
//! [`agent_hook_status`], `@loomcli/plugins/agent-hooks/status`. An application replaces its text
//! while `agent_hooks()` stays installed with `override_view(agent_hook_status(), RowView::new(…))`;
//! the replacement owns its own escaping, layout, and final newline. The `json` view is unchanged.
//! A row's notes are English, so a replacement prints each through
//! [`localized_text`](loomcli_core::localized_text).
//!
//! ```
//! use loomcli_core::{
//!     Application, Command, Context, RowView, ViewContext, escape_control_characters,
//!     localized_text, override_view,
//! };
//! use loomcli_plugins::agent_hooks::views::{AgentHookStatus, agent_hook_status};
//! use loomcli_plugins::agent_hooks::{AgentHook, AgentHookEvent, agent_hooks};
//!
//! let guide = Command::new("guide").action(|context: Context| async move {
//!     context.out.print("Run notes list first.").await
//! });
//! let application = Application::new("notes")
//!     .plugins((agent_hooks([AgentHook::new(
//!         AgentHookEvent::SessionStart,
//!         ["guide"],
//!     )]),))
//!     .overrides([override_view(
//!         agent_hook_status(),
//!         RowView::new(|row: &AgentHookStatus, _: usize, context: &ViewContext| {
//!             let note = |note: &String| {
//!                 let said = localized_text(row, note, context);
//!                 format!("{}\n", context.style.escape(&escape_control_characters(&said)))
//!             };
//!             format!("{}: {}\n", row.event.as_str(), row.state.as_str())
//!                 + &row.notes.iter().map(note).collect::<String>()
//!         }),
//!     )])
//!     .command(guide);
//! # let _ = application;
//! ```

use loomcli_core::{DeclaredRowView, RowView, view};

use super::status::text;
use crate::PACKAGE_NAME;

pub use super::types::AgentHookStatus;

/// The row view of `hooks status`, `@loomcli/plugins/agent-hooks/status`: `<entry> for <agent>:
/// <state>`, then the rows `file`, `command`, and `note`.
pub fn agent_hook_status() -> DeclaredRowView<AgentHookStatus> {
    view(
        &format!("{PACKAGE_NAME}/agent-hooks/status"),
        RowView::new(text),
    )
}
