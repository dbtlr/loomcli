//! Read-only checks for paths an install or uninstall will write or remove.

use std::fs::{self, Metadata};
use std::io::{self, ErrorKind};
use std::path::{Path, PathBuf};

use rustix::fs::{Access, access};
use rustix::io::Errno;

use super::disk::{self, Observed};
use super::folders::folder_leftovers;
use super::messages;
use super::reach::{changed_meanwhile, read_failure, with_sentence, write_failure};
use super::record::Pending;
use super::startup::real_path_of;

/// Called after a path is found missing to check whether a dangling link explains its absence.
pub(super) fn has_dangling_link(path: &Path) -> io::Result<bool> {
    for ancestor in path.ancestors() {
        if let Some(metadata) = disk::lstat(ancestor)? {
            return if metadata.is_symlink() {
                match fs::metadata(ancestor) {
                    Ok(_) => Ok(false),
                    Err(error) if error.kind() == ErrorKind::NotFound => Ok(true),
                    Err(error) => Err(read_failure(ancestor, error)),
                }
            } else {
                Ok(false)
            };
        }
    }
    Ok(false)
}

fn dangling(path: &Path) -> io::Error {
    with_sentence(ErrorKind::NotFound.into(), messages::path_dangling(path))
}

fn lstat(path: &Path) -> io::Result<Option<Metadata>> {
    let metadata = disk::lstat(path)?;
    if metadata.is_none() && has_dangling_link(&disk::parent_of(path))? {
        return Err(dangling(path));
    }
    Ok(metadata)
}

pub(super) fn exists(path: &Path) -> io::Result<bool> {
    Ok(lstat(path)?.is_some())
}

pub(super) fn observe(path: &Path) -> io::Result<Observed> {
    let observed = disk::observe(path)?;
    if observed == Observed::Absent && has_dangling_link(&disk::parent_of(path))? {
        return Err(dangling(path));
    }
    Ok(observed)
}

/// Checks access to `folder`. A refusal the write mapping knows (permission, read-only, a blocked
/// path) and a dangling link name `named`; another error passes through as it came. Returns false
/// when the folder is gone without a dangling link, so the caller can decide how to proceed.
fn accessible(named: &Path, folder: &Path, mode: Access) -> io::Result<bool> {
    #[cfg(test)]
    super::tests::check_race::reach(super::tests::check_race::Step::Access, folder, &[]);
    match access(folder, mode) {
        Ok(()) => Ok(true),
        Err(Errno::NOENT) if has_dangling_link(folder)? => Err(dangling(named)),
        Err(Errno::NOENT) => Ok(false),
        Err(error) => Err(write_failure(named, error.into())),
    }
}

/// Names the first missing folder when the operation must create parents, or the target itself.
/// Returns the parents to create, outermost first. Fails if another run removed the folder
/// the operation needs to write to.
pub(super) fn check_writable(path: &Path) -> io::Result<Vec<PathBuf>> {
    let missing = disk::missing_parents_using(path, exists)?;
    let named = missing.first().map_or(path, PathBuf::as_path);
    if !accessible(named, &disk::parent_of(named), Access::WRITE_OK)? {
        return Err(changed_meanwhile(named));
    }
    Ok(missing)
}

pub(super) fn check_cleanup_parent(path: &Path) -> io::Result<()> {
    accessible(
        path,
        &disk::parent_of(path),
        Access::WRITE_OK | Access::EXEC_OK,
    )?;
    Ok(())
}

/// The directory has to be listable even when there is no staging file to remove.
pub(super) fn check_staging_files(path: &Path) -> io::Result<()> {
    if !disk::staging_files(path)?.is_empty() {
        check_cleanup_parent(path)?;
    }
    Ok(())
}

pub(super) fn check_pending_staging(pending: &Pending) -> io::Result<()> {
    for file in &pending.files {
        check_staging_files(&file.path)?;
    }
    for line in &pending.lines {
        check_staging_files(&real_path_of(&line.path)?)?;
    }
    Ok(())
}

/// Checks write and search access through the directory tree. Skips a directory another run took
/// away, since it has nothing left to empty.
fn check_walk(directory: &Path) -> io::Result<()> {
    if !accessible(directory, directory, Access::WRITE_OK | Access::EXEC_OK)? {
        return Ok(());
    }
    #[cfg(test)]
    super::tests::check_race::reach(super::tests::check_race::Step::List, directory, &[]);
    let entries = disk::entries_of(directory)?;
    #[cfg(test)]
    super::tests::check_race::reach(
        super::tests::check_race::Step::ReadListedEntries,
        directory,
        &entries,
    );
    for entry in entries {
        let path = directory.join(entry);
        if disk::lstat(&path)?.is_some_and(|metadata| metadata.is_dir()) {
            check_walk(&path)?;
        }
    }
    Ok(())
}

pub(super) fn check_emptiable(path: &Path) -> io::Result<()> {
    if lstat(path)?.is_some_and(|metadata| metadata.is_dir()) {
        check_walk(path)?;
    }
    Ok(())
}

pub(super) fn leftovers<'a>(paths: impl IntoIterator<Item = &'a Path>) -> io::Result<Vec<PathBuf>> {
    let mut leftovers = Vec::new();
    for path in paths {
        leftovers.extend(folder_leftovers(path)?);
    }
    Ok(leftovers)
}
