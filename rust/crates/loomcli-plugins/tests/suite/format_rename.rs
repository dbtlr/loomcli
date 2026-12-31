//! The stock formatter under another option name, over
//! `docs/core/plugin-contract.md#editing-a-plugins-options` and `docs/plugins/format.md`.
//!
//! `reel` already uses `--format` for film stock, so it installs the formatter with the option
//! renamed `output`. Its output, warnings, and failures are compared with an untouched
//! installation.
//!
//! - Together. The film filter and the output format work in one call, on argv and by name.
//! - Reach. The name holds on a second result Command, on a group, and on an unknown command.
//! - Failures. The JSON failure line follows `--output`, and never the film filter.
//! - `--fields`. Each sentence names the options by the names this application gave them.
//! - The same bytes. A renamed and an untouched formatter write one output, warning, and failure.

use std::sync::Arc;

use loomcli_core::{
    AnyPlugin, Application, Build, Command, Context, Error, FailureFacts, Group, InputError,
    InputProblem, InvocationOutcome, InvocationValues, InvokeOptions, NoInputs, NoResult, Opt,
    ProcessHandle, ReleaseFacts, ResultViews, RowViews, RowsResult, RunOptions, ValueResult, View,
    WithOptions,
};
use loomcli_plugins::format::format;
use loomcli_plugins::help::help;
use loomcli_testing::{MockFields, mock_process};
use serde_json::{Value, json};

#[derive(Debug, PartialEq, Eq)]
struct Ran {
    status: u8,
    stdout: String,
    stderr: String,
}

type App = Application<NoInputs, NoResult, Group>;

async fn run(app: &App, argv: &[&str]) -> Ran {
    let process = mock_process(
        MockFields::new()
            .argv(argv.iter().copied())
            .release(ReleaseFacts::new(Build::Distributed)),
    );
    let code = app
        .run(RunOptions::new().process(Arc::clone(&process) as Arc<dyn ProcessHandle>))
        .await;
    Ran {
        status: code.get(),
        stdout: process.stdout_text(),
        stderr: process.stderr_text(),
    }
}

fn programme() -> Vec<Value> {
    vec![
        json!({ "film": "35mm", "screen": "02", "start": "17:10" }),
        json!({ "film": "dcp", "screen": "03", "start": "18:00" }),
        json!({ "film": "35mm", "screen": "01", "start": "19:20" }),
    ]
}

fn list() -> RowViews<Value> {
    RowViews::new().view(
        "list",
        View::new(|rows: &[Value], _| {
            rows.iter()
                .map(|row| format!("{}\n", row["start"].as_str().unwrap()))
                .collect::<String>()
        }),
    )
}

/// The formatter as `reel` installs it.
fn renamed() -> AnyPlugin {
    format().with_options(|edits| {
        edits.named("format").rename("output");
    })
}

/// `reel`, whose `shows` filters by film format, with one formatter installed.
fn reel(formatter: AnyPlugin) -> App {
    let shows = Command::new("shows")
        .option("format", Opt::string().multiple())
        .rows(list())
        .action(|ctx: Context<NoInputs, RowsResult<Value>>| async move {
            let films: Vec<String> = ctx.option("format")?;
            let rows: Vec<Value> = programme()
                .into_iter()
                .filter(|row| films.is_empty() || films.iter().any(|film| row["film"] == **film))
                .collect();
            ctx.out.results(rows).await
        });
    let text = View::new(|value: &Value, _| format!("{}\n", value["halls"]));
    let halls = Command::new("halls")
        .result(ResultViews::new().view("text", text))
        .action(|ctx: Context<NoInputs, ValueResult<Value>>| async move {
            ctx.out.results(json!({ "halls": 3 })).await
        });
    Application::new("reel")
        .plugins([formatter])
        .command(shows)
        .command(halls)
}

/// One Command with no `--format` of its own, so either formatter installs beside it.
fn plain(formatter: AnyPlugin, rows: Vec<Value>) -> App {
    Application::new("reel").plugins([formatter]).command(
        Command::new("shows").rows(list()).action(
            move |ctx: Context<NoInputs, RowsResult<Value>>| {
                let rows = rows.clone();
                async move { ctx.out.results(rows).await }
            },
        ),
    )
}

