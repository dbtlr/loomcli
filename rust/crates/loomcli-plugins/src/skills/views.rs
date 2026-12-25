//! The skills plugin's declared row view.
//!
//! `skills status` sends each [`SkillStatus`] through the declared row view [`skill_status`],
//! `@loomcli/plugins/skills/status`. An application replaces its text while `skills()` stays
//! installed with `override_view(skill_status(), RowView::new(…))`; the replacement owns its own
//! escaping, layout, and final newline. The `json` view is unchanged. A row's notes are English, so
//! a replacement prints each through [`localized_text`](loomcli_core::localized_text).
//!
//! ```
//! use loomcli_core::{
//!     Application, RowView, ViewContext, escape_control_characters, localized_text,
//!     override_view,
//! };
//! use loomcli_plugins::skills::views::{SkillStatus, skill_status};
//! use loomcli_plugins::skills::{Skill, SkillFile, skills};
//!
//! let notes = Skill::new("notes", [SkillFile::embedded("SKILL.md", b"# Notes\n")]);
//! let application = Application::new("notes")
//!     .plugins((skills(vec![notes]),))
//!     .overrides([override_view(
//!         skill_status(),
//!         RowView::new(|row: &SkillStatus, _: usize, context: &ViewContext| {
//!             let shown = |text: &str| context.style.escape(&escape_control_characters(text));
//!             let note = |note: &String| format!("{}\n", shown(&localized_text(row, note, context)));
//!             format!("{}: {}\n", shown(&row.skill), row.state.as_str())
//!                 + &row.notes.iter().map(note).collect::<String>()
//!         }),
//!     )]);
//! # let _ = application;
//! ```

use loomcli_core::{DeclaredRowView, RowView, view};

use super::status::text;
use crate::PACKAGE_NAME;

pub use super::status::{SkillScope, SkillState, SkillStatus};
pub use super::targets::SkillTarget;

/// The row view of `skills status`, `@loomcli/plugins/skills/status`: `<skill> for <target>:
/// <state>`, then the rows `folder`, `changed`, and `note`.
pub fn skill_status() -> DeclaredRowView<SkillStatus> {
    view(&format!("{PACKAGE_NAME}/skills/status"), RowView::new(text))
}
