//! The JSON entries of the installed-files module: what an install or uninstall does to each value
//! it lists or recorded in an array of a JSON file the operator owns, and the one write that
//! carries out every change to one file. A held or released entry is decided without reading its
//! file.

use std::collections::HashMap;
use std::fs;
use std::io;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::rc::Rc;

use loomcli_core::Log;
use serde_json::Value;

use crate::change_events::file_written;

use super::InstallationError;
use super::disk::{self, PERMISSION_BITS, ReplaceOptions};
use super::json_text::{
    Layout, append_item, equal_json, holds_item, is_usable, remove_items, replace_items,
};
use super::reach::{json_file_changed, unreadable, write_failure};
use super::record::{JsonEntry, PendingEntry};
use super::startup::{
    NotFile, StartupEncoding, StartupRead, StartupText, encode, read_startup, real_path_of,
};

/// One entry an install lists, with the recorded entry it stands for, when there is one. A held one
/// leaves that recorded entry as it is, and its file is not read for it.
#[derive(Clone, Debug, PartialEq, Eq)]
#[must_use]
pub struct InstalledEntry {
    /// The entry to hold in the file.
    pub entry: JsonEntry,
    /// The recorded entry it stands for.
    pub recorded: Option<JsonEntry>,
    /// Whether the recorded entry stays recorded as it is, with its file unread.
    pub hold: bool,
}

impl InstalledEntry {
    /// An entry that stands for no recorded one.
    pub fn new(entry: JsonEntry) -> Self {
        Self {
            entry,
            recorded: None,
            hold: false,
        }
    }

    /// Names the recorded entry it stands for, or none.
    pub fn recorded(self, recorded: Option<JsonEntry>) -> Self {
        Self { recorded, ..self }
    }

    /// Whether to hold the recorded entry as it is.
    pub fn hold(self, hold: bool) -> Self {
        Self { hold, ..self }
    }
}

/// What happened to one entry.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum EntryChange {
    /// Added as the last item of its array, and recorded.
    Added,
    /// Written in place of each item equal to the recorded entry, and recorded.
    Replaced,
    /// Already there, and recorded.
    Unchanged,
    /// Already there and not recorded, because the operator added it.
    Present,
    /// Left as the operator changed it, and still recorded as it was.
    Held,
    /// Removed.
    Removed,
    /// No longer in its file.
    NotHeld,
    /// Dropped from the record with its file unread.
    Released,
}

impl EntryChange {
    /// Whether the change writes the entry's file.
    fn writes(self) -> bool {
        matches!(self, Self::Added | Self::Replaced | Self::Removed)
    }

    /// Whether the change leaves the entry recorded.
    fn records(self) -> bool {
        matches!(
            self,
            Self::Added | Self::Replaced | Self::Unchanged | Self::Held
        )
    }
}

/// An entry's outcome: its new value when it stays recorded or was found, and the recorded one
/// otherwise.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct EntryOutcome {
    /// The entry.
    pub entry: JsonEntry,
    /// What happened to it.
    pub change: EntryChange,
}

/// What a run does to one entry, with the value recorded before, `None` for none, and what the plan
/// read of its file, which a held or released entry has none of.
#[derive(Clone, Debug)]
pub(super) struct EntryAction {
    entry: JsonEntry,
    change: EntryChange,
    prior: Option<Value>,
    found: Option<Rc<JsonFileRead>>,
}

/// Why a listed entry's file refuses an install: it resolves to something other than a file or
/// nothing.
pub(super) struct EntryRefusal {
    pub(super) path: PathBuf,
    pub(super) reason: NotFile,
}

/// What a run plans for its entries, and the refusals of the files it lists.
#[derive(Default)]
pub(super) struct EntryPlan {
    pub(super) actions: Vec<EntryAction>,
    pub(super) refused: Vec<EntryRefusal>,
}

/// The mode a JSON file the module creates takes, whatever the umask, because it can hold
/// credentials.
const CREATED_MODE: u32 = 0o600;

/// The text of a new file before its entry is added.
const NEW_FILE: &str = "{}\n";

