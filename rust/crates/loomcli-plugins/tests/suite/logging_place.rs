//! Where a log file goes for each place the application runs, ported from the reference's
//! `logging.test.ts`: what an author's `place` receives and replaces, and the folder, the owner,
//! and the bits of a system service's log.

use std::fs;
use std::os::unix::fs::{MetadataExt, chown};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use loomcli_core::{AnyPlugin, DirectoryFacts, Env, LogLevel, read_extension};
use loomcli_plugins::logging::extension::{
    DeclaredLogFile, LOGGING_FILES, LogProtection, LoggingFilesFacts, ResolvedLogFiles,
    resolve_log_file, resolve_logging_files,
};
use loomcli_plugins::logging::{FileDestination, LogPlaceChoices, LogPlaceContext, logging};
use serde_json::json;

use super::logging_owner::{mode_of, spare_group};
use crate::logging_support::{
    Facts, OnError, Sandbox, lines, logging_application, run, unprivileged,
};

const ONE: [&str; 4] = ["burst", "1", "0", "m"];
const SERVICE: &str = r#"{"account":"svc","home":"/nonexistent","uid":999}"#;

type Received = Arc<Mutex<Vec<LogPlaceContext>>>;

/// A `place` that records what it receives and returns `choices`.
fn recording(
    received: &Received,
    choices: LogPlaceChoices,
) -> impl Fn(&LogPlaceContext) -> LogPlaceChoices + Send + Sync + 'static {
    let received = Arc::clone(received);
    move |place| {
        received.lock().unwrap().push(place.clone());
        choices.clone()
    }
}

/// The variable a unit sets, for an account whose home does not exist.
fn service_env(more: &[(&str, &str)]) -> Env {
    [("HEIMDALL_SYSTEM_SERVICE", SERVICE), ("HOME", "/elsewhere")]
        .iter()
        .chain(more)
        .map(|(name, value)| ((*name).to_owned(), (*value).to_owned()))
        .collect()
}

/// The fact an application with these settings publishes.
fn fact_of(settings: impl Into<AnyPlugin>) -> LoggingFilesFacts {
    let graph = logging_application(settings).inspect().unwrap();
    read_extension(&graph.root, &LOGGING_FILES)
        .unwrap()
        .unwrap()
}

/// What the published resolver answers for the settings' fact on a host.
fn resolved_on(settings: impl Into<AnyPlugin>, host: &DirectoryFacts) -> ResolvedLogFiles {
    resolve_logging_files(&fact_of(settings), "heimdall", host)
}

/// Each file's path, and its user, group, and mode.
type Row = (PathBuf, Option<u32>, Option<u32>, Option<u32>);

fn rows(resolved: &ResolvedLogFiles) -> Vec<Row> {
    let row = |path: &PathBuf,
               LogProtection {
                   user, group, mode, ..
               }: LogProtection| { (path.clone(), user, group, mode) };
    resolved
        .files
        .iter()
        .map(|file| row(file.path.as_ref().unwrap(), file.protection))
        .collect()
}

#[tokio::test]
async fn place_receives_the_run_and_the_path_the_settings_give_and_replaces_them() {
    let sandbox = Sandbox::new();
    let received = Received::default();
    let chosen = sandbox.root.join("chosen.jsonl");
    let choices = LogPlaceChoices::new()
        .file(chosen.to_str().unwrap())
        .mode(0o640);
    let settings = logging()
        .file("own.jsonl")
        .mode(0o600)
        .place(recording(&received, choices));
    let facts = Facts::default().platform("linux").uid(501);
    run(&sandbox, &ONE, facts, settings).await;
    assert_eq!(lines(&chosen).len(), 1);
    assert_eq!(mode_of(&chosen), 0o640);
    let received = received.lock().unwrap();
    let place = &received[0];
    assert!(!place.system);
    assert_eq!(place.uid, Some(501));
    assert_eq!(place.home, sandbox.home);
    assert_eq!(place.platform, "linux");
    assert_eq!(place.path, Some(sandbox.directory().join("own.jsonl")));
    assert_eq!(
        Path::new(&place.env["XDG_STATE_HOME"]),
        sandbox.state.as_path()
    );
}

