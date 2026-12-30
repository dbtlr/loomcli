//! The installed-files module's operations on one plugin's file: install, uninstall, the reads a
//! plugin makes before it acts, and the registration writes the MCP plugin makes around an
//! agent's own call.

use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::{fmt, io};

use loomcli_core::Log;

use crate::change_events::{file_removed, file_written, record_leftovers};

use super::disk::{self, Observed, ReplaceOptions, exists, observe};
#[cfg(any(
    feature = "agent-hooks",
    feature = "service",
    feature = "completion",
    feature = "skills",
    feature = "manpage"
))]
use super::entries::written_entry_files;
use super::entries::{
    EntryAction, EntryOutcome, InstalledEntry, apply_entries, held_entry, plan_entries,
    remove_entry_leftovers,
};
use super::folders::{
    FolderFile, changed_references, folder_digests, recovered_folder, remove_folder_leftovers,
    remove_whole, write_folder,
};
use super::lines::{
    InstalledLine, LineAction, LineListing, StartupLinesOutcome, held_line, outcome_of, plan_lines,
    recovered_line, unlisted_actions,
};
#[cfg(any(
    feature = "agent-hooks",
    feature = "service",
    feature = "completion",
    feature = "skills",
    feature = "manpage"
))]
use super::preflight;
#[cfg(feature = "completion")]
use super::reach::changed_meanwhile;
use super::reach::write_failure;
#[cfg(any(
    feature = "agent-hooks",
    feature = "service",
    feature = "completion",
    feature = "skills"
))]
use super::record::serialize;
use super::record::{
    Committed, CommittedFile, FolderPrior, JsonEntry, Pending, PendingFile, PendingFolder,
    PendingLine, PendingRegistration, PluginFile, PluginFileRead, RecordModes, RecordProblem,
    RecordWrite, RecordedFolder, RecordedRegistration, StartupLine, plugin_file_path,
    read_plugin_file, write_plugin_file,
};
use super::startup::NotFile;
use super::{Cancellation, InstallationError, read_signal};

/// One file an install writes: its absolute, normalized path, the content it will hold, and the
/// permission bits it is written with whatever the umask, when the plugin names any.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct InstalledFile {
    /// The file's absolute path.
    pub path: PathBuf,
    /// The bytes it will hold.
    pub content: Vec<u8>,
    /// The permission bits, or `None` to follow the umask.
    pub mode: Option<u32>,
}

impl InstalledFile {
    /// The file at `path` holding `content`, with no mode named.
    pub fn new(path: impl Into<PathBuf>, content: impl Into<Vec<u8>>) -> Self {
        Self {
            path: path.into(),
            content: content.into(),
            mode: None,
        }
    }

    /// Names the permission bits the file takes whatever the umask.
    #[must_use]
    pub fn mode(self, mode: u32) -> Self {
        Self {
            mode: Some(mode),
            ..self
        }
    }
}

/// One folder an install writes: its absolute, normalized path and the files it holds, which the
/// install writes whole in place of whatever the folder held.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct InstalledFolder {
    /// The folder's absolute path.
    pub path: PathBuf,
    /// The files it holds.
    pub files: Vec<FolderFile>,
}

impl InstalledFolder {
    /// The folder at `path` holding `files`.
    pub fn new(path: impl Into<PathBuf>, files: impl IntoIterator<Item = FolderFile>) -> Self {
        Self {
            path: path.into(),
            files: files.into_iter().collect(),
        }
    }
}

/// Why a path refuses an install or uninstall.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RefusalReason {
    /// A file or folder the plugin's file does not record: `unrecorded`.
    Unrecorded,
    /// A recorded file whose digest changed since: `changed`.
    Changed,
    /// A symbolic link, or a startup file that is a link to nothing: `link`.
    Link,
    /// A directory: `directory`.
    Directory,
    /// Another kind of file, such as a FIFO or a device: `special`.
    Special,
    /// The plugin's own file is not the file's shape: `damaged`.
    Damaged,
    /// The plugin's own file holds a `format` the module does not know: `unknown-format`.
    UnknownFormat,
}

impl RefusalReason {
    /// The reason as the reference spells it, such as `unknown-format`.
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            RefusalReason::Unrecorded => "unrecorded",
            RefusalReason::Changed => "changed",
            RefusalReason::Link => "link",
            RefusalReason::Directory => "directory",
            RefusalReason::Special => "special",
            RefusalReason::Damaged => "damaged",
            RefusalReason::UnknownFormat => "unknown-format",
        }
    }
}

impl fmt::Display for RefusalReason {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(self.as_str())
    }
}

impl From<RecordProblem> for RefusalReason {
    fn from(problem: RecordProblem) -> Self {
        match problem {
            RecordProblem::Damaged => RefusalReason::Damaged,
            RecordProblem::UnknownFormat => RefusalReason::UnknownFormat,
        }
    }
}

impl From<NotFile> for RefusalReason {
    fn from(reason: NotFile) -> Self {
        match reason {
            NotFile::Link => RefusalReason::Link,
            NotFile::Directory => RefusalReason::Directory,
            NotFile::Special => RefusalReason::Special,
        }
    }
}

/// A path that refuses an install or uninstall, and why.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Refusal {
    /// The refused path: a target, a startup file, or the plugin's own file.
    pub path: PathBuf,
    /// Why it refuses.
    pub reason: RefusalReason,
    /// The relative path of a changed command reference inside a refused folder.
    pub file: Option<String>,
}

impl Refusal {
    fn new(path: impl Into<PathBuf>, reason: RefusalReason) -> Self {
        Self {
            path: path.into(),
            reason,
            file: None,
        }
    }
}

/// What an install did, for the plugin's Command to state.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Installed {
    /// The files and the folders written, files first, in the order listed.
    pub written: Vec<PathBuf>,
    /// Recorded files the install no longer lists, removed because no one changed them, then
    /// recorded folders it names to remove.
    pub removed: Vec<PathBuf>,
    /// Recorded files and folders the install would remove and leaves in place because someone edited
    /// them.
    pub kept: Vec<PathBuf>,
    /// Unrecorded or modified folder paths the force mode took over. `None` when it took none.
    pub replaced: Option<Vec<PathBuf>>,
    /// What happened to each startup line listed, recorded, or released; `None` when there was
    /// none.
    pub lines: Option<StartupLinesOutcome>,
    /// What happened to each JSON entry: the listed ones in the order listed, then the recorded
    /// ones the install no longer lists, in the record's order.
    pub entries: Vec<EntryOutcome>,
}

/// What an install answers: the refused paths, with nothing written, or what was done.
// An outcome is built once per install and matched at once; boxing it buys nothing.
#[allow(clippy::large_enum_variant)]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum InstallOutcome {
    /// Every path that refuses the install. Nothing was written.
    Refused(Vec<Refusal>),
    /// What the install did.
    Installed(Installed),
}

/// What happened to each recorded startup line in an uninstall: removed, no longer held, or
/// released.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct UninstalledLines {
    /// Recorded lines removed.
    pub removed: Vec<StartupLine>,
    /// Recorded lines the file no longer holds.
    pub no_longer_held: Vec<StartupLine>,
    /// Recorded lines the plugin released.
    pub released: Vec<StartupLine>,
}

/// What an uninstall did, for the plugin's Command to state.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Uninstalled {
    /// Recorded files removed because no one changed them, then recorded folders that were there.
    pub removed: Vec<PathBuf>,
    /// Recorded files or folders kept because someone edited them.
    pub kept: Vec<PathBuf>,
    /// What happened to each recorded startup line; `None` when the plugin's file records none.
    pub lines: Option<UninstalledLines>,
    /// What happened to each recorded JSON entry, in the record's order.
    pub entries: Vec<EntryOutcome>,
}

