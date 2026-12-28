//! The removal of recorded skill folders at one target, through the module's uninstall. The child
//! names the folders it removes, so a folder another run recorded since the child read the record
//! stays. Once the target records none, the created directories and the plugin's file go too.

use std::path::Path;

use loomcli_core::{Error, FatalError};

use super::global::{ChildRun, record_name};
use super::messages;
use super::target_plan::Wanted;
use crate::installation::{PluginRecord, UninstallOutcome, UninstallRequest};

/// The uninstall that names the folders the child removes.
fn removal_of(entry: &Wanted) -> UninstallRequest {
    UninstallRequest::new().remove(entry.removing.iter().cloned())
}

/// The module's reads and checks of a removal, before the child changes any target.
pub(super) fn check_removal(record: &Path, entry: &Wanted) -> Result<(), Error> {
    PluginRecord::new(record, record_name(entry.recorded.place.target))
        .check_uninstall(&removal_of(entry))?;
    Ok(())
}

/// Removes the target's folders the child acts on through the module, and states each.
pub(super) async fn remove_folders(
    run: &ChildRun<'_>,
    record: &Path,
    entry: &Wanted,
) -> Result<(), Error> {
    let file =
        PluginRecord::new(record, record_name(entry.recorded.place.target)).with_log(run.log);
    let done = match file.uninstall(&removal_of(entry), run.signal)? {
        UninstallOutcome::Uninstalled(done) => done,
        UninstallOutcome::Refused(refused) => {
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
