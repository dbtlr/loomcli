//! A view's data through a run: `localized_text` answers its English text in the run's language.

use loomcli_core::{
    Application, Context, Phrase, Phrasebook, PhrasedData, Plugin, RunOptions, TextPhrases, View,
    ViewContext, localized_text, override_view, view,
};
use loomcli_testing::{MockFields, ViewValues, mock_process, view_context};
use serde::Serialize;

pub(crate) mod messages {
    #[loomcli_core::messages(module = "notes")]
    mod sentences {
        pub(crate) const CHECK_LATER: &str = "Check again later.";
        pub(crate) const EMPTY_TITLE: &str = "The title is empty.";
        pub(crate) fn saved(note: &str) -> String {
            format!("Saved {note}.")
        }
    }
}

struct German;

impl crate::phrasebooks::Notes for German {
    fn check_later(&self) -> Option<String> {
        Some("Später erneut prüfen.".to_owned())
    }
}

/// The data of a view: its notes in English, with the phrases behind them.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
struct Page {
    title: String,
    notes: Vec<String>,
    #[serde(skip)]
    phrases: TextPhrases,
}

impl PhrasedData for Page {
    fn text_phrases(&self) -> &TextPhrases {
        &self.phrases
    }
}

fn page(notes: &[Phrase]) -> Page {
    Page {
        title: "list".to_owned(),
        notes: notes.iter().map(|note| note.text().to_owned()).collect(),
        phrases: notes.iter().cloned().collect(),
    }
}

/// A view context that marks what it localizes.
fn marking() -> ViewContext {
    view_context(ViewValues::new().localize(|phrase| format!("<{}>", phrase.text())))
}

fn localized(page: &Page) -> Vec<String> {
    let context = marking();
    page.notes
        .iter()
        .map(|note| localized_text(page, note, &context))
        .collect()
}

#[test]
fn the_data_serializes_and_compares_as_its_public_fields() {
    let phrased = page(&[messages::CHECK_LATER]);
    assert_eq!(
        serde_json::to_string(&phrased).unwrap(),
        r#"{"title":"list","notes":["Check again later."]}"#
    );
    let plain = Page {
        phrases: TextPhrases::default(),
        ..phrased.clone()
    };
    assert_eq!(phrased, plain);
}

#[test]
fn localized_text_answers_a_phrase_by_its_text_and_other_text_as_it_is() {
    let phrased = page(&[messages::CHECK_LATER, messages::saved("list")]);
    assert_eq!(
        localized(&phrased),
        ["<Check again later.>", "<Saved list.>"]
    );
    assert_eq!(localized_text(&phrased, "list", &marking()), "list");
}

#[test]
fn a_clone_whose_list_was_edited_keeps_the_translations_of_the_text_that_stays() {
    let mut copy = page(&[messages::CHECK_LATER, messages::EMPTY_TITLE]);
    copy.notes.reverse();
    copy.notes.insert(0, "Mine.".to_owned());
    copy.notes[2].push('!');
    assert_eq!(
        localized(&copy.clone()),
        ["Mine.", "<The title is empty.>", "Check again later.!"]
    );
}

#[tokio::test]
async fn an_overriding_view_prints_its_datas_text_in_the_phrasebook() {
    let declared = || {
        view(
            "localization-test/page",
            View::new(|page: &Page, _: &ViewContext| page.notes.join(" ")),
        )
    };
    let book = Phrasebook::new().module(crate::phrasebooks::notes(German));
    let app = Application::new("notes")
        .plugins((Plugin::new("languages").phrasebooks("de", book),))
        .overrides([override_view(
            declared(),
            View::new(|page: &Page, context: &ViewContext| {
                let notes: Vec<String> = page
                    .notes
                    .iter()
                    .map(|note| localized_text(page, note, context))
                    .collect();
                format!("{}\n", notes.join("|"))
            }),
        )])
        .action(move |context: Context| async move {
            let data = page(&[messages::CHECK_LATER, messages::EMPTY_TITLE]);
            context.out.render(&data, &declared()).await
        });
    let process = mock_process(MockFields::new().env("LANG", "de_DE.UTF-8"));
    let code = app.run(RunOptions::new().process(process.clone())).await;
    assert_eq!(code.get(), 0, "{}", process.stderr_text());
    assert_eq!(
        process.stdout_text(),
        "Später erneut prüfen.|The title is empty.\n"
    );
}
