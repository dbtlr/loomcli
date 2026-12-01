//! Wording shared by sentences and Developer Diagnostics about plugins.

use crate::failures::wording::quoted;

/// How a sentence opens when it names one plugin.
pub(crate) fn plugin_sentence(identity: &str) -> String {
    format!("Plugin {}", quoted(identity))
}
