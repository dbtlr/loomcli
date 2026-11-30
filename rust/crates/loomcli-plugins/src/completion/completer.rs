//! The values and context of a named completer.

use std::sync::Arc;

use loomcli_core::{BoxFuture, Error, Host, RunSignal, TypedInputs};

/// One word to insert, with optional display text.
///
/// Both the word and its description take text.
///
/// ```compile_fail
/// use loomcli_plugins::completion::CompletionValue;
///
/// CompletionValue::new("task-1").description(3);
/// ```
#[derive(Clone, Debug, PartialEq, Eq)]
#[must_use]
pub struct CompletionValue {
    pub(super) value: String,
    pub(super) description: Option<String>,
}

impl CompletionValue {
    /// Offers a word without a description.
    pub fn new(value: impl Into<String>) -> Self {
        Self {
            value: value.into(),
            description: None,
        }
    }

    /// Sets the display text beside the offered word.
    pub fn description(mut self, description: impl Into<String>) -> Self {
        self.description = Some(description.into());
        self
    }
}

impl From<String> for CompletionValue {
    fn from(value: String) -> Self {
        Self::new(value)
    }
}

impl From<&str> for CompletionValue {
    fn from(value: &str) -> Self {
        Self::new(value)
    }
}

/// The raw words and run facts a completer reads at Tab time.
///
/// ```compile_fail
/// use loomcli_plugins::completion::CompleterContext;
///
/// fn read_line(context: CompleterContext) -> String {
///     context.line
/// }
/// ```
#[derive(Clone)]
#[non_exhaustive]
pub struct CompleterContext {
    /// The prefix of the value being completed, with any attached option spelling removed.
    pub word: String,
    /// The words earlier tokens gave each input, as reported by `loomcli_core::locate`.
    pub typed: TypedInputs,
    /// The host captured for this run.
    pub host: Arc<Host>,
    /// The signal that cancels this run and ends the answer's wait for the completer.
    pub signal: RunSignal,
}

/// Constructs the completion context for the testing crate.
#[doc(hidden)]
#[must_use]
pub fn completer_context(
    word: String,
    typed: TypedInputs,
    host: Arc<Host>,
    signal: RunSignal,
) -> CompleterContext {
    CompleterContext {
        word,
        typed,
        host,
        signal,
    }
}

pub(super) type Completer = Box<
    dyn Fn(CompleterContext) -> BoxFuture<'static, Result<Vec<CompletionValue>, Error>>
        + Send
        + Sync,
>;
