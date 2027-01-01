//! Update notices of an application Cargo installed from crates.io: `self-update --refresh-notice`
//! reads the crate's file in the index and writes the cache, and the next run at a terminal names
//! the newer version with its `cargo install` command. The index is a fake transport.

#![allow(clippy::unwrap_used)]

use std::fs;
use std::io;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime};

use loomcli_core::{
    Application, BoxFuture, Build, Command, Context, Installation, Plugin, ProcessHandle, Release,
    ReleaseFacts, RunOptions,
};
use loomcli_plugins::self_update::{Transport, TransportResponse, self_update};
use loomcli_plugins::verbose::verbose;
use loomcli_testing::{MockFields, MockProcess, MockTerminal, ProgramAnswer, mock_process};
use serde_json::{Value, json};

use crate::self_update_support::{Ran, Sandbox, sandbox_with};

const CRATES_IO: &str = "registry+https://github.com/rust-lang/crates.io-index";
const INDEX_FILE: &str = "https://index.crates.io/no/te/notes-cli";
const ADDED: &str = "✔ Added note 12.\n";
const NOTICE: &str = "ℹ notes 1.5.1 is available on the stable channel. Run cargo install notes-cli@1.5.1 to update from 1.5.0.\n";

/// When the runs' clock stands, 2026-08-18T12:00:00Z.
fn checked_at() -> SystemTime {
    SystemTime::UNIX_EPOCH + Duration::from_secs(1_787_054_400)
}

/// The crates.io index as the plugin's transport: one answer for every URL, each one recorded.
#[derive(Clone)]
struct Index {
    status: u16,
    body: String,
    requests: Arc<Mutex<Vec<String>>>,
}

impl Index {
    fn answering(status: u16, body: impl Into<String>) -> Self {
        Self {
            status,
            body: body.into(),
            requests: Arc::default(),
        }
    }

    /// An index file with one line per version, `true` for a yanked one.
    fn listing(versions: &[(&str, bool)]) -> Self {
        let lines: String = versions
            .iter()
            .map(|(version, yanked)| {
                json!({"name": "notes-cli", "vers": version, "deps": [], "yanked": yanked})
                    .to_string()
                    + "\n"
            })
            .collect();
        Self::answering(200, lines)
    }

    fn requests(&self) -> Vec<String> {
        self.requests.lock().unwrap().clone()
    }
}

impl Transport for Index {
    fn get(&self, url: &str) -> BoxFuture<'static, io::Result<TransportResponse>> {
        self.requests.lock().unwrap().push(url.to_owned());
        let answer = TransportResponse::new(self.status).body(self.body.clone().into_bytes());
        Box::pin(async move { Ok(answer) })
    }
}

/// A plain `cargo install`: a source build, with no release group.
fn installed(version: &str) -> ReleaseFacts {
    ReleaseFacts::new(Build::Source).installation(Installation::cargo(
        "/fixture/notes",
        "notes-cli",
        version,
        CRATES_IO,
    ))
}

/// Runs `notes ...argv` at a wide terminal, and counts the refreshes it started.
async fn run(sandbox: &Sandbox, index: &Index, facts: ReleaseFacts, argv: &[&str]) -> (Ran, usize) {
    run_at(checked_at(), sandbox, index, facts, argv).await
}

/// `run` with the run's clock standing at `now`.
async fn run_at(
    now: SystemTime,
    sandbox: &Sandbox,
    index: &Index,
    facts: ReleaseFacts,
    argv: &[&str],
) -> (Ran, usize) {
    let process = mock_process(
        MockFields::new()
            .argv(argv.iter().copied())
            .now(now)
            .platform("linux")
            .home(sandbox.home.clone())
            .env("XDG_CACHE_HOME", sandbox.cache_home.to_str().unwrap())
            .env("NO_COLOR", "1")
            .terminal(MockTerminal::new(400, 24))
            .program(["notice-refresh"])
            .script("notice-refresh", |_| async { Ok(ProgramAnswer::new()) })
            .release(facts),
    );
    let plugin = self_update().transport(index.clone()).plugin();
    let ran = run_on(&process, plugin).await;
    (ran, process.calls().len())
}

/// Runs `notes` on `process`, with `plugin` as its self-update.
async fn run_on(process: &Arc<MockProcess>, plugin: Plugin) -> Ran {
    let code = Application::new("notes")
        .plugins((verbose(), plugin))
        .command(
            Command::new("add")
                .action(|ctx: Context| async move { ctx.out.success("Added note 12.").await }),
        )
        .run(RunOptions::new().process(Arc::clone(process) as Arc<dyn ProcessHandle>))
        .await;
    Ran {
        status: code.get(),
        stdout: process.stdout_text(),
        stderr: process.stderr_text(),
    }
}

async fn refresh(sandbox: &Sandbox, index: &Index, facts: ReleaseFacts) -> Ran {
    run(sandbox, index, facts, &["self-update", "--refresh-notice"])
        .await
        .0
}

/// A run that exits with `status`, writes `stderr`, and leaves stdout empty.
fn wrote(status: u8, stderr: &str) -> Ran {
    Ran {
        status,
        stdout: String::new(),
        stderr: stderr.to_owned(),
    }
}

