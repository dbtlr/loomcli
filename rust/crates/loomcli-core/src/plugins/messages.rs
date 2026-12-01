//! The sentences of core's plugin machinery.

use crate::failures::wording::{quoted, routed_subject};

use super::wording::plugin_sentence;

#[loomcli_core::messages(module = "plugins")]
mod sentences {
    pub(super) fn media_type_on_result(plugin: &str, media_type: &str, path: &[String]) -> String {
        format!(
            "{} assigned media type {} on {}, which declares a result.",
            plugin_sentence(plugin),
            quoted(media_type),
            routed_subject(path)
        )
    }

    /// The sentence the log event of a provider's close that fails without failing the run carries.
    pub(super) const PROVIDER_CLOSE_FAILED: &str = "A provider's close failed.";

    pub(super) fn phrasebook_language(plugin: &str, key: &str, canonical: Option<&str>) -> String {
        let suggestion = canonical.map_or_else(String::new, |canonical| {
            format!(" Write {}.", quoted(canonical))
        });
        format!(
            "{} installs phrasebooks under {}, which is not a canonical language subtag.{suggestion}",
            plugin_sentence(plugin),
            quoted(key),
        )
    }

    pub(super) const PHRASEBOOK_LANGUAGE_CORRECTION: &str = "Key each list by a language subtag of two or three lowercase letters, such as \"de\" or \"fil\".";
}
