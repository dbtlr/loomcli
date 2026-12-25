//! Who can change a path: the walk from the file system's root to a file, through every link, that
//! finds the first folder or file an account other than root can change.

use std::ffi::OsString;
use std::fs::{self, Metadata};
use std::io;
use std::os::unix::fs::MetadataExt;
use std::path::{Component, Path, PathBuf};

use super::places::SystemPlaces;
use crate::installation::{lstat, read_failure};

/// One real folder or file the walk reached, never a link.
pub(super) struct Reached {
    pub(super) path: PathBuf,
    pub(super) metadata: Metadata,
}

/// The write permission of a file's group and of others.
const SHARED_WRITE: u32 = 0o022;

/// How many links a path may lead through, as Linux counts them, so links in a circle end.
const MOST_LINKS: usize = 40;

/// The parts of a path below its root, the last first, so the walk takes each from the end.
fn parts_of(path: &Path) -> impl Iterator<Item = OsString> {
    path.components()
        .rev()
        .filter(|part| matches!(part, Component::Normal(_) | Component::ParentDir))
        .map(|part| part.as_os_str().to_owned())
}

/// Every real folder and file on the way to an absolute path, from the root, itself last. The walk
/// ends early at a part that is not there, and at a file where a folder is needed.
pub(super) fn walk(path: &Path) -> io::Result<Vec<Reached>> {
    let root = Path::new("/");
    let mut reached = vec![Reached {
        path: root.to_path_buf(),
        metadata: fs::symlink_metadata(root).map_err(|error| read_failure(root, error))?,
    }];
    let mut parts: Vec<OsString> = parts_of(path).collect();
    let mut links = MOST_LINKS;
    let mut folder = root.to_path_buf();
    while let Some(part) = parts.pop() {
        let next = if part == ".." {
            folder.parent().unwrap_or(root).to_path_buf()
        } else {
            folder.join(part)
        };
        let Some(metadata) = lstat(&next)? else {
            break;
        };
        if metadata.is_symlink() {
            if links == 0 {
                break;
            }
            links -= 1;
            let target = fs::read_link(&next).map_err(|error| read_failure(&next, error))?;
            if target.is_absolute() {
                folder = root.to_path_buf();
            }
            parts.extend(parts_of(&target));
            continue;
        }
        let is_folder = metadata.is_dir();
        reached.push(Reached {
            path: next.clone(),
            metadata,
        });
        if !is_folder {
            break;
        }
        folder = next;
    }
    Ok(reached)
}

/// Whether an account other than root can change what the walk reached, judged from the places'
/// start down.
pub(super) fn is_changeable(reached: &Reached, places: &SystemPlaces) -> bool {
    let metadata = &reached.metadata;
    reached.path.starts_with(&places.start)
        && (metadata.uid() != places.owner || metadata.mode() & SHARED_WRITE != 0)
}

/// The first folder or file on the way to `path`, itself included, that others than root can
/// change.
pub(super) fn first_changeable(path: &Path, places: &SystemPlaces) -> io::Result<Option<PathBuf>> {
    Ok(walk(path)?
        .into_iter()
        .find(|reached| is_changeable(reached, places))
        .map(|reached| reached.path))
}
