//! Shared escaping and formatting for plugin messages.

#[cfg(feature = "installation")]
use std::path::Path;

use loomcli_core::{escape, escape_control_characters, nowrap};

/// Text with control characters escaped for display.
pub(crate) fn shown(text: &str) -> String {
    escape_control_characters(text)
}

/// A value escaped for display and kept whole when a message wraps.
pub(crate) fn nowrap_value(value: &str) -> String {
    nowrap(&escape(&shown(value)))
}

#[cfg(feature = "installation")]
pub(crate) fn shown_path(path: &Path) -> String {
    nowrap_value(&path.to_string_lossy())
}
