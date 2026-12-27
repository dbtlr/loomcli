//! Who owns the log file and the folders the logging plugin creates, and its permission bits, ported
//! from the reference's `logging.test.ts`. A group the test's user belongs to stands for the change
//! only root can make in full. A rotation through a link keeps the link, and the new file keeps the
//! group of the one it replaces.

use std::fs;
use std::os::unix::fs::{MetadataExt, PermissionsExt, chown, symlink};
use std::path::Path;

use crate::logging_support::{Facts, OnError, Sandbox, lines, names, read_only, run, unprivileged};
use loomcli_plugins::logging::{FileDestination, logging};
use serde_json::json;

const ROOT: u32 = 0;
const MODE: u32 = 0o666;
const ONE: [&str; 4] = ["burst", "1", "0", "m"];
const TWO: [&str; 4] = ["burst", "2", "0", "m"];
const THREE: [&str; 4] = ["burst", "3", "0", "m"];

pub(crate) fn as_root() -> Facts {
    Facts::default().uid(ROOT).on_error(OnError::Print)
}

/// A user ID that is not the test's own, so the system refuses to give it a file.
fn another() -> u32 {
    rustix::process::getuid().as_raw() + 1
}

/// A group the test's user may give a file to that a new file in the sandbox does not get.
pub(crate) fn spare_group(sandbox: &Sandbox) -> Option<u32> {
    let held = fs::metadata(&sandbox.root).unwrap().gid();
    let own = rustix::process::getgid().as_raw();
    rustix::process::getgroups()
        .unwrap()
        .into_iter()
        .map(rustix::process::Gid::as_raw)
        .find(|group| *group != held && *group != own)
}

fn reported(cause: &str, kind: &str, path: &Path) -> String {
    format!(
        "onError:{}",
        serde_json::json!({ "cause": cause, "kind": kind, "path": path, "variable": null })
    )
}

pub(crate) fn mode_of(path: &Path) -> u32 {
    fs::metadata(path).unwrap().permissions().mode() & 0o777
}

/// Makes the default log path a link to a file in the sandbox that does not exist, and answers it.
fn link_to_missing(sandbox: &Sandbox) -> std::path::PathBuf {
    let target = sandbox.root.join("target.jsonl");
    fs::create_dir(sandbox.directory()).unwrap();
    symlink(&target, &sandbox.file).unwrap();
    target
}

#[tokio::test]
async fn a_run_as_root_in_folders_its_user_owns_creates_the_folders_and_the_file() {
    let sandbox = Sandbox::new();
    let file = sandbox.root.join("one").join("two").join("notes.jsonl");
    let settings = logging().file(file.display().to_string());
    let result = run(&sandbox, &TWO, as_root(), settings).await;
    assert_eq!(result.reports, Vec::<String>::new());
    assert_eq!(lines(&file).len(), 2);
    assert_eq!(names(&sandbox.root), ["home", "one", "state", "work"]);
    assert_eq!(names(&sandbox.root.join("one")), ["two"]);
}

#[tokio::test]
async fn a_run_as_root_gives_each_new_folder_and_file_the_configured_group_after_a_rotation_too() {
    let sandbox = Sandbox::new();
    let Some(group) = spare_group(&sandbox).filter(|_| unprivileged()) else {
        return;
    };
    let outer = sandbox.root.join("one");
    let file = outer.join("two").join("notes.jsonl");
    let settings = logging()
        .file(file.display().to_string())
        .group(group)
        .keep(1)
        .max_bytes(200);
    let result = run(&sandbox, &THREE, as_root(), settings).await;
    assert_eq!(result.reports, Vec::<String>::new());
    let copy = outer.join("two").join("notes.1.jsonl");
    for path in [&outer, &outer.join("two"), &file, &copy] {
        assert_eq!(fs::metadata(path).unwrap().gid(), group, "{path:?}");
    }
}

#[tokio::test]
async fn a_run_as_root_gives_a_new_folder_and_file_the_folders_group_by_default() {
    let sandbox = Sandbox::new();
    let Some(group) = spare_group(&sandbox).filter(|_| unprivileged()) else {
        return;
    };
    chown(&sandbox.state, None, Some(group)).unwrap();
    run(&sandbox, &ONE, as_root(), logging()).await;
    for path in [&sandbox.directory(), &sandbox.file] {
        assert_eq!(fs::metadata(path).unwrap().gid(), group, "{path:?}");
    }
}

#[tokio::test]
async fn a_file_that_cannot_be_given_its_user_is_removed_and_reported_for_each_record() {
    if !unprivileged() {
        return;
    }
    let sandbox = Sandbox::new();
    fs::create_dir(sandbox.directory()).unwrap();
    let result = run(&sandbox, &TWO, as_root(), logging().user(another())).await;
    let failure = reported("EPERM", "append", &sandbox.file);
    assert_eq!(result.reports, [failure.clone(), failure]);
    assert_eq!(names(&sandbox.directory()), Vec::<String>::new());
}

