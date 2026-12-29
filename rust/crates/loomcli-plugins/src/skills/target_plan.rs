//! What a global child does at one target: the skill folders it writes and the recorded ones it
//! removes, planned from the record before anything changes.

use std::path::{Path, PathBuf};

use loomcli_core::Error;

use super::choice::skill_of;
use super::targets::{Place, SkillTarget, real_folder};
use super::wording::RefusedSkills;
use crate::installation::{
    InstallationError, InstalledFolder, RecordedFolder, Refusal, changed_references,
    folder_refusals, stale_files,
};

/// A folder an install writes, with the name of the skill it holds.
pub(super) struct NamedFolder {
    pub(super) name: String,
    pub(super) folder: InstalledFolder,
}

/// A target's place with the folders its plugin's file records, whether that file is still `pending`,
/// and every folder a pending one names, whatever recovery makes of it.
pub(super) struct Recorded {
    pub(super) place: Place,
    pub(super) folders: Vec<RecordedFolder>,
    pub(super) pending: bool,
    pub(super) named: Vec<PathBuf>,
}

impl Recorded {
    /// Whether the target records a skill, wherever agents read skills from when it was installed.
    pub(super) fn records(&self, name: &str) -> bool {
        self.folders
            .iter()
            .any(|folder| skill_of(&folder.path) == name)
    }

    /// The recorded folder at a path.
    fn at(&self, path: &Path) -> Option<&RecordedFolder> {
        self.folders.iter().find(|folder| folder.path == path)
    }
}

/// The path of a skill's folder at a target: the recorded one when the record lists the same folder
/// by another path, as through a link, so no child takes the one folder for two and removes what it
/// wrote; else the one under the skills directory. Links are read only when the paths differ.
pub(super) fn folder_path(
    directory: &Path,
    name: &str,
    recorded: &[RecordedFolder],
) -> Result<PathBuf, Error> {
    let current = directory.join(name);
    let named = || {
        recorded
            .iter()
            .map(|folder| &folder.path)
            .filter(|path| skill_of(path) == name)
    };
    if named().any(|path| *path == current) {
        return Ok(current);
    }
    for path in named() {
        if real_folder(path)? == real_folder(&current)? {
            return Ok(path.clone());
        }
    }
    Ok(current)
}

/// Whether a recorded path reaches a folder the child writes, by the same path or another. A stopped
/// run can leave one folder recorded by two paths. Links are read only for a skill the child writes
/// at another path.
fn is_written(recorded: &Path, wanted: &[NamedFolder]) -> Result<bool, Error> {
    for NamedFolder { name, folder } in wanted {
        if folder.path == recorded
            || (*name == skill_of(recorded) && real_folder(&folder.path)? == real_folder(recorded)?)
        {
            return Ok(true);
        }
    }
    Ok(false)
}

/// A recorded folder a child removes, and the path its line names, which is the first target's when
/// both targets record it.
pub(super) struct Removing {
    pub(super) folder: RecordedFolder,
    pub(super) shown: Option<PathBuf>,
}

impl Removing {
    /// The path the folder's line names.
    pub(super) fn shown(&self) -> &Path {
        self.shown.as_deref().unwrap_or(&self.folder.path)
    }
}

/// The line a child states about a folder it released.
pub(super) enum Said {
    /// None, because the other target's plan states it.
    Nothing,
    /// Nothing was at the path.
    Gone,
    /// It was left to the other target.
    Kept(SkillTarget),
    /// It was left to the other target, and its command references changed.
    ModifiedKept(SkillTarget),
    /// It was removed for both and left in place, because its command references changed.
    Modified,
}

/// A recorded folder a child drops from a target's record, and the line it states.
pub(super) struct Releasing {
    pub(super) path: PathBuf,
    pub(super) said: Said,
}

/// A recorded target with what a child does there: the folders it writes, and the recorded folders it
/// removes and releases. The module keeps every other recorded folder, one another run records after this plan
/// included.
pub(super) struct Wanted {
    pub(super) recorded: Recorded,
    pub(super) wanted: Vec<NamedFolder>,
    pub(super) removing: Vec<Removing>,
    pub(super) releasing: Vec<Releasing>,
}

impl Wanted {
    /// A target with the folders it writes, and the recorded ones among the rest it removes.
    pub(super) fn new(
        recorded: Recorded,
        wanted: Vec<NamedFolder>,
        removes: impl Fn(&str) -> bool,
    ) -> Result<Self, Error> {
        let mut removing = Vec::new();
        for folder in &recorded.folders {
            if removes(&skill_of(&folder.path)) && !is_written(&folder.path, &wanted)? {
                removing.push(Removing {
                    folder: folder.clone(),
                    shown: None,
                });
            }
        }
        Ok(Self {
            recorded,
            wanted,
            removing,
            releasing: Vec::new(),
        })
    }

    /// Whether the child has nothing to do here at all.
    pub(super) fn is_idle(&self) -> bool {
        self.wanted.is_empty() && !self.takes_out()
    }

    /// Whether the child removes or releases a folder here.
    fn takes_out(&self) -> bool {
        !self.removing.is_empty() || !self.releasing.is_empty()
    }

    /// The paths of the folders the child removes.
    pub(super) fn removed_paths(&self) -> impl Iterator<Item = PathBuf> {
        self.removing
            .iter()
            .map(|removing| removing.folder.path.clone())
    }

    /// The paths of the folders the child releases.
    pub(super) fn released_paths(&self) -> impl Iterator<Item = PathBuf> {
        self.releasing
            .iter()
            .map(|releasing| releasing.path.clone())
    }

    /// Whether the child only removes and releases folders here, which the module's uninstall does.
    /// One that does nothing here goes to the module's install, which recovers a `pending` file.
    pub(super) fn only_removes(&self) -> bool {
        self.wanted.is_empty() && self.takes_out()
    }

    /// Whether every wanted folder is recorded with digests, unchanged references and current files,
    /// and the child removes and releases no folder. A `pending` file is never unchanged: the module's install
    /// resolves it and removes its leftovers.
    pub(super) fn is_unchanged(&self) -> Result<bool, Error> {
        if self.recorded.pending || self.takes_out() {
            return Ok(false);
        }
        for NamedFolder { folder, .. } in &self.wanted {
            let Some(held) = self.recorded.at(&folder.path) else {
                return Ok(false);
            };
            let Some(files) = held.files.as_deref() else {
                return Ok(false);
            };
            let changed = changed_references(held).map_err(InstallationError::from)?;
            if !changed.is_empty() {
                return Ok(false);
            }
            let stale =
                stale_files(&folder.path, &folder.files, files).map_err(InstallationError::from)?;
            if !stale.is_empty() {
                return Ok(false);
            }
        }
        Ok(true)
    }

    /// The refusals of the wanted folders that something else holds or that hold edited references.
    pub(super) fn refusals(&self) -> Result<Vec<Refusal>, Error> {
        let paths: Vec<&Path> = self
            .wanted
            .iter()
            .map(|named| named.folder.path.as_path())
            .collect();
        Ok(folder_refusals(&paths, &self.recorded.folders)?)
    }

    /// The skills whose folders these refusals name, in install order.
    pub(super) fn refused_skills(&self, refusals: &[Refusal]) -> RefusedSkills {
        RefusedSkills {
            target: self.recorded.place.target,
            skills: self
                .wanted
                .iter()
                .filter(|named| {
                    refusals
                        .iter()
                        .any(|refusal| refusal.path == named.folder.path)
                })
                .map(|named| named.name.clone())
                .collect(),
        }
    }
}
