use std::cell::RefCell;
use std::ffi::OsString;
use std::fs;
use std::os::unix::fs::symlink;
use std::path::{Path, PathBuf};

use super::super::preflight::has_dangling_link;
use super::Sandbox;

#[derive(Clone, Copy, PartialEq, Eq)]
pub(in crate::installation) enum Step {
    Access,
    List,
    ReadListedEntries,
}

type Action = Box<dyn FnOnce(&[OsString])>;
type Hook = (Step, PathBuf, Action);

thread_local! {
    static CHECK_STEP: RefCell<Option<Hook>> = const { RefCell::new(None) };
}

/// Runs the other operation once, immediately before the check acts on the path.
pub(in crate::installation) fn reach(step: Step, path: &Path, entries: &[OsString]) {
    let pending = CHECK_STEP.with_borrow_mut(|slot| {
        if slot
            .as_ref()
            .is_some_and(|(when, at, _)| *when == step && at == path)
        {
            slot.take()
        } else {
            None
        }
    });
    if let Some((_, _, run)) = pending {
        run(entries);
    }
}

#[test]
fn ordinary_missing_paths_have_no_dangling_link() {
    let sandbox = Sandbox::new();
    for path in ["gone", "gone/deeper/still"] {
        assert!(!has_dangling_link(&sandbox.0.join(path)).unwrap());
    }
}

#[test]
fn a_path_missing_below_a_link_to_an_existing_folder_has_no_dangling_link() {
    let sandbox = Sandbox::new();
    fs::create_dir(sandbox.0.join("real")).unwrap();
    symlink(sandbox.0.join("real"), sandbox.0.join("link")).unwrap();
    assert!(!has_dangling_link(&sandbox.0.join("link/gone")).unwrap());
}

#[test]
fn finds_a_dangling_link_at_the_path_or_above_it() {
    let sandbox = Sandbox::new();
    symlink(sandbox.0.join("nowhere"), sandbox.0.join("link")).unwrap();
    for path in ["link", "link/notes", "link/notes/SKILL.md"] {
        assert!(has_dangling_link(&sandbox.0.join(path)).unwrap());
    }
}

#[test]
fn finds_dangling_relative_links_and_link_chains() {
    let sandbox = Sandbox::new();
    symlink("nowhere", sandbox.0.join("relative")).unwrap();
    symlink(sandbox.0.join("relative"), sandbox.0.join("chain")).unwrap();
    fs::create_dir(sandbox.0.join("real")).unwrap();
    symlink(sandbox.0.join("real"), sandbox.0.join("through")).unwrap();
    symlink("../nowhere", sandbox.0.join("real/inner")).unwrap();
    for path in ["relative/notes", "chain/notes", "through/inner/notes"] {
        assert!(has_dangling_link(&sandbox.0.join(path)).unwrap());
    }
}

#[cfg(any(feature = "completion", feature = "service", feature = "skills"))]
mod install {
    use std::collections::BTreeMap;
    use std::os::unix::fs::PermissionsExt;
    use std::rc::Rc;

    use loomcli_core::nowrap;

    use super::super::super::{
        Cancellation, FolderFile, InstallOutcome, InstallRequest, InstallationError,
        InstalledFolder, PluginRecord, staging_path,
    };
    use super::super::{assert_changed_meanwhile, assert_fatal};
    use super::*;

    struct Running;

    impl Cancellation for Running {
        fn throw_if_cancelled(&self) -> Result<(), loomcli_core::Error> {
            Ok(())
        }
    }

    fn install_notes(root: &Path, content: &str) -> Result<InstallOutcome, InstallationError> {
        let record = PluginRecord::new(root.join("record"), "skills");
        let request = InstallRequest::new().folders([InstalledFolder::new(
            root.join("skills/notes"),
            [
                FolderFile::new("SKILL.md", content),
                FolderFile::new("references/guide.md", content),
            ],
        )]);
        record.check_install(&request)?;
        record.install(&request, &Running)
    }

    fn leftover_of(root: &Path) -> PathBuf {
        let leftover = staging_path(&root.join("skills/notes"));
        fs::create_dir_all(leftover.join("references")).unwrap();
        fs::write(
            leftover.join("references/left.md"),
            "Left by a stopped run.\n",
        )
        .unwrap();
        leftover
    }

    fn during_check<T>(
        step: Step,
        path: &Path,
        other: impl FnOnce(&[OsString]) + 'static,
        install: impl FnOnce() -> T,
    ) -> T {
        CHECK_STEP.set(Some((step, path.to_path_buf(), Box::new(other))));
        let result = install();
        assert!(CHECK_STEP.take().is_none(), "check never reached {path:?}");
        result
    }

    fn notes_content(root: &Path) -> String {
        fs::read_to_string(root.join("skills/notes/SKILL.md")).unwrap()
    }

    #[test]
    fn passes_over_a_leftover_gone_by_its_access_check() {
        let root = Sandbox::new();
        let leftover = leftover_of(&root.0);
        check_with_leftover_taken(&root.0, Step::Access, &leftover);
    }

    #[test]
    fn passes_over_a_subfolder_of_a_leftover_gone_by_its_access_check() {
        let root = Sandbox::new();
        let leftover = leftover_of(&root.0);
        check_with_leftover_taken(&root.0, Step::Access, &leftover.join("references"));
    }

