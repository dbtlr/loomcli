//! The configuration source label, a fact shared by people and machines.

use loomcli_core::escape_control_characters;

pub(super) fn source_label(path: &str, file: &str) -> String {
    format!(
        "{} in {}",
        escape_control_characters(path),
        escape_control_characters(file)
    )
}
