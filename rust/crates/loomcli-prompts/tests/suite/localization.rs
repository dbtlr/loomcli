//! The questions' text in the run's language, in Loom's views and in views that replace them.

use std::future::Future;

use crate::support::{App, entry, run};
use loomcli_core::{
    Application, Context, Error, Opt, Phrasebook, Plugin, RenderingPolicy, Switch, View,
    ViewContext, ViewOverride, localized_text, override_view,
};
use loomcli_prompts::views::{
    AnsweredLine, QuestionFrame, QuestionKind, QuestionLine, answered_line, question_frame,
    question_line,
};
use loomcli_prompts::{Choice, ConfirmSettings, MultiselectSettings, confirm, multiselect};
use loomcli_testing::{MockFields, MockTerminal, mock_process};

struct German;

impl loomcli_prompts::phrasebooks::Common for German {
    fn yes_answer(&self) -> Option<String> {
        Some("ja".to_owned())
    }
    fn yes_or_no(&self) -> Option<String> {
        Some("Tippe y oder n.".to_owned())
    }
    fn none(&self) -> Option<String> {
        Some("keine".to_owned())
    }
    fn unselectable(&self, _: &[String]) -> Option<String> {
        Some("Nicht in der Liste.".to_owned())
    }
    fn over_limit(&self, _: &[String], max: usize) -> Option<String> {
        Some(format!("Höchstens {max}."))
    }
    fn issue_sentences(&self, first: &str, second: &str) -> Option<String> {
        Some(format!("{first} Außerdem: {second}"))
    }
}

/// Replacements that print the text each piece of a question holds.
fn replaced() -> Vec<ViewOverride> {
    vec![
        override_view(
            question_frame(),
            View::new(|data: &QuestionFrame, _: &ViewContext| {
                let issue = match data {
                    QuestionFrame::Typed(frame) => &frame.issue,
                    QuestionFrame::List(frame) => &frame.issue,
                    _ => &None,
                };
                format!("frame <{}>", issue.as_deref().unwrap_or("no issue"))
            }),
        ),
        override_view(
            question_line(),
            View::new(|data: &QuestionLine, _: &ViewContext| match data {
                QuestionLine::Issue(issue) => format!("issue <{issue}>\n"),
                QuestionLine::Refine(hint) => {
                    format!("refine <{}> ", hint.as_deref().unwrap_or("no hint"))
                }
                _ => String::new(),
            }),
        ),
        override_view(
            answered_line(),
            View::new(|data: &AnsweredLine, context: &ViewContext| {
                let answer = data.answer.as_deref().unwrap_or_default();
                format!(
                    "answered <{answer}> <{}>\n",
                    localized_text(data, answer, context)
                )
            }),
        ),
    ]
}

/// Runs an action's questions in German with the views given, and answers what stderr holds.
async fn asked<F, Fut>(views: Vec<ViewOverride>, fields: MockFields, keys: &str, ask: F) -> String
where
    F: Fn(Context) -> Fut + Send + Sync + 'static,
    Fut: Future<Output = Result<(), Error>> + Send + 'static,
{
    let book = Phrasebook::new().module(loomcli_prompts::phrasebooks::common(German));
    let app: App = Application::new("setup")
        .rendering(
            RenderingPolicy::new()
                .color(Switch::Never)
                .modifiers(Switch::Never),
        )
        .plugins((Plugin::new("german").phrasebooks("de", book),))
        .overrides(views)
        .option("feature", Opt::string().multiple())
        .action(ask);
    let mock = mock_process(
        fields
            .env("LANG", "de")
            .terminal(MockTerminal::new(80, 24).keys(vec![entry(keys)])),
    );
    assert_eq!(run(app, &mock).await, 0, "{}", mock.stderr_text());
    mock.stderr_text()
}

#[tokio::test]
async fn a_view_that_replaces_the_frame_and_the_answered_line_prints_both_in_german() {
    let shown = asked(
        replaced(),
        MockFields::new(),
        "?\r\u{7f}y\r",
        |context: Context| async move {
            confirm(&context, ConfirmSettings::new("Continue?")).await?;
            Ok(())
        },
    )
    .await;
    assert!(shown.contains("frame <Tippe y oder n.>"), "{shown}");
    assert!(shown.contains("answered <yes> <ja>"), "{shown}");
}

#[tokio::test]
async fn a_view_that_replaces_the_line_pieces_prints_a_rejection_and_a_hint_in_german() {
    let shown = asked(
        replaced(),
        MockFields::new().env("ACCESSIBLE", "1"),
        "?\ry\rloc\r\r",
        |context: Context| async move {
            confirm(&context, ConfirmSettings::new("Continue?")).await?;
            let choices = vec![Choice::text("Local")];
            multiselect(
                &context,
                MultiselectSettings::new("Backends", choices).search(),
            )
            .await?;
            Ok(())
        },
    )
    .await;
    assert!(shown.contains("issue <Tippe y oder n.>"), "{shown}");
    assert!(shown.contains("refine <keine>"), "{shown}");
}

#[tokio::test]
async fn the_default_answered_line_prints_a_confirm_answer_in_german_and_an_applications_own_as_written()
 {
    let shown = asked(
        Vec::new(),
        MockFields::new(),
        "y\r",
        |context: Context| async move {
            confirm(&context, ConfirmSettings::new("Continue?")).await?;
            let own =
                AnsweredLine::new("Sure?", Some("yes".to_owned())).kind(QuestionKind::Confirm);
            context.out.draw(&own, &answered_line()).await?;
            Ok(())
        },
    )
    .await;
    assert!(shown.contains("? Continue? · ja\n"), "{shown}");
    assert!(shown.contains("? Sure? · yes\n"), "{shown}");
}

#[tokio::test]
async fn an_issue_of_two_sentences_joins_them_as_the_phrasebook_does() {
    for (plain, piece) in [("", "frame"), ("1", "issue")] {
        let words = ["Unknown", "A", "B"]
            .into_iter()
            .flat_map(|value| ["--feature", value]);
        let shown = asked(
            replaced(),
            MockFields::new().argv(words).env("ACCESSIBLE", plain),
            "\r",
            |context: Context| async move {
                let choices = vec![Choice::text("A"), Choice::text("B")];
                let settings = MultiselectSettings::new("Features", choices)
                    .max(1)
                    .option("feature");
                multiselect(&context, settings).await?;
                Ok(())
            },
        )
        .await;
        let expected = format!("{piece} <Nicht in der Liste. Außerdem: Höchstens 1.>");
        assert!(shown.contains(&expected), "{shown}");
    }
}
