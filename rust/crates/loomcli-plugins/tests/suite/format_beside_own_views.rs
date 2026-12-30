//! A renamed formatter beside an application's own views, over
//! `docs/core/results.md#the-piped-view`, `docs/core/failure-views.md`, and
//! `docs/plugins/format.md`. `format_rename.rs` holds the rename itself.
//!
//! `shelf holds` already filters by `--format`, a book's binding, prints a list at a terminal and
//! tab-separated rows in a pipe, and has scripts that match one of its error lines. It installs the
//! formatter as `--output` and keeps all of that.
//!
//! - Views. The application's views still print by destination, through an alias, with repeated
//!   filters in row order, and an empty result prints its own sentence or nothing.
//! - Selection. `--output` wins over both, and JSON Lines of no rows is no bytes.
//! - Own failure view. A rejected binding prints the application's line, a value that names an
//!   encoding included, and a failure the formatter raises keeps the formatter's sentence.
//! - Encoded failures. With JSON selected, the failure is the formatter's JSON line.

use std::sync::Arc;

use loomcli_core::{
    Application, Build, Command, Context, FailureView, Group, InputError, InputProblem, Issue,
    NoInputs, NoResult, Opt, ProcessHandle, ReleaseFacts, RowViews, RowsResult, RunOptions,
    ValidationContext, Validator, View, WithOptions, escape, failure, override_view,
};
use loomcli_plugins::format::format;
use loomcli_testing::{MockFields, MockTerminal, StreamName, mock_process};
use serde_json::{Value, json};

#[derive(Debug, PartialEq, Eq)]
struct Ran {
    status: u8,
    stdout: String,
    stderr: String,
}

fn ran(status: u8, stdout: &str, stderr: &str) -> Ran {
    Ran {
        status,
        stdout: stdout.to_owned(),
        stderr: stderr.to_owned(),
    }
}

struct Binding;

impl Validator for Binding {
    type Output = String;

    fn validate(&self, input: &str, _: &ValidationContext) -> Result<String, Vec<Issue>> {
        if ["cloth", "paper", "board"].contains(&input) {
            Ok(input.to_owned())
        } else {
            Err(vec![Issue::new("Supply cloth, paper, or board.")])
        }
    }
}

fn waiting() -> Vec<Value> {
    vec![
        json!({ "binding": "cloth", "shelf": "A1", "title": "Field Notes" }),
        json!({ "binding": "paper", "shelf": "C4", "title": "Harbour" }),
        json!({ "binding": "board", "shelf": "B2", "title": "Tall Trees" }),
    ]
}

fn text<'a>(row: &'a Value, key: &str) -> &'a str {
    row[key].as_str().unwrap()
}

fn shelf(holds: Vec<Value>) -> Application<NoInputs, NoResult, Group> {
    let views = RowViews::new()
        .view(
            "list",
            View::new(|rows: &[Value], _| {
                if rows.is_empty() {
                    return "No holds.\n".to_owned();
                }
                rows.iter()
                    .map(|row| format!("{} on {}\n", text(row, "title"), text(row, "shelf")))
                    .collect::<String>()
            }),
        )
        .view(
            "tsv",
            View::new(|rows: &[Value], _| {
                rows.iter()
                    .map(|row| format!("{}\t{}\n", text(row, "shelf"), text(row, "title")))
                    .collect::<String>()
            }),
        )
        .piped_view("tsv");
    let command = Command::new("holds")
        .visible_alias("h")
        .option(
            "format",
            Opt::string().multiple().short('f').validate(Binding),
        )
        .rows(views)
        .action(move |ctx: Context<NoInputs, RowsResult<Value>>| {
            let holds = holds.clone();
            async move {
                let bindings: Vec<String> = ctx.option("format")?;
                let rows: Vec<Value> = holds
                    .into_iter()
                    .filter(|row| {
                        bindings.is_empty() || bindings.iter().any(|b| row["binding"] == **b)
                    })
                    .collect();
                ctx.out.results(rows).await
            }
        });
    let own = FailureView::new(|failure: &InputError, context| {
        let binding = failure.problems().iter().any(|problem| {
            matches!(problem, InputProblem::Invalid { input, .. } if input.name == "format")
        });
        if binding {
            "shelf: unknown binding\n".to_owned()
        } else {
            format!("shelf: {}\n", escape(&context.message))
        }
    });
    Application::new("shelf")
        .plugins([format().with_options(|edits| {
            edits.named("format").rename("output");
        })])
        .overrides([override_view(failure::<InputError>(), own)])
        .command(command)
}

