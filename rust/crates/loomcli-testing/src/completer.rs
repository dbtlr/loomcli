use std::sync::Arc;

use loomcli_core::__private::unit::{UnitLog, UnitRun};
use loomcli_core::{ProcessHandle, TypedInputs};
use loomcli_plugins::completion::{CompleterContext, test_support};

use crate::contexts::process_or_mock;

/// Supplies the word, typed inputs, and process handle for a named completer's context.
#[derive(Default)]
#[must_use]
pub struct CompleterValues {
    word: String,
    typed: TypedInputs,
    process: Option<Arc<dyn ProcessHandle>>,
}

impl CompleterValues {
    /// Uses an empty word, empty typed inputs, and a fresh mock process.
    pub fn new() -> Self {
        Self::default()
    }

    /// Sets the prefix without the attached option's spelling.
    pub fn word(mut self, word: impl Into<String>) -> Self {
        self.word = word.into();
        self
    }

    /// Sets the raw words the earlier tokens gave each input.
    pub fn typed(mut self, typed: TypedInputs) -> Self {
        self.typed = typed;
        self
    }

    /// Supplies the process handle that provides the host facts.
    pub fn process(mut self, process: Arc<dyn ProcessHandle>) -> Self {
        self.process = Some(process);
        self
    }
}

/// Builds the context a test passes directly to a named completer.
#[must_use]
pub fn completer_context(values: CompleterValues) -> CompleterContext {
    let run = UnitRun::new(
        process_or_mock(values.process),
        UnitLog {
            application: "app".to_owned(),
            path: Vec::new(),
            hooks: Vec::new(),
        },
    );
    test_support::completer_context(values.word, values.typed, run.host(), run.signal())
}