async fn invoke(app: &App, path: &[&str], values: InvocationValues, view: Option<&str>) -> Named {
    let options = view
        .into_iter()
        .fold(InvokeOptions::new(), InvokeOptions::view);
    match app.invoke(path, values, options, None).await {
        InvocationOutcome::Completed {
            output, messages, ..
        } => Named::Completed(output, messages),
        InvocationOutcome::Failed { failure, .. } => Named::Failed(failure),
        _ => panic!("nothing cancels the call"),
    }
}

enum Named {
    Completed(String, String),
    Failed(Error),
}

impl Named {
    fn completed(self) -> (String, String) {
        match self {
            Named::Completed(output, messages) => (output, messages),
            Named::Failed(failure) => panic!("{failure:?}"),
        }
    }
}

#[tokio::test]
async fn the_film_filter_and_the_output_format_work_in_one_call() {
    let argv = [
        "shows",
        "--format",
        "35mm",
        "--output",
        "jsonl",
        "--fields",
        "start,screen",
    ];
    assert_eq!(
        run(&reel(renamed()), &argv).await,
        Ran {
            status: 0,
            stdout:
                "{\"start\":\"17:10\",\"screen\":\"02\"}\n{\"start\":\"19:20\",\"screen\":\"01\"}\n"
                    .to_owned(),
            stderr: String::new(),
        }
    );
}

#[tokio::test]
async fn an_invocation_by_name_takes_both_names() {
    let values = InvocationValues::new()
        .option("format", vec!["dcp"])
        .option("output", "jsonl")
        .option("fields", vec!["start"]);
    let outcome = invoke(&reel(renamed()), &["shows"], values, None).await;
    assert_eq!(
        outcome.completed(),
        ("{\"start\":\"18:00\"}\n".to_owned(), String::new())
    );
}

#[tokio::test]
async fn the_name_holds_on_a_second_command_a_group_and_an_unknown_command() {
    let app = reel(renamed());
    let halls = run(&app, &["halls", "--output", "jsonl"]).await;
    assert_eq!(
        (halls.status, halls.stdout.as_str()),
        (0, "{\"halls\":3}\n")
    );
    let root = &app.inspect().unwrap().root;
    let hidden: Vec<(&str, bool)> = root
        .options
        .iter()
        .map(|option| (option.name(), option.hidden()))
        .collect();
    assert_eq!(hidden, [("output", true), ("fields", true)]);
    for argv in [
        &["--output", "json"][..],
        &["--output", "json", "nope"],
        &["nope", "--output=jsonl"],
        &["shows", "--output", "json", "--bogus"],
    ] {
        let ran = run(&app, argv).await;
        assert_eq!(ran.status, 2, "{argv:?}");
        let line: Value = serde_json::from_str(&ran.stderr).unwrap();
        assert_eq!(line["error"]["exitCode"], 2, "{argv:?}");
    }
}

#[tokio::test]
async fn the_film_filter_never_selects_an_encoding() {
    let app = reel(renamed());
    let ran = run(&app, &["shows", "--format", "json", "--bogus"]).await;
    assert_eq!(ran.status, 2);
    assert!(
        ran.stderr.starts_with("reel: Unknown option \"--bogus\""),
        "{}",
        ran.stderr
    );
}

#[tokio::test]
async fn the_refusal_names_each_option_as_the_application_does() {
    let both = || {
        format().with_options(|edits| {
            edits.named("format").rename("output");
            edits.named("fields").rename("select");
        })
    };
    let refused = run(&reel(both()), &["shows", "--select", "start"]).await;
    assert_eq!(refused.status, 2);
    assert_eq!(
        refused.stderr.lines().next().unwrap(),
        "reel: Option \"--select\" applies only to the json and jsonl output the formatter provides. Remove the option, or select json or jsonl with \"--output\"."
    );
    let values = InvocationValues::new().option("select", vec!["start"]);
    let Named::Failed(failure) = invoke(&reel(both()), &["shows"], values, Some("list")).await
    else {
        panic!("the call is refused");
    };
    let refusal = failure.downcast_failure::<InputError>().unwrap();
    assert_eq!(
        refusal.message(),
        "Option \"select\" applies only to the json and jsonl output the formatter provides. Remove the option, or select json or jsonl with \"output\"."
    );
    let [
        InputProblem::Invalid {
            input, spelling, ..
        },
    ] = refusal.problems()
    else {
        panic!("the refusal holds one invalid problem");
    };
    assert_eq!(
        (input.name.as_str(), spelling.as_str()),
        ("select", "select")
    );
}

