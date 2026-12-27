//! The log files of a system service: which ones its unit's variables give it, the folders
//! `install` prepares for the account, and the notes about a log the account cannot keep as the
//! author set it.

use std::cmp::Reverse;
use std::collections::HashSet;
use std::fs::{self, OpenOptions, Permissions};
use std::io;
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::{MetadataExt, OpenOptionsExt, PermissionsExt, fchown, lchown};
use std::path::{Path, PathBuf};

use loomcli_core::{DirectoryFacts, Env, Error, Phrase};

use super::account::{Access, Account, can_use};
use super::backend::{Backend, Unit};
use super::messages;
use super::output_file::{FOLDER_MODE, changeable_folder, folder_of};
use super::path_walk::walk;
use super::places::{ROOT, SystemPlaces};
use crate::installation::{create_directory, lstat, missing_parents, real_path};
use crate::logging::extension::{LogProtection, LoggingFilesFacts};
use crate::logging::{resolve_files, system_directory};

/// One log file the service writes.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct SystemLog {
    pub(super) path: PathBuf,
    pub(super) protection: LogProtection,
}

/// The files the service writes under the variables its unit sets, or none when they name no system
/// service.
pub(super) fn system_logs(
    facts: Option<&LoggingFilesFacts>,
    name: &str,
    environment: &Env,
    platform: &str,
    places: &SystemPlaces,
) -> Option<Vec<SystemLog>> {
    let host = DirectoryFacts::new(environment.clone(), "", platform);
    let (resolved, is_system) = resolve_files(facts?, name, &host, Some(&places.logs));
    // The account's home is absolute, so every path of its service resolves.
    is_system.then(|| {
        resolved
            .files
            .into_iter()
            .filter_map(|file| {
                Some(SystemLog {
                    path: file.path.ok()?,
                    protection: file.protection,
                })
            })
            .collect()
    })
}

/// What `install` prepares the folders with.
pub(super) struct Preparing<'a> {
    pub(super) unit: &'a Unit<'a>,
    pub(super) backend: Backend,
    pub(super) places: &'a SystemPlaces,
    pub(super) account: &'a Account,
    pub(super) logs: &'a [SystemLog],
    /// The file the service's console output goes to, whose folder stays root's.
    pub(super) output: Option<&'a Path>,
}

/// One folder to prepare, and the files whose protection decides its group and its mode.
struct LogFolder<'a> {
    path: PathBuf,
    files: Vec<&'a SystemLog>,
}

/// The account writes in the folder, and every account can pass through it.
const PASS_MODE: u32 = 0o711;
const READ_BITS: u32 = 0o044;
const GROUP_BITS: u32 = 0o070;
const SET_GROUP_ID: u32 = 0o2000;

/// Whether `path` is `folder` or below it, read from the text of both. Nothing but `/` itself is
/// below `/`, the home of many a system account.
fn is_below(path: &Path, folder: &Path) -> bool {
    path.as_os_str()
        .as_bytes()
        .strip_prefix(folder.as_os_str().as_bytes())
        .is_some_and(|rest| rest.is_empty() || rest.starts_with(b"/"))
}

/// Where a path leads through its links, a missing part as written, or the path when none can be read.
fn real_of(path: &Path) -> PathBuf {
    real_path(path).unwrap_or_else(|_| path.to_path_buf())
}

/// Whether `path` is `folder` or below it, as both are written or where their links lead.
fn leads_below(path: &Path, folder: &Path) -> bool {
    is_below(path, folder) || is_below(&real_of(path), &real_of(folder))
}

/// Whether a folder is the account's home or below it, by its text or where its links lead.
fn is_in_home(path: &Path, home: &Path) -> io::Result<bool> {
    let root = Path::new("/");
    // The components leave out a trailing slash. Many a system account's home is `/`, which is no
    // home of its own.
    let written: PathBuf = home.components().collect();
    if written == root {
        return Ok(false);
    }
    if is_below(path, &written) {
        return Ok(true);
    }
    if !written.exists() {
        return Ok(false);
    }
    let real = fs::canonicalize(&written)?;
    let reached = walk(path)?;
    Ok(real != root
        && reached
            .last()
            .is_some_and(|last| is_below(&last.path, &real)))
}

/// The folders the files go in, each once, in declaration order. The account creates what is below
/// Loom's own folder, which takes its group from there, so a file there counts for Loom's own.
fn folders_of<'a>(logs: &'a [SystemLog], own: &Path) -> Vec<LogFolder<'a>> {
    let mut folders: Vec<LogFolder<'a>> = Vec::new();
    for file in logs {
        let folder = folder_of(&file.path);
        let prepared = if is_below(folder, own) { own } else { folder };
        match folders.iter_mut().find(|known| known.path == prepared) {
            Some(known) => known.files.push(file),
            None => folders.push(LogFolder {
                path: prepared.to_path_buf(),
                files: vec![file],
            }),
        }
    }
    folders
}

