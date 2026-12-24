//! Installs phrasebooks so core renders sentences in the operator's language.

use loomcli_core::{__private::InstalledPhrasebook, AnyPlugin, IntoList, Plugin};

/// A localization plugin being configured, with its phrasebooks in installation order.
#[must_use]
pub struct Localization(Plugin);

/// Starts a localization plugin. Each [language](Localization::language) supplies its own
/// phrasebooks. A run uses its locale's canonical language and falls back to English per sentence.
pub fn localization() -> Localization {
    Localization(Plugin::new("@loomcli/plugins/localization"))
}

impl Localization {
    /// Appends phrasebooks for this canonical language.
    ///
    /// `books` is one [`Phrasebook`](loomcli_core::localization::Phrasebook), an array or `Vec` of
    /// one package's phrasebooks, or a tuple, which may mix packages. The element type in the
    /// signature is internal: each phrasebook converts to it, so an author never names it.
    ///
    /// # Panics
    ///
    /// An invalid language key raises the `@loomcli/core/phrasebook-language` declaration fault.
    #[track_caller]
    pub fn language(self, language: &str, books: impl IntoList<InstalledPhrasebook>) -> Self {
        Self(self.0.phrasebooks(language, books))
    }
}

impl From<Localization> for Plugin {
    fn from(localization: Localization) -> Self {
        localization.0
    }
}

impl From<Localization> for AnyPlugin {
    fn from(localization: Localization) -> Self {
        localization.0.into()
    }
}
