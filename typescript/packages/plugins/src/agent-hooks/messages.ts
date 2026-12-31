/*
 * The operator sentences of the agent hooks plugin. `tests/message-voice.test.ts` holds this
 * module to the failure message voice.
 */
import { escapeControlCharacters } from '@loomcli/core';

import { shown, shownPath } from '../wording.js';
import { anEntry, childWords, entryName, plainChildWords, purposeOf } from './wording.js';
import type { Child, EntryName } from './wording.js';

/** The checks every child makes first. */
function hooksNotOnWindows(name: string, child: Child): string {
  return `${childWords(name, child)} works with claude and codex on Linux and macOS. Add the hook to your agent's settings yourself.`;
}

function hooksRecordUnreadable(name: string, record: string, child: Child): string {
  return child === 'status'
    ? `${shownPath(record)} cannot be read, so ${shown(name)} cannot tell which entries it added. Remove it, then run ${childWords(name, 'install')} again.`
    : `${shownPath(record)} cannot be read, so ${shown(name)} will not change the entries it lists. Remove it, then run ${childWords(name, child)} again.`;
}

/** An agent's file the child cannot use. */
function agentFileNotFile(name: string, file: string, child: Child): string {
  return `${shownPath(file)} is not a file, so ${shown(name)} cannot ${purposeOf(child)}. Remove it, then run ${childWords(name, child)} again.`;
}

function agentFileNotUtf8(name: string, file: string, child: Child): string {
  return `${shownPath(file)} is not UTF-8, so ${shown(name)} cannot ${purposeOf(child)}. Save it as UTF-8, then run ${childWords(name, child)} again.`;
}

function agentFileInvalid(
  name: string,
  file: { readonly path: string; readonly line: number; readonly column: number },
  child: Child,
): string {
  return `${shownPath(file.path)} is not valid JSON at line ${String(file.line)}, column ${String(file.column)}, so ${shown(name)} cannot ${purposeOf(child)}. Correct its syntax, then run ${childWords(name, child)} again.`;
}

function agentFileNotObject(name: string, file: string, child: Child): string {
  return `${shownPath(file)} does not hold a JSON object, so ${shown(name)} cannot ${purposeOf(child)}. Write its settings as one JSON object, then run ${childWords(name, child)} again.`;
}

function hooksMemberNotObject(name: string, file: string, child: Child): string {
  return `The hooks member of ${shownPath(file)} is not a JSON object, so ${shown(name)} cannot ${purposeOf(child)}. Correct it, then run ${childWords(name, child)} again.`;
}

function eventMemberNotArray(
  name: string,
  member: { readonly event: string; readonly file: string },
  child: Child,
): string {
  return `The hooks.${shown(member.event)} member of ${shownPath(member.file)} is not an array, so ${shown(name)} cannot ${purposeOf(child)}. Correct it, then run ${childWords(name, child)} again.`;
}

/** The agents a child does not act on. */
function hooksAgentMissing(name: string, agent: string, directory: string, option: string): string {
  return `${childWords(name, 'install')} cannot add its hooks for ${shown(agent)}, because ${shownPath(directory)} does not exist. Install ${shown(agent)} and start it once, or leave out ${shown(option)}.`;
}

function noHooksAgent(name: string, claude: string, codex: string): string {
  return `${childWords(name, 'install')} found no agent to add its hooks to, because neither ${shownPath(claude)} nor ${shownPath(codex)} exists. Install claude or codex and start it once, then run ${childWords(name, 'install')} again.`;
}

function skippedHooksAgent(agent: string, directory: string): string {
  return `Skipped ${shown(agent)}, because ${shownPath(directory)} does not exist.`;
}

/** The lines after an install or an uninstall. */
const reviewNewHook =
  'Codex runs a new or changed hook only after you review it. Start codex and open /hooks to review it.';
const reviewAfterRemoval =
  "Codex keeps an approval by a hook's place in its file, so a hook listed after the one removed may need your review again. Start codex and open /hooks to check.";
const startNewSession = 'Start a new agent session to use it.';

function hooksBuildNote(name: string, build: string): string {
  return `${shown(name)} is a ${shown(build)} build, so the hooks run it from this checkout. Run hooks install from an installed ${shown(name)} to add that one instead.`;
}

function noHooksToRemove(name: string, agent: string | undefined): string {
  return `${childWords(name, 'install')} added no hook to ${agent === undefined ? 'any agent' : shown(agent)}, so there is nothing to remove.`;
}

/** The lines of the install and uninstall view, one for each change. */
function hookAdded(entry: EntryName, file: string, agent: string): string {
  return `Added the ${entryName(entry)} hook to ${shownPath(file)} for ${shown(agent)}.`;
}

