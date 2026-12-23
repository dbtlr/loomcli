//! The one escape the crate repeats an operator's value through in marked text.

use loomcli_core::{escape, escape_control_characters};

/// A value as marked text shows it: control characters and Loom's style delimiters escaped, so it
/// prints as it is. An issue line repeats its values through `escape_control_characters` alone,
/// because the view that draws the line passes the whole of it through here.
pub(crate) fn literal(text: &str) -> String {
    escape(&escape_control_characters(text))
}
