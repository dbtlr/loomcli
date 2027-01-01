/*
 * The operator sentences several plugins share. `tests/message-voice.test.ts` holds
 * this module to the failure message voice.
 */
import { escapeControlCharacters } from '@loomcli/core';

import { shown, shownPath } from './wording.js';

function homeNotAbsolute(name: string): string {
  return `${shown(name)} cannot find your home folder because HOME is not an absolute path. Set HOME to an absolute path, then run the command again.`;
}

function recordDirectoryNotAbsolute(name: string, variable: string): string {
  return `${shown(name)} cannot find its installation record because ${shown(variable)} is not an absolute path. Set ${shown(variable)} to an absolute path, then run the command again.`;
}

/** A program path that no text names, in a plugin that writes the command. */
function programNotUtf8(name: string, program: string): string {
  return `${shown(name)} cannot write the command that starts it, because the path of its program, ${shownPath(program)}, is not UTF-8. Move the program to a folder whose path is UTF-8, then run the command again.`;
}

const single = 1;

/** The summary under a records view: how many records it printed. */
function recordCount(count: number): string {
  return `${String(count)} ${count === single ? 'record' : 'records'}`;
}

/** Two names join with `and` alone. */
const pairMembers = 2;
const listStart = 0;
const lastMember = -1;

/** Spellings joined for a sentence, each escaped: `a`, `a and b`, or `a, b, and c`. */
function joined(names: readonly string[]): string {
  const spelled = names.map(escapeControlCharacters);
  if (spelled.length <= pairMembers) {
    return spelled.join(' and ');
  }
  return [spelled.slice(listStart, lastMember).join(', '), spelled.at(lastMember) ?? ''].join(
    ', and ',
  );
}

/** What an option group's sentence adds when a member reads piped stdin, which does not count. */
function caveat(stdin: boolean): string {
  return stdin ? ' (piped stdin does not count)' : '';
}

/** The sentence help and the man page print for an exclusive option group. */
function exclusiveGroup(members: readonly string[], stdin: boolean): string {
  return `Use at most one of ${joined(members)}${caveat(stdin)}.`;
}

/**
 * The sentence help and the man page print for a group of which one option is required. A group a
 * removal left with one option requires that option.
 */
function oneRequiredGroup(members: readonly string[], stdin: boolean): string {
  if (members.length === single) {
    return `Supply ${joined(members)}${caveat(stdin)}.`;
  }
  return `Supply at least one of ${joined(members)}${caveat(stdin)}.`;
}

/** The sentence help and the man page print for a group whose options are used together. */
function requiredTogetherGroup(members: readonly string[], stdin: boolean): string {
  return `Use ${joined(members)} together${caveat(stdin)}.`;
}

/** The sentence help and the man page print for an option that requires others. */
function requiresGroup(option: string, requires: readonly string[], stdin: boolean): string {
  return `Use ${escapeControlCharacters(option)} only with ${joined(requires)}${caveat(stdin)}.`;
}

/** The four shared change-event templates, shown on screen at -v. */
const fileWrittenMessage = 'File written.';
const fileRemovedMessage = 'File removed.';
const programRunMessage = 'Program run.';
const binaryReplacedMessage = 'Binary replaced.';

export {
  binaryReplacedMessage,
  exclusiveGroup,
  fileRemovedMessage,
  fileWrittenMessage,
  homeNotAbsolute,
  oneRequiredGroup,
  programRunMessage,
  recordCount,
  programNotUtf8,
  recordDirectoryNotAbsolute,
  requiredTogetherGroup,
  requiresGroup,
};