function hookUpdated(entry: EntryName, file: string, agent: string): string {
  return `Updated the ${entryName(entry)} hook in ${shownPath(file)} for ${shown(agent)}.`;
}

function hookUnchanged(entry: EntryName, file: string): string {
  return `The ${entryName(entry)} hook in ${shownPath(file)} is unchanged.`;
}

function hookFound(name: string, entry: EntryName, file: string): string {
  return `${shownPath(file)} already holds the ${entryName(entry)} hook, which ${childWords(name, 'install')} did not add, so it is left as it is.`;
}

function hookKept(name: string, entry: EntryName, file: string): string {
  return `The ${entryName(entry)} hook in ${shownPath(file)} changed since ${childWords(name, 'install')} added it, so it is left as it is. Remove it from the file, then run ${childWords(name, 'install')} again to add this version's.`;
}

function hookLeftInPlace(name: string, entry: EntryName, file: string): string {
  return `The ${entryName(entry)} hook in ${shownPath(file)} changed since ${childWords(name, 'install')} added it, so it was left in place. Remove it from the file yourself.`;
}

function hookRemoved(entry: EntryName, file: string): string {
  return `Removed the ${entryName(entry)} hook from ${shownPath(file)}.`;
}

function hookGone(entry: EntryName, file: string): string {
  return `${shownPath(file)} no longer holds the ${entryName(entry)} hook.`;
}

/** The lines of a recorded entry this version does not write, after the rows of status. */
function unwrittenHook(
  name: string,
  entry: EntryName,
  at: { readonly agent: string; readonly file: string; readonly option: string },
): string {
  return `${childWords(name, 'install')} added ${anEntry(entry)} hook to ${shownPath(at.file)} that this version does not write. Run ${childWords(name, 'install')} ${shown(at.option)} ${shown(at.agent)} to remove it.`;
}

function unwrittenHookWithoutStep(name: string, entry: EntryName, file: string): string {
  return `${childWords(name, 'install')} added ${anEntry(entry)} hook to ${shownPath(file)} that this version does not write.`;
}

function unwrittenHookChanged(name: string, entry: EntryName, file: string): string {
  return `${childWords(name, 'install')} added ${anEntry(entry)} hook to ${shownPath(file)} that this version does not write, and it changed since, so ${childWords(name, 'install')} will leave it in place. Remove it from the file yourself.`;
}

/** The notes of a status row, plain text the view escapes whole. */
function missingHookNote(name: string, agent: string, option: string): string {
  return `Run ${plainChildWords(name, 'install')} ${escapeControlCharacters(option)} ${escapeControlCharacters(agent)} to add it.`;
}

function staleHookNote(name: string, agent: string, option: string): string {
  return `Run ${plainChildWords(name, 'install')} ${escapeControlCharacters(option)} ${escapeControlCharacters(agent)} to bring it up to date.`;
}

function modifiedHookNote(name: string, agent: string, option: string): string {
  return `It changed since ${plainChildWords(name, 'install')} added it, so ${plainChildWords(name, 'install')} will leave it as it is. Remove it from the file, then run ${plainChildWords(name, 'install')} ${escapeControlCharacters(option)} ${escapeControlCharacters(agent)} to add this version's.`;
}

function unrecordedHookNote(name: string): string {
  return `${plainChildWords(name, 'install')} did not add it, so ${plainChildWords(name, 'uninstall')} will leave it in place.`;
}

const reviewHookNote =
  'Codex runs a new or changed hook only after you review it. If this one has not run, start codex and open /hooks to review it.';

/** The labels of the status view. */
const hookFileLabel = 'file';
const hookCommandLabel = 'command';
const hookNoteLabel = 'note';

export {
  agentFileInvalid,
  agentFileNotFile,
  agentFileNotObject,
  agentFileNotUtf8,
  eventMemberNotArray,
  hookAdded,
  hookCommandLabel,
  hookFileLabel,
  hookFound,
  hookGone,
  hookKept,
  hookLeftInPlace,
  hookNoteLabel,
  hookRemoved,
  hooksAgentMissing,
  hooksBuildNote,
  hooksMemberNotObject,
  hooksNotOnWindows,
  hooksRecordUnreadable,
  hookUnchanged,
  hookUpdated,
  missingHookNote,
  modifiedHookNote,
  noHooksAgent,
  noHooksToRemove,
  reviewAfterRemoval,
  reviewHookNote,
  reviewNewHook,
  skippedHooksAgent,
  staleHookNote,
  startNewSession,
  unrecordedHookNote,
  unwrittenHook,
  unwrittenHookWithoutStep,
  unwrittenHookChanged,
};
