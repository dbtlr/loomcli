//! What the plugin creates on the way to a record: the log file and each missing folder above it,
//! and who they belong to. A run as root gives each one away, so a log in a user's home stays the
//! user's.

use std::fs::{self, File, OpenOptions};
use std::io::{self, ErrorKind};
use std::path::{Path, PathBuf};

use super::error::{LoggingError, LoggingErrorKind};

/// Who a new file or folder belongs to, and a new file's permission bits.
#[derive(Clone, Copy, Debug, Default)]
pub(super) struct Ownership {
    /// Whether the run is root's, which alone gives away what it creates.
    pub(super) as_root: bool,
    /// The configured user ID, or the folder's owner when `None`.
    pub(super) user: Option<u32>,
    /// The configured group ID, or the folder's group when `None`.
    pub(super) group: Option<u32>,
    /// The configured permission bits of a new file, or what the umask leaves when `None`.
    pub(super) mode: Option<u32>,
    /// Whether the run is the system service, whose folder decides a new file's group.
    pub(super) service: bool,
}

/// The user and group root gives what it created in `folder`, or `None` when the run is not root's
/// or the system already set them.
#[cfg(unix)]
fn recipient(
    created: &fs::Metadata,
    folder: &Path,
    ownership: Ownership,
) -> io::Result<Option<(u32, u32)>> {
    use std::os::unix::fs::MetadataExt;
    if !ownership.as_root {
        return Ok(None);
    }
    let holder = fs::metadata(folder)?;
    let user = ownership.user.unwrap_or_else(|| holder.uid());
    let group = ownership.group.unwrap_or_else(|| holder.gid());
    let settled = created.uid() == user && created.gid() == group;
    Ok((!settled).then_some((user, group)))
}

/// Gives a new folder away.
#[cfg(unix)]
fn give_folder(folder: &Path, parent: &Path, ownership: Ownership) -> io::Result<()> {
    match recipient(&fs::symlink_metadata(folder)?, parent, ownership)? {
        Some((user, group)) => std::os::unix::fs::lchown(folder, Some(user), Some(group)),
        None => Ok(()),
    }
}

/// Gives a new file away through its descriptor.
#[cfg(unix)]
fn give_file(file: &File, folder: &Path, ownership: Ownership) -> io::Result<()> {
    match recipient(&file.metadata()?, folder, ownership)? {
        Some((user, group)) => std::os::unix::fs::fchown(file, Some(user), Some(group)),
        None => Ok(()),
    }
}

/// The permission bits of the group.
#[cfg(unix)]
const GROUP_BITS: u32 = 0o070;

/// Sets the configured permission bits, whatever the umask took from them. A service's account
/// cannot choose a file's group, so a file whose folder gave it another than the author named is
/// closed to that group.
#[cfg(unix)]
fn set_mode(file: &File, ownership: Ownership) -> io::Result<()> {
    use std::os::unix::fs::{MetadataExt, PermissionsExt};
    let Some(mode) = ownership.mode else {
        return Ok(());
    };
    let misses = match ownership.group {
        Some(group) if ownership.service => file.metadata()?.gid() != group,
        _ => false,
    };
    let mode = if misses { mode & !GROUP_BITS } else { mode };
    file.set_permissions(fs::Permissions::from_mode(mode))
}

/// The options that create a file with no more than the configured permission bits.
#[cfg(unix)]
fn creating(mode: Option<u32>) -> OpenOptions {
    use std::os::unix::fs::OpenOptionsExt;
    let mut options = OpenOptions::new();
    options.append(true);
    if let Some(mode) = mode {
        options.mode(mode);
    }
    options
}

#[cfg(not(unix))]
fn give_folder(_: &Path, _: &Path, _: Ownership) -> io::Result<()> {
    Ok(())
}

#[cfg(not(unix))]
fn give_file(_: &File, _: &Path, _: Ownership) -> io::Result<()> {
    Ok(())
}

#[cfg(not(unix))]
fn set_mode(_: &File, _: Ownership) -> io::Result<()> {
    Ok(())
}

#[cfg(not(unix))]
fn creating(_: Option<u32>) -> OpenOptions {
    let mut options = OpenOptions::new();
    options.append(true);
    options
}