fn cache(sandbox: &Sandbox) -> Value {
    serde_json::from_str(&fs::read_to_string(&sandbox.file).unwrap()).unwrap()
}

#[tokio::test]
async fn a_cargo_installed_source_build_learns_of_a_newer_version_from_the_index() {
    let sandbox = sandbox_with("notes");
    let index = Index::listing(&[("1.5.0", false), ("1.5.1", false)]);

    assert_eq!(
        refresh(&sandbox, &index, installed("1.5.0")).await,
        wrote(0, "")
    );
    assert_eq!(index.requests(), [INDEX_FILE]);
    let written = cache(&sandbox);
    assert_eq!(written["crate"], "notes-cli");
    assert_eq!(written["channel"], "stable");
    assert_eq!(written["latest"], "1.5.1");
    assert_eq!(written.get("repository"), None);

    let (ran, refreshes) = run(&sandbox, &index, installed("1.5.0"), &["add"]).await;
    assert_eq!(ran, wrote(0, &format!("{ADDED}{NOTICE}")));
    assert_eq!(refreshes, 0);
}

#[tokio::test]
async fn the_runs_clock_dates_the_check_and_decides_when_the_next_one_is_due() {
    const HOUR: Duration = Duration::from_secs(3_600);
    let sandbox = sandbox_with("notes");
    let index = Index::listing(&[("1.5.0", false)]);
    refresh(&sandbox, &index, installed("1.5.0")).await;
    assert_eq!(cache(&sandbox)["checked"], "2026-08-18T12:00:00.000Z");

    for (hours, due) in [(23, 0), (24, 1)] {
        let now = checked_at() + HOUR * hours;
        let (ran, refreshes) = run_at(now, &sandbox, &index, installed("1.5.0"), &["add"]).await;
        assert_eq!(ran, wrote(0, ADDED));
        assert_eq!(refreshes, due, "{hours} hours after the check");
    }
}

#[tokio::test]
async fn a_release_build_cargo_installed_reads_the_index_and_ignores_its_tag_prefix() {
    let sandbox = sandbox_with("notes");
    let index = Index::listing(&[("1.5.1", false)]);
    let facts = || {
        ReleaseFacts::new(Build::Distributed)
            .release(Release::new("1.5.0", "acme/tools").tag_prefix("notes/"))
            .installation(Installation::cargo(
                "/fixture/notes",
                "notes-cli",
                "1.5.0",
                CRATES_IO,
            ))
    };

    assert_eq!(refresh(&sandbox, &index, facts()).await, wrote(0, ""));
    assert_eq!(index.requests(), [INDEX_FILE]);
    assert_eq!(cache(&sandbox).get("tagPrefix"), None);

    let (ran, refreshes) = run(&sandbox, &index, facts(), &["add"]).await;
    assert_eq!(ran, wrote(0, &format!("{ADDED}{NOTICE}")));
    assert_eq!(refreshes, 0, "the cache is fresh for this copy");
}

#[tokio::test]
async fn the_refresh_takes_the_highest_version_on_the_channel_that_is_not_yanked() {
    let versions = [
        ("1.10.0", false),
        ("1.9.0", false),
        ("1.11.0", true),
        ("2.0.0-next.2", false),
        ("2.0.0-next.3", true),
        ("2.0.0-beta.1", false),
    ];
    for (running, listed, latest) in [
        ("1.5.0", &versions[..], json!("1.10.0")),
        ("2.0.0-next.1", &versions[..], json!("2.0.0-next.2")),
        ("1.10.0-next.1", &versions[..3], json!("1.10.0")),
        ("1.5.0", &versions[2..], Value::Null),
    ] {
        let sandbox = sandbox_with("notes");
        let index = Index::listing(listed);
        assert_eq!(
            refresh(&sandbox, &index, installed(running)).await,
            wrote(0, "")
        );
        assert_eq!(cache(&sandbox)["latest"], latest, "{running}");
    }
}

#[tokio::test]
async fn no_newer_version_and_no_crate_print_nothing() {
    for index in [
        Index::listing(&[("1.5.0", false), ("1.5.1", true)]),
        Index::answering(404, "Not Found"),
    ] {
        let sandbox = sandbox_with("notes");
        assert_eq!(
            refresh(&sandbox, &index, installed("1.5.0")).await,
            wrote(0, "")
        );
        let (ran, refreshes) = run(&sandbox, &index, installed("1.5.0"), &["add"]).await;
        assert_eq!(ran, wrote(0, ADDED));
        assert_eq!(refreshes, 0);
    }
}