/// What an uninstall answers: the refusal of the plugin's own file, with nothing changed, or what
/// was done.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum UninstallOutcome {
    /// The plugin's own file is damaged or of an unknown format. Nothing was changed.
    Refused(Vec<Refusal>),
    /// What the uninstall did.
    Uninstalled(Uninstalled),
}

/// What an install writes: files, folders, startup lines, JSON entries, or any of them, with the
/// startup files whose recorded lines and the recorded entries the plugin releases, the force mode,
/// the update mark, and the permission bits of the directories it creates. Each target path is
/// absolute and normalized, and each startup line one line of text, as the first-party plugins
/// build them.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
#[must_use]
pub struct InstallRequest {
    /// The files to write.
    pub files: Vec<InstalledFile>,
    /// The folders to write whole.
    pub folders: Vec<InstalledFolder>,
    /// The recorded folders the install removes. Every other recorded folder it does not list stays,
    /// on disk and in the record, one another run recorded since the plugin last read the file
    /// included.
    pub remove: Vec<PathBuf>,
    /// The recorded folders dropped from the plugin's file, reading and writing nothing in them.
    pub release_folders: Vec<PathBuf>,
    /// Recorded folders with the files another of the plugin's records lists there, which this one
    /// then records in place of its own. The install reads and writes nothing in them.
    pub record_again: Vec<RecordedFolder>,
    /// The startup lines to hold.
    pub lines: Vec<InstalledLine>,
    /// The startup files whose recorded lines are dropped without reading or writing the file.
    pub release: Vec<PathBuf>,
    /// The JSON entries to hold.
    pub entries: Vec<InstalledEntry>,
    /// The recorded JSON entries that are dropped without reading or writing their files.
    pub release_entries: Vec<JsonEntry>,
    /// Whether an unrecorded folder at a listed folder's path is replaced in place of refusing;
    /// the skills plugin alone sets it, for an operator's `--force`.
    pub force: bool,
    /// Whether the install is an update, which adds no recorded line its startup file no longer
    /// holds and drops it from the plugin's file.
    pub update: bool,
    /// The permission bits of each directory the install creates, whatever the umask, or `None`
    /// to follow the umask.
    pub directory_mode: Option<u32>,
}

impl InstallRequest {
    /// An install that writes nothing yet.
    pub fn new() -> Self {
        Self::default()
    }

    /// Lists the files to write.
    pub fn files(self, files: impl IntoIterator<Item = InstalledFile>) -> Self {
        Self {
            files: files.into_iter().collect(),
            ..self
        }
    }

    /// Lists the folders to write whole.
    pub fn folders(self, folders: impl IntoIterator<Item = InstalledFolder>) -> Self {
        Self {
            folders: folders.into_iter().collect(),
            ..self
        }
    }

    /// Names the recorded folders to remove.
    pub fn remove(self, remove: impl IntoIterator<Item = PathBuf>) -> Self {
        Self {
            remove: remove.into_iter().collect(),
            ..self
        }
    }

    /// Names the recorded folders the plugin releases.
    pub fn release_folders(self, release: impl IntoIterator<Item = PathBuf>) -> Self {
        Self {
            release_folders: release.into_iter().collect(),
            ..self
        }
    }

    /// Lists the recorded folders to record again, with the files another record lists there.
    pub fn record_again(self, folders: impl IntoIterator<Item = RecordedFolder>) -> Self {
        Self {
            record_again: folders.into_iter().collect(),
            ..self
        }
    }

    /// Lists the startup lines to hold.
    pub fn lines(self, lines: impl IntoIterator<Item = InstalledLine>) -> Self {
        Self {
            lines: lines.into_iter().collect(),
            ..self
        }
    }

    /// Lists the startup files whose recorded lines the plugin releases.
    pub fn release(self, release: impl IntoIterator<Item = impl Into<PathBuf>>) -> Self {
        Self {
            release: release.into_iter().map(Into::into).collect(),
            ..self
        }
    }

    /// Lists the JSON entries to hold.
    pub fn entries(self, entries: impl IntoIterator<Item = InstalledEntry>) -> Self {
        Self {
            entries: entries.into_iter().collect(),
            ..self
        }
    }

    /// Lists the recorded JSON entries the plugin releases.
    pub fn release_entries(self, release: impl IntoIterator<Item = JsonEntry>) -> Self {
        Self {
            release_entries: release.into_iter().collect(),
            ..self
        }
    }

    /// Sets the force mode, which only the skills plugin passes.
    pub fn force(self, force: bool) -> Self {
        Self { force, ..self }
    }

    /// Marks the install as an update.
    pub fn update(self, update: bool) -> Self {
        Self { update, ..self }
    }

    /// Names the permission bits of each directory the install creates.
    pub fn directory_mode(self, mode: u32) -> Self {
        Self {
            directory_mode: Some(mode),
            ..self
        }
    }
}

/// What an uninstall removes and leaves alone: the recorded folders it removes, and the startup files
/// whose recorded lines and the recorded JSON entries that the plugin releases, each dropped without
/// reading or writing its file.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
#[must_use]
pub struct UninstallRequest {
    /// The recorded folders the uninstall removes, or `None` to remove every one it does not release. With a list, an
    /// empty one included, every folder not on it stays, on disk and in the record, one another run
    /// recorded since the plugin last read the file included.
    pub remove: Option<Vec<PathBuf>>,
    /// The recorded folders dropped from the plugin's file, reading and writing nothing in them.
    pub release_folders: Vec<PathBuf>,
    /// The startup files whose recorded lines are dropped.
    pub release: Vec<PathBuf>,
    /// The recorded JSON entries that are dropped.
    pub release_entries: Vec<JsonEntry>,
}

impl UninstallRequest {
    /// An uninstall that removes every recorded folder and releases nothing.
    pub fn new() -> Self {
        Self::default()
    }

    /// Names the recorded folders to remove, and leaves every other one.
    pub fn remove(self, remove: impl IntoIterator<Item = PathBuf>) -> Self {
        Self {
            remove: Some(remove.into_iter().collect()),
            ..self
        }
    }

    /// Names the recorded folders the plugin releases.
    pub fn release_folders(self, release: impl IntoIterator<Item = PathBuf>) -> Self {
        Self {
            release_folders: release.into_iter().collect(),
            ..self
        }
    }

    /// Lists the startup files whose recorded lines the plugin releases.
    pub fn release(self, release: impl IntoIterator<Item = impl Into<PathBuf>>) -> Self {
        Self {
            release: release.into_iter().map(Into::into).collect(),
            ..self
        }
    }

    /// Lists the recorded JSON entries the plugin releases.
    pub fn release_entries(self, release: impl IntoIterator<Item = JsonEntry>) -> Self {
        Self {
            release_entries: release.into_iter().collect(),
            ..self
        }
    }
}

/// What a plugin's file records, read without writing: its files, folders, startup lines, and JSON
/// entries, or the refusal of its file.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum RecordedRead {
    /// The plugin's file is damaged or of an unknown format.
    Refused(Refusal),
    /// What it records; every list is empty for a missing file.
    Read {
        /// Each recorded file with its digest.
        files: Vec<CommittedFile>,
        /// Each recorded folder.
        folders: Vec<RecordedFolder>,
        /// Each recorded startup line.
        lines: Vec<StartupLine>,
        /// Each recorded JSON entry.
        entries: Vec<JsonEntry>,
    },
}

/// The folders a plugin's file lists of those a run asks about.
#[cfg(feature = "skills")]
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct ListedFolders {
    /// Each one recorded, a pending one as recovery would resolve it.
    pub(crate) folders: Vec<RecordedFolder>,
    /// The path of each one the file names, whatever recovery makes of it.
    pub(crate) named: Vec<PathBuf>,
}

