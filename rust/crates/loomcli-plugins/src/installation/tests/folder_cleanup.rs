use std::cell::Cell;
use std::fs;
use std::io::{self, ErrorKind};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use loomcli_core::{Application, Context, Plugin, RunOptions};
use loomcli_testing::{MockFields, mock_process};

use super::super::{
    FolderFile, Step, remove_folder_leftovers, remove_whole, set_probe, staging_path, write_folder,
};
use super::{Sandbox, assert_changed_meanwhile};

type Remove = fn(&Path) -> io::Result<()>;

thread_local! {
    static NEXT_REMOVAL: Cell<Option<Remove>> = const { Cell::new(None) };
    static INTERRUPT_CLEANUP: Cell<bool> = const { Cell::new(false) };
}

/// Replaces one removal so a test can stop it after the first entry or reproduce a late write.
pub(in crate::installation) fn remove(path: &Path) -> Option<io::Result<()>> {
    NEXT_REMOVAL.take().map(|remove| remove(path))
}

fn installed_folder() -> (Sandbox, PathBuf) {
    let sandbox = Sandbox::new();
    let folder = sandbox.0.join("notes");
    write_folder(&folder, &[FolderFile::new("SKILL.md", "old")], None).unwrap();
    (sandbox, folder)
}

fn leftover_of(folder: &Path) -> PathBuf {
    let leftover = staging_path(folder);
    fs::create_dir(&leftover).unwrap();
    fs::write(leftover.join("SKILL.md"), "half").unwrap();
    leftover
}

fn retired_beside(folder: &Path) -> PathBuf {
    let beside: Vec<_> = fs::read_dir(folder.parent().unwrap())
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .filter(|path| path != folder)
        .collect();
    assert_eq!(beside.len(), 1, "{beside:?}");
    let name = beside[0].file_name().unwrap().to_str().unwrap();
    let random = name
        .strip_prefix(".notes.")
        .and_then(|rest| rest.strip_suffix(".loom-retired"))
        .unwrap();
    assert_eq!(random.len(), 16);
    assert!(
        random
            .bytes()
            .all(|byte| byte.is_ascii_hexdigit() && !byte.is_ascii_uppercase())
    );
    beside.into_iter().next().unwrap()
}

fn cleanup_before_last_file(step: Step<'_>) {
    let Step::BeforeExclusiveCreate(path) = step else {
        return;
    };
    if INTERRUPT_CLEANUP.get()
        && path
            .file_name()
            .is_some_and(|name| name.to_string_lossy().starts_with(".c.md."))
    {
        INTERRUPT_CLEANUP.set(false);
        let parent = path.parent().unwrap().parent().unwrap();
        NEXT_REMOVAL.set(Some(|claimed| {
            fs::remove_file(claimed.join("SKILL.md"))?;
            Err(ErrorKind::Interrupted.into())
        }));
        let error = remove_folder_leftovers(&parent.join("notes")).unwrap_err();
        assert_eq!(error.kind(), ErrorKind::Interrupted);
    }
}

#[test]
fn cleanup_that_stops_after_one_entry_never_lets_the_owner_publish_a_short_folder() {
    let (_sandbox, folder) = installed_folder();
    assert!(set_probe(cleanup_before_last_file));
    INTERRUPT_CLEANUP.set(true);
    let error = write_folder(
        &folder,
        &[
            FolderFile::new("SKILL.md", "new"),
            FolderFile::new("b.md", "new"),
            FolderFile::new("c.md", "new"),
        ],
        None,
    )
    .unwrap_err();
    assert_changed_meanwhile(error, &folder);
    assert_eq!(fs::read_to_string(folder.join("SKILL.md")).unwrap(), "old");
    assert_eq!(fs::read_dir(&folder).unwrap().count(), 1);
    let retired = retired_beside(&folder);
    assert_eq!(fs::read_to_string(retired.join("b.md")).unwrap(), "new");
    assert_eq!(fs::read_dir(retired).unwrap().count(), 1);
}

fn late_write(claimed: &Path, kind: ErrorKind) -> io::Result<()> {
    fs::remove_file(claimed.join("SKILL.md"))?;
    fs::write(claimed.join("late.md"), "late")?;
    Err(kind.into())
}

async fn write_and_report_removals(folder: &Path, content: &'static str) -> Vec<PathBuf> {
    let folder = folder.to_path_buf();
    let removed = Arc::new(Mutex::new(Vec::new()));
    let observe = Plugin::new("fixture/observer").on_log({
        let removed = Arc::clone(&removed);
        move |event, _| {
            if event.message == "File removed." {
                removed
                    .lock()
                    .unwrap()
                    .push(PathBuf::from(event.fields["path"].as_str().unwrap()));
            }
        }
    });
    let app = Application::new("notes")
        .plugins([observe])
        .action(move |context: Context| {
            let folder = folder.clone();
            async move {
                write_folder(
                    &folder,
                    &[FolderFile::new("SKILL.md", content)],
                    Some(&context.log),
                )?;
                Ok(())
            }
        });
    let process = mock_process(MockFields::new());
    assert_eq!(
        app.run(RunOptions::new().process(process.clone()))
            .await
            .get(),
        0,
        "{}",
        process.stderr_text()
    );
    removed.lock().unwrap().clone()
}

#[tokio::test]
async fn a_leftover_with_a_late_write_keeps_its_retired_name_and_goes_unreported() {
    let (_sandbox, folder) = installed_folder();
    let leftover = leftover_of(&folder);
    NEXT_REMOVAL.set(Some(|path| late_write(path, ErrorKind::DirectoryNotEmpty)));
    assert!(write_and_report_removals(&folder, "other").await.is_empty());
    assert!(!leftover.exists());
    assert_eq!(
        fs::read_to_string(folder.join("SKILL.md")).unwrap(),
        "other"
    );
    assert_eq!(
        fs::read_to_string(retired_beside(&folder).join("late.md")).unwrap(),
        "late"
    );
}

#[tokio::test]
async fn the_next_write_removes_and_reports_the_retired_leftover() {
    let (_sandbox, folder) = installed_folder();
    leftover_of(&folder);
    NEXT_REMOVAL.set(Some(|path| late_write(path, ErrorKind::DirectoryNotEmpty)));
    assert!(write_and_report_removals(&folder, "other").await.is_empty());
    let kept = retired_beside(&folder);
    assert_eq!(
        write_and_report_removals(&folder, "old").await,
        std::slice::from_ref(&kept)
    );
    assert!(!kept.exists());
    assert_eq!(fs::read_dir(folder.parent().unwrap()).unwrap().count(), 1);
}

#[test]
fn removal_reports_the_whole_folder_gone_even_if_a_late_write_keeps_its_retired_entry() {
    let (_sandbox, folder) = installed_folder();
    NEXT_REMOVAL.set(Some(|path| late_write(path, ErrorKind::AlreadyExists)));
    assert!(remove_whole(&folder).unwrap());
    assert!(!folder.exists());
    assert_eq!(
        fs::read_to_string(retired_beside(&folder).join("late.md")).unwrap(),
        "late"
    );
}
