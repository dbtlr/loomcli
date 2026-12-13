//! Piped views (ADR-0226), the port of `piped-views.test.ts`: a declared result may name a piped
//! view that renders when stdout is not a terminal. Every case runs an Application in process on a
//! mock process whose stdout is, or is not, a terminal, with the formatter appending the piped
//! name `json` after the declaration. The MCP plugin's choice is in `mcp_calls.rs`.

use std::sync::{Arc, Mutex};

use loomcli_core::{
    Activation, AnyPlugin, Application, AttachedViews, Build, Command, Context, Done, FatalError,
    InvocationOutcome, InvocationValues, InvokeOptions, NoInputs, NoResult, Plugin, ProcessHandle,
    ReleaseFacts, ResultViews, RowSource, RowView, RowViews, RowsResult, RunOptions, ValueResult,
    View,
};
use loomcli_plugins::completion::completion;
use loomcli_plugins::format::format;
use loomcli_plugins::help::help;
use loomcli_plugins::manifest::manifest;
use loomcli_plugins::manpage::manpage;
use loomcli_plugins::plain::plain;
use loomcli_plugins::skills::command_references;
use loomcli_testing::{MockFields, MockTerminal, StreamName, mock_process};
use serde_json::{Value, json};

#[derive(Debug, PartialEq, Eq)]
struct Ran {
    status: u8,
    stderr: String,
    stdout: String,
}

fn ran(status: u8, stdout: &str, stderr: &str) -> Ran {
    Ran {
        status,
        stderr: stderr.to_owned(),
        stdout: stdout.to_owned(),
    }
}

type App = Application<NoInputs, NoResult, Done>;

/// How one run is set up: stdout a terminal or not, and the environment's additions.
#[derive(Clone, Copy, Default)]
struct Where {
    terminal: bool,
    ci: bool,
}

const ON_TERMINAL: Where = Where {
    terminal: true,
    ci: false,
};
const OFF_TERMINAL: Where = Where {
    terminal: false,
    ci: false,
};

fn fields_of(argv: &[&str], at: Where) -> MockFields {
    let mut fields = MockFields::new()
        .argv(argv.iter().copied())
        .release(ReleaseFacts::new(Build::Distributed));
    if at.terminal {
        fields = fields.terminal(MockTerminal::new(80, 24).streams([StreamName::Stdout]));
    }
    if at.ci {
        fields = fields.env("CI", "true");
    }
    fields
}

async fn run_at<R, S: loomcli_core::State>(
    application: &Application<NoInputs, R, S>,
    argv: &[&str],
    at: Where,
) -> Ran {
    let process = mock_process(fields_of(argv, at));
    let code = application
        .run(RunOptions::new().process(Arc::clone(&process) as Arc<dyn ProcessHandle>))
        .await;
    Ran {
        status: code.get(),
        stdout: process.stdout_text(),
        stderr: process.stderr_text(),
    }
}

async fn run<R, S: loomcli_core::State>(
    application: &Application<NoInputs, R, S>,
    argv: &[&str],
) -> Ran {
    run_at(application, argv, OFF_TERMINAL).await
}

/// The whole view every `count` result names, so the text says which view rendered.
fn records() -> View<Value> {
    View::new(|data: &Value, _| format!("records:{}\n", data["label"].as_str().unwrap()))
}

fn emitted() -> Value {
    json!({ "label": "a", "value": 1 })
}

/// What the formatter's `json()` writes for the emitted value.
const AS_JSON: &str = "{\n  \"label\": \"a\",\n  \"value\": 1\n}\n";

fn count_failed() -> loomcli_core::Error {
    FatalError::new("The count failed. Run it again.").into()
}

fn piped_views(piped: &str) -> ResultViews<Value> {
    ResultViews::new()
        .view("records", records())
        .default_view("records")
        .piped_view(piped)
}

/// A `count` Command over `views` whose action emits the value, or fails under `--fail`.
fn counting(views: ResultViews<Value>) -> Command<NoInputs, ValueResult<Value>> {
    Command::new("count").result(views).action(
        |ctx: Context<NoInputs, ValueResult<Value>>| async move {
            ctx.out.results(emitted()).await
        },
    )
}

