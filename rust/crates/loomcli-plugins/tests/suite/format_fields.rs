//! `--fields` once the action has run. The action may have written before it emits its result, so
//! a selection the output cannot meet never fails the run: each case records the write and proves
//! that it happened once, that the run exits 0, and what reached each stream. The cases port
//! `format-fields.test.ts`.

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use loomcli_core::{
    AnyPlugin, Application, Build, Command, Context, InvocationOutcome, InvocationValues,
    InvokeOptions, NoInputs, ProcessHandle, ReleaseFacts, ResultViews, RowSource, RowViews,
    RowsResult, RunOptions, ValueResult, View, ViewContext,
};
use loomcli_plugins::format::format;
use loomcli_testing::{MockFields, MockProcess, mock_process};
use serde_json::{Value, json};

#[derive(Debug, PartialEq, Eq)]
struct Ran {
    status: u8,
    stderr: String,
    stdout: String,
    writes: usize,
}

fn ran(status: u8, stdout: &str, stderr: &str, writes: usize) -> Ran {
    Ran {
        status,
        stderr: stderr.to_owned(),
        stdout: stdout.to_owned(),
        writes,
    }
}

fn process(argv: &[&str]) -> Arc<MockProcess> {
    mock_process(
        MockFields::new()
            .argv(argv.iter().copied())
            .release(ReleaseFacts::new(Build::Distributed)),
    )
}

fn plugins() -> Vec<AnyPlugin> {
    vec![format().into()]
}

/// A Command that counts its one write and then emits `value`.
fn save(value: Value, writes: Arc<AtomicUsize>) -> Command<NoInputs, ValueResult<Value>> {
    let text = View::new(|_: &Value, _: &ViewContext| "text\n".to_owned());
    Command::new("save")
        .result(ResultViews::new().view("text", text))
        .action(move |ctx: Context<NoInputs, ValueResult<Value>>| {
            let (value, writes) = (value.clone(), Arc::clone(&writes));
            async move {
                writes.fetch_add(1, Ordering::SeqCst);
                ctx.out.results(value).await
            }
        })
}

async fn saved(value: Value, argv: &[&str]) -> Ran {
    let writes = Arc::new(AtomicUsize::new(0));
    let process = process(&[&["save"], argv].concat());
    let code = Application::new("app")
        .plugins(plugins())
        .command(save(value, Arc::clone(&writes)))
        .run(RunOptions::new().process(Arc::clone(&process) as Arc<dyn ProcessHandle>))
        .await;
    Ran {
        status: code.get(),
        stdout: process.stdout_text(),
        stderr: process.stderr_text(),
        writes: writes.load(Ordering::SeqCst),
    }
}

async fn saved_rows(rows: Vec<Value>, argv: &[&str]) -> Ran {
    let writes = Arc::new(AtomicUsize::new(0));
    let process = process(&[&["save"], argv].concat());
    let text = View::new(|_: &[Value], _: &ViewContext| "text\n".to_owned());
    let counted = Arc::clone(&writes);
    let command = Command::new("save")
        .rows(RowViews::<Value>::new().view("text", text))
        .action(move |ctx: Context<NoInputs, RowsResult<Value>>| {
            let (rows, writes) = (rows.clone(), Arc::clone(&counted));
            async move {
                writes.fetch_add(1, Ordering::SeqCst);
                ctx.out.results(rows).await
            }
        });
    let code = Application::new("app")
        .plugins(plugins())
        .command(command)
        .run(RunOptions::new().process(Arc::clone(&process) as Arc<dyn ProcessHandle>))
        .await;
    Ran {
        status: code.get(),
        stdout: process.stdout_text(),
        stderr: process.stderr_text(),
        writes: writes.load(Ordering::SeqCst),
    }
}

fn jsonl(fields: &str) -> [&str; 4] {
    ["--format", "jsonl", "--fields", fields]
}

