//! Ports the argv cases of `content.test.ts`: lazy file and stdin handles, the stdin target's `-`,
//! source counts with appended stdin, a standalone stdin declaration, and the path rules (a
//! trailing slash, `..` after a symlink). Files are written under Cargo's per-target temporary
//! directory, and the mock's working directory points there.

use std::path::PathBuf;
use std::sync::Arc;

use crate::support::{Ran, run_with};
use loomcli_core::{
    Application, Arg, Content, ContentKind, Context, Done, NoInputs, NoResult, Opt, ProcessHandle,
    Stdin,
};
use loomcli_testing::{MockFields, MockTerminal, StreamName, mock_process};
use serde_json::{Value, json};

type App = Application<NoInputs, NoResult, Done>;

/// A fresh directory for one test.
fn directory(name: &str) -> PathBuf {
    let root = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join(format!("content-{name}"));
    let _ = std::fs::remove_dir_all(&root);
    std::fs::create_dir_all(&root).expect("the directory is created");
    root
}

/// One handle as the reference's fixture prints it.
async fn described(content: &Content, with_path: bool) -> Value {
    let kind = match &content.kind {
        ContentKind::File { .. } => "file",
        ContentKind::Stdin => "stdin",
        _ => "other",
    };
    let text = content.text().await.unwrap_or_default();
    let mut record = json!({ "kind": kind, "name": content.name });
    if with_path && let ContentKind::File { path } = &content.kind {
        record["path"] = json!(path);
    }
    record["text"] = json!(text);
    record
}

/// `fileApplication`: one required content argument, printed with its path and text.
fn file_application() -> App {
    Application::new("content")
        .argument(
            "file",
            Arg::content().description("The source to read.").required(),
        )
        .action(|ctx: Context| async move {
            let file: Option<Content> = ctx.argument("file")?;
            let line = match file {
                Some(file) => described(&file, true).await,
                None => Value::Null,
            };
            ctx.out.print(&line.to_string()).await
        })
}

#[tokio::test]
async fn a_content_argument_checks_a_path_and_hands_its_action_a_lazy_file_handle() {
    let root = directory("lazy");
    let path = root.join("input.txt");
    std::fs::write(&path, "hello\n").expect("the file is written");
    let path = path.to_string_lossy().into_owned();
    let ran = run_with(&file_application(), MockFields::new().argv([path.as_str()])).await;
    assert_eq!(
        ran,
        Ran {
            status: 0,
            stdout: format!(
                "{}\n",
                json!({ "kind": "file", "name": path, "path": path, "text": "hello\n" })
            ),
            stderr: String::new(),
        }
    );
}

#[tokio::test]
async fn file_content_can_stop_after_a_header_and_reopen_its_sources() {
    let root = directory("header");
    let size = 2 * 1024 * 1024;
    let paths: Vec<String> = ["a.txt", "b.txt", "c.txt", "d.txt"]
        .iter()
        .map(|name| {
            let path = root.join(name);
            std::fs::write(&path, "x".repeat(size)).expect("the file is written");
            path.to_string_lossy().into_owned()
        })
        .collect();
    let app = Application::new("content")
        .argument("files", Arg::content().variadic().required())
        .action(|ctx: Context| async move {
            let files: Vec<Content> = ctx.argument("files")?;
            let mut lengths = Vec::new();
            for _ in 0..10 {
                let mut round = Vec::new();
                for file in &files {
                    // Read a header from one stream, then drop it and read the file whole afresh.
                    let mut header = [0_u8; 16];
                    let read = file.stream().read(&mut header).await?;
                    assert_eq!(read, 16);
                    round.push(file.bytes().await?.len());
                }
                lengths.push(round);
            }
            ctx.out.print(&json!(lengths).to_string()).await
        });
    let ran = run_with(
        &app,
        MockFields::new().argv(paths.iter().map(String::as_str)),
    )
    .await;
    assert_eq!((ran.status, ran.stderr.as_str()), (0, ""));
    let lengths: Vec<Vec<usize>> = serde_json::from_str(ran.stdout.trim()).unwrap_or_default();
    assert_eq!(lengths.len(), 10);
    for round in lengths {
        assert_eq!(round, [size, size, size, size]);
    }
}

#[tokio::test]
async fn a_stdin_only_declaration_hands_the_action_a_lazy_stdin_handle() {
    let app = Application::new("content")
        .stdin(Stdin::new().description("The event stream.").required())
        .action(|ctx: Context| async move {
            let text = match &ctx.stdin {
                Some(stdin) => stdin.text().await?,
                None => String::new(),
            };
            ctx.out.print(&text).await
        });
    assert_eq!(
        run_with(&app, MockFields::new().stdin("events\n")).await,
        Ran {
            status: 0,
            stdout: "events\n".to_owned(),
            stderr: String::new(),
        }
    );
}

