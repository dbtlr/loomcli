use std::panic::{RefUnwindSafe, UnwindSafe};

use super::Phrase;
use crate::ViewContext;

/// The phrases behind the English text a view's data holds.
///
/// A data type keeps one in a private field marked `#[serde(skip)]`, so its public fields and its
/// JSON hold the English text alone, and lends it through [`PhrasedData`]. Collect it from the
/// phrases whose text the public fields hold. It compares equal to any other, so equality derived
/// on the data compares the public fields.
#[derive(Clone, Debug, Default)]
#[must_use]
pub struct TextPhrases(Vec<Phrase>);

impl FromIterator<Phrase> for TextPhrases {
    fn from_iter<I: IntoIterator<Item = Phrase>>(phrases: I) -> Self {
        Self(phrases.into_iter().collect())
    }
}

impl PartialEq for TextPhrases {
    fn eq(&self, _: &Self) -> bool {
        true
    }
}

impl Eq for TextPhrases {}

// A phrase is never seen half-changed after a panic: its values are fixed when it is made, and its
// English text is written once. So public data that keeps phrases crosses `catch_unwind` as it
// would without them.
impl UnwindSafe for TextPhrases {}
impl RefUnwindSafe for TextPhrases {}

/// A view's data that keeps the phrases behind its English text, which [`localized_text`] reads.
pub trait PhrasedData {
    /// The phrases behind the data's text.
    fn text_phrases(&self) -> &TextPhrases;
}

/// One text of a view's data in the run's language, which a view that replaces one of Loom's
/// prints in place of the text.
///
/// It answers the first of the data's phrases whose English text equals `text`, and `text` itself
/// when none does. The answer is not escaped: escape it as you would the text.
///
/// ```
/// use loomcli_core::{
///     Phrase, PhrasedData, TextPhrases, View, ViewContext, escape_control_characters,
///     localized_text,
/// };
/// use serde::Serialize;
///
/// #[derive(Clone, Serialize)]
/// pub struct SyncStatus {
///     pub notes: Vec<String>,
///     #[serde(skip)]
///     phrases: TextPhrases,
/// }
///
/// impl SyncStatus {
///     fn new(notes: Vec<Phrase>) -> Self {
///         Self {
///             notes: notes.iter().map(|note| note.text().to_owned()).collect(),
///             phrases: notes.into_iter().collect(),
///         }
///     }
/// }
///
/// impl PhrasedData for SyncStatus {
///     fn text_phrases(&self) -> &TextPhrases {
///         &self.phrases
///     }
/// }
///
/// let _page = View::new(|status: &SyncStatus, context: &ViewContext| {
///     let note = |note: &String| {
///         let said = localized_text(status, note, context);
///         format!("{}\n", context.style.escape(&escape_control_characters(&said)))
///     };
///     status.notes.iter().map(note).collect::<String>()
/// });
/// # let _ = SyncStatus::new(Vec::new());
/// ```
#[must_use]
pub fn localized_text(
    data: &(impl PhrasedData + ?Sized),
    text: &str,
    context: &ViewContext,
) -> String {
    data.text_phrases()
        .0
        .iter()
        .find(|phrase| phrase.text() == text)
        .map_or_else(|| text.to_owned(), |phrase| context.localize(phrase))
}