    #[test]
    fn passes_over_a_leftover_taken_between_its_access_check_and_listing() {
        let root = Sandbox::new();
        let leftover = leftover_of(&root.0);
        check_with_leftover_taken(&root.0, Step::List, &leftover);
    }

    fn check_with_leftover_taken(root: &Path, step: Step, taken: &Path) {
        let remove = taken.to_path_buf();
        let result = during_check(
            step,
            taken,
            move |_| fs::remove_dir_all(remove).unwrap(),
            || install_notes(root, "# Notes\n"),
        );
        assert!(matches!(result.unwrap(), InstallOutcome::Installed(_)));
        assert_eq!(notes_content(root), "# Notes\n");
        assert_eq!(fs::read_dir(root.join("skills")).unwrap().count(), 1);
    }

    #[test]
    fn passes_over_a_subfolder_of_an_installed_folder_gone_by_its_access_check() {
        let root = Sandbox::new();
        assert!(matches!(
            install_notes(&root.0, "# Notes\n").unwrap(),
            InstallOutcome::Installed(_)
        ));
        let references = root.0.join("skills/notes/references");
        let remove = references.clone();
        let result = during_check(
            Step::Access,
            &references,
            move |_| fs::remove_dir_all(remove).unwrap(),
            || install_notes(&root.0, "# Second version\n"),
        );
        assert!(matches!(result.unwrap(), InstallOutcome::Installed(_)));
        assert_eq!(notes_content(&root.0), "# Second version\n");
        assert_eq!(
            fs::read_to_string(references.join("guide.md")).unwrap(),
            "# Second version\n"
        );
    }

    fn snapshot(root: &Path) -> BTreeMap<PathBuf, Option<Vec<u8>>> {
        fn visit(root: &Path, folder: &Path, result: &mut BTreeMap<PathBuf, Option<Vec<u8>>>) {
            for entry in fs::read_dir(folder).unwrap() {
                let path = entry.unwrap().path();
                let relative = path.strip_prefix(root).unwrap().to_path_buf();
                if path.is_dir() {
                    result.insert(relative, None);
                    visit(root, &path, result);
                } else {
                    result.insert(relative, Some(fs::read(path).unwrap()));
                }
            }
        }
        let mut result = BTreeMap::new();
        visit(root, root, &mut result);
        result
    }

    #[test]
    fn a_vanished_directory_entry_does_not_hide_a_locked_sibling() {
        if rustix::process::geteuid().is_root() {
            return;
        }
        let root = Sandbox::new();
        assert!(matches!(
            install_notes(&root.0, "# Notes\n").unwrap(),
            InstallOutcome::Installed(_)
        ));
        let folder = root.0.join("skills/notes");
        let left = folder.join("left");
        let right = folder.join("right");
        for candidate in [&left, &right] {
            fs::create_dir(candidate).unwrap();
            fs::write(candidate.join("mine.md"), "Written by the operator.\n").unwrap();
        }
        let mut expected = snapshot(&root.0);
        let vanished = Rc::new(RefCell::new(None));
        let result = during_check(
            Step::ReadListedEntries,
            &folder,
            {
                let vanished = Rc::clone(&vanished);
                let (left, right) = (left.clone(), right.clone());
                move |entries| {
                    // Remove the first of the two entries in the walk's actual listing order.
                    let first = entries
                        .iter()
                        .find(|name| *name == "left" || *name == "right")
                        .unwrap();
                    let (remove, lock) = if first == "left" {
                        (left, right)
                    } else {
                        (right, left)
                    };
                    fs::remove_dir_all(&remove).unwrap();
                    fs::set_permissions(lock, fs::Permissions::from_mode(0o500)).unwrap();
                    vanished.replace(Some(remove));
                }
            },
            || install_notes(&root.0, "# Second version\n"),
        );
        let vanished = vanished.take().unwrap();
        let locked = if vanished == left { right } else { left };
        // Restore the permissions even if the write unexpectedly proceeded and replaced the folder.
        if locked.exists() {
            fs::set_permissions(&locked, fs::Permissions::from_mode(0o755)).unwrap();
        }
        let vanished = vanished.strip_prefix(&root.0).unwrap();
        expected.retain(|path, _| !path.starts_with(vanished));
        let shown = nowrap(locked.to_str().unwrap());
        assert_fatal(
            result.unwrap_err(),
            &format!(
                "Cannot write {shown} because you do not have permission to write or search there. Make the location writable and searchable, then run the command again."
            ),
        );
        assert_eq!(snapshot(&root.0), expected);
    }

    #[test]
    fn a_removed_write_parent_fails_preflight_naming_the_target_and_changes_nothing() {
        let root = Sandbox::new();
        assert!(matches!(
            install_notes(&root.0, "# Notes\n").unwrap(),
            InstallOutcome::Installed(_)
        ));
        let skills = root.0.join("skills");
        let from = skills.clone();
        let moved = root.0.join("moved");
        let expected = snapshot(&root.0)
            .into_iter()
            .map(|(path, content)| {
                let path = path
                    .strip_prefix("skills")
                    .map_or_else(|_| path.clone(), |rest| Path::new("moved").join(rest));
                (path, content)
            })
            .collect::<BTreeMap<_, _>>();
        let error = during_check(
            Step::Access,
            &skills,
            move |_| fs::rename(from, moved).unwrap(),
            || install_notes(&root.0, "# Second version\n"),
        )
        .unwrap_err();
        assert_changed_meanwhile(error, &skills.join("notes"));
        assert_eq!(snapshot(&root.0), expected);
    }
}
