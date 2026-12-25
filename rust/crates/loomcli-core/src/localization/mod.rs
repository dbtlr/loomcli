//! Phrases and the phrasebooks that render them in the operator's language.
//!
//! A crate declares its sentences once. A translator implements the generated module trait and
//! overrides the methods it supplies. Each sentence gets its own fallback to English.
//!
//! ```
//! # use loomcli_core::{Phrase, Phrasebook, escape_control_characters, message_registry};
//! mod notes {
//!     use super::escape_control_characters;
//!
//!     #[loomcli_core::messages(module = "notes")]
//!     mod sentences {
//!         pub(crate) const CHECK_LATER: &str = "Check again later.";
//!
//!         pub(crate) fn saved(note: &str) -> String {
//!             format!("Saved \"{}\".", escape_control_characters(note))
//!         }
//!     }
//! }
//!
//! message_registry!("notes", { notes => crate::notes });
//!
//! struct German;
//! impl phrasebooks::Notes for German {
//!     fn saved(&self, note: &str) -> Option<String> {
//!         Some(format!("„{}“ gespeichert.", escape_control_characters(note)))
//!     }
//! }
//!
//! const HINT: Phrase = notes::CHECK_LATER;
//! fn main() {
//!     let book = Phrasebook::new().module(phrasebooks::notes(German));
//!     let _plugin = loomcli_core::Plugin::new("languages").phrasebooks("de", book);
//!     assert_eq!(HINT.text(), "Check again later.");
//!     assert_eq!(notes::saved("groceries").text(), "Saved \"groceries\".");
//! }
//! ```
//!
//! A phrasebook accepts only modules from its package.
//!
//! ```compile_fail,E0308
//! use loomcli_core::{Phrasebook, message_registry};
//! mod notes {
//!     #[loomcli_core::messages(module = "notes")]
//!     mod sentences {
//!         pub(crate) const SAVED: &str = "Saved the note.";
//!     }
//! }
//! message_registry!("notes", { notes => notes });
//! struct German;
//! impl phrasebooks::Notes for German {}
//! fn main() {
//!     let book: Phrasebook<loomcli_core::Messages> = Phrasebook::new();
//!     let _wrong = book.module(phrasebooks::notes(German));
//! }
//! ```
//!
//! The attribute checks a message export's shape.
//!
//! ```compile_fail
//! mod notes {
//!     #[loomcli_core::messages(module = "notes")]
//!     mod sentences {
//!         pub(crate) fn saved() -> Option<String> { None }
//!     }
//! }
//! loomcli_core::message_registry!("notes", { notes => notes });
//! fn main() {}
//! ```

mod data;
mod phrase;
mod phrasebook;
mod text;

pub use data::{PhrasedData, TextPhrases, localized_text};
pub use phrase::Phrase;
pub use phrasebook::{Phrasebook, PhrasebookModule};
pub use text::MessageText;

pub use phrase::{Sentence, SentenceRenderer};
pub use phrasebook::ErasedModule;
pub use phrasebook::InstalledPhrasebook;
pub(crate) use phrasebook::{Localizer, RegisteredPhrasebooks};
pub(crate) use text::join;