/// A JSON file as the module reads it: nothing, not a regular file, not UTF-8, or its text.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum JsonFileRead {
    Absent,
    NotFile(NotFile),
    UnknownEncoding,
    Text(StartupText),
}

/// Reads a JSON file through any symbolic link. A path the run cannot reach or read fails naming it.
pub(crate) fn read_json_file(path: &Path) -> io::Result<JsonFileRead> {
    Ok(match read_startup(path)? {
        StartupRead::Absent => JsonFileRead::Absent,
        StartupRead::NotFile(reason) => JsonFileRead::NotFile(reason),
        StartupRead::Unreadable => return Err(unreadable(path)),
        StartupRead::UnknownEncoding => JsonFileRead::UnknownEncoding,
        StartupRead::Text(content) => JsonFileRead::Text(content),
    })
}

/// Whether two entries are one: the same file, pointer, and value.
pub(crate) fn same_entry(first: &JsonEntry, second: &JsonEntry) -> bool {
    first.path == second.path
        && first.pointer == second.pointer
        && equal_json(&first.value, &second.value)
}

fn includes<'a>(entries: impl IntoIterator<Item = &'a JsonEntry>, entry: &JsonEntry) -> bool {
    entries.into_iter().any(|other| same_entry(other, entry))
}

/// Whether a read file holds a value at a pointer. A file that is not there holds none.
fn holds(found: &JsonFileRead, pointer: &[String], value: &Value) -> bool {
    matches!(found, JsonFileRead::Text(content) if holds_item(&content.text, pointer, value))
}

/// Reads each JSON file once, so one plan judges and changes the same bytes of it.
#[derive(Default)]
struct OnceReader(HashMap<PathBuf, Rc<JsonFileRead>>);

impl OnceReader {
    /// The file of an entry. The plugin judged the file before the module reads it, so text the
    /// entry's pointer cannot follow was saved since.
    fn read(&mut self, entry: &JsonEntry) -> io::Result<Rc<JsonFileRead>> {
        let JsonEntry { path, pointer, .. } = entry;
        let read = match self.0.get(path) {
            Some(read) => Rc::clone(read),
            None => {
                let read = Rc::new(read_json_file(path)?);
                self.0.insert(path.clone(), Rc::clone(&read));
                read
            }
        };
        match &*read {
            JsonFileRead::Text(content) if !is_usable(&content.text, pointer) => {
                Err(json_file_changed(path))
            }
            _ => Ok(read),
        }
    }
}

/// What an install does to a listed entry: it replaces the recorded value its file still holds when
/// the listed one differs, leaves a value the file holds, recording it when it is paired, and adds
/// any other.
fn listed_action(listed: &InstalledEntry, reader: &mut OnceReader) -> io::Result<EntryAction> {
    let InstalledEntry {
        entry,
        recorded,
        hold,
    } = listed;
    if let (true, Some(recorded)) = (hold, recorded) {
        return Ok(EntryAction {
            entry: recorded.clone(),
            change: EntryChange::Held,
            prior: Some(recorded.value.clone()),
            found: None,
        });
    }
    let found = reader.read(entry)?;
    let prior = recorded.as_ref().map(|recorded| recorded.value.clone());
    let outdated = prior.as_ref().is_some_and(|prior| {
        !equal_json(prior, &entry.value) && holds(&found, &entry.pointer, prior)
    });
    let change = if outdated {
        EntryChange::Replaced
    } else if !holds(&found, &entry.pointer, &entry.value) {
        EntryChange::Added
    } else if prior.is_some() {
        EntryChange::Unchanged
    } else {
        EntryChange::Present
    };
    Ok(EntryAction {
        entry: entry.clone(),
        change,
        prior,
        found: Some(found),
    })
}