/// What a plugin's file lists as registered, or the refusal of its file.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum RegistrationRead {
    /// The plugin's file is damaged or of an unknown format.
    Refused(Refusal),
    /// The registration it records, if any.
    Read(Option<RecordedRegistration>),
}

/// One plugin's file in an installation record: `<record>/<plugin>.json`. Each operation reads
/// and writes that file alone; the record directory is the one
/// [`record_directory`](super::record_directory) resolves, and the plugin's name is its own, or
/// its name and a target for a plugin with independent targets, such as `skills.claude`.
#[derive(Clone)]
pub struct PluginRecord {
    record: PathBuf,
    plugin: String,
    log: Option<Log>,
    modes: Option<RecordModes>,
}

/// What an install will do, written as the pending plugin's file before it touches any target.
struct InstallPlan {
    pending: Pending,
    created: Vec<PathBuf>,
    /// The listed files already there with the digest the install would write, which it leaves.
    unchanged: BTreeSet<PathBuf>,
    removals: Vec<CommittedFile>,
    folder_removals: Vec<RecordedFolder>,
    replaced: Vec<PathBuf>,
    lines: Vec<LineAction>,
    entries: Vec<EntryAction>,
    committed: Committed,
}

impl InstallPlan {
    /// Whether the plugin's file still records a folder once the plan is carried out.
    fn leaves_folders(&self) -> bool {
        !self.committed.folders.is_empty()
    }
}

/// The entries in order, each once.
fn unique<T: Ord + Clone>(entries: impl IntoIterator<Item = T>) -> Vec<T> {
    let mut seen = BTreeSet::new();
    entries
        .into_iter()
        .filter(|entry| seen.insert(entry.clone()))
        .collect()
}

/// The refusal a target is, or none for an absent target or a recorded file with its digest
/// unchanged.
fn refusal_of(path: &Path, seen: &Observed, digests: &HashMap<&Path, &str>) -> Option<Refusal> {
    match seen {
        Observed::Absent => None,
        Observed::File { digest, .. } => match digests.get(path) {
            None => Some(Refusal::new(path, RefusalReason::Unrecorded)),
            Some(recorded) if *recorded == digest => None,
            Some(_) => Some(Refusal::new(path, RefusalReason::Changed)),
        },
        Observed::Link => Some(Refusal::new(path, RefusalReason::Link)),
        Observed::Directory => Some(Refusal::new(path, RefusalReason::Directory)),
        Observed::Special => Some(Refusal::new(path, RefusalReason::Special)),
    }
}

/// The recorded files by path, with their digests.
fn digests_of(files: &[CommittedFile]) -> HashMap<&Path, &str> {
    files
        .iter()
        .map(|file| (file.path.as_path(), file.digest.as_str()))
        .collect()
}

/// A pending file resolved by what is on disk: kept with the digest it holds when that is the
/// intended or the prior one, and dropped when it is gone or holds any other.
fn recovered_file(entry: &PendingFile) -> Result<Option<CommittedFile>, InstallationError> {
    Ok(match observe(&entry.path)? {
        Observed::File { digest, .. }
            if Some(&digest) == entry.intended.as_ref()
                || Some(&digest) == entry.prior.as_ref() =>
        {
            Some(CommittedFile {
                path: entry.path.clone(),
                digest,
            })
        }
        _ => None,
    })
}

/// A pending registration resolved without reading the agent: the command line it intended, or
/// the one it held before when it was being removed, and none when that is `None` too.
fn recovered_registration(entry: &PendingRegistration) -> Option<RecordedRegistration> {
    entry
        .intended
        .as_ref()
        .or(entry.prior.as_ref())
        .map(|command| RecordedRegistration {
            name: entry.name.clone(),
            command: command.clone(),
        })
}

/// The entries `resolve` keeps, in order.
fn kept<T, R>(
    entries: &[T],
    resolve: impl Fn(&T) -> Result<Option<R>, InstallationError>,
) -> Result<Vec<R>, InstallationError> {
    let mut out = Vec::new();
    for entry in entries {
        out.extend(resolve(entry)?);
    }
    Ok(out)
}

/// Resolves a pending plugin's file by what is on disk: a path holding the intended or the prior
/// digest stays recorded with it, and one that is gone or holds any other digest is dropped. A
/// listed directory that exists stays. A folder keeps the intended digests of a completed swap,
/// or the prior ownership when the swap stopped and something still holds its path. A pending
/// startup line keeps the intended text or the prior one, whichever its file holds, or no line, and
/// a pending JSON entry the prior or the intended value the same way. Leftover staging files, of
/// targets, of startup files, and of JSON files, and the staging and retired folders beside each
/// listed folder are removed, and the result is written as committed.
fn recover(
    path: &Path,
    pending: &Pending,
    write: RecordWrite<'_>,
) -> Result<Committed, InstallationError> {
    let log = write.log;
    for entry in &pending.files {
        disk::remove_staging_files(&entry.path, log)?;
    }
    for folder in &pending.folders {
        record_leftovers(log, remove_folder_leftovers(&folder.path)?);
    }
    for entry in &pending.entries {
        remove_entry_leftovers(entry, log)?;
    }
    let committed = recovered_of(pending, |entry| recovered_line(entry, log))?;
    write_plugin_file(path, &PluginFile::Committed(committed.clone()), write)?;
    Ok(committed)
}

fn recovered_of(
    pending: &Pending,
    read_line: impl Fn(&PendingLine) -> Result<Option<StartupLine>, InstallationError>,
) -> Result<Committed, InstallationError> {
    let mut directories = Vec::new();
    for directory in &pending.directories {
        if observe(directory)? == Observed::Directory {
            directories.push(directory.clone());
        }
    }
    Ok(Committed {
        directories,
        files: kept(&pending.files, recovered_file)?,
        folders: kept(&pending.folders, recovered_folder)?,
        lines: kept(&pending.lines, read_line)?,
        entries: kept(&pending.entries, held_entry)?,
        registrations: pending
            .registrations
            .iter()
            .filter_map(recovered_registration)
            .collect(),
    })
}

/// Removes each recorded file whose digest is unchanged and keeps each one someone changed.
fn remove_recorded(
    files: &[CommittedFile],
    log: Option<&Log>,
) -> Result<(Vec<PathBuf>, Vec<PathBuf>), InstallationError> {
    let mut removed = Vec::new();
    let mut kept = Vec::new();
    for file in files {
        match observe(&file.path)? {
            Observed::File { digest, .. } if digest == file.digest => {
                std::fs::remove_file(&file.path)?;
                if let Some(log) = log {
                    file_removed(log, &file.path);
                }
                removed.push(file.path.clone());
            }
            Observed::Absent => {}
            _ => kept.push(file.path.clone()),
        }
    }
    Ok((removed, kept))
}

/// Removes each unchanged recorded folder whole and leaves a folder with edited references.
fn remove_folders(
    folders: &[RecordedFolder],
    log: Option<&Log>,
) -> Result<(Vec<PathBuf>, Vec<PathBuf>), InstallationError> {
    let mut removed = Vec::new();
    let mut kept = Vec::new();
    for folder in folders {
        if !changed_references(folder)?.is_empty() {
            kept.push(folder.path.clone());
        } else if remove_whole(&folder.path)? {
            if let Some(log) = log {
                file_removed(log, &folder.path);
            }
            removed.push(folder.path.clone());
        }
    }
    Ok((removed, kept))
}

/// Removes each recorded directory that is empty, deepest first, so a parent empties before its
/// turn.
fn remove_directories(directories: &[PathBuf]) -> Result<(), InstallationError> {
    let mut deepest_first = directories.to_vec();
    deepest_first.sort_by_key(|directory| std::cmp::Reverse(directory.as_os_str().len()));
    for directory in &deepest_first {
        disk::remove_empty_directory(directory)?;
    }
    Ok(())
}