/// A keyboard on stdin with nothing typed, and both output streams piped.
fn keyboard() -> MockTerminal {
    MockTerminal::new(80, 24)
        .streams(Vec::<StreamName>::new())
        .keys(Vec::<&str>::new())
}

#[tokio::test]
async fn missing_stdin_joins_other_missing_inputs_in_one_failure() {
    let app = Application::new("content")
        .stdin(Stdin::new().description("The event stream.").required())
        .option("name", Opt::string().description("The name.").required())
        .action(|_: Context| async { Ok(()) });
    let ran = run_with(&app, MockFields::new().terminal(keyboard())).await;
    assert_eq!(
        ran,
        Ran {
            status: 2,
            stdout: String::new(),
            stderr: "content: Stdin: Expected at least 1 readable source.\n\
                     content: Option \"--name\" is required. Supply a value.\n"
                .to_owned(),
        }
    );
}

#[tokio::test]
async fn stdin_problems_retain_their_declaration_position_among_other_input_problems() {
    let app = Application::new("content")
        .option(
            "first",
            Opt::string()
                .description("Declared before stdin.")
                .required(),
        )
        .option(
            "unused",
            Opt::boolean().description("An input that reports no problem."),
        )
        .stdin(Stdin::new().description("The input stream.").required())
        .option("name", Opt::string().description("The name.").required())
        .action(|_: Context| async { Ok(()) });
    let ran = run_with(&app, MockFields::new().terminal(keyboard())).await;
    assert_eq!(
        ran.stderr,
        "content: Option \"--first\" is required. Supply a value.\n\
         content: Stdin: Expected at least 1 readable source.\n\
         content: Option \"--name\" is required. Supply a value.\n"
    );
}

/// The collection application: a required variadic content argument that claims stdin.
fn collection(max: Option<usize>) -> App {
    let files = Arg::content()
        .description("The sources to read.")
        .required()
        .stdin()
        .variadic();
    let files = match max {
        Some(max) => files.max(max),
        None => files,
    };
    Application::new("content")
        .argument("files", files)
        .action(|ctx: Context| async move {
            let files: Vec<Content> = ctx.argument("files")?;
            let mut sources = Vec::new();
            for file in &files {
                sources.push(described(file, false).await);
            }
            ctx.out.print(&json!(sources).to_string()).await
        })
}

#[tokio::test]
async fn repeated_dash_entries_read_the_same_stdin_at_its_current_position() {
    let ran = run_with(
        &collection(None),
        MockFields::new().argv(["-", "-"]).stdin("one\n"),
    )
    .await;
    assert_eq!((ran.status, ran.stderr.as_str()), (0, ""));
    assert_eq!(
        serde_json::from_str::<Value>(ran.stdout.trim()).unwrap_or(Value::Null),
        json!([
            { "kind": "stdin", "name": "stdin", "text": "one\n" },
            { "kind": "stdin", "name": "stdin", "text": "" },
        ])
    );
}

#[tokio::test]
async fn a_content_collection_appends_piped_stdin_after_the_supplied_files() {
    let root = directory("collection");
    let path = root.join("input.txt");
    std::fs::write(&path, "file\n").expect("the file is written");
    let path = path.to_string_lossy().into_owned();
    let ran = run_with(
        &collection(None),
        MockFields::new().argv([path.as_str()]).stdin("pipe\n"),
    )
    .await;
    assert_eq!(
        ran,
        Ran {
            status: 0,
            stdout: format!(
                "{}\n",
                json!([
                    { "kind": "file", "name": path, "text": "file\n" },
                    { "kind": "stdin", "name": "stdin", "text": "pipe\n" },
                ])
            ),
            stderr: String::new(),
        }
    );
}

#[tokio::test]
async fn a_collection_maximum_includes_automatically_appended_stdin() {
    let root = directory("maximum");
    let path = root.join("input.txt");
    std::fs::write(&path, "file").expect("the file is written");
    let path = path.to_string_lossy().into_owned();
    let ran = run_with(
        &collection(Some(1)),
        MockFields::new().argv([path.as_str()]).stdin("pipe"),
    )
    .await;
    assert_eq!(
        ran,
        Ran {
            status: 2,
            stdout: String::new(),
            stderr: "content: Argument \"files\": Expected at most 1 readable source.\n".to_owned(),
        }
    );
}

