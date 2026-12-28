//! Folders a run keeps: recorded ones an install neither lists nor names to remove, and ones not on an
//! uninstall's removal list, which it leaves as they are on disk and in the record, a stopped run's
//! pending record included.

use std::cell::RefCell;
use std::fs;
use std::path::{Path, PathBuf};
use std::rc::Rc;

use super::super::{
    Cancellation, FolderDigest, FolderFile, InstallOutcome, InstallRequest, Installed,
    InstalledFolder, PluginRecord, RecordedFolder, RecordedRead, Step, UninstallOutcome,
    UninstallRequest, Uninstalled, digest_of,
};
use super::{Sandbox, at_steps};

/// A run nothing cancels.
struct Never;

impl Cancellation for Never {
    fn throw_if_cancelled(&self) -> Result<(), loomcli_core::Error> {
        Ok(())
    }
}

fn record_in(sandbox: &Sandbox) -> PluginRecord {
    PluginRecord::new(sandbox.0.join("record"), "skill")
}

fn folder(path: &Path, content: &str) -> InstalledFolder {
    InstalledFolder::new(path, [FolderFile::new("SKILL.md", content)])
}

fn digests(path: &Path, content: &str) -> RecordedFolder {
    RecordedFolder {
        path: path.to_owned(),
        files: Some(vec![FolderDigest {
            path: "SKILL.md".to_owned(),
            digest: digest_of(content.as_bytes()),
            generated: false,
        }]),
    }
}

fn install(record: &PluginRecord, request: &InstallRequest) -> Installed {
    match record.install(request, &Never).unwrap() {
        InstallOutcome::Installed(done) => done,
        InstallOutcome::Refused(refused) => panic!("refused {refused:?}"),
    }
}

fn uninstall(record: &PluginRecord, remove: &[&Path]) -> Uninstalled {
    let request = UninstallRequest::new().remove(remove.iter().map(PathBuf::from));
    record.check_uninstall(&request).unwrap();
    match record.uninstall(&request, &Never).unwrap() {
        UninstallOutcome::Uninstalled(done) => done,
        UninstallOutcome::Refused(refused) => panic!("refused {refused:?}"),
    }
}

fn recorded(record: &PluginRecord) -> Vec<RecordedFolder> {
    match record.read().unwrap() {
        RecordedRead::Read { folders, .. } => folders,
        RecordedRead::Refused(refused) => panic!("refused {refused:?}"),
    }
}

#[test]
fn an_install_leaves_a_folder_it_neither_lists_nor_names_as_it_is() {
    let sandbox = Sandbox::new();
    let (notes, other) = (sandbox.0.join("notes"), sandbox.0.join("other"));
    let record = record_in(&sandbox);
    let both = InstallRequest::new().folders([folder(&notes, "old"), folder(&other, "old")]);
    install(&record, &both);
    fs::write(other.join("SKILL.md"), "edited").unwrap();
    let done = install(
        &record,
        &InstallRequest::new().folders([folder(&notes, "new")]),
    );
    assert_eq!(done.written, std::slice::from_ref(&notes));
    assert!(done.removed.is_empty() && done.kept.is_empty());
    assert_eq!(
        fs::read_to_string(other.join("SKILL.md")).unwrap(),
        "edited"
    );
    assert_eq!(
        recorded(&record),
        [digests(&notes, "new"), digests(&other, "old")]
    );
}

#[test]
fn an_install_removes_only_the_folders_it_names_and_passes_over_an_unrecorded_one() {
    let sandbox = Sandbox::new();
    let (notes, other) = (sandbox.0.join("notes"), sandbox.0.join("other"));
    let record = record_in(&sandbox);
    let both = InstallRequest::new().folders([folder(&notes, "old"), folder(&other, "old")]);
    install(&record, &both);
    let alien = sandbox.0.join("alien");
    fs::create_dir(&alien).unwrap();
    let request = InstallRequest::new().remove([notes.clone(), alien.clone()]);
    let done = install(&record, &request);
    assert_eq!(done.removed, std::slice::from_ref(&notes));
    assert!(!notes.exists() && alien.exists());
    assert_eq!(recorded(&record), [digests(&other, "old")]);
}

#[test]
fn an_uninstall_leaves_every_folder_not_on_its_list_with_the_directories_and_the_file() {
    let sandbox = Sandbox::new();
    let deep = sandbox.0.join("deep");
    let (notes, other) = (deep.join("notes"), deep.join("other"));
    let record = record_in(&sandbox);
    let both = InstallRequest::new().folders([folder(&notes, "old"), folder(&other, "old")]);
    install(&record, &both);
    fs::write(other.join("SKILL.md"), "edited").unwrap();
    let alien = sandbox.0.join("alien");
    fs::create_dir(&alien).unwrap();
    let done = uninstall(&record, &[&notes, &alien]);
    assert_eq!(done.removed, std::slice::from_ref(&notes));
    assert!(!notes.exists() && alien.exists());
    assert_eq!(
        fs::read_to_string(other.join("SKILL.md")).unwrap(),
        "edited"
    );
    assert_eq!(recorded(&record), [digests(&other, "old")]);
    uninstall(&record, &[&other]);
    assert!(!deep.exists() && !record.path().exists());
}