/// Each unrecorded listed folder and each changed reference in a listed recorded folder.
pub fn folder_refusals(
    paths: &[&Path],
    folders: &[RecordedFolder],
) -> Result<Vec<Refusal>, InstallationError> {
    let recorded: BTreeSet<&Path> = folders.iter().map(|folder| folder.path.as_path()).collect();
    let mut refused = Vec::new();
    for path in paths {
        if !recorded.contains(path) && exists(path)? {
            refused.push(Refusal::new(*path, RefusalReason::Unrecorded));
        }
    }
    for folder in folders
        .iter()
        .filter(|folder| paths.contains(&folder.path.as_path()))
    {
        refused.extend(changed_references(folder)?.into_iter().map(|file| Refusal {
            path: folder.path.clone(),
            reason: RefusalReason::Changed,
            file: Some(file),
        }));
    }
    Ok(refused)
}

/// Reads the plugin's file and checks that every path it records can be reached, so one below a file
/// or below a link whose folder is gone is never read as gone and dropped.
fn read_reachable(path: &Path) -> io::Result<PluginFileRead> {
    let read = read_plugin_file(path)?;
    match &read {
        PluginFileRead::Read(PluginFile::Committed(file)) => {
            check_reachable(
                file.files.iter().map(|entry| &entry.path),
                file.folders.iter().map(|entry| &entry.path),
                &file.directories,
            )?;
        }
        PluginFileRead::Read(PluginFile::Pending(file)) => {
            check_reachable(
                file.files.iter().map(|entry| &entry.path),
                file.folders.iter().map(|entry| &entry.path),
                &file.directories,
            )?;
        }
        _ => {}
    }
    Ok(read)
}

fn check_reachable<'a>(
    files: impl Iterator<Item = &'a PathBuf>,
    folders: impl Iterator<Item = &'a PathBuf>,
    directories: &'a [PathBuf],
) -> io::Result<()> {
    for path in files.chain(folders).chain(directories) {
        exists(path)?;
    }
    Ok(())
}

/// The refusal each target path would meet from an install against the recorded files, read
/// without writing: none for an absent target or a recorded file with its digest unchanged.
pub fn target_refusals(
    paths: &[&Path],
    files: &[CommittedFile],
) -> Result<Vec<Refusal>, InstallationError> {
    let digests = digests_of(files);
    let mut refusals = Vec::new();
    for path in paths {
        refusals.extend(refusal_of(path, &observe(path)?, &digests));
    }
    Ok(refusals)
}

/// Every target an install lists, read against what the plugin's file records.
struct Targets {
    /// Each listed file with the digest it holds now, `None` when it holds nothing.
    priors: Vec<Option<String>>,
    refused: Vec<Refusal>,
    /// The unrecorded or modified folders the force mode takes over.
    replaced: Vec<PathBuf>,
    lines: Vec<LineAction>,
    entries: Vec<EntryAction>,
}

impl PluginRecord {
    /// The file of `plugin` in the record directory `record`.
    pub fn new(record: impl Into<PathBuf>, plugin: impl Into<String>) -> Self {
        Self {
            record: record.into(),
            plugin: plugin.into(),
            log: None,
            modes: None,
        }
    }

    /// Records each completed change through this run's log.
    #[must_use]
    pub fn with_log(mut self, log: &Log) -> Self {
        self.log = Some(log.clone());
        self
    }

    /// Names the permission bits the plugin's file and each missing folder above it take whatever
    /// the umask, for a record outside the user's home.
    #[must_use]
    pub fn with_modes(mut self, modes: RecordModes) -> Self {
        self.modes = Some(modes);
        self
    }