#[tokio::test]
async fn an_explicit_dash_at_a_terminal_is_an_input_error() {
    let ran = run_with(
        &collection(None),
        MockFields::new().argv(["-"]).terminal(keyboard()),
    )
    .await;
    assert_eq!(ran.status, 2);
    assert_eq!(
        ran.stderr,
        "content: Argument \"files\" at 0: Expected piped or redirected stdin.\n"
    );
}

#[tokio::test]
async fn only_the_stdin_target_accepts_a_dash() {
    let app = Application::new("content")
        .argument("files", Arg::content().variadic())
        .action(|_: Context| async { Ok(()) });
    let ran = run_with(&app, MockFields::new().argv(["-"]).stdin("pipe")).await;
    assert_eq!(
        ran.stderr,
        "content: Argument \"files\" at 0: This input accepts file paths only. Use ./- for a file named -.\n"
    );
}

/// `scalarApplication`: one required content option that claims stdin, printing its text.
fn scalar() -> App {
    Application::new("content")
        .option(
            "file",
            Opt::content().description("The source.").required().stdin(),
        )
        .action(|ctx: Context| async move {
            let file: Option<Content> = ctx.option("file")?;
            let text = match file {
                Some(file) => file.text().await?,
                None => String::new(),
            };
            ctx.out.print(&text).await
        })
}

#[tokio::test]
async fn a_scalar_content_option_uses_its_supplied_file_and_leaves_piped_stdin_unread() {
    let root = directory("scalar");
    std::fs::write(root.join("input.txt"), "file").expect("the file is written");
    let ran = run_with(
        &scalar(),
        MockFields::new()
            .argv(["--file", "input.txt"])
            .cwd(&root)
            .stdin("pipe"),
    )
    .await;
    assert_eq!(
        ran,
        Ran {
            status: 0,
            stdout: "file\n".to_owned(),
            stderr: String::new(),
        }
    );
}

#[tokio::test]
async fn content_reads_dot_dot_after_following_a_directory_symlink() {
    let root = directory("symlink");
    std::fs::create_dir_all(root.join("real").join("child")).expect("the directory is created");
    std::fs::write(root.join("real").join("target.txt"), "followed").expect("written");
    std::fs::write(root.join("target.txt"), "lexical").expect("written");
    std::os::unix::fs::symlink(root.join("real").join("child"), root.join("link"))
        .expect("the link is made");
    let ran = run_with(
        &scalar(),
        MockFields::new()
            .argv(["--file", "link/../target.txt"])
            .cwd(&root),
    )
    .await;
    assert_eq!(
        ran,
        Ran {
            status: 0,
            stdout: "followed\n".to_owned(),
            stderr: String::new(),
        }
    );
}

#[tokio::test]
async fn a_trailing_slash_cannot_turn_a_file_operand_into_another_source() {
    let root = directory("slash");
    std::fs::write(root.join("file.txt"), "file").expect("the file is written");
    let ran = run_with(
        &scalar(),
        MockFields::new().argv(["--file", "file.txt/"]).cwd(&root),
    )
    .await;
    assert_eq!(
        ran,
        Ran {
            status: 2,
            stdout: String::new(),
            stderr: "content: Option \"--file\": Expected a readable file that exists.\n"
                .to_owned(),
        }
    );
}

#[tokio::test]
async fn content_preparation_leaves_an_open_stdin_unread_when_another_input_fails() {
    let app = Application::new("content")
        .argument(
            "files",
            Arg::content()
                .description("The sources.")
                .required()
                .stdin()
                .variadic(),
        )
        .option("name", Opt::string().description("The name.").required())
        .action(|_: Context| async { Ok(()) });
    let process = mock_process(MockFields::new().stdin("unread"));
    let code = app
        .run(loomcli_core::RunOptions::new().process(Arc::clone(&process) as _))
        .await;
    assert_eq!(code.get(), 2);
    assert!(
        process
            .stderr_text()
            .contains("Option \"--name\" is required.")
    );
    // Preparation probed stdin without reading it, so every byte is still there.
    let mut buffer = [0_u8; 16];
    let read = process.stdin().read(&mut buffer).await.unwrap_or(0);
    assert_eq!(&buffer[..read], b"unread");
}

#[tokio::test]
async fn an_omitted_optional_content_input_reads_absent_or_empty() {
    let app = Application::new("content")
        .option("file", Opt::content())
        .option("more", Opt::content().multiple())
        .action(|ctx: Context| async move {
            let file: Option<Content> = ctx.option("file")?;
            let more: Vec<Content> = ctx.option("more")?;
            ctx.out
                .print(&json!({ "file": file.is_some(), "more": more.len() }).to_string())
                .await
        });
    let ran = run_with(&app, MockFields::new()).await;
    assert_eq!(ran.stdout, "{\"file\":false,\"more\":0}\n");
}