#[tokio::test]
async fn a_failed_lookup_leaves_the_cache_and_the_next_run_alone() {
    let sandbox = sandbox_with("notes");
    let index = Index::answering(503, "Unavailable");

    // The run starts one refresh and writes `checked` first, so a failing index costs one lookup.
    let (ran, refreshes) = run(&sandbox, &index, installed("1.5.0"), &["add"]).await;
    assert_eq!(ran, wrote(0, ADDED));
    assert_eq!(refreshes, 1);
    let before = fs::read_to_string(&sandbox.file).unwrap();

    let failed = refresh(&sandbox, &index, installed("1.5.0")).await;
    let sentence =
        format!("notes could not download {INDEX_FILE} (503). Run self-update again later.\n");
    assert_eq!(failed, wrote(1, &sentence));
    assert_eq!(fs::read_to_string(&sandbox.file).unwrap(), before);

    let (ran, refreshes) = run(&sandbox, &index, installed("1.5.0"), &["add"]).await;
    assert_eq!(ran, wrote(0, ADDED));
    assert_eq!(refreshes, 0);
}

#[tokio::test]
async fn a_source_build_from_git_a_path_or_another_registry_makes_no_lookup() {
    for source in [
        "git+https://example.com/notes#123abc",
        "path+file:///src/notes",
        "sparse+https://cargo.example.com/index/",
    ] {
        let sandbox = sandbox_with("notes");
        let index = Index::listing(&[("1.5.1", false)]);
        let facts = || {
            ReleaseFacts::new(Build::Source).installation(Installation::cargo(
                "/fixture/notes",
                "notes-cli",
                "1.5.0",
                source,
            ))
        };
        let (ran, refreshes) = run(&sandbox, &index, facts(), &["add"]).await;
        assert_eq!(ran, wrote(0, ADDED), "{source}");
        assert_eq!(refreshes, 0, "{source}");
        let typed = refresh(&sandbox, &index, facts()).await;
        assert_eq!(
            typed,
            wrote(
                1,
                "notes has no release facts, so it cannot check for updates. Install a release build of notes, then try again.\n"
            )
        );
        assert!(index.requests().is_empty(), "{source}");
        assert!(!sandbox.file.exists(), "{source}");
    }
}

#[tokio::test]
async fn the_refresh_starts_with_the_name_the_application_gave_its_option() {
    let sandbox = sandbox_with("notes");
    let index = Index::listing(&[("1.5.1", false)]);
    let fields = |argv: &[&str]| {
        MockFields::new()
            .argv(argv.iter().copied())
            .now(checked_at())
            .platform("linux")
            .home(sandbox.home.clone())
            .env("XDG_CACHE_HOME", sandbox.cache_home.to_str().unwrap())
            .env("NO_COLOR", "1")
            .terminal(MockTerminal::new(400, 24))
            .program(["notice-refresh"])
            .script("notice-refresh", |_| async { Ok(ProgramAnswer::new()) })
            .release(installed("1.5.0"))
    };
    let plugin = || {
        let plugin = self_update().transport(index.clone()).plugin();
        plugin.with_options(|edits| {
            edits.named("refresh-notice").rename("look-again");
        })
    };
    let closed = plugin().with_options(|edits| {
        edits.named("refresh-notice").cli(false);
    });
    let removed = plugin().with_options(|edits| edits.named("refresh-notice").disable());
    for no_refresh in [closed, removed] {
        let restricted = mock_process(fields(&["add"]));
        assert_eq!(run_on(&restricted, no_refresh).await.status, 0);
        assert!(restricted.calls().is_empty());
        assert!(
            !sandbox.file.exists(),
            "a skipped refresh must not mark the cache fresh"
        );
    }

    let started = mock_process(fields(&["add"]));
    assert_eq!(run_on(&started, plugin()).await.status, 0);
    let calls = started.calls();
    assert_eq!(calls.len(), 1);
    let words: Vec<&str> = calls[0].args.iter().map(String::as_str).collect();
    assert_eq!(words, ["self-update", "--look-again"]);

    // The words it starts with are ones the application accepts.
    let child = mock_process(fields(&words));
    assert_eq!(run_on(&child, plugin()).await, wrote(0, ""));
    assert_eq!(cache(&sandbox)["latest"], "1.5.1");
}

#[tokio::test]
async fn a_refresh_without_cli_input_never_suggests_a_command_line_retry() {
    use loomcli_core::{InvocationOutcome, InvocationValues, InvokeOptions};
    let sandbox = sandbox_with("notes");
    std::fs::write(&sandbox.cache, "a file in the way").unwrap();
    let process = mock_process(
        MockFields::new()
            .now(checked_at())
            .platform("linux")
            .home(&sandbox.home)
            .env("XDG_CACHE_HOME", sandbox.cache_home.to_str().unwrap())
            .release(installed("1.5.0")),
    );
    let plugin = self_update()
        .transport(Index::listing(&[("1.5.1", false)]))
        .plugin()
        .with_options(|edits| {
            edits.named("refresh-notice").cli(false);
        });
    let app = Application::new("notes").plugins([plugin]);
    let answer = app
        .invoke(
            &["self-update"],
            InvocationValues::new().option("refresh-notice", true),
            InvokeOptions::new(),
            Some(process),
        )
        .await;
    let InvocationOutcome::Failed { messages, .. } = answer else {
        panic!("expected cache failure: {answer:?}");
    };
    assert!(
        messages.ends_with("Free space there or check its permissions.\n"),
        "{messages}"
    );
}