#[tokio::test]
async fn a_place_that_chooses_nothing_keeps_the_settings() {
    let sandbox = Sandbox::new();
    let settings = logging().place(|_| LogPlaceChoices::default());
    run(&sandbox, &ONE, Facts::default(), settings).await;
    assert_eq!(lines(&sandbox.file).len(), 1);
}

#[tokio::test]
async fn a_place_gives_a_file_to_a_run_whose_home_is_unset_and_reads_no_path() {
    let sandbox = Sandbox::new();
    let chosen = sandbox.root.join("chosen.jsonl");
    let file = chosen.to_str().unwrap().to_owned();
    let settings = logging().place(move |place| match place.path {
        None => LogPlaceChoices::new().file(&file),
        Some(_) => LogPlaceChoices::new(),
    });
    let facts = Facts::env(&[]).on_error(OnError::Print);
    let result = run(&sandbox, &ONE, facts, settings).await;
    assert_eq!(result.reports, Vec::<String>::new());
    assert_eq!(lines(&chosen).len(), 1);
}

#[tokio::test]
async fn the_operators_file_beats_place_and_the_authors_mode_still_applies() {
    let sandbox = Sandbox::new();
    let picked = sandbox.root.join("picked.jsonl");
    let chosen = sandbox.root.join("chosen.jsonl");
    let facts = Facts::env(&[
        ("HEIMDALL_LOG_FILE", picked.to_str().unwrap()),
        ("HOME", sandbox.home.to_str().unwrap()),
        ("XDG_STATE_HOME", sandbox.state.to_str().unwrap()),
    ]);
    let choices = LogPlaceChoices::new()
        .file(chosen.to_str().unwrap())
        .mode(0o600);
    let settings = logging().place(move |_| choices.clone());
    run(&sandbox, &ONE, facts, settings).await;
    assert_eq!(lines(&picked).len(), 1);
    assert_eq!(mode_of(&picked), 0o600);
    assert!(!chosen.exists());
}

#[test]
fn a_system_service_logs_in_its_account_folder_for_the_account_alone() {
    for (platform, folder) in [
        ("linux", "/var/log/heimdall/svc"),
        ("darwin", "/Library/Logs/heimdall/svc"),
    ] {
        let folder = Path::new(folder);
        let host =
            DirectoryFacts::new(service_env(&[]), "/elsewhere", platform).with_uid(Some(501));
        let received = Received::default();
        let settings = logging().destinations((
            FileDestination::new()
                .user(7)
                .place(recording(&received, LogPlaceChoices::new())),
            FileDestination::new().file("audit.jsonl").group(4),
            FileDestination::new().file("~/own.jsonl").mode(0o644),
        ));
        let resolved = resolved_on(settings, &host);
        assert_eq!(
            rows(&resolved),
            [
                (folder.join("heimdall.jsonl"), Some(999), None, Some(0o600)),
                (folder.join("audit.jsonl"), Some(999), Some(4), Some(0o640)),
                (
                    "/nonexistent/own.jsonl".into(),
                    Some(999),
                    None,
                    Some(0o644)
                ),
            ]
        );
        let received = received.lock().unwrap();
        assert_eq!(received.len(), 1);
        let place = &received[0];
        assert!(place.system);
        assert_eq!(place.uid, Some(999));
        assert_eq!(place.home, Path::new("/nonexistent"));
        assert_eq!(place.env, service_env(&[]));
        assert_eq!(place.platform, platform);
        assert_eq!(place.path, Some(folder.join("heimdall.jsonl")));
        assert_eq!(
            resolve_log_file(None, "heimdall", &host).unwrap(),
            folder.join("heimdall.jsonl")
        );
    }
}

