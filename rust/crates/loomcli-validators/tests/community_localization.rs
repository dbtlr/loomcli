//! A community issue code uses its own registry and phrasebook through public APIs.

use loomcli_core::{
    Application, Context, Issue, Opt, Phrasebook, Plugin, RunOptions, ValidationContext,
};
use loomcli_testing::{MockFields, mock_process};
use loomcli_validators::{IssueCode, create_validator, issue_code};
use serde::{Deserialize, Serialize};
use serde_json::json;

loomcli_core::message_registry!("acme-validators", { common => messages });

mod messages {
    #[loomcli_core::messages(module = "common")]
    mod sentences {
        pub(super) fn expected_even(value: i64) -> String {
            format!("Expected an even number, not {value}.")
        }
    }
}

#[derive(Serialize, Deserialize)]
struct Params {
    value: i64,
}

const EVEN: IssueCode<Params> = issue_code("@acme/validators/even", |params| {
    messages::expected_even(params.value).into()
});
const PLAIN: IssueCode<Params> = issue_code("@acme/validators/plain", |params| {
    format!("Plain {}.", params.value).into()
});

struct German;

impl phrasebooks::Common for German {
    fn expected_even(&self, value: i64) -> Option<String> {
        Some(format!("Erwartet eine gerade Zahl, nicht {value}."))
    }
}

async fn rejected(translated: bool, language: &str, stderr: &str) {
    let plugins = if translated {
        vec![
            Plugin::new("acme-de")
                .phrasebooks("de", Phrasebook::new().module(phrasebooks::common(German))),
        ]
    } else {
        Vec::new()
    };
    let even = create_validator(
        |raw: &str, _: &ValidationContext| match raw.parse::<i64>() {
            Ok(value) if value % 2 == 0 => Ok(value),
            Ok(value) => Err(vec![EVEN.issue(Params { value })]),
            Err(_) => Err(vec![Issue::new("Expected a whole number.")]),
        },
    );
    let app = Application::new("registry")
        .plugins(plugins)
        .option("count", Opt::string().validate(even))
        .action(|_: Context| async { Ok(()) });
    let process = mock_process(
        MockFields::new()
            .argv(["--count", "3"])
            .env("LANG", language),
    );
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
async fn a_community_issue_renders_in_the_run_language() {
    rejected(
        true,
        "de_DE.UTF-8",
        "registry: Option \"--count\": Erwartet eine gerade Zahl, nicht 3.\n",
    )
    .await;
}

#[tokio::test]
async fn a_community_issue_renders_in_english_without_a_matching_phrasebook() {
    let expected = "registry: Option \"--count\": Expected an even number, not 3.\n";
    rejected(false, "de_DE.UTF-8", expected).await;
    rejected(true, "C", expected).await;
}

#[test]
fn a_phrase_issue_equals_the_literal_issue() {
    let issue = EVEN.issue(Params { value: 3 });
    assert_eq!(
        issue,
        Issue::new("Expected an even number, not 3.")
            .code("@acme/validators/even", json!({"value": 3})),
    );
    assert!(issue.phrase().is_some());
}

#[test]
fn a_plain_message_builds_the_literal_issue() {
    let issue = PLAIN.issue(Params { value: 3 });
    assert_eq!(
        issue,
        Issue::new("Plain 3.").code("@acme/validators/plain", json!({"value": 3})),
    );
    assert!(issue.phrase().is_none());
}
