//! The sentences of the suggestions plugin.

use loomcli_core::escape_control_characters;

#[loomcli_core::messages(module = "suggestions")]
mod sentences {
    pub(super) fn unknown_with_suggestion(kind: &str, typed: &str, name: &str) -> String {
        format!(
            "Unknown {} \"{}\". {}",
            escape_control_characters(kind),
            escape_control_characters(typed),
            value_suggestion(name),
        )
    }

    pub(super) fn unknown_with_suggestions(kind: &str, typed: &str, names: &[String]) -> String {
        format!(
            "Unknown {} \"{}\". {}",
            escape_control_characters(kind),
            escape_control_characters(typed),
            value_suggestions(names),
        )
    }

    pub(super) fn value_suggestion(name: &str) -> String {
        format!("Did you mean \"{}\"?", escape_control_characters(name))
    }

    pub(super) fn value_suggestions(names: &[String]) -> String {
        let shown: Vec<_> = names
            .iter()
            .map(|name| escape_control_characters(name))
            .collect();
        format!(
            "Did you mean one of these: {}?",
            escape_control_characters(&shown.join(", "))
        )
    }
}
