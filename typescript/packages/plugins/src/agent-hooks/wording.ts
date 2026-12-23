/*
 * The wording the agent hooks plugin's sentences share. `tests/message-voice.test.ts` reads this
 * module as a message module.
 */
import { escapeControlCharacters } from '@loomcli/core';

import { shown } from '../wording.js';

/** The three children of `hooks`. */
type Child = 'install' | 'status' | 'uninstall';

/** The event and matcher an entry is named by. */
interface EntryName {
  /** The event, spelled as the agents spell it. */
  readonly event: string;
  /** The matcher, absent when the entry has none. */
  readonly matcher?: string | undefined;
}

/** An entry's name in marked text: `SessionStart (startup)`, or the event alone. */
function entryName({ event, matcher }: EntryName): string {
  return matcher === undefined ? shown(event) : `${shown(event)} (${shown(matcher)})`;
}

/** An entry's name after its article: `a SessionEnd`, `an Interrupt`. */
function anEntry(entry: EntryName): string {
  return entry.event === 'Interrupt' ? `an ${entryName(entry)}` : `a ${entryName(entry)}`;
}

/** A child's own words in marked text, such as `notes hooks install`. */
function childWords(name: string, child: Child): string {
  return `${shown(name)} hooks ${child}`;
}

/** A child's own words in the plain text of a note. */
function plainChildWords(name: string, child: Child): string {
  return `${escapeControlCharacters(name)} hooks ${child}`;
}

/** What a child cannot do with a file it cannot use. */
function purposeOf(child: Child): string {
  return child === 'status' ? 'report on its agent hooks' : 'change its agent hooks';
}

export { anEntry, childWords, entryName, plainChildWords, purposeOf };
export type { Child, EntryName };