// content.test.ts: the invocations by name.

#[tokio::test]
async fn a_named_content_argument_checks_a_path_and_hands_its_action_a_lazy_file_handle() {
    let root = directory("by-name-file");
    let path = root.join("input.txt");
    std::fs::write(&path, "hello\n").unwrap();
    let path = path.to_string_lossy().into_owned();
    let outcome = file_application()
        .invoke(
            &[],
            loomcli_core::InvocationValues::new().arg("file", path.as_str()),
            loomcli_core::InvokeOptions::<loomcli_core::Error>::new(),
            Some(mock_process(MockFields::new().cwd(&root)) as _),
        )
        .await;
    let loomcli_core::InvocationOutcome::Completed {
        output, messages, ..
    } = outcome
    else {
        panic!("the call completes");
    };
    assert_eq!(messages, "");
    assert_eq!(
        output,
        format!(
            "{}\n",
            json!({ "kind": "file", "name": path, "path": path, "text": "hello\n" })
        )
    );
}

#[tokio::test]
async fn stdin_problems_retain_their_declaration_position_among_other_input_problems_by_name() {
    let app: App = Application::new("content")
        .description("Report input problems in order.")
        .option(
            "unused",
            Opt::boolean().description("An input that reports no problem."),
        )
        .stdin(Stdin::new().description("The input stream.").required())
        .option("name", Opt::string().description("The name.").required())
        .action(|_: Context| async { Ok(()) });
    let outcome = app
        .invoke(
            &[],
            loomcli_core::InvocationValues::new(),
            loomcli_core::InvokeOptions::new().failure(
                |failure: &dyn loomcli_core::Failure, _: &loomcli_core::InvokeFailure| {
                    failure
                        .downcast_ref::<loomcli_core::InputError>()
                        .map(|input| {
                            input
                                .problems()
                                .iter()
                                .map(|problem| match problem {
                                    loomcli_core::InputProblem::Missing { input, spelling } => {
                                        json!({ "input": input, "reason": "missing", "spelling": spelling })
                                    }
                                    _ => Value::Null,
                                })
                                .collect::<Vec<_>>()
                        })
                        .unwrap_or_default()
                },
            ),
            Some(mock_process(MockFields::new()) as _),
        )
        .await;
    let loomcli_core::InvocationOutcome::Failed { failure, .. } = outcome else {
        panic!("the call fails");
    };
    assert_eq!(
        Value::Array(failure),
        json!([
            {
                "input": { "global": false, "kind": "stdin", "name": "stdin" },
                "reason": "missing",
                "spelling": "stdin",
            },
            { "input": { "global": false, "kind": "option", "name": "name" }, "reason": "missing", "spelling": "name" },
        ])
    );
}

/// Runs `probes` while another thread looks up the same descriptor path. Every process on Darwin
/// shares one vnode per descriptor number, and a lookup of it disturbs a `stat` in progress.
#[cfg(unix)]
async fn while_looked_up<T>(path: &str, probes: impl Future<Output = T>) -> T {
    use std::sync::atomic::{AtomicBool, Ordering};
    let done = Arc::new(AtomicBool::new(false));
    let lookups = std::thread::spawn({
        let (done, path) = (Arc::clone(&done), path.to_owned());
        move || {
            while !done.load(Ordering::Relaxed) {
                let _ = std::fs::metadata(&path);
            }
        }
    });
    let result = probes.await;
    done.store(true, Ordering::Relaxed);
    lookups.join().unwrap();
    result
}

/// One call names the same pipe many times, so its probes meet a lookup in progress.
#[cfg(unix)]
#[tokio::test]
async fn a_content_path_accepts_an_open_descriptor_while_others_look_it_up() {
    use std::os::fd::AsRawFd;
    let (reader, _writer) = std::io::pipe().unwrap();
    let path = format!("/dev/fd/{}", reader.as_raw_fd());
    let app = Application::new("content")
        .argument("files", Arg::content().variadic().required())
        .action(|ctx: Context| async move {
            let files: Vec<Content> = ctx.argument("files")?;
            ctx.out.print(&files.len().to_string()).await
        });
    let fields = MockFields::new().argv(std::iter::repeat_n(path.as_str(), 10_000));
    let ran = while_looked_up(&path, run_with(&app, fields)).await;
    assert_eq!(
        ran,
        Ran {
            status: 0,
            stdout: "10000\n".to_owned(),
            stderr: String::new(),
        }
    );
}