/// What a run does to a recorded entry it does not list: release or remove it, or report it gone.
fn unlisted_action(
    recorded: &JsonEntry,
    release: &[JsonEntry],
    reader: &mut OnceReader,
) -> io::Result<EntryAction> {
    let act = |change, found| EntryAction {
        entry: recorded.clone(),
        change,
        prior: Some(recorded.value.clone()),
        found,
    };
    if includes(release, recorded) {
        return Ok(act(EntryChange::Released, None));
    }
    let found = reader.read(recorded)?;
    let change = if holds(&found, &recorded.pointer, &recorded.value) {
        EntryChange::Removed
    } else {
        EntryChange::NotHeld
    };
    Ok(act(change, Some(found)))
}

/// What a run does to every entry it lists or the plugin's file records, listed ones first, each
/// kind in its own order, and the refusal of each listed file that is not a regular file or nothing.
/// It drops each entry `release` names with its file unread.
pub(super) fn plan_entries(
    listed: &[InstalledEntry],
    release: &[JsonEntry],
    recorded: &[JsonEntry],
) -> io::Result<EntryPlan> {
    let mut reader = OnceReader::default();
    let mut refused: Vec<EntryRefusal> = Vec::new();
    for InstalledEntry { entry, .. } in listed.iter().filter(|listed| !listed.hold) {
        if let JsonFileRead::NotFile(reason) = &*reader.read(entry)?
            && !refused.iter().any(|refusal| refusal.path == entry.path)
        {
            refused.push(EntryRefusal {
                path: entry.path.clone(),
                reason: *reason,
            });
        }
    }
    if !refused.is_empty() {
        return Ok(EntryPlan {
            actions: Vec::new(),
            refused,
        });
    }
    let mut actions = Vec::new();
    for entry in listed {
        actions.push(listed_action(entry, &mut reader)?);
    }
    let paired: Vec<&JsonEntry> = listed
        .iter()
        .filter_map(|entry| entry.recorded.as_ref())
        .collect();
    for entry in recorded {
        if !includes(paired.iter().copied(), entry) {
            actions.push(unlisted_action(entry, release, &mut reader)?);
        }
    }
    Ok(EntryPlan { actions, refused })
}

impl EntryAction {
    /// The entry the action leaves recorded, if any.
    pub(super) fn committed(&self) -> Option<JsonEntry> {
        self.change.records().then(|| self.entry.clone())
    }

    /// The pending entry of the action. A released entry has none, so recovery never reads its
    /// file, and neither has one the operator added, so recovery never records it.
    pub(super) fn pending(&self) -> Option<PendingEntry> {
        if matches!(self.change, EntryChange::Released | EntryChange::Present) {
            return None;
        }
        let JsonEntry {
            path,
            pointer,
            value,
        } = self.entry.clone();
        Some(PendingEntry {
            path,
            pointer,
            prior: self.prior.clone(),
            intended: self.change.records().then_some(value),
        })
    }

    /// What happened to the entry.
    pub(super) fn outcome(&self) -> EntryOutcome {
        EntryOutcome {
            entry: self.entry.clone(),
            change: self.change,
        }
    }

    /// The text the action leaves in its file.
    fn edit(&self, text: &str, layout: &Layout) -> Option<String> {
        let JsonEntry { pointer, value, .. } = &self.entry;
        match (self.change, &self.prior) {
            (EntryChange::Added, _) => append_item(text, pointer, value, layout),
            (EntryChange::Replaced, Some(prior)) => {
                replace_items(text, pointer, prior, value, layout)
            }
            (EntryChange::Removed, Some(prior)) => remove_items(text, pointer, prior),
            _ => Some(text.to_owned()),
        }
    }
}

/// The actions that write each file, under the file's real path, in the order the actions name the
/// files.
fn writes_by_file(actions: &[EntryAction]) -> io::Result<Vec<(PathBuf, Vec<&EntryAction>)>> {
    let mut files: Vec<(PathBuf, Vec<&EntryAction>)> = Vec::new();
    for action in actions.iter().filter(|action| action.change.writes()) {
        let real = real_path_of(&action.entry.path)?;
        match files.iter_mut().find(|(path, _)| *path == real) {
            Some((_, own)) => own.push(action),
            None => files.push((real, vec![action])),
        }
    }
    Ok(files)
}

