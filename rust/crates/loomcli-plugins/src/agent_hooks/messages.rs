//! The sentences of the agent hooks plugin.

use std::path::Path;

use loomcli_core::escape_control_characters;

use super::wording::{an_entry, child_words, entry_name, plain_child_words, purpose_of};
use crate::wording::{shown, shown_path};

#[loomcli_core::messages(module = "agent_hooks")]
mod sentences {
    /// A child on `win32`.
    pub(super) fn not_on_windows(name: &str, child: &str) -> String {
        format!(
            "{} works with claude and codex on Linux and macOS. Add the hook to your agent's settings yourself.",
            child_words(name, child)
        )
    }

    /// A plugin's file `install` or `uninstall` cannot read.
    pub(super) fn record_unreadable(name: &str, record: &Path, child: &str) -> String {
        format!(
            "{} cannot be read, so {} will not change the entries it lists. Remove it, then run {} again.",
            shown_path(record),
            shown(name),
            child_words(name, child)
        )
    }

    /// A plugin's file `status` cannot read.
    pub(super) fn status_record_unreadable(name: &str, record: &Path) -> String {
        format!(
            "{} cannot be read, so {} cannot tell which entries it added. Remove it, then run {} again.",
            shown_path(record),
            shown(name),
            child_words(name, "install")
        )
    }

    /// An agent's file the child cannot use.
    pub(super) fn agent_file_not_file(name: &str, file: &Path, child: &str) -> String {
        format!(
            "{} is not a file, so {} cannot {}. Remove it, then run {} again.",
            shown_path(file),
            shown(name),
            purpose_of(child),
            child_words(name, child)
        )
    }

    pub(super) fn agent_file_not_utf8(name: &str, file: &Path, child: &str) -> String {
        format!(
            "{} is not UTF-8, so {} cannot {}. Save it as UTF-8, then run {} again.",
            shown_path(file),
            shown(name),
            purpose_of(child),
            child_words(name, child)
        )
    }

    pub(super) fn agent_file_invalid(
        name: &str,
        file: &Path,
        line: usize,
        column: usize,
        child: &str,
    ) -> String {
        format!(
            "{} is not valid JSON at line {line}, column {column}, so {} cannot {}. Correct its syntax, then run {} again.",
            shown_path(file),
            shown(name),
            purpose_of(child),
            child_words(name, child)
        )
    }

    pub(super) fn agent_file_not_object(name: &str, file: &Path, child: &str) -> String {
        format!(
            "{} does not hold a JSON object, so {} cannot {}. Write its settings as one JSON object, then run {} again.",
            shown_path(file),
            shown(name),
            purpose_of(child),
            child_words(name, child)
        )
    }

    pub(super) fn hooks_member_not_object(name: &str, file: &Path, child: &str) -> String {
        format!(
            "The hooks member of {} is not a JSON object, so {} cannot {}. Correct it, then run {} again.",
            shown_path(file),
            shown(name),
            purpose_of(child),
            child_words(name, child)
        )
    }

    pub(super) fn event_member_not_array(
        name: &str,
        event: &str,
        file: &Path,
        child: &str,
    ) -> String {
        format!(
            "The hooks.{} member of {} is not an array, so {} cannot {}. Correct it, then run {} again.",
            shown(event),
            shown_path(file),
            shown(name),
            purpose_of(child),
            child_words(name, child)
        )
    }

    /// The agents a child does not act on.
    pub(super) fn agent_missing(
        name: &str,
        agent: &str,
        directory: &Path,
        agent_option: &str,
    ) -> String {
        let agent = shown(agent);
        format!(
            "{} cannot add its hooks for {agent}, because {} does not exist. Install {agent} and start it once, or leave out {}.",
            child_words(name, "install"),
            shown_path(directory),
            shown(agent_option)
        )
    }

    pub(super) fn no_agent(name: &str, claude: &Path, codex: &Path) -> String {
        let install = child_words(name, "install");
        format!(
            "{install} found no agent to add its hooks to, because neither {} nor {} exists. Install claude or codex and start it once, then run {install} again.",
            shown_path(claude),
            shown_path(codex)
        )
    }

    pub(super) fn skipped_agent(agent: &str, directory: &Path) -> String {
        format!(
            "Skipped {}, because {} does not exist.",
            shown(agent),
            shown_path(directory)
        )
    }

    /// The lines after an install or an uninstall.
    pub(super) const REVIEW_NEW_HOOK: &str = "Codex runs a new or changed hook only after you review it. Start codex and open /hooks to review it.";
    pub(super) const REVIEW_AFTER_REMOVAL: &str = "Codex keeps an approval by a hook's place in its file, so a hook listed after the one removed may need your review again. Start codex and open /hooks to check.";
    pub(super) const START_NEW_SESSION: &str = "Start a new agent session to use it.";

    pub(super) fn build_note(name: &str, build: &str) -> String {
        let name = shown(name);
        format!(
            "{name} is a {} build, so the hooks run it from this checkout. Run hooks install from an installed {name} to add that one instead.",
            shown(build)
        )
    }

    pub(super) fn nothing_to_remove(name: &str, agent: Option<&str>) -> String {
        format!(
            "{} added no hook to {}, so there is nothing to remove.",
            child_words(name, "install"),
            agent.map_or_else(|| "any agent".to_owned(), shown)
        )
    }