    /// How this record's file is written.
    fn write(&self) -> RecordWrite<'_> {
        RecordWrite {
            log: self.log.as_ref(),
            modes: self.modes,
        }
    }

    /// The plugin's file's path: `<record>/<plugin>.json`.
    #[must_use]
    pub fn path(&self) -> PathBuf {
        plugin_file_path(&self.record, &self.plugin)
    }

    /// What the plugin's file records, a missing one recording nothing and a pending one recovered
    /// first, or the refusal of a file the module cannot read. Leftover staging files of a
    /// plugin's file it can read are removed.
    fn recorded(&self) -> Result<Result<Committed, Refusal>, InstallationError> {
        let path = self.path();
        let file = match read_reachable(&path)? {
            PluginFileRead::Refused(problem) => {
                return Ok(Err(Refusal::new(path, problem.into())));
            }
            PluginFileRead::Missing => None,
            PluginFileRead::Read(file) => Some(file),
        };
        disk::remove_staging_files(&path, self.log.as_ref())?;
        Ok(Ok(match file {
            None => Committed::default(),
            Some(PluginFile::Committed(committed)) => committed,
            Some(PluginFile::Pending(pending)) => recover(&path, &pending, self.write())?,
        }))
    }

    /// Reads the JSON file of every entry a run lists or the plugin's file records, changing
    /// nothing, so one the run cannot use fails it before recovery commits a pending plugin's file.
    /// Recovery cannot tell from such a file which value a stopped run left there.
    fn check_entries(
        &self,
        listed: &[InstalledEntry],
        release: &[JsonEntry],
    ) -> Result<(), InstallationError> {
        if let RecordedRead::Read { entries, .. } = self.read()? {
            plan_entries(listed, release, &entries)?;
        }
        Ok(())
    }

    /// Installs the plugin's files, folders, startup lines, and JSON entries.
    ///
    /// It reads every JSON entry's file and recovers a pending plugin's file first, then checks every target: a file target that is
    /// absent, or a regular file the plugin recorded with its digest unchanged, may be written,
    /// and a folder target that is absent or recorded may be replaced when its generated references
    /// have no edits. Any
    /// other target refuses the whole install, which writes nothing and answers
    /// [`InstallOutcome::Refused`] with every such path, except an unrecorded folder target under
    /// the force mode, which is replaced and recorded. A damaged plugin's file, or one of an
    /// unknown format, refuses the same way. It reads `signal` before the pending write and, once
    /// it has begun, does not stop between targets.
    ///
    /// Each file goes through a staging file and a rename, unless it is already there with the
    /// digest it would be written with, each folder through a staging folder and renames, each
    /// recorded file the install no longer lists is removed when no one changed it, and each
    /// recorded folder it names to remove is removed whole when its generated references have no
    /// edits. Each listed startup line is added, recorded as held, or replaced where it stands,
    /// each recorded line it no longer lists is removed, and each released line is dropped. JSON
    /// entries are added, recorded, replaced, held, removed, and dropped the same way, and a JSON
    /// file that changed since it was read fails the run with that file unchanged.
    ///
    /// # Errors
    ///
    /// [`InstallationError::Cancelled`] with the signal's error when `signal` was cancelled before
    /// the first write, a
    /// startup-file error for a listed or recorded startup file the module cannot read, and the
    /// runtime's [`std::io::Error`] for a file-system call that fails; a pending plugin's file it
    /// leaves is recovered on the next run.
    pub fn install(
        &self,
        request: &InstallRequest,
        signal: &dyn Cancellation,
    ) -> Result<InstallOutcome, InstallationError> {
        self.check_entries(&request.entries, &request.release_entries)?;
        let path = self.path();
        let committed = match self.recorded()? {
            Ok(committed) => committed,
            Err(refusal) => return Ok(InstallOutcome::Refused(vec![refusal])),
        };
        let targets = read_targets(request, &committed)?;
        if !targets.refused.is_empty() {
            return Ok(InstallOutcome::Refused(targets.refused));
        }
        let plan = plan_install(request, &committed, targets)?;
        read_signal(signal)?;
        carry_out(&path, &plan, request, self.write())
    }

    /// What the plugin's file records for a check that writes nothing: a pending file as recovery
    /// would resolve it, after the folder leftovers recovery would remove prove emptiable, and
    /// whether the file is there. `None` for a file that refuses, which the run reports itself.
    /// Uninstall also checks that recovery can find and remove its leftovers.
    #[cfg(any(
        feature = "agent-hooks",
        feature = "service",
        feature = "completion",
        feature = "skills",
        feature = "manpage"
    ))]
    fn recorded_for_check(
        &self,
        check_cleanup: bool,
    ) -> Result<Option<(Committed, bool)>, InstallationError> {
        let path = self.path();
        let read = read_reachable(&path)?;
        if check_cleanup && !matches!(read, PluginFileRead::Refused(_)) {
            preflight::check_staging_files(&path)?;
        }
        Ok(Some(match read {
            PluginFileRead::Refused(_) => return Ok(None),
            PluginFileRead::Missing => (Committed::default(), false),
            PluginFileRead::Read(PluginFile::Committed(committed)) => (committed, true),
            PluginFileRead::Read(PluginFile::Pending(pending)) => {
                let leftovers = preflight::leftovers(
                    pending.folders.iter().map(|folder| folder.path.as_path()),
                )?;
                for leftover in leftovers {
                    if check_cleanup && exists(&leftover)? {
                        preflight::check_cleanup_parent(&leftover)?;
                    }
                    preflight::check_emptiable(&leftover)?;
                }
                let committed = recovered_of(&pending, held_line)?;
                if check_cleanup {
                    preflight::check_pending_staging(&pending)?;
                }
                (committed, true)
            }
        }))
    }

    /// Checks the record, targets, and removals of an install before the caller changes anything.
    /// Reads a pending record as recovery would resolve it. Leaves target and record refusals for
    /// [`Self::install`] to report.
    ///
    /// # Errors
    ///
    /// A failure to read a path or to write or empty a folder that the install would change.
    #[cfg(any(
        feature = "agent-hooks",
        feature = "service",
        feature = "completion",
        feature = "skills"
    ))]
    pub(crate) fn check_install(&self, request: &InstallRequest) -> Result<(), InstallationError> {
        let Some((committed, _)) = self.recorded_for_check(false)? else {
            return Ok(());
        };
        let targets = read_targets(request, &committed)?;
        if !targets.refused.is_empty() {
            return Ok(());
        }
        let plan = plan_install(request, &committed, targets)?;
        // The record is UTF-8 text, so a path that is not fails here, before anything changes.
        serialize(&PluginFile::Pending(plan.pending.clone()))?;
        check_install_writes(&self.path(), request, &plan)
    }

    /// Checks everything [`Self::uninstall`] reads and removes before the caller changes anything,
    /// and changes nothing, not even a leftover staging file or a pending record: the recorded
    /// startup files and JSON files it would read, and that it may remove every recorded file and
    /// folder it removes, every recorded directory that exists when it leaves no folder recorded, and
    /// write or remove the plugin's file, write every JSON file it takes an entry from, and empty
    /// every folder it removes. It also checks the
    /// staging files and folders that recovery removes. A plugin that uninstalls several targets
    /// checks each before it removes any. Leaves a refusal of the plugin's file for
    /// [`Self::uninstall`] to report.
    ///
    /// # Errors
    ///
    /// A failure to read a path, or to remove or empty one the uninstall would remove.
    #[cfg(any(
        feature = "agent-hooks",
        feature = "service",
        feature = "completion",
        feature = "skills",
        feature = "manpage"
    ))]
    pub(crate) fn check_uninstall(
        &self,
        request: &UninstallRequest,
    ) -> Result<(), InstallationError> {
        let Some((committed, present)) = self.recorded_for_check(true)? else {
            return Ok(());
        };
        let plan = plan_uninstall(request, &committed)?;
        let entry_files = written_entry_files(&plan.entries)?;
        let files = removable_files(&plan.removals)?;
        let folders = removable_folders(&plan.folder_removals)?;
        let mut directories = Vec::new();
        if !plan.leaves_folders() {
            for directory in &committed.directories {
                if exists(directory)? {
                    directories.push(directory.as_path());
                }
            }
        }
        let record = self.path();
        let record = present.then_some(record.as_path());
        for target in files
            .into_iter()
            .chain(folders.iter().copied())
            .chain(entry_files.iter().map(PathBuf::as_path))
            .chain(directories)
            .chain(record)
        {
            preflight::check_writable(target)?;
        }
        for folder in folders {
            preflight::check_emptiable(folder)?;
        }
        Ok(())
    }

    /// Uninstalls the plugin's files, folders, startup lines, and JSON entries.
    ///
    /// It reads every JSON entry's file and recovers a pending plugin's file first, removes each
    /// recorded file whose digest is unchanged, keeps each one someone changed, removes each recorded folder with unchanged
    /// generated references whole, removes each recorded startup line and JSON entry from its file,
    /// removes each recorded directory that is then empty, deepest first, and deletes the plugin's
    /// file. A line or an entry the request releases is dropped without reading or writing its
    /// file, and a file that no longer holds one is reported. It reads `signal` before the first
    /// removal. A path already gone is no error, and a startup file or a JSON file is never
    /// removed. A missing plugin's file records nothing, so nothing is removed and nothing is
    /// written.
    ///
    /// A request with a removal list removes only the folders on it. When that leaves a folder
    /// recorded, the uninstall reads nothing inside that folder of a committed file, writes the
    /// plugin's file pending and then committed as an install does, and leaves the directories and
    /// the plugin's file in place.
    ///
    /// # Errors
    ///
    /// As [`PluginRecord::install`].
    pub fn uninstall(
        &self,
        request: &UninstallRequest,
        signal: &dyn Cancellation,
    ) -> Result<UninstallOutcome, InstallationError> {
        self.check_entries(&[], &request.release_entries)?;
        let committed = match self.recorded()? {
            Ok(committed) => committed,
            Err(refusal) => return Ok(UninstallOutcome::Refused(vec![refusal])),
        };
        let plan = plan_uninstall(request, &committed)?;
        read_signal(signal)?;
        let (path, log) = (self.path(), self.log.as_ref());
        let leaves_folders = plan.leaves_folders();
        if leaves_folders {
            write_plugin_file(&path, &PluginFile::Pending(plan.pending), self.write())?;
        }
        let (removed, kept) = remove_recorded(&plan.removals, log)?;
        let (removed_folders, kept_folders) = remove_folders(&plan.folder_removals, log)?;
        let (lines, entries) = (plan.lines, plan.entries);
        for action in &lines {
            action.apply(log)?;
        }
        apply_entries(&entries, log)?;
        if leaves_folders {
            write_plugin_file(&path, &PluginFile::Committed(plan.committed), self.write())?;
        } else {
            remove_directories(&committed.directories)?;
            self.delete()?;
        }
        Ok(UninstallOutcome::Uninstalled(Uninstalled {
            removed: removed.into_iter().chain(removed_folders).collect(),
            kept: kept.into_iter().chain(kept_folders).collect(),
            lines: (!lines.is_empty()).then(|| {
                let outcome = outcome_of(&lines);
                UninstalledLines {
                    removed: outcome.removed,
                    no_longer_held: outcome.no_longer_held,
                    released: outcome.released,
                }
            }),
            entries: entries.iter().map(EntryAction::outcome).collect(),
        }))
    }

    /// What the plugin's file records, read without writing anything: each recorded file with its
    /// digest, each recorded folder, each recorded startup line, and each recorded JSON entry, none
    /// for a missing file, and for a pending file what recovery would keep, reading the file of
    /// each pending line and entry. A damaged file or one of an unknown format refuses, as it
    /// refuses an install or uninstall.
    ///
    /// # Errors
    ///
    /// The runtime's error for a read that fails, or a startup-file error for a pending line's
    /// file the module cannot read.
    pub fn read(&self) -> Result<RecordedRead, InstallationError> {
        let path = self.path();
        Ok(match read_reachable(&path)? {
            PluginFileRead::Refused(problem) => {
                RecordedRead::Refused(Refusal::new(path, problem.into()))
            }
            PluginFileRead::Missing => RecordedRead::Read {
                files: Vec::new(),
                folders: Vec::new(),
                lines: Vec::new(),
                entries: Vec::new(),
            },
            PluginFileRead::Read(PluginFile::Committed(committed)) => RecordedRead::Read {
                files: committed.files,
                folders: committed.folders,
                lines: committed.lines,
                entries: committed.entries,
            },
            PluginFileRead::Read(PluginFile::Pending(pending)) => RecordedRead::Read {
                files: kept(&pending.files, recovered_file)?,
                folders: kept(&pending.folders, recovered_folder)?,
                lines: kept(&pending.lines, held_line)?,
                entries: kept(&pending.entries, held_entry)?,
            },
        })
    }

    /// The folders the plugin's file lists of those `concerns` answers for, read without checking that
    /// any other path in it can be reached, so a plugin with a file for each target can ask whether
    /// another target uses a folder. A pending file's entry is resolved as recovery would, so the
    /// answer is the one that target's own run would find. The inner error is the refusal of a file
    /// the module cannot read.
    ///
    /// # Errors
    ///
    /// The runtime's error for a read that fails.
    #[cfg(feature = "skills")]
    pub(crate) fn listed_folders(
        &self,
        concerns: impl Fn(&Path) -> bool,
    ) -> Result<Result<ListedFolders, Refusal>, InstallationError> {
        let path = self.path();
        let mut listed = ListedFolders::default();
        match read_plugin_file(&path)? {
            PluginFileRead::Refused(problem) => {
                return Ok(Err(Refusal::new(path, problem.into())));
            }
            PluginFileRead::Missing => {}
            PluginFileRead::Read(PluginFile::Committed(committed)) => {
                for folder in committed.folders {
                    if concerns(&folder.path) {
                        listed.named.push(folder.path.clone());
                        listed.folders.push(folder);
                    }
                }
            }
            PluginFileRead::Read(PluginFile::Pending(pending)) => {
                for folder in &pending.folders {
                    if concerns(&folder.path) {
                        listed.named.push(folder.path.clone());
                        listed.folders.extend(recovered_folder(folder)?);
                    }
                }
            }
        }
        Ok(Ok(listed))
    }

    /// The path of every folder a pending plugin's file names, whatever recovery makes of it, and
    /// none for a file that is not pending. A run that deletes a folder drops each such entry of it,
    /// which recovery would take for the stopped run's own once nothing is at the path.
    ///
    /// # Errors
    ///
    /// The runtime's error for a read that fails.
    #[cfg(feature = "skills")]
    pub(crate) fn pending_folders(&self) -> Result<Vec<PathBuf>, InstallationError> {
        Ok(match read_plugin_file(&self.path())? {
            PluginFileRead::Read(PluginFile::Pending(pending)) => pending
                .folders
                .into_iter()
                .map(|folder| folder.path)
                .collect(),
            _ => Vec::new(),
        })
    }

    /// The directories the plugin's file records the module created, read without writing: for a
    /// pending file, those that exist, as recovery keeps them, and none for a missing, damaged, or
    /// unknown file. A plugin that keeps one file per shell or target reads them to hand a
    /// directory two of its files share to the file that outlives the other.
    ///
    /// # Errors
    ///
    /// The runtime's error for a read that fails.
    pub fn directories(&self) -> Result<Vec<PathBuf>, InstallationError> {
        Ok(match read_reachable(&self.path())? {
            PluginFileRead::Read(PluginFile::Committed(committed)) => committed.directories,
            PluginFileRead::Read(PluginFile::Pending(pending)) => {
                let mut existing = Vec::new();
                for directory in pending.directories {
                    if observe(&directory)? == Observed::Directory {
                        existing.push(directory);
                    }
                }
                existing
            }
            PluginFileRead::Missing | PluginFileRead::Refused(_) => Vec::new(),
        })
    }

    /// Adds directories to those the plugin's file records the module created, so the plugin's own
    /// uninstall removes each once it is empty: a plugin that keeps one file per shell or target
    /// hands a directory two of its files share to the file that outlives the other. A pending
    /// file is recovered first. Answers whether the file records them; a missing, damaged, or
    /// unknown file records none and is left as it is.
    ///
    /// # Errors
    ///
    /// As [`PluginRecord::install`], without the cancellation.
    pub fn adopt_directories(&self, directories: &[PathBuf]) -> Result<bool, InstallationError> {
        let path = self.path();
        if !matches!(read_reachable(&path)?, PluginFileRead::Read(_)) {
            return Ok(false);
        }
        let Ok(committed) = self.recorded()? else {
            return Ok(false);
        };
        let adopted = unique(committed.directories.iter().chain(directories).cloned());
        if adopted.len() != committed.directories.len() {
            write_plugin_file(
                &path,
                &PluginFile::Committed(Committed {
                    directories: adopted,
                    ..committed
                }),
                self.write(),
            )?;
        }
        Ok(true)
    }

    /// Checks a recipient's record write and any pending recovery before a handover begins.
    /// A missing or refused record cannot receive a directory.
    #[cfg(feature = "completion")]
    pub(crate) fn check_adoption(&self) -> Result<bool, InstallationError> {
        let Some((_, true)) = self.recorded_for_check(true)? else {
            return Ok(false);
        };
        preflight::check_writable(&self.path())?;
        Ok(true)
    }

    /// Applies a checked handover. Fails if its recipient no longer has a usable record.
    #[cfg(feature = "completion")]
    pub(crate) fn apply_adoption(&self, directories: &[PathBuf]) -> Result<(), InstallationError> {
        if !self.adopt_directories(directories)? {
            return Err(changed_meanwhile(&self.path()).into());
        }
        Ok(())
    }

    /// Whether the plugin's file is `pending`, which an install or uninstall resolves before it
    /// acts, read without writing. A missing, damaged, or unknown file is not pending.
    ///
    /// # Errors
    ///
    /// The runtime's error for a read that fails.
    pub fn has_pending(&self) -> Result<bool, InstallationError> {
        Ok(matches!(
            read_reachable(&self.path())?,
            PluginFileRead::Read(PluginFile::Pending(_))
        ))
    }

    /// The registration the plugin's file records, read without writing: none for a missing file,
    /// and for a pending file the one recovery would keep. A damaged file or one of an unknown
    /// format refuses, as it refuses an install or uninstall.
    ///
    /// # Errors
    ///
    /// The runtime's error for a read that fails.
    pub fn read_registration(&self) -> Result<RegistrationRead, InstallationError> {
        let path = self.path();
        Ok(match read_reachable(&path)? {
            PluginFileRead::Refused(problem) => {
                RegistrationRead::Refused(Refusal::new(path, problem.into()))
            }
            PluginFileRead::Missing => RegistrationRead::Read(None),
            PluginFileRead::Read(PluginFile::Committed(committed)) => {
                RegistrationRead::Read(committed.registrations.into_iter().next())
            }
            PluginFileRead::Read(PluginFile::Pending(pending)) => RegistrationRead::Read(
                pending
                    .registrations
                    .iter()
                    .find_map(recovered_registration),
            ),
        })
    }

    /// Writes the plugin's file pending, before the agent's call that adds or removes the
    /// registration `name`: `prior` is the command line recorded before, `None` when the file
    /// recorded none, and `intended` the one the call will leave, `None` when the call removes it.
    ///
    /// # Errors
    ///
    /// The runtime's error for a write that fails, or a path that is not UTF-8.
    pub fn write_pending_registration(
        &self,
        name: &str,
        prior: Option<&[String]>,
        intended: Option<&[String]>,
    ) -> Result<(), InstallationError> {
        write_plugin_file(
            &self.path(),
            &PluginFile::Pending(Pending {
                registrations: vec![PendingRegistration {
                    name: name.to_owned(),
                    prior: prior.map(<[String]>::to_vec),
                    intended: intended.map(<[String]>::to_vec),
                }],
                ..Pending::default()
            }),
            self.write(),
        )
    }

    /// Writes the plugin's file committed, once the agent's call settled, with the registration
    /// the agent holds now.
    ///
    /// # Errors
    ///
    /// The runtime's error for a write that fails.
    pub fn write_committed_registration(
        &self,
        name: &str,
        command: &[String],
    ) -> Result<(), InstallationError> {
        write_plugin_file(
            &self.path(),
            &PluginFile::Committed(Committed {
                registrations: vec![RecordedRegistration {
                    name: name.to_owned(),
                    command: command.to_vec(),
                }],
                ..Committed::default()
            }),
            self.write(),
        )
    }

    /// Removes the staging files a killed write left beside the plugin's file, which it never
    /// reads.
    ///
    /// # Errors
    ///
    /// The runtime's error for a removal that fails.
    pub fn remove_staging(&self) -> Result<(), InstallationError> {
        Ok(disk::remove_staging_files(&self.path(), self.log.as_ref())?)
    }

    /// Deletes the plugin's file, which records nothing once nothing is registered. A file already
    /// gone is no error.
    ///
    /// # Errors
    ///
    /// The runtime's error for a removal that fails.
    pub fn delete(&self) -> Result<(), InstallationError> {
        let path = self.path();
        if disk::remove_file_if_present(&path)?
            && let Some(log) = &self.log
        {
            file_removed(log, &path);
        }
        Ok(())
    }
}