#[tokio::test]
async fn a_folder_that_cannot_be_given_its_user_is_removed_and_reported_with_its_own_path() {
    if !unprivileged() {
        return;
    }
    let sandbox = Sandbox::new();
    let outer = sandbox.root.join("one");
    let file = outer.join("two").join("notes.jsonl");
    let settings = logging().file(file.display().to_string()).user(another());
    let result = run(&sandbox, &ONE, as_root(), settings).await;
    assert_eq!(
        result.reports,
        [reported("EPERM", "create-directory", &outer)]
    );
    assert_eq!(names(&sandbox.root), ["home", "state", "work"]);
}

#[tokio::test]
async fn a_run_as_any_other_user_ignores_user_and_group() {
    let sandbox = Sandbox::new();
    let settings = logging().user(another()).group(another());
    let facts = Facts::default().on_error(OnError::Print);
    let result = run(&sandbox, &ONE, facts, settings).await;
    assert_eq!(result.reports, Vec::<String>::new());
    assert_eq!(lines(&sandbox.file).len(), 1);
}

#[tokio::test]
async fn mode_sets_the_bits_of_each_file_the_plugin_creates() {
    for facts in [Facts::default(), as_root()] {
        let sandbox = Sandbox::new();
        let settings = logging().keep(1).max_bytes(200).mode(MODE);
        run(&sandbox, &THREE, facts, settings).await;
        assert_eq!(
            names(&sandbox.directory()),
            ["heimdall.1.jsonl", "heimdall.jsonl"]
        );
        for name in names(&sandbox.directory()) {
            assert_eq!(mode_of(&sandbox.directory().join(&name)), MODE, "{name}");
        }
    }
}

#[tokio::test]
async fn a_file_already_there_keeps_its_mode() {
    let sandbox = Sandbox::new();
    fs::create_dir(sandbox.directory()).unwrap();
    fs::write(&sandbox.file, "").unwrap();
    fs::set_permissions(&sandbox.file, fs::Permissions::from_mode(0o600)).unwrap();
    run(&sandbox, &ONE, as_root(), logging().mode(MODE)).await;
    assert_eq!(mode_of(&sandbox.file), 0o600);
    assert_eq!(lines(&sandbox.file).len(), 1);
}

#[tokio::test]
async fn as_root_a_missing_folder_before_dots_or_a_doubled_slash_is_created() {
    for (words, made) in [
        ("a/../b/n.jsonl", vec!["a", "b"]),
        ("a/c/../../b/n.jsonl", vec!["a", "b"]),
        ("a/./b/./n.jsonl", vec!["a"]),
        ("a//b//n.jsonl", vec!["a"]),
    ] {
        let sandbox = Sandbox::new();
        let file = format!("{}/{words}", sandbox.work.display());
        let result = run(&sandbox, &TWO, as_root(), logging().file(&file)).await;
        assert_eq!(result.reports, Vec::<String>::new(), "{words}");
        assert_eq!(lines(Path::new(&file)).len(), 2, "{words}");
        assert_eq!(names(&sandbox.work), made, "{words}");
    }
}

#[tokio::test]
async fn as_root_a_new_folder_after_a_link_and_dots_takes_the_group_of_the_folder_the_system_resolves()
 {
    let sandbox = Sandbox::new();
    let Some(group) = spare_group(&sandbox).filter(|_| unprivileged()) else {
        return;
    };
    let real = sandbox.root.join("real");
    fs::create_dir_all(real.join("v5")).unwrap();
    chown(&real, None, Some(group)).unwrap();
    symlink(real.join("v5"), sandbox.work.join("current")).unwrap();
    let file = format!("{}/current/../logs/n.jsonl", sandbox.work.display());
    run(&sandbox, &ONE, as_root(), logging().file(file)).await;
    assert_eq!(names(&sandbox.work), ["current"]);
    for path in [real.join("logs"), real.join("logs").join("n.jsonl")] {
        assert_eq!(fs::metadata(&path).unwrap().gid(), group, "{path:?}");
    }
}

#[tokio::test]
async fn as_root_a_link_to_a_missing_folder_reports_create_directory() {
    let sandbox = Sandbox::new();
    symlink(sandbox.root.join("gone"), sandbox.directory()).unwrap();
    let result = run(&sandbox, &ONE, as_root(), logging()).await;
    assert_eq!(result.reports.len(), 1);
    assert!(result.reports[0].contains("\"create-directory\""));
    assert_eq!(names(&sandbox.state), ["heimdall"]);
}

#[tokio::test]
async fn as_root_a_link_to_a_missing_file_creates_nothing_and_reports_append() {
    let sandbox = Sandbox::new();
    let target = link_to_missing(&sandbox);
    let result = run(&sandbox, &ONE, as_root(), logging()).await;
    assert_eq!(
        result.reports,
        [reported("ENOENT", "append", &sandbox.file)]
    );
    assert!(!target.exists());
}

#[tokio::test]
async fn any_other_run_creates_the_file_a_link_names_with_the_mode() {
    let sandbox = Sandbox::new();
    let target = link_to_missing(&sandbox);
    let facts = Facts::default().on_error(OnError::Print);
    let result = run(&sandbox, &TWO, facts, logging().mode(MODE)).await;
    assert_eq!(result.reports, Vec::<String>::new());
    assert_eq!(lines(&target).len(), 2);
    assert_eq!(mode_of(&target), MODE);
}

