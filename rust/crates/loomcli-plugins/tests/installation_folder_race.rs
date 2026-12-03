//! Folder writes and cleanup that another run overtakes at a rename or file creation.
//! These cases use the disk probe for the other run's step at the point the reference reaches
//! by replacing `node:fs` functions.

#![cfg(feature = "installation")]
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

mod installation_support;

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, Once};

use installation_support::{Sandbox, listing, sandbox};
use loomcli_core::{Application, Context, FailureFacts, FatalError, Opt, RunOptions, nowrap};
use loomcli_plugins::installation_test_support::{
    FolderFile, InstallationError, Step, fill_folder, remove_folder_leftovers, remove_whole,
    retired_path, set_probe, staging_path, write_folder,
};
use loomcli_testing::{MockFields, mock_process};

/// One step of another run, done once when the probe sees the step that `matches` accepts below `scope`.
struct Hook {
    scope: PathBuf,
    matches: Box<dyn FnMut(&Step<'_>) -> bool + Send>,
    run: Box<dyn FnOnce() + Send>,
}

static HOOKS: Mutex<Vec<Hook>> = Mutex::new(Vec::new());
static INSTALLED: Once = Once::new();

/// The path a step acts on.
fn acted_on<'a>(step: &Step<'a>) -> Option<&'a Path> {
    match step {
        Step::BeforeRename { to, .. } | Step::AfterRename { to, .. } => Some(to),
        Step::BeforeExclusiveCreate(path) => Some(path),
        _ => None,
    }
}

fn probe(step: Step<'_>) {
    let Some(path) = acted_on(&step) else {
        return;
    };
    let run = {
        let mut hooks = HOOKS.lock().unwrap();
        let found = hooks
            .iter_mut()
            .position(|hook| path.starts_with(&hook.scope) && (hook.matches)(&step));
        found.map(|index| hooks.remove(index).run)
    };
    // The hook's own step is done outside the lock: it writes files, which reach this probe too.
    if let Some(run) = run {
        run();
    }
}

