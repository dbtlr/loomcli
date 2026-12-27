//! The size-rotated log file: one append per record, rotation before a write that would pass the
//! size, and a failed step reported to the author.

use std::ffi::OsString;
use std::io::{self, ErrorKind, Write};
use std::path::{Path, PathBuf};

use loomcli_core::Outcome;

use super::created::{Ownership, create_folders, open_log};
use super::error::{LoggingError, LoggingErrorKind};

/// Where a failed step goes: the author's `on_error`, or nowhere. Its `Err` ends the write.
pub(super) type Report<'a> = &'a dyn Fn(LoggingError) -> Outcome;

/// Renames a file; a test substitutes a rename that loses a race.
pub(super) type Rename<'a> = &'a dyn Fn(&Path, &Path) -> io::Result<()>;

/// The file facts needed to decide whether rotation applies.
pub(super) struct FileStatus {
    regular: bool,
    size: u64,
}

/// The file a sink's path leads to, and who a file created there belongs to.
struct Target {
    path: PathBuf,
    ownership: Ownership,
}

/// The ownership of a file created in place of the one a link leads to: that file's owner, because
/// the folder can be someone else's. A service whose account is not root cannot give a file away.
#[cfg(unix)]
fn replacing(replaced: &std::fs::Metadata, ownership: Ownership) -> Ownership {
    use std::os::unix::fs::MetadataExt;
    if ownership.service && !ownership.as_root {
        return ownership;
    }
    Ownership {
        user: ownership.user.or(Some(replaced.uid())),
        group: ownership.group.or(Some(replaced.gid())),
        ..ownership
    }
}

#[cfg(not(unix))]
fn replacing(_: &std::fs::Metadata, ownership: Ownership) -> Ownership {
    ownership
}

/// The file the records go to: the one a link at the path leads to, so a rotation keeps the link. A
/// link to a missing file is left to `open_log`, and the append that follows reports a path that
/// cannot be read.
fn target_of(path: &Path, ownership: Ownership) -> Target {
    let linked = || -> io::Result<Option<Target>> {
        if !std::fs::symlink_metadata(path)?.is_symlink() {
            return Ok(None);
        }
        let ownership = replacing(&std::fs::metadata(path)?, ownership);
        let path = std::fs::canonicalize(path)?;
        Ok(Some(Target { path, ownership }))
    };
    linked().ok().flatten().unwrap_or_else(|| Target {
        path: path.to_path_buf(),
        ownership,
    })
}

type Stat<'a> = &'a dyn Fn(&Path) -> io::Result<FileStatus>;

/// The log file, what it keeps, and where a failed step goes.
pub(super) struct FileSink<'a> {
    pub(super) path: &'a Path,
    /// The size past which the file rotates.
    pub(super) max_bytes: u64,
    /// How many rotated copies stay.
    pub(super) keep: usize,
    /// Who a file or folder this write creates belongs to.
    pub(super) ownership: Ownership,
    pub(super) report: Report<'a>,
    pub(super) rename: Rename<'a>,
    pub(super) stat: Stat<'a>,
}

/// The name of the `number`th rotated copy: the number goes before the file's last extension,
/// `collector.1.jsonl`, or after a name that has none, `hub.1`.
fn copy_name(path: &Path, number: usize) -> PathBuf {
    let mut name = path.file_stem().map(OsString::from).unwrap_or_default();
    name.push(format!(".{number}"));
    if let Some(extension) = path.extension() {
        name.push(".");
        name.push(extension);
    }
    path.with_file_name(name)
}

pub(super) fn stat(path: &Path) -> io::Result<FileStatus> {
    let metadata = std::fs::metadata(path)?;
    Ok(FileStatus {
        regular: metadata.is_file(),
        size: metadata.len(),
    })
}

/// Runs a file operation that a missing source does not fail: the file it names is already gone.
fn unless_missing(operation: io::Result<()>) -> io::Result<bool> {
    match operation {
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(false),
        other => other.map(|()| true),
    }
}

/// Deletes the copy past `keep`, shifts each older copy up one, and renames the file to the first
/// copy. With `keep` 0 the file is deleted, as logrotate's `rotate 0` does. A copy that is not there
/// is skipped, and so is a file that is not there: another process rotated it first, and the record
/// then goes to the file now at the path.
fn rotate(path: &Path, keep: usize, rename: Rename<'_>) -> io::Result<bool> {
    if keep < 1 {
        return unless_missing(std::fs::remove_file(path));
    }
    unless_missing(std::fs::remove_file(copy_name(path, keep)))?;
    for number in (1..keep).rev() {
        unless_missing(rename(
            &copy_name(path, number),
            &copy_name(path, number + 1),
        ))?;
    }
    unless_missing(rename(path, &copy_name(path, 1)))
}

/// Rotates the file when the record would take it past `max_bytes`, reporting a failure, which names
/// the configured path.
fn rotate_when_full(
    sink: &FileSink<'_>,
    target: &Target,
    bytes: u64,
) -> Result<bool, loomcli_core::Error> {
    let size = (sink.stat)(&target.path)
        .ok()
        .filter(|status| status.regular)
        .map_or(0, |status| status.size);
    // A file with nothing in it has nothing to rotate, so an oversize record lands whole in it.
    if size == 0 || size.saturating_add(bytes) <= sink.max_bytes {
        return Ok(false);
    }
    match rotate(&target.path, sink.keep, sink.rename) {
        Ok(rotated) => Ok(rotated),
        Err(cause) => {
            (sink.report)(LoggingError::failed(
                LoggingErrorKind::Rotate,
                sink.path.to_path_buf(),
                cause,
            ))?;
            Ok(false)
        }
    }
}

