//! The rows of `hooks install` and `hooks uninstall`, and the line each prints.

use std::path::Path;

use loomcli_core::{Phrase, ViewContext, inputs::display_word};

use super::entry::{HookEntry, RecordedEntry};
use super::messages;
use super::survey::Declared;
use super::types::{AgentHookAgent, AgentHookChange, AgentHookChangeKind};
use crate::installation::EntryChange;

/// The row of one entry.
fn row(
    entry: &HookEntry,
    agent: AgentHookAgent,
    file: &Path,
    (change, line): (AgentHookChangeKind, Phrase),
) -> AgentHookChange {
    AgentHookChange {
        agent,
        event: entry.event,
        matcher: entry.matcher.clone(),
        commands: entry.commands.clone(),
        file: display_word(file.as_os_str()),
        change,
        line,
    }
}

/// The row of an entry this version writes, by what the module did to it.
pub(super) fn declared_row(
    name: &str,
    agent: AgentHookAgent,
    file: &Path,
    Declared {
        entry, recorded, ..
    }: &Declared,
    change: EntryChange,
) -> AgentHookChange {
    let (event, matcher) = (entry.event.as_str(), entry.matcher.as_deref());
    let said = match change {
        EntryChange::Replaced => (
            AgentHookChangeKind::Replaced,
            messages::hook_updated(event, matcher, file, agent.as_str()),
        ),
        EntryChange::Unchanged => (
            AgentHookChangeKind::Unchanged,
            messages::hook_unchanged(event, matcher, file),
        ),
        EntryChange::Present => (
            AgentHookChangeKind::Found,
            messages::hook_found(name, event, matcher, file),
        ),
        EntryChange::Held => {
            let kept = recorded.as_ref().map_or(entry, |recorded| &recorded.entry);
            let line = messages::hook_kept(name, event, matcher, file);
            return row(kept, agent, file, (AgentHookChangeKind::Kept, line));
        }
        // The module answers a listed entry with no other change.
        EntryChange::Added
        | EntryChange::Removed
        | EntryChange::NotHeld
        | EntryChange::Released => (
            AgentHookChangeKind::Added,
            messages::hook_added(event, matcher, file, agent.as_str()),
        ),
    };
    row(entry, agent, file, said)
}

/// The row of a recorded entry a run removes, leaves in place, or finds gone.
pub(super) fn unwritten_row(
    name: &str,
    agent: AgentHookAgent,
    RecordedEntry { entry, recorded }: &RecordedEntry,
    change: EntryChange,
) -> AgentHookChange {
    let (event, matcher) = (entry.event.as_str(), entry.matcher.as_deref());
    let file = &recorded.path;
    let said = match change {
        EntryChange::Removed => (
            AgentHookChangeKind::Removed,
            messages::hook_removed(event, matcher, file),
        ),
        EntryChange::Released => (
            AgentHookChangeKind::Kept,
            messages::hook_left_in_place(name, event, matcher, file),
        ),
        _ => (
            AgentHookChangeKind::Gone,
            messages::hook_gone(event, matcher, file),
        ),
    };
    row(entry, agent, file, said)
}

/// The line a row prints.
pub(super) fn text(row: &AgentHookChange, _index: usize, context: &ViewContext) -> String {
    format!("{}\n", context.localize(&row.line))
}

/// Whether a run made one of these changes to an entry at Codex.
pub(super) fn changed_codex(rows: &[AgentHookChange], changes: &[AgentHookChangeKind]) -> bool {
    rows.iter()
        .any(|row| row.agent == AgentHookAgent::Codex && changes.contains(&row.change))
}
