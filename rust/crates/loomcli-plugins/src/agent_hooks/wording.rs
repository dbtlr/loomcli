//! The wording the agent hooks plugin's sentences share.

use loomcli_core::escape_control_characters;

use crate::wording::shown;

/// An entry's name in marked text: `SessionStart (startup)`, or the event alone.
pub(super) fn entry_name(event: &str, matcher: Option<&str>) -> String {
    match matcher {
        None => shown(event),
        Some(matcher) => format!("{} ({})", shown(event), shown(matcher)),
    }
}

/// An entry's name after its article: `a SessionEnd`, `an Interrupt`.
pub(super) fn an_entry(event: &str, matcher: Option<&str>) -> String {
    let entry = entry_name(event, matcher);
    if event == "Interrupt" {
        format!("an {}", entry)
    } else {
        format!("a {}", entry)
    }
}

/// A child's own words in marked text, such as `notes hooks install`.
pub(super) fn child_words(name: &str, child: &str) -> String {
    format!("{} hooks {}", shown(name), shown(child))
}

/// A child's own words in the plain text of a note.
pub(super) fn plain_child_words(name: &str, child: &str) -> String {
    format!(
        "{} hooks {}",
        escape_control_characters(name),
        escape_control_characters(child)
    )
}

/// What a child cannot do with a file it cannot use.
pub(super) fn purpose_of(child: &str) -> &'static str {
    if child == "status" {
        "report on its agent hooks"
    } else {
        "change its agent hooks"
    }
}
