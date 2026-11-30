//! The shell fixture from completion-dynamic-app.ts at v0.20.0.

use loomcli_core::{Application, Arg, Command, GroupApplication, Opt};
use loomcli_plugins::completion::extension::{
    COMPLETION_ARGUMENT, COMPLETION_INPUT, CompletionArgumentHint, CompletionInputHint,
};
use loomcli_plugins::completion::{CompletionValue, completion};

use crate::completion_support::nothing;

pub fn kit() -> GroupApplication {
    let task = Command::new("task")
        .description("Work on a task.")
        .option(
            "id",
            Opt::string()
                .short('i')
                .extend([COMPLETION_INPUT.value(CompletionInputHint::Values("task".into()))]),
        )
        .argument(
            "ref",
            Arg::string()
                .extend([COMPLETION_ARGUMENT.value(CompletionArgumentHint::Values("task".into()))]),
        )
        .action(nothing);
    let completion = completion().completer("task", |context| async move {
        tokio::task::yield_now().await;
        let offers = [
            ("task-1", Some("Fix the build.")),
            ("task-2", Some("Write the docs.")),
            ("zeta", None),
        ];
        Ok(offers
            .into_iter()
            .filter(move |(word, _)| word.starts_with(&context.word))
            .map(|(word, description)| {
                let value = CompletionValue::new(word);
                if let Some(description) = description {
                    value.description(description)
                } else {
                    value
                }
            }))
    });
    Application::new("kit").plugins((completion,)).command(task)
}
