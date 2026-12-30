//! The installation lock: two commands that change what one plugin installed for an application
//! take turns, so neither plans from a record the other is about to replace. It is the operating
//! system's lock on a file beside the plugin's files, which ends with its holder, so a killed
//! command holds no one back.

use std::fs::{self, File, OpenOptions, TryLockError};
use std::io::{self, ErrorKind};
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::time::Duration;

use loomcli_core::{Error, FatalError, Host, Out, RunSignal};

use super::{disk, messages};

/// How long a command waits between two tries, before it says so, and before it gives up.
const INTERVAL: Duration = Duration::from_millis(50);
const SAYS_SO: Duration = Duration::from_secs(1);
const LIMIT: Duration = Duration::from_secs(10);

/// A command's turn, which ends when it drops: no other command changes the plugin's installed
/// files until then. It holds no lock where none can be made.
#[must_use = "the turn ends when it drops"]
pub(crate) struct Turn {
    held: Option<(File, PathBuf)>,
}

impl Drop for Turn {
    fn drop(&mut self) {
        // The file goes while its lock is held, so no other command's file is ever removed. One
        // that stays holds no one back.
        if let Some((file, path)) = &self.held
            && is_at(file, path).unwrap_or(false)
        {
            let _ = fs::remove_file(path);
        }
    }
}

/// Whether the open file is still the one at the path.
fn is_at(file: &File, path: &Path) -> io::Result<bool> {
    let held = file.metadata()?;
    match fs::symlink_metadata(path) {
        Ok(there) => Ok((there.dev(), there.ino()) == (held.dev(), held.ino())),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error),
    }
}

/// One try at the lock: the locked file, or `None` while another command holds it. A folder or a
/// file someone removed since is made again at the next try. An error is a lock that cannot be made.
fn try_lock(path: &Path) -> io::Result<Option<File>> {
    fs::create_dir_all(disk::parent_of(path))?;
    let opened = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(path);
    let file = match opened {
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(None),
        opened => opened?,
    };
    match file.try_lock() {
        Ok(()) => Ok(is_at(&file, path)?.then_some(file)),
        Err(TryLockError::WouldBlock) => Ok(None),
        Err(TryLockError::Error(error)) => Err(error),
    }
}

/// Waits for `plugin`'s lock in the record's directory, which one command at a time holds: take it
/// before the first read of a plugin's file and keep it until the last write. A command that waits
/// a second says so once through `out.info`, and one that waits ten fails.
///
/// A lock that cannot be made is not waited for: the folder that refuses it refuses the plugin's
/// file too, and a file system without locks leaves the command unprotected.
///
/// # Errors
///
/// The refusal of a command that waited too long, or the cancellation echo of a cancelled run.
pub(crate) async fn take_turn<R>(
    host: &Host,
    signal: &RunSignal,
    out: &Out<R>,
    record: &Path,
    plugin: &str,
) -> Result<Turn, Error> {
    let path = record.join(format!("{plugin}.lock"));
    let mut waited = Duration::ZERO;
    loop {
        match try_lock(&path) {
            Ok(Some(file)) => {
                return Ok(Turn {
                    held: Some((file, path)),
                });
            }
            Err(_) => return Ok(Turn { held: None }),
            Ok(None) => {}
        }
        if waited == LIMIT {
            return Err(FatalError::new(messages::CHANGED_BY_ANOTHER).into());
        }
        if waited == SAYS_SO {
            out.info(&messages::WAITING_FOR_ANOTHER).await?;
        }
        host.wait(INTERVAL, Some(signal)).await?;
        waited += INTERVAL;
    }
}
