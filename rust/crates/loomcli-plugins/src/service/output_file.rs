//! Where the service's output goes. A user service's manager creates the file, so install creates
//! its folder alone. For a system service, root creates the file for the account before the manager
//! opens it, in folders only root can change, so nobody can point root's file elsewhere.

use std::fs::{self, File, Permissions};
use std::io::{self, ErrorKind};
use std::os::unix::fs::{MetadataExt, PermissionsExt, fchown};
use std::path::{Path, PathBuf};

use loomcli_core::{Error, FatalError, Log};

use super::account::Account;
use super::backend::Unit;
use super::path_walk::{Reached, is_changeable, walk};
use super::places::SystemPlaces;
use super::{command_phrases, messages};
use crate::change_events::file_written;
use crate::installation::{
    InstallationError, create_directory, create_exclusively, lstat, lstat_if_present,
    missing_parents, write_failure,
};

/// The mode of each folder root creates, whatever the umask.
pub(super) const FOLDER_MODE: u32 = 0o755;

/// The mode of the output file, which the account alone reads and writes.
const FILE_MODE: u32 = 0o600;

/// The folder a file goes in.
pub(super) fn folder_of(output: &Path) -> &Path {
    output.parent().unwrap_or(output)
}

/// The failure to create the output's folder, which names the folder and a step.
fn folder_failure(unit: &Unit<'_>, folder: &Path, error: io::Error) -> Error {
    let sentence = match error.kind() {
        ErrorKind::NotADirectory | ErrorKind::AlreadyExists => {
            command_phrases::output_folder_blocked(unit, folder)
        }
        ErrorKind::PermissionDenied | ErrorKind::ReadOnlyFilesystem => {
            command_phrases::output_folder_unwritable(
                unit,
                folder,
                error.kind() == ErrorKind::ReadOnlyFilesystem,
            )
        }
        _ => return error.into(),
    };
    FatalError::new(sentence).into()
}

/// Creates the parent folder of a user service's output without opening the file.
pub(super) fn create_output_folder(unit: &Unit<'_>, output: &Path) -> Result<(), Error> {
    let folder = folder_of(output);
    fs::create_dir_all(folder).map_err(|error| folder_failure(unit, folder, error))
}

/// Where a path leads through its links, or the path itself when nothing is there.
fn real_of(path: &Path) -> PathBuf {
    fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf())
}

/// The first folder on the way to the output's own folder that an account other than root can
/// change. The platform's log folder passes above that folder, because the system owns its mode.
pub(super) fn changeable_folder<'a>(
    folder: &Path,
    walked: &'a [Reached],
    places: &SystemPlaces,
) -> Option<&'a Path> {
    let logs = real_of(&places.logs);
    let is_log_folder = real_of(folder) == logs;
    walked
        .iter()
        .find(|reached| {
            reached.metadata.is_dir()
                && is_changeable(reached, places)
                && (is_log_folder || reached.path != logs)
        })
        .map(|reached| reached.path.as_path())
}

/// Judges where a system service's output goes, changing nothing: its folders, then what is at its
/// path, which is a regular file the account owns or nothing.
pub(super) fn check_output(
    unit: &Unit<'_>,
    output: &Path,
    account: &Account,
    places: &SystemPlaces,
) -> Result<(), Error> {
    let folder = folder_of(output);
    let walked = walk(folder).map_err(InstallationError::from)?;
    if let Some(changeable) = changeable_folder(folder, &walked, places) {
        let sentence = messages::output_folder_changeable(unit.name, changeable);
        return Err(FatalError::new(sentence).into());
    }
    if !walked.last().is_some_and(|last| last.metadata.is_dir()) {
        return Err(FatalError::new(command_phrases::output_folder_blocked(unit, folder)).into());
    }
    let held = lstat_if_present(output, output).map_err(InstallationError::from)?;
    if held.is_some_and(|held| !held.is_file() || held.uid() != account.uid) {
        let sentence = messages::output_not_owned(&account.facts.name, output);
        return Err(FatalError::new(sentence).into());
    }
    Ok(())
}

/// Gives the open file to the account, through its descriptor.
fn give_to(account: &Account, file: &File) -> io::Result<()> {
    fchown(file, Some(account.uid), Some(account.gid))?;
    file.set_permissions(Permissions::from_mode(FILE_MODE))
}

/// Creates the file for the account, exclusively, so it is never opened through a link. A failure
/// removes the file this run created.
fn create_file(output: &Path, account: &Account) -> io::Result<()> {
    let file = create_exclusively(output, FILE_MODE, false)?;
    give_to(account, &file).inspect_err(|_| {
        // The first failure is the one to report.
        let _ = fs::remove_file(output);
    })
}

/// Creates a system service's output file for the account when it is missing, and each missing
/// folder above it.
pub(super) fn create_output(
    unit: &Unit<'_>,
    output: &Path,
    account: &Account,
    log: &Log,
) -> Result<(), Error> {
    for folder in missing_parents(output).map_err(InstallationError::from)? {
        create_directory(&folder, Some(FOLDER_MODE))
            .map_err(|error| folder_failure(unit, folder_of(output), error))?;
    }
    if lstat(output).map_err(InstallationError::from)?.is_some() {
        return Ok(());
    }
    create_file(output, account)
        .map_err(|error| InstallationError::from(write_failure(output, error)))?;
    file_written(log, output);
    Ok(())
}
