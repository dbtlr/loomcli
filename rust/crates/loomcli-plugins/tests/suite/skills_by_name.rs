//! Choosing skills, ported from the reference's `skills-by-name.test.ts`: the fixture application
//! ships the default skills `notes` and `review` and the optional skill `digest`, and each child
//! acts on the skills the operator names, or on the ones it takes when no name is given.

#![allow(clippy::unwrap_used)]

use std::collections::BTreeMap;
use std::fs;
use std::os::unix::fs::symlink;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use loomcli_core::Build;
use loomcli_plugins::skills::skills;

use crate::skills_support::{
    AGENTS, CLAUDE, Entry, Ran, Sandbox, Scenario, application_with, entry, file, folder_of,
    loaded, pinned, record_path, recorded, run, run_application, run_interrupted, sandbox, tree,
};

/// A skill whose one file says its name and version.
fn skill(name: &str, version: u8) -> Entry {
    entry(
        name,
        vec![file("SKILL.md", &format!("# {name} v{version}\n"))],
    )
}

fn optional(entry: Entry) -> Entry {
    Entry {
        optional: true,
        ..entry
    }
}

fn shipped_at(version: u8) -> Vec<Entry> {
    vec![
        skill("notes", version),
        skill("review", version),
        optional(skill("digest", version)),
    ]
}

/// The skills the application ships.
fn shipped() -> Vec<Entry> {
    shipped_at(1)
}

/// The same skills in the application's next version, each with new content.
fn revised() -> Vec<Entry> {
    shipped_at(2)
}

/// Runs a `skills` child with these skills and environment.
async fn child_in(sandbox: &Sandbox, words: &str, scenario: Scenario) -> Ran {
    let argv: Vec<&str> = std::iter::once("skills").chain(words.split(' ')).collect();
    run(sandbox, &argv, &scenario).await
}

async fn child(sandbox: &Sandbox, words: &str, entries: Vec<Entry>) -> Ran {
    child_in(sandbox, words, Scenario::default().skills(entries)).await
}

/// The skill folders a target holds, each with its `SKILL.md`.
fn held(sandbox: &Sandbox, target: &str) -> BTreeMap<&'static str, String> {
    ["notes", "review", "digest", "old"]
        .into_iter()
        .filter_map(|name| {
            let text = fs::read_to_string(folder_of(sandbox, target, name).join("SKILL.md"));
            Some((name, text.ok()?.trim().to_owned()))
        })
        .collect()
}