#[tokio::test]
async fn a_field_the_value_does_not_hold_is_a_warning_after_the_write() {
    for (value, fields, stdout, stderr) in [
        (
            json!({ "id": "a-1", "title": "Work" }),
            "id,log",
            "{\"id\":\"a-1\"}\n",
            "⚠ Option \"--fields\" names \"log\", which the output does not hold. The output holds id, title.\n",
        ),
        (
            json!({ "id": "a-1" }),
            "log,note",
            "{}\n",
            "⚠ Option \"--fields\" names \"log\", \"note\", which the output does not hold. The output holds id.\n",
        ),
        (
            json!([{ "id": 1 }, { "id": 2, "tags": [] }]),
            "tags,log",
            "{}\n{\"tags\":[]}\n",
            "⚠ Option \"--fields\" names \"log\", which the output does not hold. The output holds id, tags.\n",
        ),
        (
            json!({}),
            "id",
            "{}\n",
            "⚠ Option \"--fields\" names \"id\", but the output holds no fields.\n",
        ),
        (json!([]), "id", "", ""),
        (
            json!({ "\u{E000}k": 1 }),
            "\u{E000}x",
            "{}\n",
            "⚠ Option \"--fields\" names \"\u{E000}x\", which the output does not hold. The output holds \u{E000}k.\n",
        ),
    ] {
        assert_eq!(
            saved(value, &jsonl(fields)).await,
            ran(0, stdout, stderr, 1)
        );
    }
}

#[tokio::test]
async fn the_first_row_decides_and_a_later_row_that_holds_the_field_prints_it() {
    let rows = vec![json!({ "id": 1 }), json!({ "id": 2, "log": "x" })];
    let warning = "⚠ Option \"--fields\" names \"log\", which the first row does not hold. The first row holds id.\n";
    assert_eq!(
        saved_rows(rows.clone(), &jsonl("id,log")).await,
        ran(0, "{\"id\":1}\n{\"id\":2,\"log\":\"x\"}\n", warning, 1)
    );
    assert_eq!(
        saved_rows(rows, &["--format", "json", "--fields", "log"]).await,
        ran(0, "[\n  {},\n  {\n    \"log\": \"x\"\n  }\n]\n", warning, 1)
    );
    assert_eq!(
        saved_rows(vec![json!({})], &jsonl("id")).await,
        ran(
            0,
            "{}\n",
            "⚠ Option \"--fields\" names \"id\", but the first row holds no fields.\n",
            1
        )
    );
}

/// Two rows, with a pause before the second that ends once stderr holds the warning.
struct Paused {
    process: Arc<MockProcess>,
    seen: Arc<Mutex<String>>,
    row: usize,
}

impl futures_core::Stream for Paused {
    type Item = Result<Value, loomcli_core::Error>;

    fn poll_next(
        mut self: std::pin::Pin<&mut Self>,
        context: &mut std::task::Context<'_>,
    ) -> std::task::Poll<Option<Self::Item>> {
        use std::task::Poll;
        if self.row == 1 {
            let written = self.process.stderr_text();
            if written.is_empty() {
                context.waker().wake_by_ref();
                return Poll::Pending;
            }
            *self.seen.lock().unwrap() = written;
        }
        self.row += 1;
        Poll::Ready((self.row <= 2).then(|| Ok(json!({ "id": self.row }))))
    }
}

#[tokio::test]
async fn the_warning_about_a_row_is_written_while_the_source_is_still_open() {
    let process = process(&[&["save"][..], &jsonl("log")].concat());
    let seen = Arc::new(Mutex::new(String::new()));
    let text = View::new(|_: &[Value], _: &ViewContext| "text\n".to_owned());
    let (reader, held) = (Arc::clone(&process), Arc::clone(&seen));
    let command = Command::new("save")
        .rows(RowViews::<Value>::new().view("text", text))
        .action(move |ctx: Context<NoInputs, RowsResult<Value>>| {
            let source = Paused {
                process: Arc::clone(&reader),
                seen: Arc::clone(&held),
                row: 0,
            };
            async move { ctx.out.results(RowSource::stream(source)).await }
        });
    let application = Application::new("app").plugins(plugins()).command(command);
    let run =
        application.run(RunOptions::new().process(Arc::clone(&process) as Arc<dyn ProcessHandle>));
    let code = tokio::time::timeout(std::time::Duration::from_secs(10), run)
        .await
        .expect("the warning reaches stderr before the second row");
    assert_eq!(code.get(), 0);
    assert_eq!(
        *seen.lock().unwrap(),
        "⚠ Option \"--fields\" names \"log\", which the first row does not hold. The first row holds id.\n"
    );
}

