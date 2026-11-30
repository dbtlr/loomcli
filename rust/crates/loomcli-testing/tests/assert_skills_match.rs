//! The committed-skill assertion through the application and the skills plugin.

#![cfg(all(feature = "skills", unix))]
#![allow(clippy::unwrap_used)]

use std::fs;
use std::future::Future;
use std::os::unix::fs::PermissionsExt;
use std::os::unix::fs::symlink;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use loomcli_core::{Application, Command, Context, Done, Error, NoInputs, NoResult};
use loomcli_plugins::skills::{Skill, SkillFile, skill_folders, skills};
use loomcli_testing::assert_skills_match;

type App = Application<NoInputs, NoResult, Done>;

async fn noop(_: Context) -> Result<(), Error> {
    Ok(())
}

struct Scratch(PathBuf);

impl Scratch {
    fn new() -> Self {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let base = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../.scratch");
        fs::create_dir_all(&base).unwrap();
        loop {
            let root = base.join(format!(
                "assert-skills-{}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            ));
            match fs::create_dir(&root) {
                Ok(()) => return Self(root),
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(error) => panic!("{error}"),
            }
        }
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn application(description: &str, command: Option<&str>) -> App {
    let notes = Skill::new(
        "notes",
        [
            SkillFile::new("SKILL.md", "# Notes"),
            SkillFile::new("scripts/run.sh", "#!/bin/sh\n").executable(),
        ],
    );
    let app = Application::new("notes")
        .description(description)
        .plugins((skills(vec![notes]).select_commands("notes", [[] as [&str; 0]]),));
    match command {
        Some(description) => app
            .command(Command::new("list").description(description).action(noop))
            .action(noop),
        None => app.action(noop),
    }
}

async fn export(app: &App, directory: &Path) {
    for folder in skill_folders(&app.inspect().unwrap())
        .await
        .unwrap()
        .unwrap()
    {
        for file in folder.files {
            let path = directory.join(&folder.name).join(file.path());
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(&path, file.content()).unwrap();
            fs::set_permissions(
                &path,
                fs::Permissions::from_mode(if file.is_executable() { 0o755 } else { 0o644 }),
            )
            .unwrap();
        }
    }
}

#[tokio::test]
#[should_panic(expected = "Committed skill differs at \"notes/references/commands/index.md\".")]
async fn a_fresh_copy_matches_and_a_changed_graph_names_the_first_changed_file() {
    let root = Scratch::new();
    let app = application("Notes.", None);
    export(&app, &root.0).await;
    assert_skills_match(&app, &root.0, None).await;
    assert_skills_match(&application("Changed.", None), &root.0, None).await;
}

async fn committed() -> (App, Scratch) {
    let root = Scratch::new();
    let app = application("Notes.", None);
    export(&app, &root.0).await;
    (app, root)
}

async fn panic_message(test: impl Future<Output = ()> + Send + 'static) -> String {
    let payload = tokio::spawn(test).await.unwrap_err().into_panic();
    payload.downcast::<String>().map_or_else(
        |payload| (*payload.downcast::<&str>().unwrap()).to_owned(),
        |message| *message,
    )
}

async fn mismatch(app: App, root: &Path, expected: &str) {
    let root = root.to_owned();
    let message = panic_message(async move { assert_skills_match(&app, root, None).await }).await;
    assert_eq!(
        message,
        format!(
            "Committed skill differs at \"{expected}\". Copy the files from a fresh skills install into this directory and commit the updated copy."
        )
    );
}

#[tokio::test]
async fn a_missing_extra_changed_or_executable_file_names_the_differing_path() {
    let (app, root) = committed().await;
    let notes = root.0.join("notes/SKILL.md");
    fs::remove_file(&notes).unwrap();
    mismatch(app, &root.0, "notes/SKILL.md").await;

    let (app, root) = committed().await;
    fs::write(root.0.join("notes/extra.md"), "Extra").unwrap();
    mismatch(app, &root.0, "notes/extra.md").await;

    let (app, root) = committed().await;
    fs::write(
        root.0.join("notes/references/commands/notes-old.md"),
        "Stale",
    )
    .unwrap();
    mismatch(app, &root.0, "notes/references/commands/notes-old.md").await;

    let (app, root) = committed().await;
    fs::write(root.0.join("notes/SKILL.md"), "Changed").unwrap();
    mismatch(app, &root.0, "notes/SKILL.md").await;

    let (app, root) = committed().await;
    fs::set_permissions(
        root.0.join("notes/SKILL.md"),
        fs::Permissions::from_mode(0o755),
    )
    .unwrap();
    mismatch(app, &root.0, "notes/SKILL.md").await;
}

#[tokio::test]
async fn committed_dot_entries_and_sibling_folders_are_ignored() {
    let (app, root) = committed().await;
    fs::write(root.0.join("notes/.DS_Store"), "metadata").unwrap();
    let hidden = root.0.join("notes/references/.hidden");
    fs::create_dir_all(&hidden).unwrap();
    fs::write(hidden.join("file"), "metadata").unwrap();
    fs::create_dir(root.0.join("sibling")).unwrap();
    fs::write(root.0.join("sibling/SKILL.md"), "Ignore this.").unwrap();
    assert_skills_match(&app, &root.0, None).await;
}

#[tokio::test]
async fn a_dot_file_supplied_by_the_skill_is_checked() {
    let root = Scratch::new();
    let app = Application::new("notes")
        .plugins((skills(vec![Skill::new(
            "notes",
            [
                SkillFile::new("SKILL.md", "# Notes"),
                SkillFile::new(".internal/data", "Expected data."),
            ],
        )]),))
        .action(noop);
    export(&app, &root.0).await;
    assert_skills_match(&app, &root.0, None).await;
    fs::write(root.0.join("notes/.internal/data"), "Changed").unwrap();
    mismatch(app, &root.0, "notes/.internal/data").await;
}

#[tokio::test]
async fn a_link_to_an_identical_file_and_a_missing_folder_differ() {
    let (app, root) = committed().await;
    let source = root.0.join("identical");
    let target = root.0.join("notes/SKILL.md");
    fs::write(&source, "# Notes").unwrap();
    fs::remove_file(&target).unwrap();
    symlink(&source, &target).unwrap();
    fs::write(root.0.join("notes/z-extra"), "extra").unwrap();
    mismatch(app, &root.0, "notes/SKILL.md").await;

    fs::rename(root.0.join("notes"), root.0.join("elsewhere")).unwrap();
    mismatch(application("Notes.", None), &root.0, "notes/SKILL.md").await;
}

#[tokio::test]
async fn an_executable_link_and_a_directory_in_place_of_the_script_differ() {
    let (app, root) = committed().await;
    let source = root.0.join("identical.sh");
    let target = root.0.join("notes/scripts/run.sh");
    fs::write(&source, "#!/bin/sh\n").unwrap();
    fs::set_permissions(&source, fs::Permissions::from_mode(0o755)).unwrap();
    fs::remove_file(&target).unwrap();
    symlink(&source, &target).unwrap();
    mismatch(app, &root.0, "notes/scripts/run.sh").await;

    fs::remove_file(&target).unwrap();
    fs::create_dir(&target).unwrap();
    mismatch(application("Notes.", None), &root.0, "notes/scripts/run.sh").await;
}

#[tokio::test]
async fn a_link_or_file_in_place_of_a_skill_folder_differs() {
    let (app, root) = committed().await;
    let source = root.0.join("elsewhere");
    let target = root.0.join("notes");
    fs::rename(&target, &source).unwrap();
    symlink(&source, &target).unwrap();
    mismatch(app, &root.0, "notes").await;

    fs::remove_file(&target).unwrap();
    fs::write(&target, "File in place of the folder.").unwrap();
    mismatch(application("Notes.", None), &root.0, "notes").await;
}

#[tokio::test]
#[should_panic(expected = "Declare skills() in the application")]
async fn an_application_without_the_plugin_fails_with_a_correction() {
    let app = Application::new("notes").description("Notes.").action(noop);
    assert_skills_match(&app, ".", None).await;
}

#[tokio::test]
#[should_panic(expected = "The application declares no skills.")]
async fn an_application_with_empty_skills_fails_with_its_own_correction() {
    let app = Application::new("notes").plugins((skills(Vec::new()),));
    assert_skills_match(&app, ".", None).await;
}

#[tokio::test]
#[should_panic(expected = "Skill \"missing\" is not declared.")]
async fn chosen_skills_are_checked_and_an_undeclared_name_fails() {
    let (app, root) = committed().await;
    assert_skills_match(&app, &root.0, Some(&["notes"])).await;
    fs::remove_file(root.0.join("notes/SKILL.md")).unwrap();
    assert_skills_match(&app, &root.0, Some(&[])).await;
    assert_skills_match(&app, &root.0, Some(&["missing"])).await;
}

#[tokio::test]
async fn the_assertion_reads_an_absolute_skills_folder() {
    let (_app, root) = committed().await;
    let app = Application::new("notes").plugins((skills(Vec::new()).folder(&root.0),));
    assert_skills_match(&app, &root.0, None).await;
}

#[tokio::test]
async fn a_changed_subcommand_and_a_removed_command_differ() {
    let original = application("Notes.", Some("List notes."));
    let root = Scratch::new();
    export(&original, &root.0).await;
    assert_skills_match(&original, &root.0, None).await;
    mismatch(
        application("Notes.", Some("List changed notes.")),
        &root.0,
        "notes/references/commands/index.md",
    )
    .await;
    let removed = application("Notes.", None);
    export(&removed, &root.0).await;
    mismatch(removed, &root.0, "notes/references/commands/notes-list.md").await;
}

#[tokio::test]
async fn differences_follow_install_order_and_then_sorted_path_order() {
    let root = Scratch::new();
    let app = Application::new("notes")
        .plugins((skills(
            ["z-notes", "a-notes"]
                .map(|name| Skill::new(name, [SkillFile::new("SKILL.md", "# Notes")]))
                .to_vec(),
        ),))
        .action(noop);
    export(&app, &root.0).await;
    fs::write(root.0.join("a-notes/A-first"), "Extra in a later skill").unwrap();
    fs::write(root.0.join("z-notes/SKILL.md"), "Changed").unwrap();
    fs::write(root.0.join("z-notes/A-first"), "Extra").unwrap();
    fs::write(root.0.join("z-notes/Z-last"), "Extra").unwrap();
    mismatch(app, &root.0, "z-notes/A-first").await;
}

#[tokio::test]
#[should_panic(expected = "The application does not assemble: 1 fault.")]
async fn a_bad_selection_uses_the_assembly_diagnostic() {
    let app = Application::new("notes")
        .plugins((skills(vec![Skill::new("notes", [])]).select_commands("notes", [["missing"]]),))
        .action(noop);
    assert_skills_match(&app, ".", None).await;
}
