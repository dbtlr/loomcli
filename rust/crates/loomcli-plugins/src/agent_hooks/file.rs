//! One agent's file as a child reads it: judged usable before anything is written, and then asked
//! for the items of an event. An item is never judged, whatever it holds.

use std::path::{Path, PathBuf};

use loomcli_core::{Error, FatalError};
use serde_json::{Map, Value};

use super::entry::HOOKS_MEMBER;
use super::types::AgentHookEvent;
use super::{Child, messages};
use crate::installation::{InstallationError, JsonFileRead, NotFile, read_json_file, read_strict};
use crate::position::position_at;

/// Who reads a file, for the sentence of one it cannot use.
#[derive(Clone, Copy)]
pub(super) struct Reader<'a> {
    pub(super) name: &'a str,
    pub(super) child: Child,
}

/// One file a child reads, with the events it reads there.
struct EventFile {
    path: PathBuf,
    events: Vec<(AgentHookEvent, Vec<Value>)>,
}

/// The files a child reads, each once.
#[derive(Default)]
pub(super) struct EventFiles(Vec<EventFile>);

impl EventFiles {
    /// Adds a file, read even when no event is.
    pub(super) fn add_file(&mut self, path: &Path) {
        self.slot(path);
    }

    /// Adds an event of a file.
    pub(super) fn add_event(&mut self, path: &Path, event: AgentHookEvent) {
        let file = self.slot(path);
        if !file.events.iter().any(|(own, _)| *own == event) {
            file.events.push((event, Vec::new()));
        }
    }

    fn slot(&mut self, path: &Path) -> &mut EventFile {
        let at = self
            .0
            .iter()
            .position(|file| file.path == path)
            .unwrap_or_else(|| {
                self.0.push(EventFile {
                    path: path.to_path_buf(),
                    events: Vec::new(),
                });
                self.0.len() - 1
            });
        &mut self.0[at]
    }

    /// Reads every file, in the order added, or refuses the first it cannot use. A link whose file
    /// is gone is refused at `own`, the file an install writes, and holds nothing elsewhere.
    pub(super) fn read(mut self, reader: Reader<'_>, own: Option<&Path>) -> Result<Self, Error> {
        for file in &mut self.0 {
            let mut hooks = hooks_of(reader, &file.path, own != Some(&file.path))?;
            for (event, items) in &mut file.events {
                *items = match hooks.remove(event.as_str()) {
                    None => Vec::new(),
                    Some(Value::Array(items)) => items,
                    Some(_) => {
                        return Err(FatalError::new(messages::event_member_not_array(
                            reader.name,
                            event.as_str(),
                            &file.path,
                            reader.child.word(),
                        ))
                        .into());
                    }
                };
            }
        }
        Ok(self)
    }

    /// The items the event's array holds in a file, none for an event the file lacks.
    pub(super) fn items(&self, path: &Path, event: AgentHookEvent) -> &[Value] {
        self.0
            .iter()
            .find(|file| file.path == path)
            .and_then(|file| file.events.iter().find(|(own, _)| *own == event))
            .map_or(&[], |(_, items)| items)
    }
}

/// The text of an agent's file, none when it does not exist, or the refusal of one that holds none.
/// A link whose file is gone holds none when the file is read for `recorded` entries alone.
fn text_of(reader: Reader<'_>, path: &Path, recorded: bool) -> Result<Option<String>, Error> {
    let (name, child) = (reader.name, reader.child.word());
    let refusal = match read_json_file(path).map_err(InstallationError::from)? {
        JsonFileRead::Text(content) => return Ok(Some(content.text)),
        JsonFileRead::Absent => return Ok(None),
        JsonFileRead::NotFile(NotFile::Link) if recorded => return Ok(None),
        JsonFileRead::NotFile(_) => messages::agent_file_not_file(name, path, child),
        JsonFileRead::UnknownEncoding => messages::agent_file_not_utf8(name, path, child),
    };
    Err(FatalError::new(refusal).into())
}

/// The file's `hooks` member, an empty one when it has none, or the refusal of its shape.
fn hooks_of(reader: Reader<'_>, path: &Path, recorded: bool) -> Result<Map<String, Value>, Error> {
    let (name, child) = (reader.name, reader.child.word());
    let Some(text) = text_of(reader, path, recorded)? else {
        return Ok(Map::new());
    };
    let settings = read_strict(&text).map_err(|offset| {
        let at = position_at(&text, offset);
        FatalError::new(messages::agent_file_invalid(
            name, path, at.line, at.column, child,
        ))
    })?;
    let Value::Object(mut settings) = settings else {
        return Err(FatalError::new(messages::agent_file_not_object(name, path, child)).into());
    };
    match settings.remove(HOOKS_MEMBER) {
        None => Ok(Map::new()),
        Some(Value::Object(hooks)) => Ok(hooks),
        Some(_) => {
            Err(FatalError::new(messages::hooks_member_not_object(name, path, child)).into())
        }
    }
}