/// Gives a folder to the account, with the group and the bits its files need.
fn give_folder(folder: &LogFolder<'_>, account: &Account) -> io::Result<()> {
    let group = folder.files.iter().find_map(|file| file.protection.group);
    let reads = folder.files.iter().fold(0, |bits, file| {
        bits | (file.protection.mode.unwrap_or(0) & READ_BITS)
    });
    lchown(
        &folder.path,
        Some(account.uid),
        Some(group.unwrap_or(account.gid)),
    )?;
    // The change of owner clears the set-group-ID bit, so the mode comes after it.
    let shared = if group.is_some() { SET_GROUP_ID } else { 0 };
    fs::set_permissions(
        &folder.path,
        Permissions::from_mode(PASS_MODE | reads | shared),
    )
}

/// Creates the folder and each missing one above it. A failure leaves no folder only root can use.
fn create_folder(folder: &LogFolder<'_>, account: &Account) -> io::Result<()> {
    for missing in missing_parents(&folder.path)? {
        create_directory(&missing, Some(FOLDER_MODE))?;
    }
    create_directory(&folder.path, Some(FOLDER_MODE))?;
    give_folder(folder, account).inspect_err(|_| {
        // The first failure is the one that counts.
        let _ = fs::remove_dir(&folder.path);
    })
}

/// Gives a folder to the account, first creating it, and each one above it, when it is missing.
fn prepare_folder(folder: &LogFolder<'_>, account: &Account) -> io::Result<()> {
    if lstat(&folder.path)?.is_none() {
        create_folder(folder, account)
    } else {
        give_folder(folder, account)
    }
}

/// Whether only root can change the way to a folder: every folder above one that exists, and every
/// one there is for a missing one, with the platform's log folder passing as it does for an output.
fn is_roots_way(path: &Path, places: &SystemPlaces) -> io::Result<bool> {
    let mut above = walk(path)?;
    if path.exists() {
        above.pop();
    }
    Ok(changeable_folder(path, &above, places).is_none())
}

/// The nearest folder at or above `path` that exists, or the thing that is there in place of one.
fn nearest(path: &Path) -> &Path {
    path.ancestors()
        .find(|ancestor| ancestor.exists())
        .unwrap_or(path)
}

/// The folders `install` may work in, and which of them it gives to the account.
struct Judged<'a> {
    folders: Vec<LogFolder<'a>>,
    /// The places in `folders` of Loom's own folder and of each one that is missing, the deepest
    /// first.
    given: Vec<usize>,
}

