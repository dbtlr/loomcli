//! A folder the records of both targets list, as when `~/.claude/skills` links to
//! `~/.agents/skills`. A child deletes it only when it removes the skill for both, and otherwise
//! releases it from the target it acts for, so a command for one target never takes a skill from the
//! other.

use std::path::{Path, PathBuf};

use loomcli_core::{Error, FatalError};

use super::choice::skill_of;
use super::global::{ChildRun, record_name};
use super::messages;
use super::target_plan::{Recorded, Releasing, Removing, Said, Wanted};
use super::targets::{Place, SkillTarget, TARGETS, real_folder, skills_directory};
use crate::installation::{
    InstallRequest, InstallationError, ListedFolders, PluginRecord, RecordedFolder,
    changed_references, exists, real_path,
};

/// What a child does about the folders both targets record.
pub(super) struct Shared {
    /// The targets the child acts for, each folder it leaves to the other target released.
    pub(super) targets: Vec<Wanted>,
    /// What it removes and releases at a target it does not act for, once it acted for its own.
    pub(super) beside: Vec<Wanted>,
    /// What it records again at the other target, before it acts.
    again: Vec<(SkillTarget, RecordedFolder)>,
}

impl Shared {
    fn of(targets: Vec<Wanted>) -> Self {
        Self {
            targets,
            beside: Vec::new(),
            again: Vec::new(),
        }
    }

    /// The module's reads and checks of the folders the child records again.
    pub(super) fn check_again(&self, record: &Path) -> Result<(), Error> {
        for (target, folder) in &self.again {
            PluginRecord::new(record, record_name(*target)).check_install(&again_of(folder))?;
        }
        Ok(())
    }

    /// Records again, in the other target's record, the files the released folders hold.
    pub(super) fn record_again(&self, run: &ChildRun<'_>, record: &Path) -> Result<(), Error> {
        for (target, folder) in &self.again {
            PluginRecord::new(record, record_name(*target))
                .with_log(run.log)
                .install(&again_of(folder), run.signal)?;
        }
        Ok(())
    }
}

/// The install that records a folder again in the other target's record, and writes none.
fn again_of(folder: &RecordedFolder) -> InstallRequest {
    InstallRequest::new().record_again([folder.clone()])
}

/// One folder both targets record, by the entry of each.
struct Pair {
    own: RecordedFolder,
    other: RecordedFolder,
}

/// Whether a record marks command references in a folder, and so can say whether they changed.
fn marks(folder: &RecordedFolder) -> bool {
    let mut files = folder.files.iter().flatten();
    files.any(|file| file.generated)
}

fn is_changed(folder: &RecordedFolder) -> Result<bool, Error> {
    let changed = changed_references(folder).map_err(InstallationError::from)?;
    Ok(!changed.is_empty())
}

impl Pair {
    /// Whether someone changed the folder: at least one record marks command references in it, and
    /// every one that does finds them changed. A record that is only out of date is overruled.
    fn is_modified(&self) -> Result<bool, Error> {
        let mut marking = [&self.own, &self.other]
            .into_iter()
            .filter(|folder| marks(folder))
            .peekable();
        if marking.peek().is_none() {
            return Ok(false);
        }
        for folder in marking {
            if !is_changed(folder)? {
                return Ok(false);
            }
        }
        Ok(true)
    }

    /// The release of a folder the child leaves to the other target.
    fn left_to(&self, target: SkillTarget) -> Result<Releasing, Error> {
        let path = self.own.path.clone();
        let said = if !exists(&path).map_err(InstallationError::from)? {
            Said::Gone
        } else if self.is_modified()? {
            Said::ModifiedKept(target)
        } else {
            Said::Kept(target)
        };
        Ok(Releasing { path, said })
    }
}

/// Whether two recorded paths are one folder: one path, or one name in one real directory. A path that
/// cannot be resolved, as below a folder the run's user may not search or a link that leads to
/// itself, reaches no folder the two targets share.
fn is_same(first: &Path, second: &Path) -> bool {
    if first == second {
        return true;
    }
    skill_of(first) == skill_of(second)
        && matches!((real_folder(first), real_folder(second)), (Ok(one), Ok(other)) if one == other)
}

/// The entry a target's record holds of a folder another record lists, by the same path or another.
fn same_folder<'a>(folder: &Path, recorded: &'a [RecordedFolder]) -> Option<&'a RecordedFolder> {
    recorded.iter().find(|held| is_same(&held.path, folder))
}

