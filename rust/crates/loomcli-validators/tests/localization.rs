//! Catalog issues through a run's phrasebooks and as standalone validator results.

mod support;

use loomcli_core::{Application, Context, Issue, Opt, Phrasebook, Plugin, RunOptions};
use loomcli_testing::{MockFields, mock_process};
use loomcli_validators::{number, phrasebooks, port, text};
use serde_json::json;
use support::verdict;

struct German;

impl phrasebooks::Common for German {
    fn expected_length_range(&self, min: usize, max: usize) -> Option<String> {
        Some(format!("Erwartet {min} bis {max} Zeichen."))
    }

    fn expected_number_range(&self, min: f64, max: f64) -> Option<String> {
        Some(format!("Erwartet eine Zahl von {min} bis {max}."))
    }
}

async fn rejected(argv: [&str; 2], language: &str, stderr: &str) {
    let app = Application::new("registry")
        .plugins((Plugin::new("validators-de")
            .phrasebooks("de", Phrasebook::new().module(phrasebooks::common(German))),))
        .option("name", Opt::string().validate(text().max_length(3)))
        .option("port", Opt::string().validate(port()))
        .option(
            "ratio",
            Opt::string().validate(number().min(-1.25).max(2.5)),
        )
        .action(|_: Context| async { Ok(()) });
    let process = mock_process(MockFields::new().argv(argv).env("LANG", language));
    assert_eq!(
        app.run(RunOptions::new().process(process.clone()))
            .await
            .get(),
        2
    );
    assert_eq!(process.stdout_text(), "");
    assert_eq!(process.stderr_text(), stderr);
}

#[tokio::test]
async fn a_catalog_issue_renders_in_the_run_language() {
    rejected(
        ["--name", "abcd"],
        "de_DE.UTF-8",
        "registry: Option \"--name\": Erwartet 1 bis 3 Zeichen.\n",
    )
    .await;
}

#[tokio::test]
async fn a_number_range_phrasebook_receives_both_fractional_bounds() {
    rejected(
        ["--ratio", "3"],
        "de_DE.UTF-8",
        "registry: Option \"--ratio\": Erwartet eine Zahl von -1.25 bis 2.5.\n",
    )
    .await;
}

#[tokio::test]
async fn an_omitted_sentence_and_an_english_run_fall_back_individually() {
    rejected(
        ["--port", "x"],
        "de_DE.UTF-8",
        "registry: Option \"--port\": Expected a port number from 1 through 65535.\n",
    )
    .await;
    rejected(
        ["--name", "abcd"],
        "C",
        "registry: Option \"--name\": Expected from 1 through 3 characters.\n",
    )
    .await;
}

#[test]
fn a_standalone_validator_returns_the_literal_issue() {
    assert_eq!(
        verdict(&text().max_length(3), "abcd"),
        Err(vec![
            Issue::new("Expected from 1 through 3 characters.").code(
                "@loomcli/validators/text-length-range",
                json!({"max": 3, "min": 1})
            )
        ]),
    );
    assert_eq!(
        verdict(&port(), "x"),
        Err(vec![
            Issue::new("Expected a port number from 1 through 65535.")
                .code("@loomcli/validators/port", json!({}))
        ]),
    );
}