impl Preparing<'_> {
    /// Whether the service's output is in the folder or below it, which only root may change.
    fn holds_output(&self, folder: &Path) -> bool {
        self.account.uid != ROOT
            && self
                .output
                .is_some_and(|output| leads_below(folder_of(output), folder))
    }

    /// Another log whose folder is below this one, or none. The account could put a link in place of
    /// a folder below one it has, and a run as root would create its log where the link leads.
    fn log_below(&self, folder: &Path) -> Option<&Path> {
        if self.account.uid == ROOT {
            return None;
        }
        self.logs
            .iter()
            .map(|file| file.path.as_path())
            .filter(|path| real_of(folder_of(path)) != real_of(folder))
            .find(|path| leads_below(folder_of(path), folder))
    }

    /// Judges every folder as it is before `install` changes any. A folder that cannot be read is
    /// one `install` leaves alone.
    fn judge_folders(&self, own: &Path) -> Judged<'_> {
        let home = &self.account.facts.home;
        let mut folders = folders_of(self.logs, own);
        folders.retain(|LogFolder { path, .. }| {
            !self.holds_output(path)
                && (path == own
                    || self.log_below(path).is_none() && is_in_home(path, home).is_ok_and(|is| !is))
                && is_roots_way(path, self.places).unwrap_or(false)
        });
        let mut given: Vec<usize> = (0..folders.len())
            .filter(|&index| {
                let path = &folders[index].path;
                match lstat(path) {
                    Ok(None) => true,
                    Ok(Some(held)) => path == own && held.is_dir(),
                    Err(_) => false,
                }
            })
            .collect();
        given.sort_by_key(|&index| Reverse(folders[index].path.components().count()));
        Judged { folders, given }
    }

    /// The group a new file of the service gets in its folder, which the folder or the account
    /// gives it.
    fn group_in(&self, file: &SystemLog) -> io::Result<u32> {
        let folder = fs::metadata(folder_of(&file.path))?;
        Ok(if self.account.uid == ROOT {
            file.protection.group.unwrap_or(folder.gid())
        } else if self.backend == Backend::Launchd || folder.mode() & SET_GROUP_ID != 0 {
            folder.gid()
        } else {
            self.account.gid
        })
    }

    /// Creates one log file with the owner, the group, and the bits the service would give it
    /// there, and never one through a link.
    fn create_file(&self, file: &SystemLog) -> io::Result<()> {
        let group = self.group_in(file)?;
        let LogProtection {
            group: named, mode, ..
        } = file.protection;
        let mode = mode.unwrap_or(0);
        let misses = named.is_some_and(|named| named != group);
        let created = OpenOptions::new()
            .write(true)
            .create_new(true)
            .custom_flags(nix::libc::O_NOFOLLOW)
            .mode(0o0)
            .open(&file.path)?;
        let bits = if misses { mode & !GROUP_BITS } else { mode };
        fchown(&created, Some(self.account.uid), Some(group))
            .and_then(|()| created.set_permissions(Permissions::from_mode(bits)))
            .inspect_err(|_| {
                // A file the account cannot use would keep the service from creating its own.
                let _ = fs::remove_file(&file.path);
            })
    }

    /// Whether the account can append to the file, or create it.
    async fn can_write(&self, file: &SystemLog) -> Result<bool, Error> {
        let present = file.path.exists();
        let asked = if present {
            file.path.as_path()
        } else {
            nearest(folder_of(&file.path))
        };
        // The unit's text and the author's settings give each path, so all of it is UTF-8.
        let Some(text) = asked.to_str() else {
            return Ok(false);
        };
        if fs::metadata(asked).map_or(true, |held| held.is_dir() == present) {
            return Ok(false);
        }
        let account = &self.account.facts.name;
        let can = |access| can_use(&self.unit.manager, self.backend, account, access, text);
        // Creating a file in a folder takes the right to open the folder too.
        Ok(can(Access::Write).await? && (present || can(Access::Execute).await?))
    }

    /// The group the author named, when the folder of `file` gives a new file another one.
    fn missed_group(&self, file: &SystemLog) -> Option<u32> {
        let LogProtection { group, mode, .. } = file.protection;
        let is_missed = mode.unwrap_or(0) & GROUP_BITS != 0
            && self.group_in(file).is_ok_and(|given| Some(given) != group);
        group.filter(|_| is_missed)
    }

    /// The note about one file, or none for one the account keeps as the author set it.
    async fn note_of(&self, file: &SystemLog, is_prepared: bool) -> Result<Option<Phrase>, Error> {
        let label = self.unit.label;
        let folder = folder_of(&file.path);
        // `install` makes a missing folder of the output after this, so the folders above it say
        // nothing.
        let beside = self.output.filter(|_| self.holds_output(folder));
        let is_writable = !(beside.is_some() && !folder.exists()) && self.can_write(file).await?;
        if !is_writable {
            return Ok(Some(match (beside, self.log_below(folder)) {
                (Some(output), _) => messages::log_beside_output(label, &file.path, folder, output),
                (None, Some(below)) => messages::log_above_log(label, &file.path, folder, below),
                (None, None) => {
                    messages::log_unwritable(&self.account.facts.name, label, &file.path, folder)
                }
            }));
        }
        if is_prepared {
            return Ok(None);
        }
        let inherits = self.backend == Backend::Launchd;
        Ok(self
            .missed_group(file)
            .map(|group| messages::log_group(group, &file.path, folder, inherits)))
    }

    /// Whether `install` creates the file: a missing one, in a folder that is there and that the
    /// account can write in.
    async fn is_creatable(&self, file: &SystemLog) -> Result<bool, Error> {
        Ok(folder_of(&file.path).exists()
            && matches!(lstat(&file.path), Ok(None))
            && self.can_write(file).await?)
    }

    /// Prepares the folders and the files of the system service's log, and answers the notes about
    /// them, in declaration order. A log never stops an install: a note says what is wrong with it.
    pub(super) async fn prepare(&self) -> Result<Vec<Phrase>, Error> {
        let own = system_directory(
            self.unit.name,
            &self.account.facts.name,
            &self.unit.manager.host.platform,
            Some(&self.places.logs),
        );
        let Judged { folders, given } = self.judge_folders(&own);
        let mut prepared: HashSet<&Path> = HashSet::new();
        for folder in given.into_iter().map(|index| &folders[index]) {
            if prepare_folder(folder, self.account).is_ok() {
                prepared.insert(&folder.path);
            }
        }
        // Outside Loom's own folder, a run as root logs to the file as well, and would create it
        // for other accounts to read.
        for folder in folders.iter().filter(|folder| folder.path != own) {
            for file in &folder.files {
                if self.is_creatable(file).await? {
                    // The note about the file says what a failure leaves.
                    let _ = self.create_file(file);
                }
            }
        }
        let mut notes = Vec::new();
        for file in self.logs {
            let is_prepared = prepared.contains(folder_of(&file.path));
            notes.extend(self.note_of(file, is_prepared).await?);
        }
        Ok(notes)
    }
}
