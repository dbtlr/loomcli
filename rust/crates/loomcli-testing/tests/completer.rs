//! Exercises a named completer directly with the context a unit test can build.

#![cfg(feature = "completion")]

use loomcli_core::{Error, TypedInputs};
use loomcli_plugins::completion::{CompleterContext, CompletionValue};
use loomcli_testing::{CompleterValues, MockFields, completer_context, mock_process};

async fn tasks(context: CompleterContext) -> Result<Vec<CompletionValue>, Error> {
    let project = context
        .typed
        .options
        .get("project")
        .and_then(|words| words.first());
    let suffix = context
        .host
        .env
        .get("TASK_SUFFIX")
        .map_or("1", String::as_str);
    Ok(project
        .into_iter()
        .map(|project| format!("{project}-{suffix}"))
        .filter(|value| value.starts_with(&context.word))
        .map(|value| CompletionValue::new(value).description("Fix the build."))
        .collect())
}

#[tokio::test]
async fn passes_the_word_typed_inputs_and_mock_host_to_the_completer() {
    let mut typed = TypedInputs::default();
    typed.options.insert("project".into(), vec!["cli".into()]);
    let context = completer_context(
        CompleterValues::new()
            .word("cli-")
            .typed(typed)
            .process(mock_process(MockFields::new().env("TASK_SUFFIX", "3"))),
    );
    assert!(!context.signal.is_cancelled());
    assert_eq!(
        tasks(context)
            .await
            .unwrap_or_else(|error| panic!("{error:?}")),
        [CompletionValue::new("cli-3").description("Fix the build.")],
    );

    let empty = completer_context(CompleterValues::new());
    assert!(empty.word.is_empty());
    assert!(empty.typed.options.is_empty());
    assert!(empty.typed.arguments.is_empty());
    assert!(empty.host.env.is_empty());
}
