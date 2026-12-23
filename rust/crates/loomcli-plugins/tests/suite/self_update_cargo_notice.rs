//! Update notices of an application Cargo installed from crates.io: `self-update --refresh-notice`
//! reads the crate's file in the index and writes the cache, and the next run at a terminal names
//! the newer version with its `cargo install` command. The index is a fake transport.

#![allow(clippy::unwrap_used)]

use std::fs;
use std::io;
use std::sync::{Arc, Mutex};

use loomcli_core::{
    Application, BoxFuture, Build, Command, Context, Installation, ProcessHandle, Release,
    ReleaseFacts, RunOptions,
};
use loomcli_plugins::self_update::{Transport, TransportResponse, self_update};
use loomcli_plugins::verbose::verbose;
use loomcli_testing::{MockFields, MockTerminal, ProgramAnswer, mock_process};
use serde_json::{Value, json};

use crate::self_update_support::{Ran, Sandbox, sandbox_with};

const CRATES_IO: &str = "registry+https://github.com/rust-lang/crates.io-index";
const INDEX_FILE: &str = "https://index.crates.io/no/te/notes-cli";
const ADDED: &str = "✔ Added note 12.\n";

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
    let process = mock_process(
        MockFields::new()
            .argv(argv.iter().copied())
            .platform("linux")
            .home(sandbox.home.clone())
            .env("XDG_CACHE_HOME", sandbox.cache_home.to_str().unwrap())
            .env("NO_COLOR", "1")
            .terminal(MockTerminal::new(400, 24))
            .program(["notice-refresh"])
            .script("notice-refresh", |_| async { Ok(ProgramAnswer::new()) })
            .release(facts),
    );
    let code = Application::new("notes")
        .plugins((verbose(), self_update().transport(index.clone()).plugin()))
        .command(
            Command::new("add")
                .action(|ctx: Context| async move { ctx.out.success("Added note 12.").await }),
        )
        .run(RunOptions::new().process(Arc::clone(&process) as Arc<dyn ProcessHandle>))
        .await;
    let ran = Ran {
        status: code.get(),
        stdout: process.stdout_text(),
        stderr: process.stderr_text(),
    };
    (ran, process.calls().len())
}

async fn refresh(sandbox: &Sandbox, index: &Index, facts: ReleaseFacts) -> Ran {
    run(sandbox, index, facts, &["self-update", "--refresh-notice"])
        .await
        .0
}

fn silent() -> Ran {
    Ran {
        status: 0,
        stdout: String::new(),
        stderr: String::new(),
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
        silent()
    );
    assert_eq!(index.requests(), [INDEX_FILE]);
    let written = cache(&sandbox);
    assert_eq!(written["crate"], "notes-cli");
    assert_eq!(written["channel"], "stable");
    assert_eq!(written["latest"], "1.5.1");
    assert_eq!(written.get("repository"), None);

    let (ran, refreshes) = run(&sandbox, &index, installed("1.5.0"), &["add"]).await;
    assert_eq!(ran.status, 0);
    assert_eq!(
        ran.stderr,
        format!(
            "{ADDED}ℹ notes 1.5.1 is available on the stable channel. Run cargo install notes-cli@1.5.1 to update from 1.5.0.\n"
        )
    );
    assert_eq!(refreshes, 0);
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

    assert_eq!(refresh(&sandbox, &index, facts()).await, silent());
    assert_eq!(index.requests(), [INDEX_FILE]);
    assert_eq!(cache(&sandbox).get("tagPrefix"), None);

    let (ran, refreshes) = run(&sandbox, &index, facts(), &["add"]).await;
    assert!(
        ran.stderr
            .contains("Run cargo install notes-cli@1.5.1 to update from 1.5.0."),
        "{}",
        ran.stderr
    );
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
            silent()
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
            silent()
        );
        let (ran, refreshes) = run(&sandbox, &index, installed("1.5.0"), &["add"]).await;
        assert_eq!((ran.status, ran.stderr.as_str()), (0, ADDED));
        assert_eq!(refreshes, 0);
    }
}

#[tokio::test]
async fn a_failed_lookup_leaves_the_cache_and_the_next_run_alone() {
    let sandbox = sandbox_with("notes");
    let index = Index::answering(503, "Unavailable");

    // The run starts one refresh and writes `checked` first, so a failing index costs one lookup.
    let (ran, refreshes) = run(&sandbox, &index, installed("1.5.0"), &["add"]).await;
    assert_eq!((ran.status, ran.stderr.as_str()), (0, ADDED));
    assert_eq!(refreshes, 1);
    let before = fs::read_to_string(&sandbox.file).unwrap();

    let failed = refresh(&sandbox, &index, installed("1.5.0")).await;
    assert_eq!(failed.status, 1);
    assert_eq!(
        failed.stderr,
        format!("notes could not download {INDEX_FILE} (503). Run self-update again later.\n")
    );
    assert_eq!(fs::read_to_string(&sandbox.file).unwrap(), before);

    let (ran, refreshes) = run(&sandbox, &index, installed("1.5.0"), &["add"]).await;
    assert_eq!((ran.status, ran.stderr.as_str()), (0, ADDED));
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
        assert_eq!((ran.status, ran.stderr.as_str()), (0, ADDED), "{source}");
        assert_eq!(refreshes, 0, "{source}");
        let typed = refresh(&sandbox, &index, facts()).await;
        assert_eq!(typed.status, 1);
        assert_eq!(
            typed.stderr,
            "notes has no release facts, so it cannot check for updates. Install a release build of notes, then try again.\n"
        );
        assert!(index.requests().is_empty(), "{source}");
        assert!(!sandbox.file.exists(), "{source}");
    }
}
