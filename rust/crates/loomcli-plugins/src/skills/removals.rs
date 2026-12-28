//! The removal of recorded skill folders at one target. A child that leaves the target other skills
//! keeps them through an install that lists none, and one that leaves it none uninstalls it, which
//! takes the created directories and the plugin's file with it.

use std::path::{Path, PathBuf};

use loomcli_core::{Error, FatalError};

use super::global::{ChildRun, record_name};
use super::messages;
use super::target_plan::Wanted;
use crate::installation::{
    InstallOutcome, InstallRequest, PluginRecord, Refusal, UninstallOutcome, UninstallRequest,
};

/// What the module did with the folders a child removes.
struct Removed {
    removed: Vec<PathBuf>,
    kept: Vec<PathBuf>,
}

/// The install that lists no folder and keeps the ones the child does not remove.
fn keeping(entry: &Wanted) -> InstallRequest {
    InstallRequest::new().keep(entry.keep.iter().cloned())
}

/// The module's reads and checks of a removal, before the child changes any target.
pub(super) fn check_removal(record: &Path, entry: &Wanted) -> Result<(), Error> {
    let file = PluginRecord::new(record, record_name(entry.recorded.place.target));
    if entry.leaves_none() {
        file.check_uninstall(&UninstallRequest::new())?;
    } else {
        file.check_install(&keeping(entry))?;
    }
    Ok(())
}

/// Removes the folders through the module, or answers the refusal of its record.
fn remove(
    run: &ChildRun<'_>,
    record: &Path,
    entry: &Wanted,
) -> Result<Result<Removed, Vec<Refusal>>, Error> {
    let file =
        PluginRecord::new(record, record_name(entry.recorded.place.target)).with_log(run.log);
    if entry.leaves_none() {
        return Ok(
            match file.uninstall(&UninstallRequest::new(), run.signal)? {
                UninstallOutcome::Refused(refused) => Err(refused),
                UninstallOutcome::Uninstalled(done) => Ok(Removed {
                    removed: done.removed,
                    kept: done.kept,
                }),
            },
        );
    }
    Ok(match file.install(&keeping(entry), run.signal)? {
        InstallOutcome::Refused(refused) => Err(refused),
        InstallOutcome::Installed(done) => Ok(Removed {
            removed: done.removed,
            kept: done.kept,
        }),
    })
}

/// Removes the target's folders the child acts on through the module, and states each.
pub(super) async fn remove_folders(
    run: &ChildRun<'_>,
    record: &Path,
    entry: &Wanted,
) -> Result<(), Error> {
    let done = match remove(run, record, entry)? {
        Ok(done) => done,
        Err(refused) => {
            let path = refused.first().map_or(record, |refusal| &refusal.path);
            return Err(FatalError::new(messages::record(run.name, path, "uninstall")).into());
        }
    };
    for path in &entry.removing {
        if done.kept.contains(path) {
            run.out
                .warn(&messages::modified_kept(run.name, path))
                .await?;
        } else if done.removed.contains(path) {
            run.out.info(&messages::removed(path)).await?;
        } else {
            run.out.info(&messages::gone(path)).await?;
        }
    }
    Ok(())
}
