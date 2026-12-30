//! Acceptance plan for the installation lock (docs/core/installation-record.md, "Taking turns"),
//! after `taking-turns.test.ts`. The lock is the operating system's here, so a killed command
//! leaves a file that holds no one back, and no process is asked about.
//!
//! - Overlaps. A second command starts while the first is between its reads and its writes. Both
//!   succeed, and nothing either one recorded is lost.
//! - Waiting. Every command that changes installed files waits for the lock, says so after a
//!   second, and fails after ten with nothing changed. A cancelled wait changes nothing either, and
//!   a status never waits.
//! - The lock file. It is gone after a command that succeeded or failed, and one a killed command
//!   left is taken at once.

use std::fs::{self, File};
use std::os::unix::fs::{PermissionsExt, symlink};
use std::time::Duration;

use loomcli_core::ProcessSignal;
use serde_json::Value;

use crate::turns_support::{Beside, Machine, machine, overlap, overlap_at_first_line};

const WAITING: &str = "ℹ Waiting for another command to finish changing the same files.\n";
const BLOCKED: &str = "Cannot change the installed files because another command is still changing them. Wait for that command to finish, then run the command again.\n";

/// Every command that changes installed files, with the plugin whose lock it takes.
const CHANGING: [(&str, &str); 11] = [
    ("agent-hooks", "hooks install"),
    ("agent-hooks", "hooks uninstall"),
    ("completion", "completion install"),
    ("completion", "completion update"),
    ("completion", "completion uninstall"),
    ("manpage", "manpage install"),
    ("manpage", "manpage update"),
    ("manpage", "manpage uninstall"),
    ("skills", "skills install alpha"),
    ("skills", "skills update"),
    ("skills", "skills uninstall"),
];

/// Takes a plugin's lock as another command does.
fn hold(on: &Machine, plugin: &str) -> File {
    fs::create_dir_all(&on.record).unwrap();
    let file = File::create(on.lock(plugin)).unwrap();
    file.lock().unwrap();
    file
}

fn locks(on: &Machine) -> Vec<String> {
    fs::read_dir(&on.record)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().into_string().unwrap())
        .filter(|name| name.contains(".lock"))
        .collect()
}

// Two commands that overlap.

#[tokio::test]
async fn two_hook_installs_leave_the_hook_in_the_file_and_in_the_record() {
    let on = machine();
    // The first line, that Codex was skipped, falls between an install's plan and its write.
    let (first, second) = overlap_at_first_line(&on, "hooks install", "hooks install").await;
    assert_eq!((first.status, second.status), (0, 0));
    let settings = fs::read_to_string(on.home.join(".claude/settings.json")).unwrap();
    let settings: Value = serde_json::from_str(&settings).unwrap();
    assert_eq!(
        settings["hooks"]["SessionStart"].as_array().unwrap().len(),
        1
    );
    let record = fs::read_to_string(on.record.join("agent-hooks.claude.json")).unwrap();
    let record: Value = serde_json::from_str(&record).unwrap();
    assert_eq!(record["state"], "committed");
    assert_eq!(record["entries"].as_array().unwrap().len(), 1);
}

#[tokio::test]
async fn two_installs_of_different_skills_record_both() {
    let on = machine();
    let record = "skills.claude.json";
    let (first, second) = overlap(&on, "skills install alpha", record, "skills install beta").await;
    assert_eq!((first.status, second.status), (0, 0));
    assert_eq!(on.recorded("claude"), ["alpha", "beta"]);
    assert_eq!(on.recorded("agents"), ["alpha", "beta"]);
}

#[tokio::test]
async fn an_update_beside_an_install_keeps_what_the_install_recorded() {
    let on = machine();
    on.run("skills install alpha").await;
    fs::write(on.skill("claude", "alpha"), "# an earlier alpha\n").unwrap();
    let record = "skills.claude.json";
    let (first, second) = overlap(&on, "skills update", record, "skills install beta").await;
    assert_eq!((first.status, second.status), (0, 0));
    assert_eq!(on.recorded("claude"), ["alpha", "beta"]);
}

#[tokio::test]
async fn an_uninstall_beside_an_install_keeps_what_the_install_recorded() {
    let on = machine();
    on.run("skills install alpha gamma").await;
    let record = "skills.claude.json";
    let (first, second) =
        overlap(&on, "skills uninstall gamma", record, "skills install beta").await;
    assert_eq!((first.status, second.status), (0, 0));
    assert_eq!(on.recorded("claude"), ["alpha", "beta"]);
    assert_eq!(on.recorded("agents"), ["alpha", "beta"]);
}

