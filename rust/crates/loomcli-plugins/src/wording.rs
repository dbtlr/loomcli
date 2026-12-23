//! Shared escaping and formatting for plugin messages.

#[cfg(feature = "installation")]
use std::path::Path;

use loomcli_core::{escape, escape_control_characters};

/// A value as a sentence in marked text repeats it: control characters and Loom's style delimiters
/// escaped, so it prints as it is. A `FatalError`'s sentence, a lane message, and a hint are marked
/// text. A sentence core or a view escapes whole afterwards calls `escape_control_characters`
/// instead.
pub(crate) fn shown(value: &str) -> String {
    escape(&escape_control_characters(value))
}

/// A value as [`shown`] repeats it, kept whole when a message wraps.
#[cfg(any(feature = "config", feature = "installation"))]
pub(crate) fn nowrap_value(value: &str) -> String {
    loomcli_core::nowrap(&shown(value))
}

#[cfg(feature = "installation")]
pub(crate) fn shown_path(path: &Path) -> String {
    nowrap_value(&path.to_string_lossy())
}
