//! The agent hook entries: the matcher group this version writes for each event and matcher the
//! application declares, a recorded one read back, and the test for a copy the operator changed.

use std::path::Path;

use loomcli_core::Host;
use loomcli_core::inputs::display_word;
use serde_json::{Map, Value};

use super::hook::AgentHook;
use super::types::AgentHookEvent;
use crate::installation::{JsonEntry, equal_json};
use crate::shell_quoting::shell_word;

/// The member of an agent's file that maps each event to its matcher groups.
pub(super) const HOOKS_MEMBER: &str = "hooks";

/// An entry by the event and the matcher that name it, its commands, and its JSON value.
#[derive(Clone, Debug)]
pub(super) struct HookEntry {
    pub(super) event: AgentHookEvent,
    pub(super) matcher: Option<String>,
    pub(super) commands: Vec<String>,
    pub(super) value: Value,
}

/// An entry the installation record lists, with the record's own entry.
#[derive(Clone, Debug)]
pub(super) struct RecordedEntry {
    pub(super) entry: HookEntry,
    pub(super) recorded: JsonEntry,
}

/// The program's words, to compare and to show. A word outside UTF-8 shows each such byte as
/// `\xFF`, so its command differs from the replaced text an older install wrote. It equals the
/// command of a path that spells `\xFF` out. An install refuses such a word before it writes one.
fn program_words(host: &Host) -> Vec<String> {
    host.program_os()
        .iter()
        .map(|word| display_word(word))
        .collect()
}

/// Words as the one string an agent hands to a shell.
fn command_line<'a>(words: impl IntoIterator<Item = &'a String>) -> String {
    words
        .into_iter()
        .map(|word| shell_word(word))
        .collect::<Vec<_>>()
        .join(" ")
}

/// A hook's command handler, its members in the order the entry is written.
fn handler_of(command: &str, hook: &AgentHook) -> Value {
    let mut handler = Map::new();
    handler.insert("type".into(), "command".into());
    handler.insert("command".into(), command.into());
    if let Some(seconds) = hook.timeout_seconds {
        handler.insert("timeout".into(), seconds.into());
    }
    if let Some(message) = &hook.status_message {
        handler.insert("statusMessage".into(), message.as_str().into());
    }
    Value::Object(handler)
}

/// The entries this version writes, in the order each event and matcher first appears: a handler
/// for each of the pair's hooks, a repeated one once.
pub(super) fn declared_entries(host: &Host, hooks: &[AgentHook]) -> Vec<HookEntry> {
    let program = program_words(host);
    let mut entries: Vec<(HookEntry, Vec<Value>)> = Vec::new();
    for hook in hooks {
        let command = command_line(program.iter().chain(&hook.run));
        let handler = handler_of(&command, hook);
        let at = entries
            .iter()
            .position(|(entry, _)| entry.event == hook.event && entry.matcher == hook.matcher)
            .unwrap_or_else(|| {
                let entry = HookEntry {
                    event: hook.event,
                    matcher: hook.matcher.clone(),
                    commands: Vec::new(),
                    value: Value::Null,
                };
                entries.push((entry, Vec::new()));
                entries.len() - 1
            });
        let (entry, handlers) = &mut entries[at];
        if !handlers.contains(&handler) {
            entry.commands.push(command);
            handlers.push(handler);
        }
    }
    entries
        .into_iter()
        .map(|(entry, handlers)| {
            let mut group = Map::new();
            if let Some(matcher) = &entry.matcher {
                group.insert("matcher".into(), matcher.as_str().into());
            }
            group.insert("hooks".into(), Value::Array(handlers));
            HookEntry {
                value: Value::Object(group),
                ..entry
            }
        })
        .collect()
}

/// The matcher of a matcher group, none when it holds none.
fn matcher_of(group: &Map<String, Value>) -> Option<&str> {
    group.get("matcher")?.as_str()
}

/// The command of each handler a matcher group holds, whatever else it holds.
fn commands_of(group: &Map<String, Value>) -> Vec<&str> {
    group
        .get("hooks")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|handler| handler.as_object()?.get("command")?.as_str())
        .collect()
}

impl RecordedEntry {
    /// The entry a recorded JSON entry holds, or `None` for one this plugin does not write.
    pub(super) fn of(recorded: JsonEntry) -> Option<Self> {
        let [member, event] = recorded.pointer.as_slice() else {
            return None;
        };
        if member != HOOKS_MEMBER {
            return None;
        }
        let group = recorded.value.as_object()?;
        Some(Self {
            entry: HookEntry {
                event: AgentHookEvent::named(event)?,
                matcher: matcher_of(group).map(str::to_owned),
                commands: commands_of(group).into_iter().map(str::to_owned).collect(),
                value: recorded.value.clone(),
            },
            recorded,
        })
    }
}

/// What tells that a command runs this application: its words, and its program file's name.
struct Program {
    line: String,
    name: String,
}

impl Program {
    /// The program's file is the last word of `host.program`, after a runtime that starts it.
    fn of(host: &Host) -> Self {
        let program = program_words(host);
        Self {
            line: command_line(&program),
            name: program
                .last()
                .and_then(|word| Path::new(word).file_name())
                .map(|name| name.to_string_lossy().into_owned())
                .unwrap_or_default(),
        }
    }

    /// Whether a word, its quotes taken out, is the program file's name or a path that ends in it.
    fn is_named_by(&self, word: &str) -> bool {
        let bare = word.replace(['"', '\''], "");
        bare.strip_suffix(self.name.as_str())
            .is_some_and(|folder| folder.is_empty() || folder.ends_with('/'))
    }

    /// Whether a command is a recorded one with more around it, or one that runs this application.
    fn runs(&self, command: &str, recorded: &HookEntry) -> bool {
        recorded
            .commands
            .iter()
            .any(|own| command.contains(own.as_str()))
            || command.contains(&self.line)
            || command.split(' ').any(|word| self.is_named_by(word))
    }
}

/// Whether an event's items hold one equal to an entry.
pub(super) fn holds_equal(items: &[Value], entry: &HookEntry) -> bool {
    items.iter().any(|item| equal_json(item, &entry.value))
}

/// Whether an event's items hold a copy of a recorded entry the operator changed: none equals the
/// recorded entry, and one with its matcher, other than this version's own `declared`, runs this
/// application.
pub(super) fn holds_changed_copy(
    items: &[Value],
    recorded: &HookEntry,
    declared: Option<&HookEntry>,
    host: &Host,
) -> bool {
    let program = Program::of(host);
    !holds_equal(items, recorded)
        && items.iter().any(|item| {
            item.as_object().is_some_and(|group| {
                matcher_of(group) == recorded.matcher.as_deref()
                    && group.contains_key("matcher") == recorded.matcher.is_some()
                    && !declared.is_some_and(|declared| equal_json(item, &declared.value))
                    && commands_of(group)
                        .into_iter()
                        .any(|command| program.runs(command, recorded))
            })
        })
}