/// Each folder a target's child removes that the other target's record lists too, with both entries,
/// and the rest of the removals.
fn pairs_of(removing: Vec<Removing>, recorded: &[RecordedFolder]) -> (Vec<Pair>, Vec<Removing>) {
    let (mut pairs, mut rest) = (Vec::new(), Vec::new());
    for removal in removing {
        match same_folder(&removal.folder.path, recorded) {
            Some(other) => pairs.push(Pair {
                own: removal.folder,
                other: other.clone(),
            }),
            None => rest.push(removal),
        }
    }
    (pairs, rest)
}

/// What each target does with a folder the child removes for both. One of them deletes it, the first
/// whose own record finds it unmodified, and the other releases it. Neither deletes one someone
/// changed. Either way one line names it by the first target's path.
fn remove_for_both(pair: Pair, first: &mut Wanted, second: &mut Wanted) -> Result<(), Error> {
    let shown = pair.own.path.clone();
    let release = |path: PathBuf, said| Releasing { path, said };
    let remove = |folder| Removing {
        folder,
        shown: Some(shown.clone()),
    };
    if pair.is_modified()? {
        first.releasing.push(release(pair.own.path, Said::Modified));
        second
            .releasing
            .push(release(pair.other.path, Said::Nothing));
    } else if is_changed(&pair.own)? {
        first.releasing.push(release(pair.own.path, Said::Nothing));
        second.removing.push(remove(pair.other));
    } else {
        first.removing.push(remove(pair.own));
        second
            .releasing
            .push(release(pair.other.path, Said::Nothing));
    }
    Ok(())
}

/// Drops from a target's file each entry a stopped run left there of a folder the other target's plan
/// deletes. Recovery finds such a folder unrecorded while the other target's files are in it, and
/// would record it once it is gone.
fn clear_named(entry: &mut Wanted, other: &Wanted) {
    let recorded = entry.recorded.folders.iter().map(|folder| &folder.path);
    let released = entry.releasing.iter().map(|releasing| &releasing.path);
    let settled: Vec<&PathBuf> = recorded.chain(released).collect();
    let left: Vec<Releasing> = entry
        .recorded
        .named
        .iter()
        .filter(|path| !settled.contains(path))
        .filter(|path| other.removed_paths().any(|removed| is_same(path, &removed)))
        .map(|path| Releasing {
            path: path.clone(),
            said: Said::Nothing,
        })
        .collect();
    entry.releasing.extend(left);
}

/// Settles the folders both targets record, for a child that acts for both, or for one and removes
/// at the other beside it.
fn share_both(first: &mut Wanted, second: &mut Wanted) -> Result<(), Error> {
    let removed_first: Vec<PathBuf> = first.removed_paths().collect();
    let removed_second: Vec<PathBuf> = second.removed_paths().collect();
    let (pairs, rest) = pairs_of(
        std::mem::take(&mut first.removing),
        &second.recorded.folders,
    );
    first.removing = rest;
    // Both plans are settled from the removals as they were, because one record can list the folder by
    // two paths, as a stopped run leaves it.
    let (both, left): (Vec<Pair>, Vec<Pair>) = pairs
        .into_iter()
        .partition(|pair| removed_second.contains(&pair.other.path));
    let mut kept = Vec::new();
    for removal in std::mem::take(&mut second.removing) {
        if both
            .iter()
            .any(|pair| pair.other.path == removal.folder.path)
        {
            continue;
        }
        match same_folder(&removal.folder.path, &first.recorded.folders) {
            Some(other) if !removed_first.contains(&other.path) => kept.push(Pair {
                own: removal.folder,
                other: other.clone(),
            }),
            _ => second.removing.push(removal),
        }
    }
    for pair in both {
        remove_for_both(pair, first, second)?;
    }
    for pair in left {
        let released = pair.left_to(second.recorded.place.target)?;
        first.releasing.push(released);
    }
    for pair in kept {
        let released = pair.left_to(first.recorded.place.target)?;
        second.releasing.push(released);
    }
    clear_named(first, second);
    clear_named(second, first);
    Ok(())
}

/// The folder a child would remove from the other target's own skills directory, if any.
fn in_own_directory<'a>(
    run: &ChildRun<'_>,
    target: SkillTarget,
    removing: &'a [Removing],
) -> Option<&'a Path> {
    let directory = real_path(&skills_directory(target, run.host)?).ok()?;
    let paths = removing.iter().map(|removal| removal.folder.path.as_path());
    let mut held = paths.filter(|path| {
        let parent = path.parent().unwrap_or(path);
        real_path(parent).is_ok_and(|real| real == directory)
    });
    held.next()
}

