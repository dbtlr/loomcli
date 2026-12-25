//! Maps a blocked installation path to a failure at the path the caller named.

use std::fmt;
use std::fs::{self, Metadata};
use std::io::{self, ErrorKind};
use std::path::Path;

use super::{disk, messages};

#[derive(Debug)]
pub(super) struct ReachFailure(pub(super) loomcli_core::Phrase);

impl fmt::Display for ReachFailure {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(self.0.text())
    }
}

impl std::error::Error for ReachFailure {}

pub(super) fn with_sentence(error: io::Error, sentence: loomcli_core::Phrase) -> io::Error {
    io::Error::new(error.kind(), ReachFailure(sentence))
}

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

pub(super) fn dangling(path: &Path) -> io::Error {
    with_sentence(ErrorKind::NotFound.into(), messages::path_dangling(path))
}

/// Read a path without following its final link, naming the startup file or other original
/// path if a dangling directory link hides it.
pub(crate) fn lstat_if_present(path: &Path, named: &Path) -> io::Result<Option<Metadata>> {
    let metadata = disk::lstat(path)?;
    if metadata.is_none() && has_dangling_link(&disk::parent_of(path))? {
        return Err(dangling(named));
    }
    Ok(metadata)
}

/// The fatal failure when another run changed the folder a write needs.
pub(super) fn changed_meanwhile(path: &Path) -> io::Error {
    io::Error::other(ReachFailure(messages::folder_changed_meanwhile(path)))
}

/// The failure of a JSON file whose bytes are not those the run read.
pub(super) fn json_file_changed(path: &Path) -> io::Error {
    io::Error::other(ReachFailure(messages::json_file_changed(path)))
}

/// The failure of a file the run's user may not read.
pub(super) fn unreadable(path: &Path) -> io::Error {
    read_failure(path, ErrorKind::PermissionDenied.into())
}

pub(crate) fn read_failure(path: &Path, error: io::Error) -> io::Error {
    let sentence = match error.kind() {
        ErrorKind::NotADirectory => messages::path_blocked(path),
        ErrorKind::PermissionDenied => messages::read_unreadable(path),
        _ => return error,
    };
    with_sentence(error, sentence)
}

/// The failure a write at `path` raises in place of `error`. One that already names a path and a
/// step, as a check made before a rename does, passes through.
pub(crate) fn write_failure(path: &Path, error: io::Error) -> io::Error {
    if error
        .get_ref()
        .is_some_and(|source| source.is::<ReachFailure>())
    {
        return error;
    }
    let sentence = match error.kind() {
        ErrorKind::NotADirectory | ErrorKind::AlreadyExists => messages::path_blocked(path),
        ErrorKind::PermissionDenied => messages::write_unwritable(path, false),
        ErrorKind::ReadOnlyFilesystem => messages::write_unwritable(path, true),
        _ => return error,
    };
    with_sentence(error, sentence)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::installation::InstallationError;
    use loomcli_core::{Error, FailureFacts, FatalError, nowrap};

    fn failure(error: io::Error) -> String {
        let error = Error::from(InstallationError::from(error));
        let Some(failure) = error.downcast_failure::<FatalError>() else {
            panic!("expected a fatal failure, got {error:?}");
        };
        failure.message().to_owned()
    }

    #[test]
    fn a_blocked_path_names_the_path_for_reads_and_writes() {
        let path = Path::new("/sandbox/blocked/notes");
        let shown = nowrap("/sandbox/blocked/notes");
        let expected = format!(
            "Cannot reach {shown} because a file sits where one of its folders is needed. Remove or rename that file, then run the command again."
        );
        assert_eq!(
            failure(read_failure(path, ErrorKind::NotADirectory.into())),
            expected
        );
        for kind in [ErrorKind::NotADirectory, ErrorKind::AlreadyExists] {
            assert_eq!(failure(write_failure(path, kind.into())), expected);
        }
    }

    #[test]
    fn permissions_and_read_only_writes_have_distinct_corrections() {
        let path = Path::new("/sandbox/no access");
        let shown = nowrap("/sandbox/no access");
        assert_eq!(
            failure(read_failure(path, ErrorKind::PermissionDenied.into())),
            format!(
                "Cannot read {shown} because you do not have permission to reach or read it. Make it readable, then run the command again.",
            )
        );
        assert_eq!(
            failure(write_failure(path, ErrorKind::PermissionDenied.into())),
            format!(
                "Cannot write {shown} because you do not have permission to write or search there. Make the location writable and searchable, then run the command again.",
            )
        );
        assert_eq!(
            failure(write_failure(path, ErrorKind::ReadOnlyFilesystem.into())),
            format!(
                "Cannot write {shown} because the file system is read-only. Make the location writable, then run the command again.",
            )
        );
    }

    #[test]
    fn unrelated_errors_keep_their_kind_and_message() {
        let path = Path::new("/sandbox/notes");
        for kind in [
            ErrorKind::NotFound,
            ErrorKind::AlreadyExists,
            ErrorKind::ReadOnlyFilesystem,
        ] {
            let error = read_failure(path, io::Error::new(kind, "the original error"));
            assert_eq!(error.kind(), kind);
            assert_eq!(error.to_string(), "the original error");
        }
        let error = write_failure(path, io::Error::other("the original error"));
        assert_eq!(error.kind(), ErrorKind::Other);
        assert_eq!(error.to_string(), "the original error");
    }
}
