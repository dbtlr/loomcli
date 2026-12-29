//! The configuration plugin beside an application's own `--config`, over
//! `docs/plugins/config.md` and `docs/core/providers.md#a-plugins-provider`.
//!
//! `kit` names a build profile with `--config`, so it installs the plugin with its option renamed
//! `settings`. The source and the provider read the file the operator named, and never the profile.
//! Each failure names the options as this application does, from argv and by name.

use std::sync::Arc;

use loomcli_core::{
    Application, Command, Context, FailureFacts, Group, InputError, InputProblem,
    InvocationOutcome, InvocationValues, InvokeOptions, NoInputs, NoResult, Opt, ProcessHandle,
    RunOptions,
};
use loomcli_plugins::config::extension::{CONFIG_INPUT, ConfigInputFacts};
use loomcli_plugins::config::{ConfigurationSettings, Strict, configuration};
use loomcli_testing::{MockFields, mock_process};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::config_support::{Workspace, problem_json};

#[derive(Default, Deserialize, Serialize)]
#[serde(default)]
struct Kit {
    title: Option<String>,
}

type App = Application<NoInputs, NoResult, Group>;

fn kit(strict: Strict) -> App {
    let config = configuration::<Kit>(ConfigurationSettings::new(None).strict(strict));
    let provider = config.provider;
    Application::new("kit")
        .plugins([config.plugin.with_options(|edits| {
            edits.named("config").rename("settings");
            edits.named("no-config").rename("no-settings");
        })])
        .global_option("config", Opt::string())
        .command(
            Command::new("pack")
                .uses([&provider])
                .option(
                    "title",
                    Opt::string().extend([CONFIG_INPUT.value(ConfigInputFacts::path("title"))]),
                )
                .action(move |ctx: Context| {
                    let provider = provider.clone();
                    async move {
                        let line = json!({
                            "profile": ctx.option::<Option<String>>("config")?,
                            "option": ctx.option::<Option<String>>("title")?,
                            "provided": ctx.provided(&provider)?.title,
                        });
                        ctx.out.print(&line.to_string()).await
                    }
                }),
        )
}

async fn run(space: &Workspace, app: &App, argv: &[&str]) -> (u8, String) {
    let process = mock_process(
        MockFields::new()
            .cwd(&space.project)
            .home(&space.home)
            .argv(argv.iter().copied()),
    );
    let code = app
        .run(RunOptions::new().process(Arc::clone(&process) as Arc<dyn ProcessHandle>))
        .await;
    (code.get(), process.stdout_text() + &process.stderr_text())
}

/// The one failure of an invocation by name.
async fn problems(space: &Workspace, app: &App, values: InvocationValues) -> Value {
    let process = mock_process(MockFields::new().cwd(&space.project).home(&space.home));
    let outcome = app
        .invoke(
            &["pack"],
            values,
            InvokeOptions::new(),
            Some(process as Arc<dyn ProcessHandle>),
        )
        .await;
    let InvocationOutcome::Failed { failure, .. } = outcome else {
        panic!("the call fails");
    };
    let input = failure
        .failure()
        .and_then(|failure| failure.downcast_ref::<InputError>())
        .unwrap();
    assert!(!input.message().is_empty());
    let problems: &[InputProblem] = input.problems();
    Value::Array(problems.iter().map(problem_json).collect())
}

#[tokio::test]
async fn the_source_and_the_provider_read_the_renamed_option() {
    let space = Workspace::new();
    space.write("named.json", r#"{"title":"named"}"#);
    space.write(".kit.json", r#"{"title":"found"}"#);
    let app = kit(Strict::OFF);
    let line = |profile: Value, title: &str| {
        let line = json!({ "profile": profile, "option": title, "provided": title });
        (0, format!("{line}\n"))
    };
    assert_eq!(
        run(
            &space,
            &app,
            &["pack", "--settings", "named.json", "--config", "ci"]
        )
        .await,
        line(json!("ci"), "named")
    );
    assert_eq!(
        run(&space, &app, &["pack", "--config", "named.json"]).await,
        line(json!("named.json"), "found")
    );
}

#[tokio::test]
async fn each_failure_names_the_options_as_the_application_does() {
    let space = Workspace::new();
    space.write("wrong.json", r#"{"title":7}"#);
    let app = kit(Strict::ALL);
    let missing = "File \"missing.json\" does not exist. Supply the path of an existing file.";
    assert_eq!(
        run(
            &space,
            &app,
            &["pack", "--settings", "missing.json", "--config", "ci"]
        )
        .await,
        (2, format!("kit: Option \"--settings\": {missing}\n"))
    );
    assert_eq!(
        run(&space, &app, &["pack", "--settings", "wrong.json", "--no-settings"]).await,
        (
            2,
            "kit: Options \"--settings\" and \"--no-settings\" cannot be used together. Supply only one of them.\n".to_owned()
        )
    );
    let settings = json!({ "global": true, "kind": "option", "name": "settings" });
    let named = problems(
        &space,
        &app,
        InvocationValues::new().option("settings", "missing.json"),
    )
    .await;
    assert_eq!(
        named,
        json!([{
            "input": settings,
            "issues": [{ "message": missing }],
            "reason": "invalid",
            "spelling": "settings",
        }])
    );
    let strict = problems(
        &space,
        &app,
        InvocationValues::new().option("settings", "wrong.json"),
    )
    .await;
    assert_eq!(strict[0]["input"], settings);
    assert_eq!(strict[0]["spelling"], "settings");
}