async fn run(holds: Vec<Value>, argv: &[&str], terminal: bool) -> Ran {
    let mut fields = MockFields::new()
        .argv(argv.iter().copied())
        .release(ReleaseFacts::new(Build::Distributed));
    if terminal {
        fields = fields.terminal(MockTerminal::new(80, 24).streams([StreamName::Stdout]));
    }
    let process = mock_process(fields);
    let code = shelf(holds)
        .run(RunOptions::new().process(Arc::clone(&process) as Arc<dyn ProcessHandle>))
        .await;
    Ran {
        status: code.get(),
        stdout: process.stdout_text(),
        stderr: process.stderr_text(),
    }
}

const FILTERED: [&str; 5] = ["h", "--format", "board", "-f", "cloth"];

#[tokio::test]
async fn a_terminal_and_a_pipe_each_get_their_own_view_with_the_filters_in_row_order() {
    assert_eq!(
        run(waiting(), &FILTERED, true).await,
        ran(0, "Field Notes on A1\nTall Trees on B2\n", "")
    );
    assert_eq!(
        run(waiting(), &FILTERED, false).await,
        ran(0, "A1\tField Notes\nB2\tTall Trees\n", "")
    );
}

#[tokio::test]
async fn an_empty_result_prints_the_sentence_at_a_terminal_and_nothing_in_a_pipe() {
    assert_eq!(
        run(Vec::new(), &["holds"], true).await,
        ran(0, "No holds.\n", "")
    );
    assert_eq!(run(Vec::new(), &["holds"], false).await, ran(0, "", ""));
}

#[tokio::test]
async fn output_selects_json_lines_in_either_destination_and_no_rows_are_no_bytes() {
    let argv = [
        "holds", "--format", "paper", "--output", "jsonl", "--fields", "shelf",
    ];
    for terminal in [true, false] {
        assert_eq!(
            run(waiting(), &argv, terminal).await,
            ran(0, "{\"shelf\":\"C4\"}\n", "")
        );
        assert_eq!(run(Vec::new(), &argv, terminal).await, ran(0, "", ""));
    }
}

#[tokio::test]
async fn a_rejected_binding_prints_the_line_a_script_matches() {
    for binding in ["json", "jsonl", "tsv", "vellum", ""] {
        let value = format!("--format={binding}");
        for terminal in [true, false] {
            assert_eq!(
                run(waiting(), &["holds", &value], terminal).await,
                ran(2, "", "shelf: unknown binding\n"),
                "{binding:?}"
            );
        }
    }
}

#[tokio::test]
async fn fields_without_an_encoding_keep_the_formatters_correction() {
    assert_eq!(
        run(waiting(), &["holds", "--fields", "shelf"], false).await,
        ran(
            2,
            "",
            "shelf: Option \"--fields\" applies only to the json and jsonl output the formatter provides. Remove the option, or select json or jsonl with \"--output\".\n"
        )
    );
}

#[tokio::test]
async fn a_selected_json_output_encodes_the_failure_in_place_of_the_view() {
    let argv = ["holds", "--format", "vellum", "--output", "jsonl"];
    let outcome = run(waiting(), &argv, false).await;
    assert_eq!((outcome.status, outcome.stdout.as_str()), (2, ""));
    let line: Value = serde_json::from_str(&outcome.stderr).unwrap();
    assert_eq!(line["error"]["code"], "invalid-input");
    assert_eq!(line["error"]["exitCode"], 2);
}