/// The startup files a run releases, as the plan of its lines looks them up.
fn released_files(release: &[PathBuf]) -> BTreeSet<&Path> {
    release.iter().map(PathBuf::as_path).collect()
}

/// Every target an install lists, read against what the plugin's file records: each file
/// observed, the refusals of every kind of target, the unrecorded folders the force mode takes
/// over, and what the install does to each startup line and JSON entry.
fn read_targets(
    request: &InstallRequest,
    committed: &Committed,
) -> Result<Targets, InstallationError> {
    let observed = request
        .files
        .iter()
        .map(|file| observe(&file.path))
        .collect::<Result<Vec<_>, _>>()?;
    let folder_paths: Vec<&Path> = request
        .folders
        .iter()
        .map(|folder| folder.path.as_path())
        .collect();
    let folder_refusals = folder_refusals(&folder_paths, &committed.folders)?;
    let replaced = unique(folder_refusals.iter().map(|refusal| refusal.path.clone()));
    let lines = plan_lines(
        &LineListing {
            lines: &request.lines,
            release: released_files(&request.release),
            update: request.update,
        },
        &committed.lines,
    )?;
    let entries = plan_entries(
        &request.entries,
        &request.release_entries,
        &committed.entries,
    )?;
    let digests = digests_of(&committed.files);
    let mut refused: Vec<Refusal> = request
        .files
        .iter()
        .zip(&observed)
        .filter_map(|(file, seen)| refusal_of(&file.path, seen, &digests))
        .collect();
    if !request.force {
        refused.extend(folder_refusals);
    }
    refused.extend(
        lines
            .refused
            .into_iter()
            .map(|refusal| Refusal::new(refusal.path, refusal.reason.into())),
    );
    refused.extend(
        entries
            .refused
            .into_iter()
            .map(|refusal| Refusal::new(refusal.path, refusal.reason.into())),
    );
    Ok(Targets {
        priors: observed
            .into_iter()
            .map(|seen| match seen {
                Observed::File { digest, .. } => Some(digest),
                _ => None,
            })
            .collect(),
        refused,
        replaced,
        lines: lines.actions,
        entries: entries.actions,
    })
}