#[tokio::test]
async fn a_chain_of_links_to_a_missing_file_is_followed_a_relative_one_from_its_own_folder() {
    let sandbox = Sandbox::new();
    let elsewhere = sandbox.root.join("elsewhere");
    fs::create_dir(sandbox.directory()).unwrap();
    fs::create_dir(&elsewhere).unwrap();
    symlink("../../elsewhere/second.jsonl", &sandbox.file).unwrap();
    symlink("../target.jsonl", elsewhere.join("second.jsonl")).unwrap();
    run(&sandbox, &TWO, Facts::default(), logging()).await;
    assert_eq!(lines(&sandbox.root.join("target.jsonl")).len(), 2);
}

#[tokio::test]
async fn as_root_a_link_to_a_file_that_exists_is_appended_to() {
    let sandbox = Sandbox::new();
    let target = link_to_missing(&sandbox);
    fs::write(&target, "").unwrap();
    run(&sandbox, &ONE, as_root(), logging()).await;
    assert_eq!(lines(&target).len(), 1);
}

/// Makes the default log path a link to `target`, an empty file.
fn link_to(sandbox: &Sandbox, target: &Path) {
    fs::write(target, "").unwrap();
    fs::create_dir(sandbox.directory()).unwrap();
    symlink(target, &sandbox.file).unwrap();
}

#[tokio::test]
async fn a_rotation_through_a_link_keeps_the_link_and_its_copies_beside_the_file() {
    for facts in [Facts::default().on_error(OnError::Print), as_root()] {
        let sandbox = Sandbox::new();
        let real = sandbox.root.join("disk");
        fs::create_dir(&real).unwrap();
        link_to(&sandbox, &real.join("moved.jsonl"));
        let settings = logging().keep(2).max_bytes(200);
        let result = run(&sandbox, &THREE, facts, settings).await;
        assert_eq!(result.reports, Vec::<String>::new());
        assert_eq!(
            fs::read_link(&sandbox.file).unwrap(),
            real.join("moved.jsonl")
        );
        assert_eq!(names(&sandbox.directory()), ["heimdall.jsonl"]);
        assert_eq!(
            names(&real),
            ["moved.1.jsonl", "moved.2.jsonl", "moved.jsonl"]
        );
        for name in names(&real) {
            assert_eq!(lines(&real.join(&name)).len(), 1, "{name}");
        }
    }
}

#[tokio::test]
async fn with_keep_0_a_rotation_through_a_link_deletes_the_file_and_keeps_the_link() {
    let sandbox = Sandbox::new();
    let target = sandbox.root.join("moved.jsonl");
    link_to(&sandbox, &target);
    let settings = logging().keep(0).max_bytes(200);
    run(&sandbox, &THREE, as_root(), settings).await;
    assert_eq!(fs::read_link(&sandbox.file).unwrap(), target);
    assert_eq!(lines(&target).len(), 1);
}

#[tokio::test]
async fn as_root_the_file_after_a_rotation_through_a_link_takes_the_group_of_the_one_it_replaces() {
    let service = json!({
        "account": "root", "home": "/", "uid": rustix::process::getuid().as_raw()
    });
    let service = service.to_string();
    // A run of root's, and a system service that runs as root.
    let marked = [("HEIMDALL_SYSTEM_SERVICE", service.as_str())];
    for env in [&marked[..0], &marked[..]] {
        let sandbox = Sandbox::new();
        let Some(group) = spare_group(&sandbox).filter(|_| unprivileged()) else {
            return;
        };
        let target = sandbox.root.join("moved.jsonl");
        link_to(&sandbox, &target);
        chown(&target, None, Some(group)).unwrap();
        let file = sandbox.file.to_str().unwrap();
        let settings = logging().file(file).keep(1).max_bytes(200);
        let facts = Facts::env(env).uid(ROOT).on_error(OnError::Print);
        run(&sandbox, &TWO, facts, settings).await;
        assert!(sandbox.root.join("moved.1.jsonl").exists());
        assert_eq!(fs::metadata(&target).unwrap().gid(), group);
    }
}

#[tokio::test]
async fn a_rotation_through_a_link_into_a_closed_folder_reports_rotate_and_loses_nothing() {
    if !unprivileged() {
        return;
    }
    let sandbox = Sandbox::new();
    let real = sandbox.root.join("disk");
    fs::create_dir(&real).unwrap();
    link_to(&sandbox, &real.join("moved.jsonl"));
    read_only(&real);
    let facts = Facts::default().on_error(OnError::Print);
    let settings = logging().keep(1).max_bytes(200);
    let result = run(&sandbox, &TWO, facts, settings).await;
    assert_eq!(
        result.reports,
        [reported("EACCES", "rotate", &sandbox.file)]
    );
    assert_eq!(lines(&real.join("moved.jsonl")).len(), 2);
}

#[test]
fn a_file_destination_takes_the_same_settings() {
    let _ = FileDestination::new().user(498).group(20).mode(0o640);
}