/// The folder that holds `path`.
fn holder_of(path: &Path) -> &Path {
    path.parent().unwrap_or(path)
}

/// The folders missing on the way to `folder`, itself included, the outermost first.
fn missing_folders(folder: &Path) -> io::Result<Vec<PathBuf>> {
    let mut missing = Vec::new();
    for ancestor in folder.ancestors() {
        match fs::metadata(ancestor) {
            Ok(_) => break,
            Err(error) if error.kind() == ErrorKind::NotFound => {
                missing.push(ancestor.to_path_buf());
            }
            Err(error) => return Err(error),
        }
    }
    missing.reverse();
    Ok(missing)
}

/// Creates one folder and answers whether this run made it: another process may have, just before.
fn make_folder(folder: &Path) -> io::Result<bool> {
    match fs::create_dir(folder) {
        Ok(()) => Ok(true),
        Err(error) if error.kind() == ErrorKind::AlreadyExists && folder.is_dir() => Ok(false),
        Err(error) => Err(error),
    }
}

/// The failure to create the folder at `path` or to give it away.
fn uncreated(path: &Path, cause: io::Error) -> LoggingError {
    LoggingError::failed(LoggingErrorKind::CreateDirectory, path.to_path_buf(), cause)
}

/// Creates the log's folder and each one missing above it, and as root gives each away before it
/// creates the next. The failure names the log's folder when one could not be created, and the
/// folder itself when root could not give it away, which removes it.
pub(super) fn create_folders(directory: &Path, ownership: Ownership) -> Result<(), LoggingError> {
    if !ownership.as_root {
        return fs::create_dir_all(directory).map_err(|cause| uncreated(directory, cause));
    }
    for folder in missing_folders(directory).map_err(|cause| uncreated(directory, cause))? {
        if make_folder(&folder).map_err(|cause| uncreated(directory, cause))? {
            give_folder(&folder, holder_of(&folder), ownership).map_err(|cause| {
                // The first failure is the one to report.
                let _ = fs::remove_dir(&folder);
                uncreated(&folder, cause)
            })?;
        }
    }
    Ok(())
}

/// Opens the file at `path` to append, or answers `None` when no file is there.
fn open_existing(path: &Path) -> io::Result<Option<File>> {
    match OpenOptions::new().append(true).open(path) {
        Ok(file) => Ok(Some(file)),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error),
    }
}

/// Creates the file at `path`, gives it away, and sets its bits, or answers `None` when something
/// is there already. A file that cannot be given away or set is removed.
fn open_new(path: &Path, ownership: Ownership) -> io::Result<Option<File>> {
    let file = match creating(ownership.mode).create_new(true).open(path) {
        Ok(file) => file,
        Err(error) if error.kind() == ErrorKind::AlreadyExists => return Ok(None),
        Err(error) => return Err(error),
    };
    give_file(&file, holder_of(path), ownership)
        .and_then(|()| set_mode(&file, ownership))
        .inspect_err(|_| {
            // The first failure is the one to report.
            let _ = fs::remove_file(path);
        })?;
    Ok(Some(file))
}

/// The path the link at `path` names, or `None` when no link is there.
fn linked_path(path: &Path) -> io::Result<Option<PathBuf>> {
    if !fs::symlink_metadata(path).is_ok_and(|found| found.is_symlink()) {
        return Ok(None);
    }
    Ok(Some(holder_of(path).join(fs::read_link(path)?)))
}

/// Opens the log file to append, creating it in a folder that is there. Only a file this call
/// created changes hands. One another process created first is opened, and one it then rotated away
/// is created again, so only a link to a missing file is left without one. A run that is not root's
/// creates the file the link names. Root creates nothing there, because it would keep the file or
/// hand it over wherever the link points.
pub(super) fn open_log(path: &Path, ownership: Ownership) -> io::Result<File> {
    loop {
        if let Some(file) = open_existing(path)? {
            return Ok(file);
        }
        if let Some(file) = open_new(path, ownership)? {
            return Ok(file);
        }
        if let Some(linked) = linked_path(path)? {
            // Opening the link again as root answers the system's own error for the missing file.
            return if ownership.as_root {
                OpenOptions::new().append(true).open(path)
            } else {
                open_log(&linked, ownership)
            };
        }
    }
}