#[tokio::test]
async fn a_shared_skill_removed_for_each_agent_at_once_is_removed() {
    let on = machine();
    fs::create_dir_all(on.home.join(".agents/skills")).unwrap();
    symlink(
        on.home.join(".agents/skills"),
        on.home.join(".claude/skills"),
    )
    .unwrap();
    on.run("skills install alpha beta --agent claude").await;
    on.run("skills install alpha beta --agent agents --force")
        .await;
    for target in ["claude", "agents"] {
        assert_eq!(on.recorded(target), ["alpha", "beta"]);
    }
    let (first, second) = overlap(
        &on,
        "skills uninstall alpha --agent claude",
        "skills.claude.json",
        "skills uninstall alpha --agent agents",
    )
    .await;
    assert_eq!((first.status, second.status), (0, 0));
    for target in ["claude", "agents"] {
        assert_eq!(on.recorded(target), ["beta"]);
    }
    assert!(!on.skill("agents", "alpha").exists());
    assert!(on.skill("agents", "beta").exists());
}

// Waiting for a lock another command holds.

#[tokio::test]
async fn every_changing_command_says_it_waits_then_fails_with_nothing_changed() {
    for (plugin, words) in CHANGING {
        let on = machine();
        let _held = hold(&on, plugin);
        let before = on.files();
        let ran = on.run(words).await;
        assert_eq!(ran.status, 1, "{words}");
        assert_eq!(ran.stderr, format!("{WAITING}{BLOCKED}"), "{words}");
        assert_eq!(ran.waited, [Duration::from_millis(50); 200], "{words}");
        assert_eq!(on.files(), before, "{words}");
    }
}

#[tokio::test]
async fn an_interrupt_ends_the_wait_with_nothing_changed() {
    let on = machine();
    let _held = hold(&on, "skills");
    let before = on.files();
    let waiting = Beside::start(&on, "skills install alpha");
    waiting.settle();
    waiting.process.raise(ProcessSignal::Int);
    assert_eq!(waiting.end().status, 130);
    assert_eq!(on.files(), before);
}

#[tokio::test]
async fn a_status_and_another_plugin_never_wait() {
    let on = machine();
    let _skills = hold(&on, "skills");
    let _hooks = hold(&on, "agent-hooks");
    for words in ["hooks status", "skills status", "manpage install"] {
        let ran = on.run(words).await;
        assert_eq!((ran.status, ran.waited.len()), (0, 0), "{words}");
    }
}

#[tokio::test]
async fn a_command_takes_its_turn_once_the_lock_is_free_or_its_folder_is_gone() {
    for take_away in [
        (|on: &Machine| fs::remove_file(on.lock("skills")).unwrap()) as fn(&Machine),
        |on| fs::remove_dir_all(&on.record).unwrap(),
    ] {
        let on = machine();
        let held = hold(&on, "skills");
        let waiting = Beside::start(&on, "skills install alpha");
        waiting.settle();
        // A holder removes the file before it lets the lock go.
        take_away(&on);
        drop(held);
        assert_eq!(waiting.end().status, 0);
        assert_eq!(on.recorded("claude"), ["alpha"]);
        assert_eq!(locks(&on), [""; 0]);
    }
}

// The lock file.

#[tokio::test]
async fn a_lock_file_a_killed_command_left_is_taken_at_once_and_removed() {
    for (plugin, words) in CHANGING {
        let on = machine();
        drop(hold(&on, plugin));
        let ran = on.run(words).await;
        assert_eq!((ran.status, ran.waited.len()), (0, 0), "{words}");
        assert_eq!(locks(&on), [""; 0], "{words}");
    }
}

#[tokio::test]
async fn the_lock_file_is_gone_after_a_command_that_failed() {
    let on = machine();
    fs::create_dir_all(on.home.join(".claude/skills/alpha")).unwrap();
    let ran = on.run("skills install alpha").await;
    assert_eq!(ran.status, 1);
    assert_eq!(fs::read_dir(&on.record).unwrap().count(), 0);
}

#[tokio::test]
async fn a_folder_that_refuses_the_lock_stops_no_command_with_nothing_to_do() {
    let on = machine();
    let state = on.root.join("state");
    fs::set_permissions(&state, fs::Permissions::from_mode(0o555)).unwrap();
    let ran = on.run("skills uninstall").await;
    fs::set_permissions(&state, fs::Permissions::from_mode(0o755)).unwrap();
    assert_eq!(ran.status, 0);
}
