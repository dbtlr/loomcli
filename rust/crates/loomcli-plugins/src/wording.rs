//! Shared formatting for installation messages.

use std::path::Path;

use loomcli_core::{escape, escape_control_characters, nowrap};

/// A value escaped for display and kept whole when a message wraps.
pub(crate) fn nowrap_value(value: &str) -> String {
    nowrap(&escape(&escape_control_characters(value)))
}

pub(crate) fn shown_path(path: &Path) -> String {
    nowrap_value(&path.to_string_lossy())
}