#[test]
fn an_uninstall_with_an_empty_list_removes_no_folder_and_one_with_no_list_removes_all() {
    let sandbox = Sandbox::new();
    let notes = sandbox.0.join("notes");
    let record = record_in(&sandbox);
    install(
        &record,
        &InstallRequest::new().folders([folder(&notes, "old")]),
    );
    assert_eq!(uninstall(&record, &[]), Uninstalled::default());
    assert_eq!(recorded(&record), [digests(&notes, "old")]);
    record.uninstall(&UninstallRequest::new(), &Never).unwrap();
    assert!(!notes.exists() && !record.path().exists());
}

#[test]
fn an_uninstall_and_its_check_read_nothing_inside_a_folder_they_leave() {
    let sandbox = Sandbox::new();
    let (notes, other) = (sandbox.0.join("notes"), sandbox.0.join("other"));
    let record = record_in(&sandbox);
    let mut file = FolderFile::new("SKILL.md", "old");
    file.generated = true;
    let marked = InstalledFolder::new(&other, [file]);
    let both = InstallRequest::new().folders([folder(&notes, "old"), marked]);
    install(&record, &both);
    // A generated file that became a directory makes its folder a changed one, so an uninstall that
    // judged this folder would report it kept.
    fs::remove_file(other.join("SKILL.md")).unwrap();
    fs::create_dir(other.join("SKILL.md")).unwrap();
    let done = uninstall(&record, &[&notes]);
    assert_eq!(done.removed, [notes]);
    assert!(done.kept.is_empty());
    assert_eq!(recorded(&record).len(), 1);
}

/// Runs an install and answers the record's bytes as they were while it moved `moving` into place,
/// which is what a run stopped there leaves.
fn pending_bytes(record: &PluginRecord, request: &InstallRequest, moving: &Path) -> String {
    let seen = Rc::new(RefCell::new(None));
    let (kept, path, target) = (Rc::clone(&seen), record.path(), PathBuf::from(moving));
    at_steps(
        move |step| {
            if let Step::BeforeRename { to, .. } = step
                && to == target
            {
                *kept.borrow_mut() = Some(fs::read_to_string(&path).unwrap());
            }
        },
        || install(record, request),
    );
    seen.take().unwrap()
}

#[test]
fn a_stopped_run_keeps_each_kept_folder_recorded_as_it_was() {
    let sandbox = Sandbox::new();
    let at = |name: &str| sandbox.0.join(name);
    let (notes, edited, gone) = (at("notes"), at("edited"), at("gone"));
    let record = record_in(&sandbox);
    let every = [&notes, &edited, &gone].map(|path| folder(path, "old"));
    install(&record, &InstallRequest::new().folders(every));
    fs::write(edited.join("SKILL.md"), "mine").unwrap();
    fs::remove_dir_all(&gone).unwrap();
    let request = InstallRequest::new().folders([folder(&notes, "new")]);
    let pending = pending_bytes(&record, &request, &notes);
    assert!(pending.contains(r#""state":"pending""#));
    fs::write(record.path(), pending).unwrap();
    assert_eq!(
        recorded(&record),
        [
            digests(&notes, "new"),
            digests(&edited, "old"),
            digests(&gone, "old"),
        ]
    );
}

#[test]
fn a_folder_recorded_by_its_path_alone_is_kept_that_way_a_stopped_run_included() {
    let sandbox = Sandbox::new();
    let (notes, other) = (sandbox.0.join("notes"), sandbox.0.join("other"));
    let record = record_in(&sandbox);
    fs::create_dir(sandbox.0.join("record")).unwrap();
    for path in [&notes, &other] {
        fs::create_dir(path).unwrap();
        fs::write(path.join("SKILL.md"), "old").unwrap();
    }
    let text = format!(
        r#"{{"format":1,"state":"committed","directories":[],"files":[],"folders":[{{"path":{notes:?}}},{{"path":{other:?}}}]}}"#
    );
    fs::write(record.path(), text + "\n").unwrap();
    let request = InstallRequest::new().folders([folder(&notes, "new")]);
    let pending = pending_bytes(&record, &request, &notes);
    let kept = RecordedFolder {
        path: other,
        files: None,
    };
    assert_eq!(recorded(&record), [digests(&notes, "new"), kept.clone()]);
    fs::write(record.path(), pending).unwrap();
    assert_eq!(recorded(&record), [digests(&notes, "new"), kept]);
}
