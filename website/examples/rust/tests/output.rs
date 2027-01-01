use cookbook::items::{before, items, piped};
use loomcli_core::{Application, NoInputs, ProcessHandle, RunOptions, State};
use loomcli_testing::{MockFields, MockTerminal, mock_process};
use std::sync::Arc;

async fn run<R, S: State>(
    app: Application<NoInputs, R, S>,
    args: &[&str],
    terminal: bool,
) -> (u8, String, String) {
    let mut fields = MockFields::new().argv(args.iter().copied());
    if terminal {
        fields = fields.terminal(MockTerminal::new(80, 24));
    }
    let process = mock_process(fields);
    let status = app
        .run(RunOptions::new().process(Arc::clone(&process) as Arc<dyn ProcessHandle>))
        .await;
    (status.get(), process.stdout_text(), process.stderr_text())
}
fn ok(text: &str) -> (u8, String, String) {
    (0, text.to_owned(), String::new())
}
const TABLE: &str = "id  status\nA3  open\nB8  ready\n";
const JSON: &str = r#"[
  {
    "id": "A3",
    "status": "open"
  },
  {
    "id": "B8",
    "status": "ready"
  }
]
"#;

#[tokio::test]
async fn adding_formatter_preserves_the_table_and_errors_unless_a_caller_requests_json() {
    for terminal in [false, true] {
        assert_eq!(run(before(), &[], terminal).await, ok(TABLE));
        assert_eq!(run(items(), &[], terminal).await, ok(TABLE));
        let mistake = run(before(), &["--unknown"], terminal).await;
        assert_eq!(mistake.0, 2);
        assert!(mistake.1.is_empty() && mistake.2.contains("--unknown"));
        assert_eq!(run(items(), &["--unknown"], terminal).await, mistake);
        assert_eq!(
            run(items(), &["--format", "json"], terminal).await,
            ok(JSON)
        );
    }
}

#[tokio::test]
async fn piped_output_can_still_be_overridden() {
    assert_eq!(run(piped(), &[], true).await, ok(TABLE));
    assert_eq!(run(piped(), &[], false).await, ok(JSON));
    assert_eq!(run(piped(), &["--format", "table"], false).await, ok(TABLE));
}

#[tokio::test]
async fn fields_apply_to_every_row_and_a_missing_key_warns() {
    assert_eq!(
        run(items(), &["--format", "jsonl", "--fields", "id"], false).await,
        ok("{\"id\":\"A3\"}\n{\"id\":\"B8\"}\n")
    );
    let (status, out, err) = run(items(), &["--format", "jsonl", "--fields", "typo"], false).await;
    assert_eq!(status, 0);
    assert_eq!(out, "{}\n{}\n");
    assert!(err.contains("typo"));
}

#[tokio::test]
async fn json_lines_reach_the_caller_before_the_next_pull_even_if_it_fails() {
    use cookbook::items::Item;
    use cookbook::stream::{rows, stream};
    use loomcli_core::FatalError;
    use std::sync::Mutex;
    for encoding in ["jsonl", "json"] {
        let process = mock_process(MockFields::new().argv(["--format", encoding]));
        let reader = Arc::clone(&process);
        let between = Arc::new(Mutex::new(None));
        let seen = Arc::clone(&between);
        let app = stream(move || {
            let reader = Arc::clone(&reader);
            let seen = Arc::clone(&seen);
            (0..2).map(move |n| {
                if n == 0 {
                    Ok(Item {
                        id: "A3",
                        status: "open",
                    })
                } else {
                    *seen.lock().unwrap() = Some(reader.stdout_text());
                    Err(FatalError::new("The feed stopped. Retry the export.").into())
                }
            })
        });
        let status = app
            .run(RunOptions::new().process(Arc::clone(&process) as Arc<dyn ProcessHandle>))
            .await;
        let expected = if encoding == "jsonl" {
            "{\"id\":\"A3\",\"status\":\"open\"}\n"
        } else {
            ""
        };
        assert_eq!(between.lock().unwrap().as_deref(), Some(expected));
        assert_eq!(process.stdout_text(), expected);
        assert_eq!(status.get(), 1);
        assert_eq!(
            process.stderr_text(),
            concat!(
                r#"{"error":{"code":"fatal","exitCode":1,"message":"The feed stopped. Retry the export.","hints":[]}}"#,
                "\n"
            )
        );
    }
    assert_eq!(
        run(stream(rows), &["--format", "jsonl"], false).await,
        ok("{\"id\":\"A3\",\"status\":\"open\"}\n{\"id\":\"B8\",\"status\":\"ready\"}\n")
    );
}
