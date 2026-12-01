//! The sentences of the dotenv plugin.

use loomcli_core::escape_control_characters;

#[loomcli_core::messages(module = "dotenv")]
mod sentences {
    pub(super) fn file_unreadable(file: &str) -> String {
        format!(
            "Skipped {}: the file could not be read. Make it readable, or remove it.",
            escape_control_characters(file)
        )
    }

    pub(super) fn line_malformed(name: &str, line: usize, file: &str) -> String {
        format!(
            "Skipped {} on line {line} of {}: the line is not a valid assignment. Correct the line, or remove it.",
            escape_control_characters(name),
            escape_control_characters(file)
        )
    }

    pub(super) const IMPORTED_ONE: &str = "Imported {count} variable from {file}.";

    pub(super) const IMPORTED_MANY: &str = "Imported {count} variables from {file}.";

    pub(super) const SKIPPED_EXCEPT: &str = "Skipped {name} from {file}: on the except list.";

    pub(super) const SKIPPED_NOT_ONLY: &str = "Skipped {name} from {file}: not on the only list.";

    pub(super) const SKIPPED_SET: &str = "Skipped {name} from {file}: already set.";

    pub(super) const SKIPPED_SPECIFIC: &str =
        "Skipped {name} from {file}: already set from {specific}.";
}
