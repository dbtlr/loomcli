//! The configuration source label and the schema issue text that drop reports quote.

use loomcli_core::escape_control_characters;

pub(super) fn source_label(path: &str, file: &str) -> String {
    format!(
        "{} in {}",
        escape_control_characters(path),
        escape_control_characters(file)
    )
}

// These strings stand in for the reference schema library's plain issues. The TypeScript drop
// rule uses `issuePhrase(issue) ?? issue.message`, so Zod's issue text goes into both reports.
pub(super) fn drop_invalid_type(expected: &str, received: &str) -> String {
    format!(
        "Invalid input: expected {expected}, received {}",
        escape_control_characters(received)
    )
}

pub(super) fn drop_invalid_value(expected: &str) -> String {
    format!("Invalid value: expected {expected}")
}

pub(super) fn drop_invalid_length(expected: &str) -> String {
    format!("Invalid length: expected {expected}")
}

pub(super) fn drop_unknown_variant(expected: &[&str]) -> String {
    let variants: Vec<String> = expected.iter().map(|name| format!("\"{name}\"")).collect();
    format!("Invalid option: expected one of {}", variants.join("|"))
}

pub(super) fn drop_unknown_field(field: &str) -> String {
    format!("Unrecognized key: \"{field}\"")
}

pub(super) fn drop_missing_field(field: &str) -> String {
    format!("Missing key: \"{field}\"")
}

pub(super) fn drop_duplicate_field(field: &str) -> String {
    format!("Duplicate key: \"{field}\"")
}

// serde's map protocol asks for a value before its key only when a deserializer misuses it; the
// issue is relayed like the schema library's own, not said in the run's language.
pub(super) fn drop_value_before_key() -> String {
    "A value was read before its key.".to_owned()
}