/// Appends the record with one write, creating the file when it is not there.
fn append_once(target: &Target, record: &str) -> io::Result<()> {
    open_log(&target.path, target.ownership)?.write_all(record.as_bytes())
}

/// Appends the record, creating a missing directory once. It answers the failure of the step that
/// failed, or `None` when the record was written.
fn append(path: &Path, target: &Target, record: &str) -> Option<LoggingError> {
    let failed = |cause| LoggingError::failed(LoggingErrorKind::Append, path.to_path_buf(), cause);
    let failure = append_once(target, record).err()?;
    if failure.kind() != ErrorKind::NotFound {
        return Some(failed(failure));
    }
    if let Some(directory) = target.path.parent()
        && let Err(failure) = create_folders(directory, target.ownership)
    {
        return Some(failure);
    }
    append_once(target, record).err().map(failed)
}

/// What happened when writing one record.
pub(super) struct Written {
    pub(super) rotated: bool,
    pub(super) appended: bool,
}

/// Rotates when needed, appends the record, and returns which operations succeeded.
pub(super) fn write_record(
    sink: &FileSink<'_>,
    record: &str,
) -> Result<Written, loomcli_core::Error> {
    let target = target_of(sink.path, sink.ownership);
    let bytes = u64::try_from(record.len()).unwrap_or(u64::MAX);
    let rotated = rotate_when_full(sink, &target, bytes)?;
    let failure = append(sink.path, &target, record);
    let appended = failure.is_none();
    if let Some(failure) = failure {
        (sink.report)(failure)?;
    }
    Ok(Written { rotated, appended })
}

#[cfg(test)]
mod tests {
    //! The rotation race, ported from `logging-rotation.test.ts`: a rename that fails because
    //! another process rotated first appends to the file now at the path.
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use std::cell::Cell;
    use std::fs;

    use super::*;

    #[test]
    fn a_rename_that_fails_because_another_process_rotated_first_appends_to_the_file_now_at_the_path()
     {
        let crate_root = Path::new(env!("CARGO_MANIFEST_DIR"));
        let scratch = crate_root
            .parent()
            .unwrap()
            .parent()
            .unwrap()
            .join(".scratch");
        let directory = scratch.join(format!("loomcli-logging-race-{}", std::process::id()));
        let _ = fs::remove_dir_all(&directory);
        fs::create_dir_all(&directory).unwrap();
        let path = directory.join("collector.jsonl");
        let first_copy = directory.join("collector.1.jsonl");
        fs::write(&path, format!("{}\n", "x".repeat(150))).unwrap();
        let raced = Cell::new(false);
        let reports = Cell::new(0);
        // The other process rotates the file between this process's size check and its rename.
        let rename = |from: &Path, to: &Path| {
            if !raced.replace(true) {
                fs::rename(from, &first_copy)?;
                assert_eq!(to, first_copy);
            }
            fs::rename(from, to)
        };
        let report = |_: LoggingError| {
            reports.set(reports.get() + 1);
            Ok(())
        };
        let sink = FileSink {
            path: &path,
            max_bytes: 200,
            keep: 1,
            ownership: Ownership::default(),
            report: &report,
            rename: &rename,
            stat: &stat,
        };
        write_record(&sink, &format!("{}\n", "y".repeat(150))).unwrap();
        assert_eq!(reports.get(), 0);
        let mut names: Vec<String> = fs::read_dir(&directory)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        assert_eq!(names, ["collector.1.jsonl", "collector.jsonl"]);
        assert_eq!(
            fs::read_to_string(&path).unwrap(),
            format!("{}\n", "y".repeat(150))
        );
        assert_eq!(
            fs::read_to_string(&first_copy).unwrap(),
            format!("{}\n", "x".repeat(150))
        );
        fs::remove_dir_all(&directory).unwrap();
    }

    #[test]
    fn a_copy_puts_its_number_before_the_last_extension_or_after_a_name_without_one() {
        assert_eq!(
            copy_name(Path::new("/s/collector.jsonl"), 2),
            Path::new("/s/collector.2.jsonl")
        );
        assert_eq!(copy_name(Path::new("/s/hub"), 1), Path::new("/s/hub.1"));
        assert_eq!(
            copy_name(Path::new("/s/a.b.log"), 1),
            Path::new("/s/a.b.1.log")
        );
        assert_eq!(
            copy_name(Path::new("/s/.hidden"), 1),
            Path::new("/s/.hidden.1")
        );
    }

    #[test]
    fn a_nonregular_file_never_rotates_even_when_it_reports_a_size() {
        let crate_root = Path::new(env!("CARGO_MANIFEST_DIR"));
        let scratch = crate_root
            .parent()
            .unwrap()
            .parent()
            .unwrap()
            .join(".scratch");
        let directory = scratch.join(format!("loomcli-logging-device-{}", std::process::id()));
        fs::create_dir_all(&directory).unwrap();
        let path = directory.join("device");
        fs::write(&path, "Already here.\n").unwrap();
        let sink = FileSink {
            path: &path,
            max_bytes: 1,
            keep: 1,
            ownership: Ownership::default(),
            report: &|error| Err(error.into()),
            rename: &|_, _| Err(io::Error::other("Rotation attempted.")),
            stat: &|_| {
                Ok(FileStatus {
                    regular: false,
                    size: 150,
                })
            },
        };
        let written = write_record(&sink, "A record.\n").unwrap();
        assert!(written.appended);
        assert!(!written.rotated);
        assert_eq!(
            fs::read_to_string(&path).unwrap(),
            "Already here.\nA record.\n"
        );
        assert!(!path.with_file_name("device.1").exists());
        fs::remove_dir_all(directory).unwrap();
    }
}