#[tokio::test]
async fn a_renamed_formatter_writes_what_an_untouched_one_writes() {
    for (words, rows) in [
        (&["jsonl", "--fields", "start"][..], programme()),
        (&["jsonl", "--fields", "strat"], programme()),
        (&["json", "--fields", "start"], Vec::new()),
        (&["jsonl"], Vec::new()),
        (&["yaml"], programme()),
        (&["json", "--bogus"], programme()),
        (&["list", "--fields", "start"], programme()),
    ] {
        let stock = plain(format().into(), rows.clone());
        let stock = run(&stock, &[&["shows", "--format"], words].concat()).await;
        let other = plain(renamed(), rows);
        let other = run(&other, &[&["shows", "--output"], words].concat()).await;
        assert_eq!(
            other,
            Ran {
                stderr: stock.stderr.replace("--format", "--output"),
                ..stock
            },
            "{words:?}"
        );
    }
}

#[tokio::test]
async fn an_edit_replaces_the_factorys_short_letter_and_the_refusal_still_names_the_formatter() {
    let app = reel(format().short('f').with_options(|edits| {
        edits.named("format").rename("output").short('o');
    }));
    let ran = run(&app, &["halls", "-o", "jsonl"]).await;
    assert_eq!((ran.status, ran.stdout.as_str()), (0, "{\"halls\":3}\n"));
    let released = run(&app, &["halls", "-f", "jsonl"]).await;
    assert!(
        released.stderr.starts_with("reel: Unknown option \"-f\""),
        "{}",
        released.stderr
    );
}

#[test]
fn aliasing_the_renamed_formatter_back_to_the_occupied_name_fails_with_both_owners() {
    let formatter = format().with_options(|edits| {
        edits.named("format").rename("output").aliases(["format"]);
    });
    let fault = reel(formatter).inspect().unwrap_err();
    assert_eq!(
        fault.sentence(),
        "Plugin \"@loomcli/plugins/format\" declares option \"format\", renamed \"output\", with spelling \"--format\" on Command \"shows\", which \"--format\" already uses."
    );
}

#[tokio::test]
async fn an_edit_replaces_or_removes_a_first_party_fixed_letter() {
    let app = |letter: Option<char>| {
        Application::new("reel")
            .plugins([help().with_options(|edits| {
                let help = edits.named("help");
                match letter {
                    Some(letter) => help.short(letter),
                    None => help.remove_short(),
                };
            })])
            .command(Command::new("shows").rows(list()).action(
                |ctx: Context<NoInputs, RowsResult<Value>>| async move {
                    ctx.out.results(programme()).await
                },
            ))
    };
    let moved = run(&app(Some('H')), &["shows", "-H"]).await;
    assert_eq!(moved.status, 0, "{}", moved.stderr);
    let gone = run(&app(None), &["shows", "-h"]).await;
    assert!(
        gone.stderr.starts_with("reel: Unknown option \"-h\""),
        "{}",
        gone.stderr
    );
    assert_eq!(run(&app(None), &["shows", "--help"]).await.status, 0);
}

#[tokio::test]
async fn the_refusal_skips_the_format_step_without_cli_input() {
    let formatter = format().with_options(|edits| {
        edits.named("format").cli(false);
    });
    let refused = run(
        &plain(formatter, programme()),
        &["shows", "--fields", "start"],
    )
    .await;
    assert_eq!(refused.status, 2);
    assert_eq!(
        refused.stderr.lines().next().unwrap(),
        "reel: Option \"--fields\" applies only to the json and jsonl output the formatter provides. Remove the option."
    );
}