fn failing(views: ResultViews<Value>) -> Command<NoInputs, ValueResult<Value>> {
    Command::new("count")
        .result(views)
        .action(|_: Context<NoInputs, ValueResult<Value>>| async move { Err(count_failed()) })
}

fn pack() -> Vec<AnyPlugin> {
    vec![
        help().into(),
        format().short('f').into(),
        plain().into(),
        manifest().into(),
        completion().into(),
        manpage().into(),
    ]
}

fn app_of(command: Command<NoInputs, ValueResult<Value>>, plugins: Vec<AnyPlugin>) -> App {
    Application::new("app")
        .plugins(plugins)
        .command(command)
        .action(|ctx: Context| async move { ctx.out.print("dispatched").await })
}

fn piped_app(piped: &str) -> App {
    app_of(counting(piped_views(piped)), pack())
}

#[tokio::test]
async fn a_bare_run_renders_the_default_on_a_terminal_and_the_piped_view_off_one() {
    let app = piped_app("json");
    assert_eq!(
        run_at(&app, &["count"], ON_TERMINAL).await,
        ran(0, "records:a\n", "")
    );
    assert_eq!(run(&app, &["count"]).await, ran(0, AS_JSON, ""));
}

#[tokio::test]
async fn format_selects_over_the_default_and_the_piped_view_in_either_destination() {
    let app = piped_app("json");
    for at in [ON_TERMINAL, OFF_TERMINAL] {
        assert_eq!(
            run_at(&app, &["count", "--format", "records"], at).await,
            ran(0, "records:a\n", "")
        );
        assert_eq!(
            run_at(&app, &["count", "--format", "json"], at).await,
            ran(0, AS_JSON, "")
        );
    }
}

#[tokio::test]
async fn ci_and_plain_change_neither_choice_on_a_terminal_or_off_it() {
    let app = piped_app("json");
    for ci in [false, true] {
        for argv in [&["count"][..], &["count", "--plain"][..]] {
            let on = Where { terminal: true, ci };
            let off = Where {
                terminal: false,
                ci,
            };
            assert_eq!(run_at(&app, argv, on).await.stdout, "records:a\n");
            assert_eq!(run_at(&app, argv, off).await.stdout, AS_JSON);
        }
    }
}

#[tokio::test]
async fn invoke_with_no_view_renders_the_piped_view_and_a_view_it_names_renders() {
    let app = piped_app("json");
    let process = mock_process(fields_of(&[], OFF_TERMINAL));
    let handle: Option<Arc<dyn ProcessHandle>> = Some(Arc::clone(&process) as _);
    let bare = app
        .invoke(
            &["count"],
            InvocationValues::new(),
            InvokeOptions::new(),
            handle.clone(),
        )
        .await;
    let named = app
        .invoke(
            &["count"],
            InvocationValues::new(),
            InvokeOptions::new().view("records"),
            handle,
        )
        .await;
    let output = |outcome: &InvocationOutcome| match outcome {
        InvocationOutcome::Completed { output, .. } => output.clone(),
        _ => panic!("the call did not complete"),
    };
    assert_eq!(output(&bare), AS_JSON);
    assert_eq!(output(&named), "records:a\n");
}

#[tokio::test]
async fn a_middlewares_view_and_media_type_read_the_piped_view_off_a_terminal() {
    let seen = Arc::new(Mutex::new(Vec::new()));
    let reader = {
        let seen = Arc::clone(&seen);
        Plugin::new("@fixture/reader").middleware(Activation::Always, move |context, next| {
            let seen = Arc::clone(&seen);
            async move {
                seen.lock().unwrap().push(format!(
                    "{:?}|{:?}",
                    context.view(),
                    context.media_type()
                ));
                next.run().await?;
                Ok(())
            }
        })
    };
    let mut plugins = vec![reader.into()];
    plugins.extend(pack());
    let app = app_of(counting(piped_views("json")), plugins);
    run(&app, &["count"]).await;
    run_at(&app, &["count"], ON_TERMINAL).await;
    assert_eq!(
        *seen.lock().unwrap(),
        [
            "Some(\"json\")|Some(\"application/json\")",
            "Some(\"records\")|None"
        ]
    );
}

