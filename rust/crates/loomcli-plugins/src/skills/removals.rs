//! The removal of recorded skill folders at one target, through the module's uninstall. The child
//! names the folders it removes, so a folder another run recorded since the child read the record
//! stays. Once the target records none, the created directories and the plugin's file go too.

use std::path::Path;

use loomcli_core::{Error, FatalError};

use super::choice::skill_of;
use super::global::{ChildRun, record_name};
use super::messages;
use super::target_plan::{Releasing, Said, Wanted};
use super::wording::uninstall_step;
use crate::installation::{PluginRecord, UninstallOutcome, UninstallRequest};

/// The uninstall that names the folders the child removes and those it releases.
fn removal_of(entry: &Wanted) -> UninstallRequest {
    UninstallRequest::new()
        .remove(entry.removed_paths())
        .release_folders(entry.released_paths())
}

/// States each folder a child released, after the module dropped it from the target's record.
pub(super) async fn state_released(run: &ChildRun<'_>, entry: &Wanted) -> Result<(), Error> {
    for Releasing { path, said } in &entry.releasing {
        let step = |target| {
            uninstall_step(
                run.name,
                &skill_of(path),
                target,
                &run.options.uninstall_agent,
            )
        };
        match said {
            Said::Nothing => {}
            Said::Gone => run.out.info(&messages::gone(path)).await?,
            Said::Kept(target) => {
                let line = match step(*target) {
                    Some(command) => messages::shared_kept(path, target.as_str(), command),
                    None => messages::shared_without_agent(path, target.as_str()),
                };
                run.out.info(&line).await?;
            }
            Said::ModifiedKept(target) => {
                let target_name = target.as_str();
                let line = match step(*target) {
                    Some(command) => {
                        messages::shared_modified_kept(run.name, path, target_name, command)
                    }
                    None => messages::shared_modified_without_agent(run.name, path, target_name),
                };
                run.out.warn(&line).await?;
            }
            Said::Modified => {
                run.out
                    .warn(&messages::modified_kept(run.name, path))
                    .await?;
            }
        }
    }
    Ok(())
}

/// The module's reads and checks of a removal, before the child changes any target.
pub(super) fn check_removal(record: &Path, entry: &Wanted) -> Result<(), Error> {
    PluginRecord::new(record, record_name(entry.recorded.place.target))
        .check_uninstall(&removal_of(entry))?;
    Ok(())
}

/// Removes and releases the target's folders the child acts on through the module, and states each.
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
    for removing in &entry.removing {
        let (path, shown) = (&removing.folder.path, removing.shown());
        if done.kept.contains(path) {
            run.out
                .warn(&messages::modified_kept(run.name, shown))
                .await?;
        } else if done.removed.contains(path) {
            run.out.info(&messages::removed(shown)).await?;
        } else {
            run.out.info(&messages::gone(shown)).await?;
        }
    }
    state_released(run, entry).await
}