/// The recorded files an install or uninstall removes: those still holding the digest recorded.
#[cfg(any(
    feature = "agent-hooks",
    feature = "service",
    feature = "completion",
    feature = "skills",
    feature = "manpage"
))]
fn removable_files(files: &[CommittedFile]) -> Result<Vec<&Path>, InstallationError> {
    let mut removable = Vec::new();
    for file in files {
        if matches!(observe(&file.path)?, Observed::File { digest, .. } if digest == file.digest) {
            removable.push(file.path.as_path());
        }
    }
    Ok(removable)
}

/// The recorded folders an install or uninstall removes whole: those present whose generated
/// references have no edits.
#[cfg(any(
    feature = "agent-hooks",
    feature = "service",
    feature = "completion",
    feature = "skills",
    feature = "manpage"
))]
fn removable_folders(folders: &[RecordedFolder]) -> Result<Vec<&Path>, InstallationError> {
    let mut removable = Vec::new();
    for folder in folders {
        if changed_references(folder)?.is_empty() && exists(&folder.path)? {
            removable.push(folder.path.as_path());
        }
    }
    Ok(removable)
}

#[cfg(any(
    feature = "agent-hooks",
    feature = "service",
    feature = "completion",
    feature = "skills"
))]
fn check_install_writes(
    path: &Path,
    request: &InstallRequest,
    plan: &InstallPlan,
) -> Result<(), InstallationError> {
    let removed_files = removable_files(&plan.removals)?;
    let removed_folders = removable_folders(&plan.folder_removals)?;
    let entry_files = written_entry_files(&plan.entries)?;

    let written_files = request
        .files
        .iter()
        .filter(|file| !plan.unchanged.contains(&file.path))
        .map(|file| file.path.as_path());
    let written_folders = request.folders.iter().map(|folder| folder.path.as_path());
    for target in std::iter::once(path)
        .chain(written_files)
        .chain(written_folders.clone())
        .chain(entry_files.iter().map(PathBuf::as_path))
        .chain(removed_files)
        .chain(removed_folders.iter().copied())
    {
        preflight::check_writable(target)?;
    }

    check_folder_cleanup(written_folders, removed_folders)
}

/// A folder write also clears staging and retired folders left beside that destination.
#[cfg(any(
    feature = "agent-hooks",
    feature = "service",
    feature = "completion",
    feature = "skills"
))]
fn check_folder_cleanup<'a>(
    written_folders: impl Iterator<Item = &'a Path> + Clone,
    removed_folders: impl IntoIterator<Item = &'a Path>,
) -> Result<(), InstallationError> {
    let leftovers = preflight::leftovers(written_folders.clone())?;
    for folder in written_folders.chain(removed_folders) {
        preflight::check_emptiable(folder)?;
    }
    for leftover in leftovers {
        preflight::check_emptiable(&leftover)?;
    }
    Ok(())
}

/// Checks every unrecorded folder before creating any missing parents in install order.
#[cfg(feature = "skills")]
pub(crate) fn prepare_unrecorded_folders<'a>(
    folders: impl Iterator<Item = &'a Path> + Clone,
) -> Result<(), InstallationError> {
    let mut parents = Vec::new();
    for folder in folders.clone() {
        parents.extend(preflight::check_writable(folder)?);
    }
    check_folder_cleanup(folders, [])?;
    for directory in unique(parents) {
        disk::create_directory(&directory, None)
            .map_err(|error| write_failure(&directory, error))?;
    }
    Ok(())
}

/// What an install does to each folder.
struct FolderPlan {
    pending: Vec<PendingFolder>,
    committed: Vec<RecordedFolder>,
    removals: Vec<RecordedFolder>,
}

/// A kept folder as the pending file holds it: its files as both the prior and the intended ones,
/// so recovery records them whatever the folder holds, or the shape of a folder recorded by its
/// path alone.
fn kept_folder(held: &RecordedFolder) -> PendingFolder {
    PendingFolder {
        path: held.path.clone(),
        prior: Some(
            held.files
                .clone()
                .map_or(FolderPrior::Path, FolderPrior::Files),
        ),
        intended: held.files.clone(),
    }
}