#[test]
fn a_system_service_takes_the_operators_file_as_written_whoever_resolves_it() {
    let picked = "/proc/none/picked.jsonl";
    let env = service_env(&[("HEIMDALL_LOG_FILE", picked)]);
    let resolved = resolved_on(logging().group(4), &DirectoryFacts::new(env, "/", "linux"));
    assert_eq!(
        rows(&resolved),
        [(picked.into(), Some(999), Some(4), Some(0o640))]
    );
    assert!(resolved.rejected.file.is_none() && resolved.rejected.level.is_none());
}

#[test]
fn a_system_service_variable_without_its_three_facts_counts_as_unset() {
    for value in [
        "svc",
        "{",
        r#"{"account":"svc"}"#,
        r#"{"account":"svc","uid":999,"home":"home"}"#,
        r#"["svc","/nonexistent",999]"#,
    ] {
        let env = service_env(&[("HEIMDALL_SYSTEM_SERVICE", value)]);
        let resolved = resolved_on(logging(), &DirectoryFacts::new(env, "/home/me", "linux"));
        let path = "/home/me/.local/state/heimdall/heimdall.jsonl";
        assert_eq!(
            rows(&resolved),
            [(path.into(), None, None, None)],
            "{value}"
        );
    }
}

#[tokio::test]
async fn a_new_log_of_a_system_service_is_open_to_its_group_only_where_the_folder_gives_it() {
    let sandbox = Sandbox::new();
    let Some(group) = spare_group(&sandbox).filter(|_| unprivileged()) else {
        return;
    };
    let own = sandbox.root.join("own");
    let other = sandbox.root.join("other");
    for folder in [&own, &other] {
        fs::create_dir(folder).unwrap();
    }
    chown(&own, None, Some(group)).unwrap();
    // Linux needs the set-group-ID bit for new files to take the folder's group.
    let bits = std::os::unix::fs::PermissionsExt::from_mode(0o2755);
    fs::set_permissions(&own, bits).unwrap();
    for folder in [&own, &other] {
        let file = folder.join("n.jsonl");
        let facts = Facts::env(&[("HEIMDALL_SYSTEM_SERVICE", SERVICE)])
            .uid(999)
            .on_error(OnError::Print);
        let settings = logging().file(file.to_str().unwrap()).group(group);
        let result = run(&sandbox, &ONE, facts, settings).await;
        assert_eq!(result.reports, Vec::<String>::new());
    }
    let shared = own.join("n.jsonl");
    assert_eq!(fs::metadata(&shared).unwrap().gid(), group);
    assert_eq!(mode_of(&shared), 0o640);
    assert_eq!(mode_of(&other.join("n.jsonl")), 0o600);
}

#[test]
fn the_fact_holds_the_declared_protection_and_a_number_for_the_function() {
    let settings = logging().destinations((
        FileDestination::new()
            .file("audit.jsonl")
            .user(1)
            .group(2)
            .mode(0o640),
        FileDestination::new().place(|_| LogPlaceChoices::new().file("/srv/n.jsonl")),
    ));
    let facts = fact_of(settings);
    assert_eq!(
        facts.files[0],
        DeclaredLogFile::new(LogLevel::Info)
            .file("audit.jsonl")
            .user(1)
            .group(2)
            .mode(0o640)
    );
    let place = facts.files[1].place.unwrap();
    let written = serde_json::to_value(&facts).unwrap();
    assert_eq!(
        written,
        json!({ "files": [
            { "file": "audit.jsonl", "level": "info", "user": 1, "group": 2, "mode": 0o640 },
            { "level": "info", "place": place },
        ] })
    );
    // A number that stands for no function in this process keeps the other settings.
    let mut read: LoggingFilesFacts = serde_json::from_value(written).unwrap();
    assert_eq!(read, facts);
    read.files[1].place = Some(u64::MAX);
    let host = DirectoryFacts::new(Env::new(), "/home/me", "linux");
    let folder = Path::new("/home/me/.local/state/heimdall");
    let resolved = resolve_logging_files(&read, "heimdall", &host);
    assert_eq!(
        rows(&resolved),
        [
            (folder.join("audit.jsonl"), Some(1), Some(2), Some(0o640)),
            (folder.join("heimdall.jsonl"), None, None, None),
        ]
    );
}