/// The real paths of the files the actions write, each once, in the order the actions name them.
#[cfg(any(
    feature = "agent-hooks",
    feature = "service",
    feature = "completion",
    feature = "skills",
    feature = "manpage"
))]
pub(super) fn written_entry_files(actions: &[EntryAction]) -> io::Result<Vec<PathBuf>> {
    Ok(writes_by_file(actions)?
        .into_iter()
        .map(|(real, _)| real)
        .collect())
}

/// Carries out every action on the file at `path` in one write, from the bytes the plan read. The
/// text goes to a staging file, and right before its rename the file must still hold those bytes,
/// or nothing when it is new.
fn apply_file(
    path: &Path,
    real: &Path,
    found: &JsonFileRead,
    actions: &[&EntryAction],
) -> Result<(), InstallationError> {
    let changed = || json_file_changed(path);
    let (source, encoding, mode) = match found {
        JsonFileRead::Text(content) => (
            content.text.as_str(),
            content.encoding,
            fs::metadata(real)?.permissions().mode() & PERMISSION_BITS,
        ),
        _ => (NEW_FILE, StartupEncoding::Utf8, CREATED_MODE),
    };
    // Every edit is written in the layout of the file as found.
    let layout = Layout::of(source);
    let text = actions
        .iter()
        .try_fold(source.to_owned(), |text, action| {
            action.edit(&text, &layout)
        })
        .ok_or_else(changed)?;
    let unchanged = || -> Result<(), InstallationError> {
        let same = match found {
            JsonFileRead::Text(_) => read_json_file(path)? == *found,
            _ => !disk::exists(path)?,
        };
        if same { Ok(()) } else { Err(changed().into()) }
    };
    disk::replace_file(
        real,
        &encode(&text, encoding),
        ReplaceOptions::new().mode(mode).before_rename(&unchanged),
    )
}

/// Carries out the actions, one write for each file they change, recording each. A file that
/// changed since it was read, or one another run created first, fails the run unchanged.
pub(super) fn apply_entries(
    actions: &[EntryAction],
    log: Option<&Log>,
) -> Result<(), InstallationError> {
    for (real, own) in writes_by_file(actions)? {
        let Some((path, found)) = own
            .first()
            .and_then(|first| Some((&first.entry.path, first.found.as_deref()?)))
        else {
            continue;
        };
        apply_file(path, &real, found, &own)
            .map_err(|error| error.map_io(|error| write_failure(path, error)))?;
        if let Some(log) = log {
            file_written(log, path);
        }
    }
    Ok(())
}

/// The entry a pending one resolves to, read without writing: the prior value when its file holds
/// it, because a replacement leaves none of it, else the intended one when it holds that, else none.
/// One whose two values are equal, as a held entry's are, stays without its file being read. One
/// whose file the module cannot use stays as it was meant to be, so the plugin meets that file and
/// refuses it before anything is written.
pub(super) fn held_entry(entry: &PendingEntry) -> Result<Option<JsonEntry>, InstallationError> {
    let PendingEntry {
        path,
        pointer,
        prior,
        intended,
    } = entry;
    let same = match (prior, intended) {
        (Some(prior), Some(intended)) => equal_json(prior, intended),
        (None, None) => return Ok(None),
        _ => false,
    };
    let mut candidates = [prior, intended].into_iter().flatten();
    let value = if same {
        intended.as_ref()
    } else {
        let found = read_json_file(path)?;
        match &found {
            JsonFileRead::Absent => None,
            JsonFileRead::Text(content) if is_usable(&content.text, pointer) => {
                candidates.find(|value| holds(&found, pointer, value))
            }
            _ => candidates.next(),
        }
    };
    Ok(value.map(|value| JsonEntry {
        path: path.clone(),
        pointer: pointer.clone(),
        value: value.clone(),
    }))
}

/// Removes the leftover staging files beside a pending entry's real path.
pub(super) fn remove_entry_leftovers(
    entry: &PendingEntry,
    log: Option<&Log>,
) -> Result<(), InstallationError> {
    Ok(disk::remove_staging_files(
        &real_path_of(&entry.path)?,
        log,
    )?)
}
