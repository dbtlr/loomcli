//! What the plugin creates on the way to a record: the log file and each missing folder above it,
//! and who they belong to. A run as root gives each one away, so a log in a user's home stays the
//! user's.

use std::collections::hash_map::RandomState;
use std::ffi::OsString;
use std::fs::{self, File, OpenOptions};
use std::hash::BuildHasher;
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

/// Sets the configured permission bits, whatever the umask took from them.
#[cfg(unix)]
fn set_mode(file: &File, mode: Option<u32>) -> io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    mode.map_or(Ok(()), |mode| {
        file.set_permissions(fs::Permissions::from_mode(mode))
    })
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
fn set_mode(_: &File, _: Option<u32>) -> io::Result<()> {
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

/// Whether a folder another process made is at `path` now, after creating it there failed.
fn made_by_another(error: &io::Error, path: &Path) -> bool {
    matches!(
        error.kind(),
        ErrorKind::AlreadyExists | ErrorKind::DirectoryNotEmpty
    ) && path.is_dir()
}

/// A path beside `folder`, `.<name>.<random>.loom-staging`, unique to the attempt.
fn staging_path(folder: &Path) -> PathBuf {
    let random = RandomState::new().hash_one(std::process::id());
    let mut name = OsString::from(".");
    name.push(folder.file_name().unwrap_or_default());
    name.push(format!(".{random:016x}.loom-staging"));
    folder.with_file_name(name)
}

/// The failure to create the folder at `path` or to give it away.
fn uncreated(path: &Path, cause: io::Error) -> LoggingError {
    LoggingError::failed(LoggingErrorKind::CreateDirectory, path.to_path_buf(), cause)
}

/// Creates `folders` under `staging`, and the empty log file when none is missing after them, each
/// given away.
fn stage(
    staging: &Path,
    folders: &[PathBuf],
    log: (&Path, bool),
    ownership: Ownership,
) -> Result<(), LoggingError> {
    let (path, complete) = log;
    let mut staged = staging.to_path_buf();
    for (index, folder) in folders.iter().enumerate() {
        if index > 0 {
            staged.push(folder.file_name().unwrap_or_default());
        }
        fs::create_dir(&staged).map_err(|cause| uncreated(holder_of(path), cause))?;
        give_folder(&staged, holder_of(&staged), ownership)
            .map_err(|cause| uncreated(folder, cause))?;
    }
    if !complete {
        return Ok(());
    }
    staged.push(path.file_name().unwrap_or_default());
    open_new(&staged, ownership)
        .map(|_| ())
        .map_err(|cause| LoggingError::failed(LoggingErrorKind::Append, path.to_path_buf(), cause))
}

/// Creates the missing folders, up to a `..`, and the log file when none is left, as root, beside
/// the outermost folder's place, and renames them there at once when each has its owner. So no other
/// run finds a folder that is still root's and leaves what it creates inside to root. A folder
/// another process made first stays: a rename would replace an empty one, and a file that process is
/// creating inside would fail as missing. The check leaves only the moment between it and the
/// rename for that.
fn place_folders(
    missing: &[PathBuf],
    path: &Path,
    ownership: Ownership,
) -> Result<(), LoggingError> {
    let folders = missing
        .iter()
        .position(|folder| folder.file_name().is_none())
        .map_or(missing, |dots| &missing[..dots]);
    let Some(outermost) = folders.first() else {
        return Ok(());
    };
    let staging = staging_path(outermost);
    let complete = folders.len() == missing.len();
    let placed = stage(&staging, folders, (path, complete), ownership).and_then(|()| {
        if outermost.exists() {
            return Ok(());
        }
        match fs::rename(&staging, outermost) {
            Err(cause) if !made_by_another(&cause, outermost) => {
                Err(uncreated(holder_of(path), cause))
            }
            _ => Ok(()),
        }
    });
    // Nothing is left there after the rename, and the first failure is the one to report.
    let _ = fs::remove_dir_all(&staging);
    placed
}

/// Creates each folder missing on the way to the log at `path`, and as root the log file with them.
/// The failure names the log's folder when a folder could not be created, and otherwise the folder
/// or file that could not be given away.
pub(super) fn create_folders(path: &Path, ownership: Ownership) -> Result<(), LoggingError> {
    let directory = holder_of(path);
    if !ownership.as_root {
        return fs::create_dir_all(directory).map_err(|cause| uncreated(directory, cause));
    }
    loop {
        // Another process may have made only the first of them, and more may follow a `..`.
        let missing = missing_folders(directory).map_err(|cause| uncreated(directory, cause))?;
        if missing.is_empty() {
            return Ok(());
        }
        place_folders(&missing, path, ownership)?;
    }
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
        .and_then(|()| set_mode(&file, ownership.mode))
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