#[tokio::test]
async fn a_failure_keeps_the_declared_default_and_format_json_writes_the_json_line() {
    let app = app_of(failing(piped_views("json")), pack());
    assert_eq!(
        run(&app, &["count"]).await,
        ran(1, "", "The count failed. Run it again.\n")
    );
    let line = json!({
        "error": {
            "code": "fatal", "exitCode": 1,
            "message": "The count failed. Run it again.", "hints": []
        }
    });
    assert_eq!(
        run(&app, &["count", "--format", "json"]).await,
        ran(1, "", &format!("{line}\n"))
    );
}

#[derive(Clone, serde::Serialize)]
struct Item {
    index: u32,
}

#[tokio::test]
async fn a_rows_result_that_stops_early_under_a_piped_jsonl_view_leaves_its_lines_and_the_incomplete_line()
 {
    let views = RowViews::new()
        .view(
            "list",
            RowView::new(|row: &Item, _, _: &loomcli_core::ViewContext| format!("{}\n", row.index)),
        )
        .piped_view("jsonl");
    let command = Command::new("count").rows(views).action(
        |ctx: Context<NoInputs, RowsResult<Item>>| async move {
            let rows: Vec<Result<Item, loomcli_core::Error>> =
                vec![Ok(Item { index: 1 }), Err(count_failed())];
            ctx.out.results(RowSource::try_iter(rows)).await
        },
    );
    let app = Application::new("app")
        .plugins(pack())
        .command(command)
        .action(|ctx: Context| async move { ctx.out.print("dispatched").await });
    assert_eq!(
        run(&app, &["count"]).await,
        ran(
            1,
            "{\"index\":1}\n",
            "Output is incomplete: Command \"count\" stopped after 1 rows, 1 written.\nThe count failed. Run it again.\n"
        )
    );
}

#[tokio::test]
async fn a_piped_name_no_view_answers_renders_the_default_on_a_terminal_and_fails_off_one() {
    let app = piped_app("missing");
    assert_eq!(
        run_at(&app, &["count"], ON_TERMINAL).await,
        ran(0, "records:a\n", "")
    );
    let off = run(&app, &["count"]).await;
    assert_eq!((off.status, off.stdout.as_str()), (1, ""));
    assert_eq!(
        run(&app, &["count", "--format", "records"]).await,
        ran(0, "records:a\n", "")
    );
}

/// Each child's name with the piped view the graph publishes for it, for the children that
/// declare a result.
fn published(application: &App) -> Vec<(String, String)> {
    let graph = application.inspect().unwrap();
    graph
        .root
        .children
        .iter()
        .filter_map(|child| {
            let result = child.result.as_ref()?;
            Some((child.name.clone().unwrap_or_default(), result.piped.clone()))
        })
        .collect()
}

#[tokio::test]
async fn piped_is_declared_on_a_command_an_application_and_an_attached_command_and_persists() {
    // A later `views()` call that names no piped view keeps it.
    let kept = counting(piped_views("json")).views(
        ResultViews::new()
            .view("table", records())
            .default_view("table"),
    );
    assert_eq!(
        published(&app_of(kept, pack())),
        [("count".to_owned(), "json".to_owned())]
    );
    // With none named, the piped view follows a later default.
    let following = counting(ResultViews::new().view("records", records())).views(
        ResultViews::new()
            .view("table", records())
            .default_view("table"),
    );
    assert_eq!(
        published(&app_of(following, pack())),
        [("count".to_owned(), "table".to_owned())]
    );
    // An Application that declares a result holds the same call.
    let root = Application::new("root")
        .plugins(pack())
        .result(piped_views("json"))
        .action(|ctx: Context<NoInputs, ValueResult<Value>>| async move {
            ctx.out.results(emitted()).await
        });
    assert_eq!(
        root.inspect().unwrap().root.result.as_ref().unwrap().piped,
        "json"
    );
    assert_eq!(
        run_at(&root, &[], ON_TERMINAL).await,
        ran(0, "records:a\n", "")
    );
    assert_eq!(run(&root, &[]).await, ran(0, AS_JSON, ""));
    // A hook's AttachedViews names it, ahead of the formatter that appends the view.
    let naming = Plugin::new("@fixture/naming").on_command_attach(|command| {
        if command.result().is_some() {
            command.views(AttachedViews::new().piped_view("json"))?;
        }
        Ok(())
    });
    let mut plugins = vec![naming.into()];
    plugins.extend(pack());
    let attached = app_of(
        counting(ResultViews::new().view("records", records())),
        plugins,
    );
    assert_eq!(
        published(&attached),
        [("count".to_owned(), "json".to_owned())]
    );
    assert_eq!(run(&attached, &["count"]).await, ran(0, AS_JSON, ""));
}