/// What the other target's file lists of the folders a child removes, for a child that acts for one
/// target alone. A file it cannot read fails the run when the child would remove a folder from that
/// target's own skills directory, because the target may use it, and lists nothing otherwise.
fn folders_of(
    run: &ChildRun<'_>,
    record: &Path,
    target: SkillTarget,
    removing: &[Removing],
) -> Result<ListedFolders, Error> {
    let concerns = |path: &Path| {
        let mut own = removing.iter().map(|removal| &removal.folder.path);
        own.any(|removed| is_same(path, removed))
    };
    let read = PluginRecord::new(record, record_name(target)).listed_folders(concerns);
    if let Ok(Ok(listed)) = read {
        return Ok(listed);
    }
    let Some(folder) = in_own_directory(run, target, removing) else {
        return Ok(ListedFolders::default());
    };
    match read? {
        Ok(listed) => Ok(listed),
        Err(refused) => Err(FatalError::new(messages::shared_record_unreadable(
            run.name,
            &refused.path,
            target.as_str(),
            folder,
        ))
        .into()),
    }
}

/// What a child that acts once for a folder both targets reach does: it removes each folder at the
/// other target too, when its record names it.
fn removed_beside(
    mut entry: Wanted,
    target: SkillTarget,
    listed: ListedFolders,
) -> Result<Shared, Error> {
    let ListedFolders { folders, named } = listed;
    let recorded: Vec<RecordedFolder> = named
        .into_iter()
        .map(|path| {
            let held = folders.iter().find(|folder| folder.path == path).cloned();
            held.unwrap_or(RecordedFolder { path, files: None })
        })
        .collect();
    let removing = recorded
        .iter()
        .map(|held| Removing {
            folder: held.clone(),
            shown: None,
        })
        .collect();
    let mut beside = Wanted {
        recorded: Recorded {
            place: Place {
                target,
                directory: entry.recorded.place.directory.clone(),
            },
            folders: recorded,
            pending: false,
            named: Vec::new(),
        },
        wanted: Vec::new(),
        removing,
        releasing: Vec::new(),
    };
    share_both(&mut entry, &mut beside)?;
    let mut shared = Shared::of(vec![entry]);
    if !beside.is_idle() {
        shared.beside.push(beside);
    }
    Ok(shared)
}

/// What a child given one target does: it releases each folder the other target's record lists, and
/// first records again each one its own record knows and the other's is out of date for, so the step
/// its line gives removes a folder nobody changed.
fn released_by_one(
    mut entry: Wanted,
    target: SkillTarget,
    recorded: &[RecordedFolder],
) -> Result<Shared, Error> {
    let (pairs, rest) = pairs_of(std::mem::take(&mut entry.removing), recorded);
    entry.removing = rest;
    let mut again = Vec::new();
    for pair in pairs {
        entry.releasing.push(pair.left_to(target)?);
        if marks(&pair.own) && !is_changed(&pair.own)? && is_changed(&pair.other)? {
            let folder = RecordedFolder {
                path: pair.other.path,
                files: pair.own.files,
            };
            again.push((target, folder));
        }
    }
    Ok(Shared {
        again,
        ..Shared::of(vec![entry])
    })
}

/// What a child does about the folders both targets record, planned before anything changes. A child
/// acts once when both targets reach one skills directory and it acts for the first alone.
pub(super) fn share_plans(
    run: &ChildRun<'_>,
    record: &Path,
    mut acting: Vec<Wanted>,
    acts_once: bool,
) -> Result<Shared, Error> {
    if let [first, second] = acting.as_mut_slice() {
        share_both(first, second)?;
        return Ok(Shared::of(acting));
    }
    let Some(entry) = acting.pop_if(|entry| !entry.removing.is_empty()) else {
        return Ok(Shared::of(acting));
    };
    let own = entry.recorded.place.target;
    let Some(target) = TARGETS.into_iter().find(|target| *target != own) else {
        return Ok(Shared::of(vec![entry]));
    };
    let listed = folders_of(run, record, target, &entry.removing)?;
    if acts_once {
        removed_beside(entry, target, listed)
    } else {
        released_by_one(entry, target, &listed.folders)
    }
}