    /// The lines of the install and uninstall view, one for each change.
    pub(super) fn hook_added(
        event: &str,
        matcher: Option<&str>,
        file: &Path,
        agent: &str,
    ) -> String {
        format!(
            "Added the {} hook to {} for {}.",
            entry_name(event, matcher),
            shown_path(file),
            shown(agent)
        )
    }

    pub(super) fn hook_updated(
        event: &str,
        matcher: Option<&str>,
        file: &Path,
        agent: &str,
    ) -> String {
        format!(
            "Updated the {} hook in {} for {}.",
            entry_name(event, matcher),
            shown_path(file),
            shown(agent)
        )
    }

    pub(super) fn hook_unchanged(event: &str, matcher: Option<&str>, file: &Path) -> String {
        format!(
            "The {} hook in {} is unchanged.",
            entry_name(event, matcher),
            shown_path(file)
        )
    }

    pub(super) fn hook_found(
        name: &str,
        event: &str,
        matcher: Option<&str>,
        file: &Path,
    ) -> String {
        format!(
            "{} already holds the {} hook, which {} did not add, so it is left as it is.",
            shown_path(file),
            entry_name(event, matcher),
            child_words(name, "install")
        )
    }

    pub(super) fn hook_kept(name: &str, event: &str, matcher: Option<&str>, file: &Path) -> String {
        let install = child_words(name, "install");
        format!(
            "The {} hook in {} changed since {install} added it, so it is left as it is. Remove it from the file, then run {install} again to add this version's.",
            entry_name(event, matcher),
            shown_path(file)
        )
    }

    pub(super) fn hook_left_in_place(
        name: &str,
        event: &str,
        matcher: Option<&str>,
        file: &Path,
    ) -> String {
        format!(
            "The {} hook in {} changed since {} added it, so it was left in place. Remove it from the file yourself.",
            entry_name(event, matcher),
            shown_path(file),
            child_words(name, "install")
        )
    }

    pub(super) fn hook_removed(event: &str, matcher: Option<&str>, file: &Path) -> String {
        format!(
            "Removed the {} hook from {}.",
            entry_name(event, matcher),
            shown_path(file)
        )
    }

    pub(super) fn hook_gone(event: &str, matcher: Option<&str>, file: &Path) -> String {
        format!(
            "{} no longer holds the {} hook.",
            shown_path(file),
            entry_name(event, matcher)
        )
    }

    /// The lines of a recorded entry this version does not write, after the rows of `status`.
    pub(super) fn unwritten_hook(
        name: &str,
        event: &str,
        matcher: Option<&str>,
        agent: &str,
        file: &Path,
        agent_option: &str,
    ) -> String {
        let install = child_words(name, "install");
        format!(
            "{install} added {} hook to {} that this version does not write. Run {install} {} {} to remove it.",
            an_entry(event, matcher),
            shown_path(file),
            shown(agent_option),
            shown(agent)
        )
    }

    pub(super) fn unwritten_hook_without_agent(
        name: &str,
        event: &str,
        matcher: Option<&str>,
        file: &Path,
    ) -> String {
        format!(
            "{} added {} hook to {} that this version does not write.",
            child_words(name, "install"),
            an_entry(event, matcher),
            shown_path(file),
        )
    }

    pub(super) fn unwritten_hook_changed(
        name: &str,
        event: &str,
        matcher: Option<&str>,
        file: &Path,
    ) -> String {
        let install = child_words(name, "install");
        format!(
            "{install} added {} hook to {} that this version does not write, and it changed since, so {install} will leave it in place. Remove it from the file yourself.",
            an_entry(event, matcher),
            shown_path(file)
        )
    }

    /// The notes of a status row, plain text the view escapes whole.
    pub(super) fn missing_note(name: &str, agent: &str, agent_option: &str) -> String {
        format!(
            "Run {} {} {} to add it.",
            plain_child_words(name, "install"),
            escape_control_characters(agent_option),
            escape_control_characters(agent)
        )
    }

    pub(super) fn stale_note(name: &str, agent: &str, agent_option: &str) -> String {
        format!(
            "Run {} {} {} to bring it up to date.",
            plain_child_words(name, "install"),
            escape_control_characters(agent_option),
            escape_control_characters(agent)
        )
    }

    pub(super) fn modified_note(name: &str, agent: &str, agent_option: &str) -> String {
        let install = plain_child_words(name, "install");
        format!(
            "It changed since {install} added it, so {install} will leave it as it is. Remove it from the file, then run {install} {} {} to add this version's.",
            escape_control_characters(agent_option),
            escape_control_characters(agent)
        )
    }

    pub(super) fn unrecorded_note(name: &str) -> String {
        format!(
            "{} did not add it, so {} will leave it in place.",
            plain_child_words(name, "install"),
            plain_child_words(name, "uninstall")
        )
    }

    pub(super) const REVIEW_NOTE: &str = "Codex runs a new or changed hook only after you review it. If this one has not run, start codex and open /hooks to review it.";

    /// The labels of the status view.
    pub(super) const FILE_LABEL: &str = "file";
    pub(super) const COMMAND_LABEL: &str = "command";
    pub(super) const NOTE_LABEL: &str = "note";
}