fn holds(files: &[(&'static str, &str)]) -> BTreeMap<&'static str, String> {
    files
        .iter()
        .map(|(name, text)| (*name, (*text).to_owned()))
        .collect()
}

/// The names of the skills a target's record lists, in the record's order.
fn listed(sandbox: &Sandbox, target: &str) -> Vec<String> {
    recorded(sandbox, target)
        .folders
        .iter()
        .map(|path| path.rsplit('/').next().unwrap().to_owned())
        .collect()
}

#[tokio::test]
async fn a_plain_install_writes_the_default_skills() {
    let sandbox = sandbox();
    let ran = child(&sandbox, "install", shipped()).await;
    assert_eq!(ran.status, 0);
    assert_eq!(
        pinned(&sandbox, &ran.stderr),
        [
            "Installed notes for claude in HOME/.claude/skills/notes.",
            "Installed review for claude in HOME/.claude/skills/review.",
            "Installed notes for agents in HOME/.agents/skills/notes.",
            "Installed review for agents in HOME/.agents/skills/review.",
        ]
    );
    assert_eq!(loaded(&sandbox), ["notes", "review"]);
}

#[tokio::test]
async fn a_named_install_writes_those_skills_alone_in_install_order_and_each_once() {
    let sandbox = sandbox();
    let words = "install digest notes digest --agent claude";
    let ran = child(&sandbox, words, shipped()).await;
    assert_eq!(ran.status, 0);
    assert_eq!(
        pinned(&sandbox, &ran.stderr),
        [
            "Installed notes for claude in HOME/.claude/skills/notes.",
            "Installed digest for claude in HOME/.claude/skills/digest.",
        ]
    );
    assert_eq!(loaded(&sandbox), ["notes", "digest"]);
    assert_eq!(listed(&sandbox, CLAUDE), ["notes", "digest"]);
}

#[tokio::test]
async fn an_install_leaves_every_skill_it_does_not_act_on_as_it_is() {
    let sandbox = sandbox();
    child(&sandbox, "install notes digest --agent claude", shipped()).await;
    child(&sandbox, "install review --agent claude", revised()).await;
    assert_eq!(
        held(&sandbox, CLAUDE),
        holds(&[
            ("digest", "# digest v1"),
            ("notes", "# notes v1"),
            ("review", "# review v2"),
        ])
    );
    child(&sandbox, "install --agent claude", revised()).await;
    assert_eq!(
        held(&sandbox, CLAUDE),
        holds(&[
            ("digest", "# digest v1"),
            ("notes", "# notes v2"),
            ("review", "# review v2"),
        ])
    );
    assert_eq!(listed(&sandbox, CLAUDE), ["notes", "digest", "review"]);
}

#[tokio::test]
async fn only_an_install_that_names_no_skill_removes_one_no_longer_declared() {
    let sandbox = sandbox();
    let earlier = vec![skill("notes", 1), skill("old", 1)];
    child(&sandbox, "install --agent claude", earlier).await;
    child(&sandbox, "install digest --agent claude", shipped()).await;
    assert_eq!(listed(&sandbox, CLAUDE), ["notes", "old", "digest"]);
    let ran = child(&sandbox, "install --agent claude", shipped()).await;
    assert!(pinned(&sandbox, &ran.stderr).contains(&"Removed HOME/.claude/skills/old.".to_owned()));
    assert_eq!(listed(&sandbox, CLAUDE), ["notes", "digest", "review"]);
}

#[tokio::test]
async fn a_plain_install_names_the_skills_when_every_one_is_optional() {
    let sandbox = sandbox();
    let entries = vec![optional(skill("review", 1)), optional(skill("digest", 1))];
    let ran = child(&sandbox, "install", entries).await;
    assert_eq!(ran.status, 0);
    assert_eq!(
        pinned(&sandbox, &ran.stderr),
        [
            "Every skill of notes is optional, so none was installed. Name one to install it: review, digest."
        ]
    );
    assert!(!record_path(&sandbox, CLAUDE).exists());
}

#[tokio::test]
async fn an_update_adds_nothing_and_names_each_default_skill_that_is_not_installed() {
    let sandbox = sandbox();
    child(&sandbox, "install notes digest", shipped()).await;
    let ran = child(&sandbox, "update", revised()).await;
    assert_eq!(ran.status, 0);
    assert_eq!(
        pinned(&sandbox, &ran.stderr),
        [
            "Updated notes for claude in HOME/.claude/skills/notes.",
            "Updated digest for claude in HOME/.claude/skills/digest.",
            "Updated notes for agents in HOME/.agents/skills/notes.",
            "Updated digest for agents in HOME/.agents/skills/digest.",
            "notes also has the skill review, which is not installed. Run notes skills install review to install it.",
        ]
    );
    assert_eq!(
        held(&sandbox, CLAUDE),
        holds(&[("digest", "# digest v2"), ("notes", "# notes v2")])
    );
}

#[tokio::test]
async fn an_update_of_one_target_names_it_in_the_step() {
    let sandbox = sandbox();
    child(&sandbox, "install notes --agent agents", shipped()).await;
    let ran = child(&sandbox, "update", shipped()).await;
    assert_eq!(
        pinned(&sandbox, &ran.stderr),
        [
            "HOME/.agents/skills/notes is unchanged.",
            "notes also has the skill review, which is not installed. Run notes skills install review --agent agents to install it.",
        ]
    );
}

#[tokio::test]
async fn an_operator_who_had_every_skill_keeps_them_all_when_a_version_makes_one_optional() {
    let sandbox = sandbox();
    let earlier = vec![skill("notes", 1), skill("review", 1), skill("digest", 1)];
    child(&sandbox, "install --agent claude", earlier).await;
    let ran = child(&sandbox, "update", revised()).await;
    assert_eq!(
        pinned(&sandbox, &ran.stderr),
        [
            "Updated notes for claude in HOME/.claude/skills/notes.",
            "Updated review for claude in HOME/.claude/skills/review.",
            "Updated digest for claude in HOME/.claude/skills/digest.",
        ]
    );
}

#[tokio::test]
async fn an_update_removes_a_renamed_skill_mentions_its_new_name_and_drops_the_empty_record() {
    let sandbox = sandbox();
    child(&sandbox, "install --agent claude", vec![skill("old", 1)]).await;
    let ran = child(&sandbox, "update", vec![skill("notes", 1)]).await;
    assert_eq!(ran.status, 0);
    assert_eq!(
        pinned(&sandbox, &ran.stderr),
        [
            "Removed HOME/.claude/skills/old.",
            "notes also has the skill notes, which is not installed. Run notes skills install notes --agent claude to install it.",
        ]
    );
    assert!(!record_path(&sandbox, CLAUDE).exists());
}

#[tokio::test]
async fn a_named_update_acts_on_that_skill_alone_where_it_is_recorded() {
    let sandbox = sandbox();
    child(&sandbox, "install notes review --agent claude", shipped()).await;
    child(&sandbox, "install notes --agent agents", shipped()).await;
    let ran = child(&sandbox, "update review digest", revised()).await;
    assert_eq!(ran.status, 0);
    assert_eq!(
        pinned(&sandbox, &ran.stderr),
        [
            "Updated review for claude in HOME/.claude/skills/review.",
            "notes has not installed the skill digest in your home folder, so there is nothing to update. Run notes skills install digest to install it.",
        ]
    );
    assert_eq!(
        held(&sandbox, CLAUDE),
        holds(&[("notes", "# notes v1"), ("review", "# review v2")])
    );
    assert_eq!(held(&sandbox, AGENTS), holds(&[("notes", "# notes v1")]));
}

#[tokio::test]
async fn an_update_moves_a_skill_recorded_under_an_earlier_claude_config_dir() {
    let sandbox = sandbox();
    child(&sandbox, "install notes digest --agent claude", shipped()).await;
    let moved = sandbox.root.join("moved");
    let scenario = Scenario::default()
        .skills(revised())
        .env("CLAUDE_CONFIG_DIR", &moved.to_string_lossy());
    let ran = child_in(&sandbox, "update digest", scenario).await;
    assert_eq!(ran.status, 0);
    assert_eq!(held(&sandbox, CLAUDE), holds(&[("notes", "# notes v1")]));
    assert_eq!(
        fs::read_to_string(moved.join("skills/digest/SKILL.md")).unwrap(),
        "# digest v2\n"
    );
}

#[tokio::test]
async fn a_named_uninstall_removes_those_skills_alone_one_no_longer_declared_included() {
    let sandbox = sandbox();
    let earlier = vec![skill("notes", 1), skill("old", 1), skill("review", 1)];
    child(&sandbox, "install", earlier).await;
    let ran = child(&sandbox, "uninstall review old digest", shipped()).await;
    assert_eq!(ran.status, 0);
    assert_eq!(
        pinned(&sandbox, &ran.stderr),
        [
            "Removed HOME/.claude/skills/old.",
            "Removed HOME/.claude/skills/review.",
            "Removed HOME/.agents/skills/old.",
            "Removed HOME/.agents/skills/review.",
            "notes has not installed the skill digest in your home folder, so there is nothing to remove.",
        ]
    );
    assert_eq!(held(&sandbox, CLAUDE), holds(&[("notes", "# notes v1")]));
    assert_eq!(listed(&sandbox, CLAUDE), ["notes"]);
}

#[tokio::test]
async fn an_uninstall_names_the_one_target_agent_gave_when_the_other_has_the_skill() {
    let sandbox = sandbox();
    child(&sandbox, "install review --agent agents", shipped()).await;
    let ran = child(&sandbox, "uninstall review --agent claude", shipped()).await;
    assert_eq!(ran.status, 0);
    assert_eq!(
        pinned(&sandbox, &ran.stderr),
        ["notes has not installed the skill review for claude, so there is nothing to remove."]
    );
    assert_eq!(held(&sandbox, AGENTS), holds(&[("review", "# review v1")]));
}

#[tokio::test]
async fn an_uninstall_with_none_to_remove_speaks_for_the_home_folder_or_the_one_target() {
    let sandbox = sandbox();
    child(&sandbox, "install --agent agents", shipped()).await;
    let one = child(&sandbox, "uninstall --agent claude", shipped()).await;
    assert_eq!(one.status, 0);
    assert_eq!(
        pinned(&sandbox, &one.stderr),
        ["notes has no skills installed for claude, so there is nothing to remove."]
    );
    assert_eq!(
        held(&sandbox, AGENTS),
        holds(&[("notes", "# notes v1"), ("review", "# review v1")])
    );
    child(&sandbox, "uninstall", shipped()).await;
    let both = child(&sandbox, "uninstall", shipped()).await;
    assert_eq!(
        pinned(&sandbox, &both.stderr),
        ["notes has no skills installed in your home folder, so there is nothing to remove."]
    );
}

/// Installs through a `~/.claude` that links to a folder, and answers that folder.
async fn linked(sandbox: &Sandbox, words: &str) -> PathBuf {
    let real = sandbox.elsewhere.join("claude");
    fs::create_dir(&real).unwrap();
    symlink(&real, sandbox.home.join(".claude")).unwrap();
    child(sandbox, words, shipped()).await;
    real
}

/// Runs a child with these skills and `CLAUDE_CONFIG_DIR`.
async fn child_at(sandbox: &Sandbox, words: &str, entries: Vec<Entry>, claude: &Path) -> Ran {
    let scenario = Scenario::default()
        .skills(entries)
        .env("CLAUDE_CONFIG_DIR", claude.to_str().unwrap());
    child_in(sandbox, words, scenario).await
}

/// The path a target records its skill at.
fn path_of(folder: &Path) -> String {
    folder.to_str().unwrap().to_owned()
}

#[tokio::test]
async fn a_skill_recorded_through_a_link_is_reported_and_updated_at_that_path() {
    let sandbox = sandbox();
    let real = linked(&sandbox, "install notes review --agent claude").await;
    let before = child_at(&sandbox, "status notes --agent claude", shipped(), &real).await;
    assert_eq!(
        pinned(&sandbox, &before.stdout),
        [
            "notes for claude: current",
            "  folder  HOME/.claude/skills/notes",
        ]
    );
    let ran = child_at(&sandbox, "update", revised(), &real).await;
    assert_eq!(ran.status, 0);
    assert_eq!(
        pinned(&sandbox, &ran.stderr),
        [
            "Updated notes for claude in HOME/.claude/skills/notes.",
            "Updated review for claude in HOME/.claude/skills/review.",
        ]
    );
    assert_eq!(
        held(&sandbox, CLAUDE),
        holds(&[("notes", "# notes v2"), ("review", "# review v2")])
    );
    assert_eq!(
        recorded(&sandbox, CLAUDE).folders,
        [
            path_of(&folder_of(&sandbox, CLAUDE, "notes")),
            path_of(&folder_of(&sandbox, CLAUDE, "review")),
        ]
    );
}

#[tokio::test]
async fn a_forced_install_keeps_the_skill_it_wrote_through_another_path() {
    let sandbox = sandbox();
    let real = linked(&sandbox, "install notes review --agent claude").await;
    let spelled = sandbox.home.join("..").join("elsewhere").join("claude");
    for claude in [real, spelled] {
        let words = "install notes --agent claude --force";
        let ran = child_at(&sandbox, words, revised(), &claude).await;
        assert_eq!(ran.status, 0);
        assert!(!ran.stderr.contains("Removed"), "{}", ran.stderr);
        assert_eq!(
            held(&sandbox, CLAUDE),
            holds(&[("notes", "# notes v2"), ("review", "# review v1")])
        );
        assert_eq!(listed(&sandbox, CLAUDE), ["notes", "review"]);
    }
}

#[tokio::test]
async fn a_folder_whose_link_is_gone_refuses_and_a_forced_install_then_records_it() {
    let sandbox = sandbox();
    let real = linked(&sandbox, "install notes --agent claude").await;
    fs::remove_file(sandbox.home.join(".claude")).unwrap();
    let refused = child_at(&sandbox, "update", revised(), &real).await;
    assert_eq!(refused.status, 1);
    let words = "install notes --agent claude --force";
    let ran = child_at(&sandbox, words, revised(), &real).await;
    assert_eq!(ran.status, 0);
    let notes = real.join("skills/notes");
    assert_eq!(recorded(&sandbox, CLAUDE).folders, [path_of(&notes)]);
    assert_eq!(
        fs::read_to_string(notes.join("SKILL.md")).unwrap(),
        "# notes v2\n"
    );
}

#[tokio::test]
async fn a_skill_a_stopped_run_left_recorded_by_both_paths_is_kept() {
    for words in ["update", "install notes --agent claude --force"] {
        let sandbox = sandbox();
        let real = linked(&sandbox, "install notes --agent claude").await;
        let current = real.join("skills/notes");
        let file = record_path(&sandbox, CLAUDE);
        let mut record: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&file).unwrap()).unwrap();
        let folder = record["folders"][0].clone();
        record["state"] = "pending".into();
        record["folders"] = serde_json::json!([
            { "path": folder["path"], "prior": folder["files"], "intended": null },
            { "path": path_of(&current), "prior": null, "intended": folder["files"] },
        ]);
        fs::write(&file, record.to_string()).unwrap();
        let ran = child_at(&sandbox, words, revised(), &real).await;
        assert_eq!(ran.status, 0);
        assert!(!ran.stderr.contains("Removed"), "{}", ran.stderr);
        assert_eq!(
            fs::read_to_string(current.join("SKILL.md")).unwrap(),
            "# notes v2\n"
        );
        let after = recorded(&sandbox, CLAUDE);
        assert_eq!(after.state, "committed");
        assert_eq!(
            after.folders,
            [
                path_of(&folder_of(&sandbox, CLAUDE, "notes")),
                path_of(&current)
            ]
        );
        let status = child_at(&sandbox, "status notes --agent claude", revised(), &real).await;
        assert!(status.stdout.contains("notes for claude: current"));
    }
}

#[tokio::test]
async fn dots_after_a_folder_that_does_not_exist_name_the_folder_they_spell() {
    let sandbox = sandbox();
    child(&sandbox, "install notes --agent claude", shipped()).await;
    let config = sandbox.home.join(".config");
    let spelled = config.join("..").join(".claude");
    let status = child_at(&sandbox, "status notes --agent claude", shipped(), &spelled).await;
    assert!(status.stdout.contains("notes for claude: current"));
    let ran = child_at(&sandbox, "update notes", revised(), &spelled).await;
    assert_eq!(
        pinned(&sandbox, &ran.stderr),
        ["Updated notes for claude in HOME/.claude/skills/notes."]
    );
    assert_eq!(held(&sandbox, CLAUDE), holds(&[("notes", "# notes v2")]));
    assert_eq!(
        recorded(&sandbox, CLAUDE).folders,
        [path_of(&folder_of(&sandbox, CLAUDE, "notes"))]
    );
    assert!(!config.exists());
}

#[tokio::test]
async fn a_folder_recorded_at_another_place_is_removed() {
    let sandbox = sandbox();
    let real = linked(&sandbox, "install notes --agent claude").await;
    let other = sandbox.elsewhere.join("other");
    let ran = child_at(&sandbox, "update", revised(), &other).await;
    assert_eq!(ran.status, 0);
    assert!(!real.join("skills/notes").exists());
    let notes = other.join("skills/notes");
    assert!(notes.exists());
    assert_eq!(recorded(&sandbox, CLAUDE).folders, [path_of(&notes)]);
}

#[tokio::test]
async fn the_last_skill_takes_the_record_and_the_created_directories_with_it() {
    let sandbox = sandbox();
    child(&sandbox, "install notes review --agent claude", shipped()).await;
    fs::remove_dir_all(folder_of(&sandbox, CLAUDE, "review")).unwrap();
    let first = child(&sandbox, "uninstall review", shipped()).await;
    assert_eq!(
        pinned(&sandbox, &first.stderr),
        ["HOME/.claude/skills/review was already gone."]
    );
    let last = child(&sandbox, "uninstall notes", shipped()).await;
    assert_eq!(
        pinned(&sandbox, &last.stderr),
        ["Removed HOME/.claude/skills/notes."]
    );
    assert!(!record_path(&sandbox, CLAUDE).exists());
    assert!(!sandbox.home.join(".claude").exists());
}

/// Runs a child that finds `notes` installed for both agents, while another run installs `digest` for
/// `agents` once the child acted on `claude`: after it read and checked both targets, and before it
/// acts on `agents`. Answers the skills the disk and the record then hold for `agents`.
async fn beside_an_install_of_digest(words: &str) -> (BTreeMap<&'static str, String>, Vec<String>) {
    let sandbox = Arc::new(sandbox());
    child(&sandbox, "install notes", shipped()).await;
    let argv: Vec<&str> = std::iter::once("skills").chain(words.split(' ')).collect();
    let other = Arc::clone(&sandbox);
    let scenario = Scenario::default().skills(revised());
    let ran = run_interrupted(&sandbox, &argv, &scenario, move || {
        // The run holds this thread's runtime, so the other run gets a thread and one of its own.
        let run = std::thread::spawn(move || {
            let words = "install digest --agent agents";
            let ran = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .unwrap()
                .block_on(child(&other, words, revised()));
            assert_eq!(ran.status, 0);
        });
        run.join().unwrap();
    })
    .await;
    assert_eq!(ran.status, 0);
    let mut names = listed(&sandbox, AGENTS);
    names.sort();
    (held(&sandbox, AGENTS), names)
}

#[tokio::test]
async fn an_install_keeps_a_skill_another_run_installed_since_it_read_the_record() {
    let (disk, record) = beside_an_install_of_digest("install review").await;
    let files = [
        ("digest", "# digest v2"),
        ("notes", "# notes v1"),
        ("review", "# review v2"),
    ];
    assert_eq!(disk, holds(&files));
    assert_eq!(record, ["digest", "notes", "review"]);
}

#[tokio::test]
async fn an_update_keeps_a_skill_another_run_installed_since_it_read_the_record() {
    let (disk, record) = beside_an_install_of_digest("update notes").await;
    assert_eq!(
        disk,
        holds(&[("digest", "# digest v2"), ("notes", "# notes v2")])
    );
    assert_eq!(record, ["digest", "notes"]);
}

#[tokio::test]
async fn an_uninstall_of_the_only_skill_keeps_one_another_run_installed_since() {
    let (disk, record) = beside_an_install_of_digest("uninstall notes").await;
    assert_eq!(disk, holds(&[("digest", "# digest v2")]));
    assert_eq!(record, ["digest"]);
}

#[tokio::test]
async fn an_install_with_nothing_to_do_after_a_stopped_run_leaves_every_skill_in_place() {
    let sandbox = sandbox();
    let entries = || {
        ["notes", "digest"]
            .map(|name| optional(skill(name, 1)))
            .to_vec()
    };
    child(&sandbox, "install notes digest --agent claude", entries()).await;
    let path = record_path(&sandbox, CLAUDE);
    let mut record: serde_json::Value =
        serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
    record["state"] = "pending".into();
    for folder in record["folders"].as_array_mut().unwrap() {
        let files = folder["files"].take();
        *folder = serde_json::json!({ "path": folder["path"], "prior": files, "intended": files });
    }
    fs::write(&path, format!("{record}\n")).unwrap();
    let ran = child(&sandbox, "install --agent claude", entries()).await;
    assert_eq!(ran.status, 0);
    assert_eq!(
        held(&sandbox, CLAUDE),
        holds(&[("digest", "# digest v1"), ("notes", "# notes v1")])
    );
    assert_eq!(listed(&sandbox, CLAUDE), ["notes", "digest"]);
}

#[tokio::test]
async fn an_unknown_name_exits_2_lists_every_skill_and_calls_no_loader() {
    for words in [
        "install",
        "update",
        "status",
        "install --project",
        "status --project",
    ] {
        let sandbox = sandbox();
        let words = format!("{words} notes reveiw nots reveiw");
        let ran = child(&sandbox, &words, shipped()).await;
        assert_eq!(ran.status, 2, "{words}");
        assert_eq!(ran.stdout, "", "{words}");
        for name in ["reveiw", "nots"] {
            let line = format!(
                "Argument \"skill\" names {name}, which is not a skill of notes. Name one of: notes, review, digest."
            );
            assert_eq!(ran.stderr.matches(&line).count(), 1, "{}", ran.stderr);
        }
        assert!(loaded(&sandbox).is_empty(), "{words}");
        assert_eq!(tree(&sandbox.home).len(), 1, "{words}");
    }
}

#[tokio::test]
async fn an_uninstall_of_an_unknown_name_says_that_skill_is_not_installed() {
    let sandbox = sandbox();
    let ran = child(&sandbox, "uninstall reveiw", shipped()).await;
    assert_eq!(ran.status, 0);
    assert_eq!(
        pinned(&sandbox, &ran.stderr),
        [
            "notes has not installed the skill reveiw in your home folder, so there is nothing to remove."
        ]
    );
}

/// The shipped skills with one Command reference each, which an operator's edit makes modified.
fn referencing() -> Vec<Entry> {
    shipped()
        .into_iter()
        .map(|entry| Entry {
            references: true,
            ..entry
        })
        .collect()
}

/// Edits the generated reference of an installed skill.
fn edit(sandbox: &Sandbox, target: &str, name: &str) {
    let reference = folder_of(sandbox, target, name).join("references/commands/notes-ping.md");
    fs::write(reference, "edited\n").unwrap();
}

fn refusal(verb: &str, step: &str) -> String {
    format!(
        "notes skills {verb} changed nothing, because folders it did not install, or whose command references changed since it installed them, are in the way. Copy any file you want to keep out of them, then remove them or run {step} to replace them."
    )
}

#[tokio::test]
async fn a_skill_in_the_way_stops_only_a_child_that_acts_on_it() {
    let sandbox = sandbox();
    let folder = folder_of(&sandbox, CLAUDE, "digest");
    fs::create_dir_all(&folder).unwrap();
    fs::write(folder.join("mine.md"), "mine").unwrap();
    assert_eq!(child(&sandbox, "install", shipped()).await.status, 0);
    assert_eq!(child(&sandbox, "update", shipped()).await.status, 0);
    let ran = child(&sandbox, "install digest notes", shipped()).await;
    assert_eq!(ran.status, 1);
    assert_eq!(
        pinned(&sandbox, &ran.stderr),
        [
            "HOME/.claude/skills/digest was not installed by notes skills install.".to_owned(),
            refusal(
                "install",
                "notes skills install digest --agent claude --force"
            ),
        ]
    );
}

#[tokio::test]
async fn a_forced_install_of_one_skill_leaves_the_others_installed_and_recorded() {
    let sandbox = sandbox();
    let words = "install notes review --agent claude";
    child(&sandbox, words, referencing()).await;
    edit(&sandbox, CLAUDE, "review");
    let words = "install review --agent claude --force";
    let ran = child(&sandbox, words, referencing()).await;
    assert_eq!(ran.status, 0);
    assert_eq!(
        held(&sandbox, CLAUDE),
        holds(&[("notes", "# notes v1"), ("review", "# review v1")])
    );
    assert_eq!(listed(&sandbox, CLAUDE), ["notes", "review"]);
}

#[tokio::test]
async fn the_forcing_step_names_no_target_when_both_refused_the_same_skills() {
    let sandbox = sandbox();
    child(&sandbox, "install", referencing()).await;
    for target in [CLAUDE, AGENTS] {
        edit(&sandbox, target, "review");
        edit(&sandbox, target, "notes");
    }
    let ran = child(&sandbox, "update", referencing()).await;
    assert_eq!(
        pinned(&sandbox, &ran.stderr).last().unwrap(),
        &refusal("update", "notes skills install notes review --force")
    );
}

#[tokio::test]
async fn each_target_gets_its_own_forcing_step_when_they_refused_different_skills() {
    let sandbox = sandbox();
    child(&sandbox, "install notes --agent claude", referencing()).await;
    child(&sandbox, "install review --agent agents", referencing()).await;
    edit(&sandbox, CLAUDE, "notes");
    edit(&sandbox, AGENTS, "review");
    let ran = child(&sandbox, "update", referencing()).await;
    assert_eq!(ran.status, 1);
    assert_eq!(
        pinned(&sandbox, &ran.stderr).last().unwrap(),
        &refusal(
            "update",
            "notes skills install notes --agent claude --force and notes skills install review --agent agents --force"
        )
    );
}

#[tokio::test]
async fn status_reports_a_default_skill_as_missing_and_an_optional_one_as_available() {
    let sandbox = sandbox();
    let ran = child(&sandbox, "status --agent claude", shipped()).await;
    assert_eq!(ran.status, 0);
    assert_eq!(
        ran.stdout.replace(&*sandbox.home.to_string_lossy(), "HOME"),
        concat!(
            "notes for claude: missing\n",
            "  folder  HOME/.claude/skills/notes\n",
            "  note    Run notes skills install notes --agent claude to install it.\n",
            "\n",
            "review for claude: missing\n",
            "  folder  HOME/.claude/skills/review\n",
            "  note    Run notes skills install review --agent claude to install it.\n",
            "\n",
            "digest for claude: available\n",
            "  folder  HOME/.claude/skills/digest\n",
            "  note    Run notes skills install digest --agent claude to add it.\n",
        )
    );
}

#[tokio::test]
async fn status_reports_an_optional_skill_the_record_lists_and_the_disk_lacks_as_missing() {
    let sandbox = sandbox();
    child(&sandbox, "install digest --agent claude", shipped()).await;
    fs::remove_dir_all(folder_of(&sandbox, CLAUDE, "digest")).unwrap();
    let ran = child(&sandbox, "status digest --agent claude", shipped()).await;
    assert!(ran.stdout.contains("digest for claude: missing\n"));
}

#[tokio::test]
async fn a_named_status_reports_those_skills_alone() {
    let sandbox = sandbox();
    let earlier = vec![skill("notes", 1), skill("old", 1)];
    child(&sandbox, "install --agent claude", earlier).await;
    let all = child(&sandbox, "status --agent claude", revised()).await;
    assert!(all.stdout.contains(
        "Run notes skills update notes to bring it up to date, once no copy of it reads modified."
    ));
    assert_eq!(
        pinned(&sandbox, &all.stderr),
        [
            "notes skills install recorded HOME/.claude/skills/old, a skill this version no longer declares. Run notes skills uninstall old --agent claude to remove it."
        ]
    );
    let named = child(&sandbox, "status digest --agent claude", revised()).await;
    assert!(named.stdout.starts_with("digest for claude: available\n"));
    assert!(!named.stdout.contains("notes for claude"));
    assert_eq!(named.stderr, "");
}

#[tokio::test]
async fn status_never_calls_a_declared_skill_recorded_elsewhere_one_no_longer_declared() {
    let sandbox = sandbox();
    child(&sandbox, "install digest --agent claude", shipped()).await;
    let scenario = Scenario::default().skills(shipped()).env(
        "CLAUDE_CONFIG_DIR",
        &sandbox.root.join("moved").to_string_lossy(),
    );
    let ran = child_in(&sandbox, "status --agent claude", scenario).await;
    assert!(ran.stdout.contains("digest for claude: missing\n"));
    assert_eq!(ran.stderr, "");
}

#[tokio::test]
async fn a_project_installs_and_reports_the_default_skills_or_the_named_ones() {
    let sandbox = sandbox();
    fs::create_dir(sandbox.repo.join(".git")).unwrap();
    child(
        &sandbox,
        "install digest --project --agent claude",
        shipped(),
    )
    .await;
    let plain = child(&sandbox, "install --project --agent claude", revised()).await;
    assert_eq!(pinned(&sandbox, &plain.stderr).len(), 2);
    assert_eq!(
        fs::read_to_string(sandbox.repo.join(".claude/skills/digest/SKILL.md")).unwrap(),
        "# digest v1\n"
    );
    let words = "status digest --project --agent";
    let stale = child(&sandbox, &format!("{words} claude"), revised()).await;
    assert!(stale.stdout.contains(
        "Run notes skills install digest --project --agent claude to replace it with this version's."
    ));
    let absent = child(&sandbox, &format!("{words} agents"), shipped()).await;
    assert!(absent.stdout.contains("digest for agents: available\n"));
    assert!(
        absent
            .stdout
            .contains("Run notes skills install digest --project --agent agents to add it.")
    );
}

/// Writes a source folder of these skills.
fn source(root: &Path, names: &[&str]) {
    for name in names {
        fs::create_dir_all(root.join(name)).unwrap();
        fs::write(root.join(name).join("SKILL.md"), format!("# {name}\n")).unwrap();
    }
}

#[tokio::test]
async fn the_settings_name_a_skill_of_the_folder() {
    let sandbox = sandbox();
    let folder = sandbox.root.join("source");
    source(&folder, &["digest", "notes"]);
    let application = application_with(skills(Vec::new()).folder(&folder).optional("digest"));
    let scenario = Scenario::default().build(Build::Source);
    let plain = ["skills", "install", "--agent", "claude"];
    run_application(&application, &sandbox, &plain, &scenario).await;
    assert_eq!(held(&sandbox, CLAUDE), holds(&[("notes", "# notes")]));
    let named = ["skills", "install", "digest", "--agent", "claude"];
    run_application(&application, &sandbox, &named, &scenario).await;
    assert_eq!(
        held(&sandbox, CLAUDE),
        holds(&[("digest", "# digest"), ("notes", "# notes")])
    );
}

#[tokio::test]
async fn a_setting_that_names_no_skill_of_the_folder_fails_when_the_folder_is_read() {
    let sandbox = sandbox();
    let folder = sandbox.root.join("source");
    source(&folder, &["notes"]);
    let missing = "The skills setting lists the skill digest without files";
    let application = application_with(skills(Vec::new()).folder(&folder).optional("digest"));
    let scenario = Scenario::default().build(Build::Source);
    let ran = run_application(&application, &sandbox, &["skills", "install"], &scenario).await;
    assert_eq!(ran.status, 1);
    assert!(ran.stderr.contains(missing), "{}", ran.stderr);
}

#[test]
#[should_panic(expected = "holds a name that is not a skill name: Digest.")]
fn optional_judges_the_name_at_the_call() {
    let _ = skills(Vec::new()).optional("Digest");
}

/// The sentence of a path below a link whose folder is gone.
fn dangling(folder: &str) -> String {
    format!(
        "Cannot reach {folder} because one of its folders is a link to a folder that does not exist. Create that folder or remove the link, then run the command again."
    )
}

#[tokio::test]
async fn status_fails_below_a_link_whose_folder_is_gone_whether_or_not_the_skill_is_recorded() {
    for recorded in [false, true] {
        let sandbox = sandbox();
        let gone = sandbox.elsewhere.join("gone");
        fs::create_dir(&gone).unwrap();
        fs::create_dir_all(sandbox.home.join(".claude")).unwrap();
        symlink(&gone, sandbox.home.join(".claude/skills")).unwrap();
        if recorded {
            child(&sandbox, "install notes --agent claude", shipped()).await;
        }
        fs::remove_dir_all(&gone).unwrap();
        let ran = child(&sandbox, "status --agent claude", shipped()).await;
        assert_eq!(ran.status, 1, "{}", ran.stdout);
        assert_eq!(ran.stdout, "");
        assert_eq!(
            pinned(&sandbox, &ran.stderr),
            [dangling("HOME/.claude/skills/notes")]
        );
    }
}

#[tokio::test]
async fn an_unchanged_skill_fails_when_another_recorded_one_is_below_a_link_whose_folder_is_gone() {
    for words in [
        "install review --agent claude",
        "update review",
        "status review",
    ] {
        let sandbox = sandbox();
        let gone = sandbox.elsewhere.join("gone");
        fs::create_dir(&gone).unwrap();
        symlink(&gone, sandbox.home.join(".claude")).unwrap();
        child(&sandbox, "install notes --agent claude", shipped()).await;
        let current = sandbox.elsewhere.join("current");
        let named = "install review --agent claude";
        assert_eq!(
            child_at(&sandbox, named, shipped(), &current).await.status,
            0
        );
        fs::remove_dir_all(&gone).unwrap();
        let ran = child_at(&sandbox, words, shipped(), &current).await;
        assert_eq!((ran.status, ran.stdout.as_str()), (1, ""), "{words}");
        assert_eq!(
            pinned(&sandbox, &ran.stderr),
            [dangling("HOME/.claude/skills/notes")],
            "{words}"
        );
    }
}

/// Links `~/.claude/skills` to `~/.agents/skills`, so both targets keep their skills in one folder.
fn link_skills(sandbox: &Sandbox) {
    fs::create_dir_all(sandbox.home.join(".claude")).unwrap();
    fs::create_dir_all(sandbox.home.join(".agents/skills")).unwrap();
    symlink(
        sandbox.home.join(".agents/skills"),
        sandbox.home.join(".claude/skills"),
    )
    .unwrap();
}

/// Links the two skills folders and installs `notes` there for each target.
async fn shared(entries: fn() -> Vec<Entry>) -> Sandbox {
    let sandbox = sandbox();
    link_skills(&sandbox);
    for words in [
        "install notes --agent claude",
        "install notes --agent agents --force",
    ] {
        assert_eq!(child(&sandbox, words, entries()).await.status, 0);
    }
    sandbox
}

/// Leaves a target's record with other digests for its references, as a write for the other target
/// alone leaves it after an upgrade.
fn outdate(sandbox: &Sandbox, target: &str) {
    let file = record_path(sandbox, target);
    let mut record: serde_json::Value =
        serde_json::from_str(&fs::read_to_string(&file).unwrap()).unwrap();
    for held in record["folders"][0]["files"].as_array_mut().unwrap() {
        if held["generated"] == true {
            held["digest"] = format!("sha256:{}", "0".repeat(64)).into();
        }
    }
    fs::write(file, format!("{record}\n")).unwrap();
}

const STILL_USED: &str = "HOME/.claude/skills/notes was left in place, because it is the same folder as the skill installed for agents. Run notes skills uninstall notes --agent agents to remove it.";
const STILL_USED_EDITED: &str = "HOME/.claude/skills/notes was left in place, because it is the same folder as the skill installed for agents, and command references in it changed since notes skills install wrote them. Copy what you want to keep, then run notes skills uninstall notes --agent agents.";
const EDITED: &str = "HOME/.claude/skills/notes was left in place, because command references in it changed since notes skills install wrote them. Copy what you want to keep, then remove the folder.";
const SAME_FOLDER: &str = "HOME/.agents/skills is the same folder as HOME/.claude/skills, so notes acts on it once, for claude.";

#[tokio::test]
async fn an_uninstall_for_one_target_leaves_a_shared_folder_and_the_printed_step_removes_it() {
    let sandbox = shared(shipped).await;
    let ran = child(&sandbox, "uninstall --agent claude", shipped()).await;
    assert_eq!((ran.status, ran.stdout.as_str()), (0, ""));
    assert_eq!(pinned(&sandbox, &ran.stderr), [STILL_USED]);
    assert_eq!(held(&sandbox, AGENTS), holds(&[("notes", "# notes v1")]));
    assert!(!record_path(&sandbox, CLAUDE).exists());
    assert_eq!(listed(&sandbox, AGENTS), ["notes"]);
    let step = child(&sandbox, "uninstall notes --agent agents", shipped()).await;
    assert_eq!((step.status, step.stdout.as_str()), (0, ""));
    assert_eq!(
        pinned(&sandbox, &step.stderr),
        ["Removed HOME/.agents/skills/notes."]
    );
    assert!(!folder_of(&sandbox, AGENTS, "notes").exists());
}

#[tokio::test]
async fn an_uninstall_for_agents_leaves_a_shared_folder_to_claude() {
    let sandbox = shared(shipped).await;
    let ran = child(&sandbox, "uninstall --agent agents", shipped()).await;
    assert_eq!((ran.status, ran.stdout.as_str()), (0, ""));
    assert_eq!(
        pinned(&sandbox, &ran.stderr),
        [
            "HOME/.agents/skills/notes was left in place, because it is the same folder as the skill installed for claude. Run notes skills uninstall notes --agent claude to remove it."
        ]
    );
    assert_eq!(held(&sandbox, CLAUDE), holds(&[("notes", "# notes v1")]));
}

#[tokio::test]
async fn a_plain_uninstall_deletes_a_shared_folder_and_clears_both_records() {
    let sandbox = shared(shipped).await;
    let ran = child(&sandbox, "uninstall", shipped()).await;
    assert_eq!((ran.status, ran.stdout.as_str()), (0, ""));
    assert_eq!(
        pinned(&sandbox, &ran.stderr),
        [SAME_FOLDER, "Removed HOME/.claude/skills/notes."]
    );
    assert!(!folder_of(&sandbox, AGENTS, "notes").exists());
    assert!(!record_path(&sandbox, CLAUDE).exists());
    assert!(!record_path(&sandbox, AGENTS).exists());
}

#[tokio::test]
async fn a_plain_uninstall_removes_a_shared_folder_only_the_agents_record_lists() {
    let sandbox = sandbox();
    link_skills(&sandbox);
    child(&sandbox, "install notes --agent agents", shipped()).await;
    let ran = child(&sandbox, "uninstall notes", shipped()).await;
    assert_eq!((ran.status, ran.stdout.as_str()), (0, ""));
    assert_eq!(
        pinned(&sandbox, &ran.stderr),
        [SAME_FOLDER, "Removed HOME/.agents/skills/notes."]
    );
    assert!(!record_path(&sandbox, AGENTS).exists());
}

#[tokio::test]
async fn a_shared_folder_stays_after_claude_config_dir_moves() {
    let unchanged = "HOME/.agents/skills/notes is unchanged.";
    for (words, verb, after) in [
        ("install notes --agent claude", "Installed", None),
        ("install notes", "Installed", Some(unchanged)),
        ("update notes", "Updated", Some(unchanged)),
    ] {
        let sandbox = shared(shipped).await;
        let moved = sandbox.home.join("moved");
        let ran = child_at(&sandbox, words, shipped(), &moved).await;
        assert_eq!((ran.status, ran.stdout.as_str()), (0, ""));
        let written = format!("{verb} notes for claude in HOME/moved/skills/notes.");
        let expected: Vec<&str> = [written.as_str(), STILL_USED]
            .into_iter()
            .chain(after)
            .collect();
        assert_eq!(pinned(&sandbox, &ran.stderr), expected, "{words}");
        assert_eq!(held(&sandbox, AGENTS), holds(&[("notes", "# notes v1")]));
        assert_eq!(
            recorded(&sandbox, CLAUDE).folders,
            [path_of(&moved.join("skills/notes"))]
        );
        assert_eq!(listed(&sandbox, AGENTS), ["notes"]);
    }
}

#[tokio::test]
async fn a_shared_folder_of_a_skill_no_longer_declared_is_deleted_for_both() {
    for words in ["install", "update"] {
        let sandbox = shared(shipped).await;
        let ran = child(&sandbox, words, vec![optional(skill("review", 1))]).await;
        assert_eq!((ran.status, ran.stdout.as_str()), (0, ""));
        let removed = [SAME_FOLDER, "Removed HOME/.claude/skills/notes."];
        let none = "Every skill of notes is optional, so none was installed. Name one to install it: review.";
        let said: Vec<&str> = removed
            .into_iter()
            .chain((words == "install").then_some(none))
            .collect();
        assert_eq!(pinned(&sandbox, &ran.stderr), said, "{words}");
        assert!(!folder_of(&sandbox, AGENTS, "notes").exists());
        assert!(!record_path(&sandbox, CLAUDE).exists());
        assert!(!record_path(&sandbox, AGENTS).exists());
    }
}

#[tokio::test]
async fn a_shared_folder_already_gone_is_said_to_be_gone_once() {
    let gone = "HOME/.claude/skills/notes was already gone.";
    let one = shared(shipped).await;
    fs::remove_dir_all(folder_of(&one, AGENTS, "notes")).unwrap();
    let ran = child(&one, "uninstall --agent claude", shipped()).await;
    assert_eq!((ran.status, ran.stdout.as_str()), (0, ""));
    assert_eq!(pinned(&one, &ran.stderr), [gone]);
    assert_eq!(listed(&one, AGENTS), ["notes"]);
    let both = shared(shipped).await;
    fs::remove_dir_all(folder_of(&both, AGENTS, "notes")).unwrap();
    let ran = child(&both, "uninstall", shipped()).await;
    assert_eq!((ran.status, ran.stdout.as_str()), (0, ""));
    assert_eq!(pinned(&both, &ran.stderr), [SAME_FOLDER, gone]);
    assert!(!record_path(&both, AGENTS).exists());
}

#[tokio::test]
async fn an_edited_shared_folder_is_left_to_the_other_target_with_a_warning() {
    let sandbox = shared(referencing).await;
    edit(&sandbox, AGENTS, "notes");
    let ran = child(&sandbox, "uninstall --agent claude", referencing()).await;
    assert_eq!((ran.status, ran.stdout.as_str()), (0, ""));
    assert_eq!(pinned(&sandbox, &ran.stderr), [STILL_USED_EDITED]);
    assert_eq!(listed(&sandbox, AGENTS), ["notes"]);
}

#[tokio::test]
async fn an_edit_only_one_record_can_see_keeps_a_shared_folder() {
    for marking in [CLAUDE, AGENTS] {
        let sandbox = sandbox();
        link_skills(&sandbox);
        for target in [CLAUDE, AGENTS] {
            let entries = if target == marking {
                referencing()
            } else {
                shipped()
            };
            let words = format!("install notes --agent {target} --force");
            child(&sandbox, &words, entries).await;
        }
        // The second install replaced the folder, so the marking record's own files go back in.
        let words = format!("install notes --agent {marking} --force");
        child(&sandbox, &words, referencing()).await;
        edit(&sandbox, AGENTS, "notes");
        let ran = child(&sandbox, "uninstall", referencing()).await;
        assert_eq!((ran.status, ran.stdout.as_str()), (0, ""));
        assert_eq!(
            pinned(&sandbox, &ran.stderr),
            [SAME_FOLDER, EDITED],
            "{marking}"
        );
        assert!(folder_of(&sandbox, AGENTS, "notes").exists());
        assert!(!record_path(&sandbox, CLAUDE).exists());
        assert!(!record_path(&sandbox, AGENTS).exists());
    }
}

#[tokio::test]
async fn a_record_that_is_only_out_of_date_does_not_keep_a_shared_folder() {
    for stale in [CLAUDE, AGENTS] {
        let sandbox = shared(referencing).await;
        outdate(&sandbox, stale);
        let ran = child(&sandbox, "uninstall", referencing()).await;
        assert_eq!((ran.status, ran.stdout.as_str()), (0, ""));
        assert_eq!(
            pinned(&sandbox, &ran.stderr),
            [SAME_FOLDER, "Removed HOME/.claude/skills/notes."],
            "{stale}"
        );
        assert!(!folder_of(&sandbox, AGENTS, "notes").exists());
        assert!(!record_path(&sandbox, AGENTS).exists());
    }
}

#[tokio::test]
async fn a_release_leaves_the_other_record_current_so_the_printed_step_removes_the_folder() {
    let sandbox = shared(referencing).await;
    outdate(&sandbox, AGENTS);
    let first = child(&sandbox, "uninstall --agent claude", referencing()).await;
    assert_eq!((first.status, first.stdout.as_str()), (0, ""));
    assert_eq!(pinned(&sandbox, &first.stderr), [STILL_USED]);
    let step = child(&sandbox, "uninstall notes --agent agents", referencing()).await;
    assert_eq!((step.status, step.stdout.as_str()), (0, ""));
    assert_eq!(
        pinned(&sandbox, &step.stderr),
        ["Removed HOME/.agents/skills/notes."]
    );
    assert!(!folder_of(&sandbox, AGENTS, "notes").exists());
}

#[tokio::test]
async fn a_record_without_digests_never_replaces_the_ones_that_see_an_edit() {
    let sandbox = sandbox();
    link_skills(&sandbox);
    child(&sandbox, "install notes --agent claude", shipped()).await;
    let force = "install notes --agent agents --force";
    child(&sandbox, force, referencing()).await;
    edit(&sandbox, AGENTS, "notes");
    let before = fs::read_to_string(record_path(&sandbox, AGENTS)).unwrap();
    let ran = child(&sandbox, "uninstall --agent claude", referencing()).await;
    assert_eq!((ran.status, ran.stdout.as_str()), (0, ""));
    assert_eq!(pinned(&sandbox, &ran.stderr), [STILL_USED_EDITED]);
    assert_eq!(
        fs::read_to_string(record_path(&sandbox, AGENTS)).unwrap(),
        before
    );
}

#[tokio::test]
async fn every_folder_a_stopped_run_of_the_other_target_names_counts_as_used() {
    let sandbox = shared(shipped).await;
    let file = record_path(&sandbox, AGENTS);
    let mut record: serde_json::Value =
        serde_json::from_str(&fs::read_to_string(&file).unwrap()).unwrap();
    let folder = record["folders"][0].clone();
    record["state"] = "pending".into();
    record["folders"] = serde_json::json!([
        { "path": folder["path"], "prior": null, "intended": folder["files"] }
    ]);
    let pending = format!("{record}\n");
    fs::write(&file, &pending).unwrap();
    let ran = child(&sandbox, "uninstall --agent claude", shipped()).await;
    assert_eq!((ran.status, ran.stdout.as_str()), (0, ""));
    assert_eq!(pinned(&sandbox, &ran.stderr), [STILL_USED]);
    assert_eq!(held(&sandbox, AGENTS), holds(&[("notes", "# notes v1")]));
    assert_eq!(fs::read_to_string(&file).unwrap(), pending);
}

#[tokio::test]
async fn a_damaged_record_of_the_other_target_stops_only_a_removal_from_its_own_folder() {
    let sandbox = shared(shipped).await;
    fs::write(record_path(&sandbox, AGENTS), "damaged").unwrap();
    let before = tree(&sandbox.home);
    let ran = child(&sandbox, "uninstall --agent claude", shipped()).await;
    assert_eq!(ran.status, 1);
    assert_eq!(ran.stdout, "");
    let state = sandbox.state.to_string_lossy().into_owned();
    let lines: Vec<String> = pinned(&sandbox, &ran.stderr)
        .iter()
        .map(|line| line.replace(&state, "STATE"))
        .collect();
    assert_eq!(
        lines,
        [
            "STATE/notes/installation/skills.agents.json cannot be read, so notes cannot tell whether agents uses HOME/.claude/skills/notes. Repair or remove that file, then run the command again."
        ]
    );
    assert_eq!(tree(&sandbox.home), before);
    assert_eq!(listed(&sandbox, CLAUDE), ["notes"]);
    let install = child(&sandbox, "install notes", shipped()).await;
    assert_eq!(install.status, 0, "{}", install.stderr);

    let apart = self::sandbox();
    child(&apart, "install notes", shipped()).await;
    fs::write(record_path(&apart, AGENTS), "damaged").unwrap();
    let ran = child(&apart, "uninstall --agent claude", shipped()).await;
    assert_eq!((ran.status, ran.stdout.as_str()), (0, ""));
    assert_eq!(
        pinned(&apart, &ran.stderr),
        ["Removed HOME/.claude/skills/notes."]
    );
}

/// Rewrites a target's record as a stopped run left it, its one folder's entry as given.
fn stop(sandbox: &Sandbox, target: &str, entry: impl Fn(&serde_json::Value) -> serde_json::Value) {
    let file = record_path(sandbox, target);
    let mut record: serde_json::Value =
        serde_json::from_str(&fs::read_to_string(&file).unwrap()).unwrap();
    let folder = record["folders"][0].clone();
    let mut stopped = entry(&folder["files"]);
    stopped["path"] = folder["path"].clone();
    record["state"] = "pending".into();
    record["folders"] = serde_json::json!([stopped]);
    fs::write(file, format!("{record}\n")).unwrap();
}

/// The entry of a first install that stopped before its files were in place.
fn never_written(files: &serde_json::Value) -> serde_json::Value {
    let mut intended = files.clone();
    for file in intended.as_array_mut().unwrap() {
        file["digest"] = format!("sha256:{}", "0".repeat(64)).into();
    }
    serde_json::json!({ "prior": null, "intended": intended })
}

#[tokio::test]
async fn a_stopped_install_that_never_recorded_a_shared_folder_does_not_keep_it() {
    let sandbox = shared(shipped).await;
    stop(&sandbox, AGENTS, never_written);
    let ran = child(&sandbox, "uninstall --agent claude", shipped()).await;
    assert_eq!((ran.status, ran.stdout.as_str()), (0, ""));
    assert_eq!(
        pinned(&sandbox, &ran.stderr),
        ["Removed HOME/.claude/skills/notes."]
    );
    assert!(!folder_of(&sandbox, AGENTS, "notes").exists());
}

#[tokio::test]
async fn a_release_brings_an_out_of_date_record_a_stopped_run_left_up_to_date() {
    let sandbox = shared(referencing).await;
    outdate(&sandbox, AGENTS);
    stop(
        &sandbox,
        AGENTS,
        |files| serde_json::json!({ "prior": files, "intended": files }),
    );
    let first = child(&sandbox, "uninstall --agent claude", referencing()).await;
    assert_eq!((first.status, first.stdout.as_str()), (0, ""));
    assert_eq!(pinned(&sandbox, &first.stderr), [STILL_USED]);
    let step = child(&sandbox, "uninstall notes --agent agents", referencing()).await;
    assert_eq!((step.status, step.stdout.as_str()), (0, ""));
    assert_eq!(
        pinned(&sandbox, &step.stderr),
        ["Removed HOME/.agents/skills/notes."]
    );
}

#[tokio::test]
async fn a_folder_removed_for_both_leaves_no_entry_of_a_stopped_run() {
    for words in ["uninstall", "install", "update"] {
        let sandbox = shared(shipped).await;
        stop(&sandbox, AGENTS, never_written);
        let ran = child(&sandbox, words, vec![optional(skill("review", 1))]).await;
        assert_eq!((ran.status, ran.stdout.as_str()), (0, ""));
        let removed = [SAME_FOLDER, "Removed HOME/.claude/skills/notes."];
        let none = "Every skill of notes is optional, so none was installed. Name one to install it: review.";
        let said: Vec<&str> = removed
            .into_iter()
            .chain((words == "install").then_some(none))
            .collect();
        assert_eq!(pinned(&sandbox, &ran.stderr), said, "{words}");
        assert!(!folder_of(&sandbox, AGENTS, "notes").exists());
        assert!(!record_path(&sandbox, AGENTS).exists(), "{words}");
    }
}

#[tokio::test]
async fn a_folder_the_claude_record_lists_by_two_paths_is_never_said_to_stay_for_agents() {
    for edited in [false, true] {
        two_paths(edited).await;
    }
}

/// Uninstalls a shared folder the claude record lists by two paths, as a stopped run leaves it.
async fn two_paths(edited: bool) {
    let sandbox = sandbox();
    let real = sandbox.home.join("dotfiles/claude");
    fs::create_dir_all(&real).unwrap();
    fs::create_dir_all(sandbox.home.join(".agents/skills")).unwrap();
    symlink(&real, sandbox.home.join(".claude")).unwrap();
    symlink(sandbox.home.join(".agents/skills"), real.join("skills")).unwrap();
    child(&sandbox, "install notes --agent claude", referencing()).await;
    let force = "install notes --agent agents --force";
    child(&sandbox, force, referencing()).await;
    if edited {
        edit(&sandbox, AGENTS, "notes");
    }
    let file = record_path(&sandbox, CLAUDE);
    let mut record: serde_json::Value =
        serde_json::from_str(&fs::read_to_string(&file).unwrap()).unwrap();
    let mut second = record["folders"][0].clone();
    second["path"] = path_of(&real.join("skills/notes")).into();
    record["folders"].as_array_mut().unwrap().push(second);
    fs::write(&file, format!("{record}\n")).unwrap();
    let ran = child(&sandbox, "uninstall", shipped()).await;
    assert_eq!((ran.status, ran.stdout.as_str()), (0, ""));
    let second = |line: &str| line.replace("/.claude/", "/dotfiles/claude/");
    let same = SAME_FOLDER;
    let first = if edited {
        EDITED
    } else {
        "Removed HOME/.claude/skills/notes."
    };
    let gone = "HOME/dotfiles/claude/skills/notes was already gone.".to_owned();
    let last = if edited { second(EDITED) } else { gone };
    assert_eq!(pinned(&sandbox, &ran.stderr), [same, first, &last]);
    assert_eq!(folder_of(&sandbox, AGENTS, "notes").exists(), edited);
    assert!(!file.exists());
    assert!(!record_path(&sandbox, AGENTS).exists());
}

/// Runs one check while a path takes no access, and gives its mode back.
async fn closed<T>(path: &Path, check: impl Future<Output = T>) -> T {
    use std::os::unix::fs::PermissionsExt;
    let mode = fs::metadata(path).unwrap().permissions();
    fs::set_permissions(path, fs::Permissions::from_mode(0o000)).unwrap();
    let checked = check.await;
    fs::set_permissions(path, mode).unwrap();
    checked
}

#[tokio::test]
async fn a_target_elsewhere_that_cannot_be_read_stops_no_removal() {
    let words = "uninstall --agent claude";
    let removed = ["Removed HOME/.claude/skills/notes."];
    let is_root = rustix::process::getuid().is_root();
    for which in ["folder", "record", "loop"] {
        if is_root && which != "loop" {
            continue; // Root reads what no mode opens.
        }
        let sandbox = sandbox();
        child(&sandbox, "install notes", shipped()).await;
        let agents = sandbox.home.join(".agents");
        let ran = match which {
            "folder" => closed(&agents, child(&sandbox, words, shipped())).await,
            "record" => {
                let record = record_path(&sandbox, AGENTS);
                closed(&record, child(&sandbox, words, shipped())).await
            }
            _ => {
                fs::remove_dir_all(agents.join("skills")).unwrap();
                symlink("skills", agents.join("skills")).unwrap();
                child(&sandbox, words, shipped()).await
            }
        };
        assert_eq!((ran.status, ran.stdout.as_str()), (0, ""));
        assert_eq!(pinned(&sandbox, &ran.stderr), removed, "{which}");
    }
    if is_root {
        return;
    }
    let moving = self::sandbox();
    child(&moving, "install notes", shipped()).await;
    let moved = moving.home.join("moved");
    let install = child_at(&moving, "install notes --agent claude", shipped(), &moved);
    let ran = closed(&moving.home.join(".agents"), install).await;
    assert_eq!((ran.status, ran.stdout.as_str()), (0, ""));
    assert_eq!(
        pinned(&moving, &ran.stderr),
        [
            "Installed notes for claude in HOME/moved/skills/notes.",
            "Removed HOME/.claude/skills/notes.",
        ]
    );
    let sandbox = shared(shipped).await;
    let record = record_path(&sandbox, AGENTS);
    let ran = closed(&record, child(&sandbox, words, shipped())).await;
    assert_eq!(ran.status, 1);
    assert_eq!(ran.stdout, "");
    assert_eq!(
        ran.stderr,
        format!(
            "Cannot read {} because you do not have permission to reach or read it. Make it readable, then run the command again.\n",
            record.display()
        )
    );
    assert_eq!(held(&sandbox, CLAUDE), holds(&[("notes", "# notes v1")]));
}