fn hook(
    sandbox: &Sandbox,
    matches: impl FnMut(&Step<'_>) -> bool + Send + 'static,
    run: impl FnOnce() + Send + 'static,
) {
    INSTALLED.call_once(|| {
        set_probe(probe);
    });
    HOOKS.lock().unwrap().push(Hook {
        scope: sandbox.skills.clone(),
        matches: Box::new(matches),
        run: Box::new(run),
    });
}

fn is_staging(path: &Path) -> bool {
    path.file_name()
        .is_some_and(|name| name.to_string_lossy().ends_with(".loom-staging"))
}

/// Runs `run` as this run renames its staging folder onto `folder`, before that rename.
fn before_rename_into(sandbox: &Sandbox, folder: &Path, run: impl FnOnce() + Send + 'static) {
    let folder = folder.to_path_buf();
    hook(
        sandbox,
        move |step| matches!(step, Step::BeforeRename { from, to } if *to == folder && is_staging(from)),
        run,
    );
}

/// Runs `run` as this run moves the folder at `folder` aside, before that rename.
fn before_move_aside(sandbox: &Sandbox, folder: &Path, run: impl FnOnce() + Send + 'static) {
    let folder = folder.to_path_buf();
    hook(
        sandbox,
        move |step| matches!(step, Step::BeforeRename { from, .. } if *from == folder),
        run,
    );
}

/// Runs `run` as this run creates its `at`th file in a staging folder, counting from zero.
fn before_file(sandbox: &Sandbox, at: usize, run: impl FnOnce() + Send + 'static) {
    let mut seen = 0;
    hook(
        sandbox,
        move |step| {
            let Step::BeforeExclusiveCreate(path) = step else {
                return false;
            };
            if !path
                .parent()
                .is_some_and(|parent| parent.ancestors().any(is_staging))
            {
                return false;
            }
            seen += 1;
            seen == at + 1
        },
        run,
    );
}

fn old_files() -> Vec<FolderFile> {
    vec![
        FolderFile::new("SKILL.md", "old"),
        FolderFile::new("references/a.md", "old"),
    ]
}

fn first_run() -> Vec<FolderFile> {
    vec![
        FolderFile::new("SKILL.md", "first"),
        FolderFile::new("references/a.md", "first"),
        FolderFile::new("references/b.md", "first"),
    ]
}

fn second_run() -> Vec<FolderFile> {
    vec![
        FolderFile::new("SKILL.md", "second"),
        FolderFile::new("references/a.md", "second"),
    ]
}

fn other_files() -> Vec<FolderFile> {
    vec![
        FolderFile::new("SKILL.md", "other"),
        FolderFile::new("references/a.md", "other"),
        FolderFile::new("c.md", "other"),
    ]
}

/// A sandbox whose folder holds `old_files`.
fn written_sandbox() -> Sandbox {
    let s = sandbox();
    write_folder(&s.directory, &old_files(), None).unwrap();
    s
}

/// Every file below `folder` with its content.
fn contents(folder: &Path) -> BTreeMap<String, String> {
    listing(folder)
        .into_iter()
        .filter(|entry| !entry.ends_with('/'))
        .map(|entry| {
            let text = fs::read_to_string(folder.join(&entry)).unwrap();
            (entry, text)
        })
        .collect()
}

fn expected(files: &[FolderFile]) -> BTreeMap<String, String> {
    files
        .iter()
        .map(|file| {
            (
                file.path.clone(),
                String::from_utf8(file.content.clone()).unwrap(),
            )
        })
        .collect()
}

/// Another run's swap, after its cleanup and its fill: it moves what is at `folder` aside,
/// renames its staging folder into place, and leaves what it moved aside.
fn publish_other(folder: &Path) {
    let staging = staging_path(folder);
    fs::create_dir(&staging).unwrap();
    fill_folder(&staging, &other_files()).unwrap();
    if folder.exists() {
        fs::rename(folder, retired_path(folder)).unwrap();
    }
    fs::rename(&staging, folder).unwrap();
}

/// The sentence of a folder write that another run overtook.
fn changed_meanwhile(path: &Path) -> String {
    format!(
        "Cannot write {} because another run changed the folder at the same time. Wait for that run to finish, then run the command again.",
        nowrap(path.to_str().unwrap())
    )
}

/// Asserts that `error` says `sentence` to the operator, as the message of the fatal failure it
/// becomes in core.
fn assert_fatal_with(error: InstallationError, sentence: &str) {
    assert_eq!(error.to_string(), sentence);
    let core = loomcli_core::Error::from(error);
    let failure = core
        .downcast_failure::<FatalError>()
        .unwrap_or_else(|| panic!("expected a fatal failure, got {core:?}"));
    assert_eq!(failure.message(), sentence);
}

#[test]
fn a_write_fails_if_another_run_moves_the_installed_folder_aside_first() {
    let s = written_sandbox();
    let folder = s.directory.clone();
    let retired = retired_path(&folder);
    let from = folder.clone();
    let to = retired.clone();
    before_move_aside(&s, &folder, move || fs::rename(from, to).unwrap());
    let error = write_folder(&folder, &first_run(), None).unwrap_err();
    assert_fatal_with(error, &changed_meanwhile(&folder));
    assert!(!folder.exists());
    assert_eq!(contents(&retired), expected(&old_files()));
    assert_eq!(fs::read_dir(&s.skills).unwrap().count(), 1);
}

#[test]
fn removing_a_whole_folder_preserves_the_folder_another_run_publishes_during_removal() {
    let s = written_sandbox();
    let folder = s.directory.clone();
    let old = folder.clone();
    let publish_at = folder.clone();
    hook(
        &s,
        move |step| matches!(step, Step::AfterRename { from, .. } if *from == old),
        move || publish_other(&publish_at),
    );
    assert!(remove_whole(&folder).unwrap());
    assert_eq!(contents(&folder), expected(&other_files()));
    assert_eq!(fs::read_dir(&s.skills).unwrap().count(), 1);
}

#[test]
fn removing_a_whole_folder_passes_over_one_that_is_gone_by_the_claim() {
    let s = written_sandbox();
    let folder = s.directory.clone();
    let removed = folder.clone();
    before_move_aside(&s, &folder, move || fs::remove_dir_all(removed).unwrap());
    assert!(!remove_whole(&folder).unwrap());
    assert_eq!(fs::read_dir(&s.skills).unwrap().count(), 0);
}

#[tokio::test]
async fn a_leftover_that_is_gone_by_the_claim_passes_unreported_and_the_write_goes_on() {
    let s = written_sandbox();
    let leftover = staging_path(&s.directory);
    fs::create_dir(&leftover).unwrap();
    fs::write(leftover.join("SKILL.md"), "half").unwrap();
    let removed = leftover.clone();
    before_move_aside(&s, &leftover, move || fs::remove_dir_all(removed).unwrap());
    let folder = s.directory.clone();
    let app = Application::new("notes")
        .global_option("verbose", Opt::count().short('v').verbose())
        .action(move |context: Context| {
            let folder = folder.clone();
            async move {
                write_folder(&folder, &other_files(), Some(&context.log))?;
                Ok(())
            }
        });
    let process = mock_process(MockFields::new().argv(["-v"]));
    let status = app.run(RunOptions::new().process(process.clone())).await;
    let stderr = process.stderr_text();
    assert_eq!(status.get(), 0, "{stderr}");
    assert_eq!(
        stderr,
        format!("› File written. path={}\n", s.directory.display())
    );
    assert_eq!(process.stdout_text(), "");
    assert_eq!(contents(&s.directory), expected(&other_files()));
    assert_eq!(fs::read_dir(&s.skills).unwrap().count(), 1);
}

#[test]
fn a_first_write_whose_rename_into_place_meets_the_folder_another_run_just_published_fails_and_the_path_holds_that_folder_whole()
 {
    let s = sandbox();
    let folder = s.directory.clone();
    let other = folder.clone();
    before_rename_into(&s, &folder, move || publish_other(&other));
    let error = write_folder(&folder, &[FolderFile::new("SKILL.md", "new")], None).unwrap_err();
    assert_fatal_with(error, &changed_meanwhile(&folder));
    assert_eq!(contents(&folder), expected(&other_files()));
    assert_eq!(fs::read_dir(&s.skills).unwrap().count(), 1);
}

#[test]
fn a_write_whose_rename_into_place_meets_the_folder_another_run_published_after_the_move_aside_fails_with_the_sentence_though_its_move_back_fails_too_and_leaves_the_old_folder_whole_under_a_retired_name()
 {
    let s = written_sandbox();
    let folder = s.directory.clone();
    let other = folder.clone();
    before_rename_into(&s, &folder, move || publish_other(&other));
    let error = write_folder(&folder, &[FolderFile::new("SKILL.md", "new")], None).unwrap_err();
    assert_fatal_with(error, &changed_meanwhile(&folder));
    assert_eq!(contents(&folder), expected(&other_files()));
    let beside: Vec<String> = fs::read_dir(&s.skills)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
        .filter(|name| name != "notes")
        .collect();
    assert_eq!(beside.len(), 1, "{beside:?}");
    assert!(
        beside[0].starts_with(".notes.") && beside[0].ends_with(".loom-retired"),
        "{beside:?}"
    );
    assert_eq!(contents(&s.skills.join(&beside[0])), expected(&old_files()));
}

/// The cases of the reference's table: a second run takes the staging folder of the first, at
/// the named point of its fill, by cleanup or by its own write.
#[test]
fn another_run_that_takes_a_staging_folder_fails_the_run_that_owned_it_and_the_folder_holds_one_whole_content()
 {
    #[derive(Clone, Copy)]
    enum Other {
        Cleanup,
        Write,
    }
    #[derive(Clone, Copy)]
    enum When {
        MidFill,
        AtTheSwap,
    }
    let cases = [
        (When::MidFill, Other::Cleanup, old_files()),
        (When::MidFill, Other::Write, second_run()),
        (When::AtTheSwap, Other::Cleanup, old_files()),
        (When::AtTheSwap, Other::Write, second_run()),
    ];
    for (when, other, wanted) in cases {
        let s = written_sandbox();
        let folder = s.directory.clone();
        let own = folder.clone();
        let step = move || match other {
            Other::Cleanup => {
                remove_folder_leftovers(&own).unwrap();
            }
            Other::Write => write_folder(&own, &second_run(), None).unwrap(),
        };
        match when {
            When::MidFill => before_file(&s, 1, step),
            When::AtTheSwap => before_move_aside(&s, &folder, step),
        }
        let error = write_folder(&folder, &first_run(), None).unwrap_err();
        assert_fatal_with(error, &changed_meanwhile(&folder));
        assert_eq!(contents(&folder), expected(&wanted));
        assert_eq!(fs::read_dir(&s.skills).unwrap().count(), 1);
    }
}