#[cfg(unix)]
#[tokio::test]
async fn a_content_path_to_a_closed_descriptor_is_an_input_error() {
    let ran = run_with(
        &file_application(),
        MockFields::new().argv(["/dev/fd/1000000"]),
    )
    .await;
    assert_eq!(
        ran,
        Ran {
            status: 2,
            stdout: String::new(),
            stderr: "content: Argument \"file\": Expected a readable file that exists.\n"
                .to_owned(),
        }
    );
}

/// Names the path the child process below reads as a content input.
#[cfg(unix)]
const CHILD_PATH: &str = "LOOM_CONTENT_CHILD_PATH";

/// Set when the child process holds every descriptor its limit allows while it invokes.
#[cfg(unix)]
const CHILD_FULL: &str = "LOOM_CONTENT_CHILD_FULL";

/// The child process of the cases below, and nothing in an ordinary run. It invokes by name on the
/// real process, whose stdin the shell piped, and prints each distinct outcome as its exit code,
/// stdout, and stderr, then what stdin still holds.
#[cfg(unix)]
#[tokio::test]
async fn named_content_child() {
    let Ok(path) = std::env::var(CHILD_PATH) else {
        return;
    };
    let _held: Vec<std::fs::File> = if std::env::var_os(CHILD_FULL).is_some() {
        std::iter::from_fn(|| std::fs::File::open("/dev/null").ok()).collect()
    } else {
        Vec::new()
    };
    let mut outcomes = Vec::new();
    while_looked_up("/dev/fd/0", async {
        for _ in 0..200 {
            let outcome = file_application()
                .invoke(
                    &[],
                    loomcli_core::InvocationValues::new().arg("file", path.as_str()),
                    loomcli_core::InvokeOptions::<loomcli_core::Error>::new(),
                    None,
                )
                .await;
            let outcome = match outcome {
                loomcli_core::InvocationOutcome::Completed {
                    output, messages, ..
                } => json!([0, output, messages]),
                loomcli_core::InvocationOutcome::Failed {
                    exit_code,
                    output,
                    messages,
                    ..
                } => json!([exit_code.get(), output, messages]),
                _ => panic!("nothing cancels the call"),
            };
            if !outcomes.contains(&outcome) {
                outcomes.push(outcome);
            }
        }
    })
    .await;
    let remaining = std::io::read_to_string(std::io::stdin()).unwrap();
    println!("RESULT:{}", json!([outcomes, remaining]));
}

/// Requires every call by name on `path` to be rejected with stdin left unread. The case needs a
/// real descriptor 0, so this test binary starts again under `script`, with a pipe as its stdin.
#[cfg(unix)]
fn rejects_process_stdin(path: &std::path::Path, script: &str, env: &[(&str, &str)]) {
    let child = std::process::Command::new("/bin/sh")
        .args(["-c", script, "sh"])
        .arg(std::env::current_exe().unwrap())
        .args(["--exact", "content::named_content_child", "--nocapture"])
        .env(CHILD_PATH, path)
        .envs(env.iter().copied())
        .output()
        .unwrap();
    let stdout = String::from_utf8_lossy(&child.stdout);
    let (_, report) = stdout
        .split_once("RESULT:")
        .unwrap_or_else(|| panic!("the child reports: {child:?}"));
    let report: Value = serde_json::from_str(report.lines().next().unwrap()).unwrap();
    let rejected = "content: Argument \"file\": Expected a readable file that exists.\n";
    assert_eq!(report, json!([[[2, "", rejected]], "transport sentinel\n"]));
}

#[cfg(unix)]
#[test]
fn a_named_content_path_cannot_read_process_stdin_through_a_symlink() {
    let link = directory("by-name-stdin-link").join("input");
    std::os::unix::fs::symlink("/dev/stdin", &link).unwrap();
    rejects_process_stdin(&link, r#"printf "transport sentinel\n" | "$@""#, &[]);
}

/// A server reaches its descriptor limit under load. The case runs on Linux alone, because
/// `Application::invoke` resolves the working directory on each call, which takes a descriptor on
/// Darwin and fails before the path is probed. A server's own calls do reach the probe there.
#[cfg(target_os = "linux")]
#[test]
fn a_named_content_path_cannot_read_process_stdin_at_the_descriptor_limit() {
    rejects_process_stdin(
        std::path::Path::new("/dev/stdin"),
        r#"ulimit -n 64; printf "transport sentinel\n" | "$@""#,
        &[(CHILD_FULL, "1")],
    );
}