/// Plans each folder recorded before, in the record's order, then each one the install adds.
fn plan_folders(request: &InstallRequest, recorded: &[RecordedFolder]) -> FolderPlan {
    let mut plan = FolderPlan {
        pending: Vec::new(),
        committed: Vec::new(),
        removals: Vec::new(),
    };
    let written = |path: &Path| {
        let folder = request.folders.iter().find(|folder| folder.path == path);
        let again = || {
            request
                .record_again
                .iter()
                .find(|folder| folder.path == path)
        };
        folder.map_or_else(
            || again().and_then(|folder| folder.files.clone()),
            |folder| Some(folder_digests(&folder.files)),
        )
    };
    for held in recorded {
        let intended = written(&held.path);
        if intended.is_none() && request.release_folders.contains(&held.path) {
            plan.pending.push(kept_folder(held));
            continue;
        }
        if intended.is_none() && !request.remove.contains(&held.path) {
            plan.pending.push(kept_folder(held));
            plan.committed.push(held.clone());
            continue;
        }
        if intended.is_none() {
            plan.removals.push(held.clone());
        } else {
            plan.committed.push(RecordedFolder {
                path: held.path.clone(),
                files: intended.clone(),
            });
        }
        plan.pending.push(PendingFolder {
            intended,
            ..kept_folder(held)
        });
    }
    let is_new = |folder: &&InstalledFolder| !recorded.iter().any(|held| held.path == folder.path);
    for folder in request.folders.iter().filter(is_new) {
        let files = Some(folder_digests(&folder.files));
        plan.pending.push(PendingFolder {
            path: folder.path.clone(),
            prior: Some(FolderPrior::Unrecorded),
            intended: files.clone(),
        });
        plan.committed.push(RecordedFolder {
            path: folder.path.clone(),
            files,
        });
    }
    plan
}

/// The plan for the targets an install writes. The pending file lists every folder recorded
/// before and every folder listed now, so a folder stays recorded wherever a kill leaves the
/// install; each missing directory above a target or a startup file the install creates is
/// recorded as a directory the module created.
fn plan_install(
    request: &InstallRequest,
    committed: &Committed,
    targets: Targets,
) -> Result<InstallPlan, InstallationError> {
    let listed: BTreeSet<&Path> = request
        .files
        .iter()
        .map(|file| file.path.as_path())
        .collect();
    let mut parents = Vec::new();
    for path in request
        .files
        .iter()
        .map(|file| &file.path)
        .chain(request.folders.iter().map(|folder| &folder.path))
    {
        parents.extend(disk::missing_parents(path)?);
    }
    for action in &targets.lines {
        parents.extend(action.created_parents()?);
    }
    let created = unique(parents);
    let directories = unique(committed.directories.iter().chain(&created).cloned());
    let removals: Vec<CommittedFile> = committed
        .files
        .iter()
        .filter(|file| !listed.contains(file.path.as_path()))
        .cloned()
        .collect();
    let written: Vec<PendingFile> = request
        .files
        .iter()
        .zip(targets.priors)
        .map(|(file, prior)| PendingFile {
            path: file.path.clone(),
            prior,
            intended: Some(disk::digest_of(&file.content)),
        })
        .collect();
    let unchanged = written
        .iter()
        .filter(|entry| entry.prior == entry.intended)
        .map(|entry| entry.path.clone())
        .collect();
    let committed_files = written
        .iter()
        .map(|entry| CommittedFile {
            path: entry.path.clone(),
            digest: entry.intended.clone().unwrap_or_default(),
        })
        .collect();
    let pending_files = written
        .into_iter()
        .chain(removals.iter().map(|file| PendingFile {
            path: file.path.clone(),
            prior: Some(file.digest.clone()),
            intended: None,
        }))
        .collect();
    let folders = plan_folders(request, &committed.folders);
    Ok(InstallPlan {
        pending: Pending {
            directories: directories.clone(),
            files: pending_files,
            folders: folders.pending,
            lines: targets
                .lines
                .iter()
                .filter_map(LineAction::pending)
                .collect(),
            entries: targets
                .entries
                .iter()
                .filter_map(EntryAction::pending)
                .collect(),
            registrations: Vec::new(),
        },
        committed: Committed {
            directories,
            files: committed_files,
            folders: folders.committed,
            lines: targets
                .lines
                .iter()
                .filter_map(LineAction::committed)
                .collect(),
            entries: targets
                .entries
                .iter()
                .filter_map(EntryAction::committed)
                .collect(),
            registrations: Vec::new(),
        },
        created,
        unchanged,
        removals,
        folder_removals: folders.removals,
        replaced: targets.replaced,
        lines: targets.lines,
        entries: targets.entries,
    })
}

/// The plan of an uninstall: an install's that lists nothing, removing the folders the request names,
/// or every one it does not release when it names no list.
fn plan_uninstall(
    request: &UninstallRequest,
    committed: &Committed,
) -> Result<InstallPlan, InstallationError> {
    let removing = request.remove.clone().unwrap_or_else(|| {
        let folders = committed.folders.iter();
        folders.map(|folder| folder.path.clone()).collect()
    });
    let entries = plan_entries(&[], &request.release_entries, &committed.entries)?;
    let targets = Targets {
        priors: Vec::new(),
        refused: Vec::new(),
        replaced: Vec::new(),
        lines: unlisted_actions(&committed.lines, &released_files(&request.release))?,
        entries: entries.actions,
    };
    let request = InstallRequest::new()
        .remove(removing)
        .release_folders(request.release_folders.iter().cloned());
    plan_install(&request, committed, targets)
}

/// The writes of an install, which do not stop between targets once the pending file is written:
/// the missing parents with the directory mode the plugin names, then the files, the folders, the
/// startup lines, and the JSON entries, in that order, then the removals, then the committed file.
/// A file already there with the digest it would be written with is left in place.
fn carry_out(
    path: &Path,
    plan: &InstallPlan,
    request: &InstallRequest,
    write: RecordWrite<'_>,
) -> Result<InstallOutcome, InstallationError> {
    let log = write.log;
    write_plugin_file(path, &PluginFile::Pending(plan.pending.clone()), write)?;
    for directory in &plan.created {
        disk::create_directory(directory, request.directory_mode)
            .map_err(|error| write_failure(directory, error))?;
    }
    for file in request
        .files
        .iter()
        .filter(|file| !plan.unchanged.contains(&file.path))
    {
        disk::replace_file(
            &file.path,
            &file.content,
            ReplaceOptions::new().maybe_mode(file.mode),
        )
        .map_err(|error| error.map_io(|error| write_failure(&file.path, error)))?;
        if let Some(log) = log {
            file_written(log, &file.path);
        }
    }
    for folder in &request.folders {
        write_folder(&folder.path, &folder.files, log)?;
    }
    for action in &plan.lines {
        action.apply(log)?;
    }
    apply_entries(&plan.entries, log)?;
    let (removed, kept) = remove_recorded(&plan.removals, log)?;
    let (removed_folders, kept_folders) = remove_folders(&plan.folder_removals, log)?;
    write_plugin_file(path, &PluginFile::Committed(plan.committed.clone()), write)?;
    Ok(InstallOutcome::Installed(Installed {
        written: request
            .files
            .iter()
            .map(|file| file.path.clone())
            .chain(request.folders.iter().map(|folder| folder.path.clone()))
            .collect(),
        removed: removed.into_iter().chain(removed_folders).collect(),
        kept: kept.into_iter().chain(kept_folders).collect(),
        replaced: (!plan.replaced.is_empty()).then(|| plan.replaced.clone()),
        lines: (!plan.lines.is_empty()).then(|| outcome_of(&plan.lines)),
        entries: plan.entries.iter().map(EntryAction::outcome).collect(),
    }))
}