#[tokio::test]
async fn a_value_that_is_not_an_object_is_printed_unchanged_with_one_warning() {
    let warning = |kind: &str| {
        format!(
            "⚠ Option \"--fields\" selects fields of objects, but the output holds {kind}, which is printed unchanged.\n"
        )
    };
    for (value, kind, stdout) in [
        (Value::Null, "null", "null\n"),
        (json!("done"), "a string", "\"done\"\n"),
        (json!(3), "a number", "3\n"),
        (json!(true), "a Boolean", "true\n"),
    ] {
        assert_eq!(
            saved(value, &jsonl("id")).await,
            ran(0, stdout, &warning(kind), 1)
        );
    }
    let mixed = vec![json!({ "id": 1, "title": "a" }), json!("x"), json!([2])];
    let expected = ran(0, "{\"id\":1}\n\"x\"\n[2]\n", &warning("a string"), 1);
    assert_eq!(
        saved(Value::Array(mixed.clone()), &jsonl("id")).await,
        expected
    );
    assert_eq!(saved_rows(mixed, &jsonl("id")).await, expected);
}

#[tokio::test]
async fn an_invocation_by_name_warns_with_the_declared_name() {
    let application = Application::new("app")
        .plugins(plugins())
        .command(save(json!({ "id": 1 }), Arc::default()));
    let outcome = application
        .invoke(
            &["save"],
            InvocationValues::new()
                .option("fields", vec!["log"])
                .option("format", "jsonl"),
            InvokeOptions::new(),
            Some(mock_process(MockFields::new())),
        )
        .await;
    let InvocationOutcome::Completed {
        output, messages, ..
    } = outcome
    else {
        panic!("expected a completed run: {outcome:?}");
    };
    assert_eq!(output, "{}\n");
    assert_eq!(
        messages,
        "⚠ Option \"fields\" names \"log\", which the output does not hold. The output holds id.\n"
    );
}

#[tokio::test]
async fn a_mistake_seen_before_the_action_still_exits_2_and_writes_nothing() {
    for argv in [["--format", "text", "--fields", "id"], jsonl("id,")] {
        let outcome = saved(json!({ "id": 1 }), &argv).await;
        assert_eq!(
            (outcome.status, outcome.writes, outcome.stdout.as_str()),
            (2, 0, "")
        );
    }
}

#[tokio::test]
async fn a_message_the_action_writes_after_its_result_follows_the_warning() {
    let process = process(&[&["save"][..], &jsonl("id,log")].concat());
    let text = View::new(|_: &Value, _: &ViewContext| "text\n".to_owned());
    let command = Command::new("save")
        .result(ResultViews::new().view("text", text))
        .action(|ctx: Context<NoInputs, ValueResult<Value>>| async move {
            ctx.out.results(json!({ "id": 1 })).await?;
            ctx.out.success("Saved.").await
        });
    Application::new("app")
        .plugins(plugins())
        .command(command)
        .run(RunOptions::new().process(Arc::clone(&process) as Arc<dyn ProcessHandle>))
        .await;
    assert_eq!(
        process.stderr_text(),
        "⚠ Option \"--fields\" names \"log\", which the output does not hold. The output holds id.\n✔ Saved.\n"
    );
}

#[tokio::test]
async fn a_source_that_never_yields_still_gets_the_warning_before_its_second_row() {
    let process = process(&[&["save"][..], &jsonl("log")].concat());
    let seen = Arc::new(Mutex::new(Vec::new()));
    let text = View::new(|_: &[Value], _: &ViewContext| "text\n".to_owned());
    let (reader, held) = (Arc::clone(&process), Arc::clone(&seen));
    let command = Command::new("save")
        .rows(RowViews::<Value>::new().view("text", text))
        .action(move |ctx: Context<NoInputs, RowsResult<Value>>| {
            let (reader, held) = (Arc::clone(&reader), Arc::clone(&held));
            let rows = (1..=2).map(move |id| {
                held.lock().unwrap().push(reader.stderr_text());
                json!({ "id": id })
            });
            async move { ctx.out.results(RowSource::iter(rows)).await }
        });
    Application::new("app")
        .plugins(plugins())
        .command(command)
        .run(RunOptions::new().process(Arc::clone(&process) as Arc<dyn ProcessHandle>))
        .await;
    assert_eq!(
        *seen.lock().unwrap(),
        [
            "",
            "⚠ Option \"--fields\" names \"log\", which the first row does not hold. The first row holds id.\n"
        ]
    );
}