const SPLIT: &str = "Select the output format, records on a terminal and json otherwise.";
const ONE: &str = "Select the output format, records by default.";

#[tokio::test]
async fn the_manifest_prints_piped_after_default_and_the_format_line_names_both_views() {
    let plain_command = Command::new("plain")
        .result(ResultViews::new().view("records", records()))
        .action(|ctx: Context<NoInputs, ValueResult<Value>>| async move {
            ctx.out.results(emitted()).await
        });
    let app = Application::new("app")
        .plugins(pack())
        .command(counting(piped_views("json")))
        .command(plain_command)
        .action(|ctx: Context| async move { ctx.out.print("dispatched").await });
    let manifest = run(&app, &["count", "--manifest"]).await.stdout;
    let document: Value = serde_json::from_str(&manifest).unwrap();
    let keys: Vec<&str> = document["command"]["result"]
        .as_object()
        .unwrap()
        .keys()
        .map(String::as_str)
        .collect();
    assert_eq!(keys, ["kind", "views", "default", "piped", "mediaTypes"]);
    assert!(manifest.contains(&format!("\"description\": \"{SPLIT}\"")));
    assert!(
        run(&app, &["plain", "--manifest"])
            .await
            .stdout
            .contains(&format!("\"description\": \"{ONE}\""))
    );
    // The help page.
    assert!(
        run(&app, &["count", "--help"])
            .await
            .stdout
            .contains(&format!("{SPLIT} One of: records, json, jsonl."))
    );
    assert!(
        run(&app, &["plain", "--help"])
            .await
            .stdout
            .contains(&format!("{ONE} One of: records, json, jsonl."))
    );
    // The completion description.
    let completing = run(&app, &["completion", "__complete", "--", "count", "--fo"]).await;
    assert!(
        completing.stdout.contains(&format!("--format\t{SPLIT}")),
        "{}",
        completing.stdout
    );
    // The command reference.
    let graph = app.inspect().unwrap();
    let files = command_references(&graph, [Vec::<String>::new()], false).unwrap();
    let reference = |name: &str| {
        files
            .iter()
            .find(|file| file.name.ends_with(&format!("-{name}.md")))
            .map(|file| file.content.clone())
            .unwrap_or_default()
    };
    assert!(reference("count").contains(&format!("`--format <format>`: {SPLIT}")));
    assert!(reference("plain").contains(&format!("`--format <format>`: {ONE}")));
    assert!(reference("count").contains(
        "Views: `records` (default on a terminal), `json` (default otherwise), `jsonl`."
    ));
    assert!(reference("plain").contains("Views: `records` (default), `json`, `jsonl`."));
}

#[tokio::test]
async fn the_man_page_carries_the_format_line() {
    let folder = std::env::temp_dir().join(format!("loom-piped-views-{}", std::process::id()));
    let out = folder.to_string_lossy().into_owned();
    let app = piped_app("json");
    let wrote = run(&app, &["manpage", "generate", "--out", &out]).await;
    assert_eq!(wrote.status, 0, "{}", wrote.stderr);
    let page = std::fs::read_to_string(folder.join("app-count.1")).unwrap();
    std::fs::remove_dir_all(&folder).unwrap();
    assert!(page.contains(SPLIT), "{page}");
}

#[tokio::test]
async fn fields_applies_under_the_piped_json_view_off_a_terminal_and_refuses_on_a_terminal() {
    let app = piped_app("json");
    assert_eq!(
        run(&app, &["count", "--fields", "label"]).await,
        ran(0, "{\n  \"label\": \"a\"\n}\n", "")
    );
    let refused = run_at(&app, &["count", "--fields", "label"], ON_TERMINAL).await;
    assert_eq!(refused.status, 2);
    assert!(
        refused
            .stderr
            .contains("Option \"--fields\" applies only to the json and jsonl output"),
        "{}",
        refused.stderr
    );
}
