//! A test of the `slugify` action alone, with a built context.

#![allow(clippy::unwrap_used)]

use loomcli_core::{Context, NoResult};
use loomcli_testing::{ActionValues, MockFields, action_context, mock_process};
use test_an_action::{Title, slugify};

#[tokio::test(flavor = "current_thread")]
async fn slugify_joins_the_words_of_a_title_with_hyphens() {
    // The mock receives what the action writes, so the test can read it back.
    let process = mock_process(MockFields::new());
    // The values are prepared: nothing parses or validates them.
    let inputs = Title {
        title: "Ten Tips: Testing CLIs!".to_owned(),
    };
    let context: Context<Title, NoResult> =
        action_context(ActionValues::new(inputs).process(process.clone()));

    slugify(context).await.unwrap();

    assert_eq!(process.stdout_text(), "ten-tips-testing-clis\n");
}
