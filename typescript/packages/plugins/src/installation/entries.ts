/**
 * The JSON entries of the installed-files module: what an install or uninstall does to each value
 * it lists or recorded in an array of a JSON file the operator owns, and the one write that carries
 * out every change to one file. A held or released entry is decided without reading its file.
 */
import { statSync } from 'node:fs';

import { scanJson } from '@loom/json';
import type { Log } from '@loomcli/core';
import { FatalError } from '@loomcli/core';

import { isRecord } from '../plain-data.js';
import {
  checkStagingFiles,
  exists,
  permissionBits,
  recordLeftovers,
  removeStagingFiles,
  replaceFile,
} from './disk.js';
import {
  appendItem,
  equalJson,
  holdsItem,
  layoutOf,
  removeItems,
  replaceItems,
} from './json-text.js';
import type { Layout } from './json-text.js';
import { installationPhrase } from './phrases.js';
import { writing } from './reach.js';
import type { JsonEntry, PendingEntry } from './record.js';
import { encode, readStartup, realPathOf } from './startup.js';
import type { StartupText } from './startup.js';

/**
 * One entry an install lists, with the recorded entry it stands for, when there is one. A held one
 * leaves that recorded entry as it is, and its file is not read for it.
 */
interface InstalledEntry extends JsonEntry {
  readonly recorded?: JsonEntry | undefined;
  readonly hold?: boolean;
}

/** The entries a run lists, and the recorded ones it drops unread. */
interface EntryListing {
  readonly entries: readonly InstalledEntry[];
  readonly release: readonly JsonEntry[];
}

/**
 * What happened to one entry: `present` is one the operator added, which is never recorded, and
 * `not-held` a recorded one its file no longer holds.
 */
type EntryChange =
  | 'added'
  | 'replaced'
  | 'unchanged'
  | 'present'
  | 'held'
  | 'removed'
  | 'not-held'
  | 'released';

/** An entry's outcome: its new value when it stays recorded or was found, and the recorded one otherwise. */
interface EntryOutcome {
  readonly entry: JsonEntry;
  readonly change: EntryChange;
}

/**
 * What a run does to one entry, with the value recorded before, `null` for none, and what the plan
 * read of its file, which a held or released entry has none of.
 */
interface EntryAction extends EntryOutcome {
  readonly prior: unknown;
  readonly found?: JsonFileRead;
}

/** Why a listed entry's file refuses an install: it resolves to something other than a file or nothing. */
interface EntryRefusal {
  readonly path: string;
  readonly reason: 'link' | 'directory' | 'special';
}

/** What a run plans for its entries, and the refusals of the files it lists. */
interface EntryPlan {
  readonly actions: readonly EntryAction[];
  readonly refused: readonly EntryRefusal[];
}

/** The mode a JSON file the module creates takes, whatever the umask, because it can hold credentials. */
const createdMode = 0o600;

const none = 0;

/** The text of a new file before its entry is added. */
const newFile = '{}\n';

/** A JSON file as the module reads it: nothing, not a regular file, not UTF-8, or its text. */
type JsonFileRead =
  | { readonly kind: 'absent' }
  | { readonly kind: 'not-file'; readonly reason: EntryRefusal['reason'] }
  | { readonly kind: 'unknown-encoding' }
  | { readonly kind: 'text'; readonly content: StartupText };

/**
 * Reads a JSON file through any symbolic link. A path the run cannot reach or read fails naming it.
 */
function readJsonFile(path: string): JsonFileRead {
  const read = readStartup(path);
  if (read.kind === 'unreadable') {
    throw new FatalError(installationPhrase('readUnreadable', path));
  }
  return read;
}

/** Whether some text is strict JSON whose pointer passes through objects to an array or nothing. */
function isUsable(text: string, pointer: readonly string[]): boolean {
  if ('offset' in scanJson(text, 'strict')) {
    return false;
  }
  let value: unknown = JSON.parse(text);
  for (const name of pointer) {
    if (!isRecord(value)) {
      return false;
    }
    if (!Object.hasOwn(value, name)) {
      return true;
    }
    value = value[name];
  }
  return Array.isArray(value);
}

/** Whether two entries are one: the same file, pointer, and value. */
function sameEntry(first: JsonEntry, second: JsonEntry): boolean {
  return (
    first.path === second.path &&
    equalJson(first.pointer, second.pointer) &&
    equalJson(first.value, second.value)
  );
}

const includesEntry = (entries: readonly JsonEntry[], entry: JsonEntry): boolean =>
  entries.some((other) => sameEntry(other, entry));

/** The entry alone, without the recorded one it is paired with. */
const plain = ({ path, pointer, value }: JsonEntry): JsonEntry => ({ path, pointer, value });

/** Whether a read file holds a value at a pointer. A file that is not there holds none. */
function holds(found: JsonFileRead, pointer: readonly string[], value: unknown): boolean {
  return found.kind === 'text' && holdsItem(found.content.text, pointer, value);
}

/** Reads each JSON file once, so one plan judges and changes the same bytes of it. */
function onceReader(): (path: string) => JsonFileRead {
  const reads = new Map<string, JsonFileRead>();
  return (path) => {
    const read = reads.get(path) ?? readJsonFile(path);
    reads.set(path, read);
    return read;
  };
}

/**
 * What an install does to a listed entry: it replaces the recorded value its file still holds when
 * the listed one differs, leaves a value the file holds, recording it when it is paired, and adds
 * any other.
 */
function listedAction(listed: InstalledEntry, read: (path: string) => JsonFileRead): EntryAction {
  const { recorded } = listed;
  if (listed.hold === true && recorded !== undefined) {
    return { change: 'held', entry: recorded, prior: recorded.value };
  }
  return changeOf(plain(listed), recorded, read(listed.path));
}

/** What an install does to an entry it changes, by what its file holds. */
function changeOf(
  entry: JsonEntry,
  recorded: JsonEntry | undefined,
  found: JsonFileRead,
): EntryAction {
  const prior = recorded?.value ?? null;
  if (
    recorded !== undefined &&
    !equalJson(prior, entry.value) &&
    holds(found, entry.pointer, prior)
  ) {
    return { change: 'replaced', entry, found, prior };
  }
  if (holds(found, entry.pointer, entry.value)) {
    return { change: recorded === undefined ? 'present' : 'unchanged', entry, found, prior };
  }
  return { change: 'added', entry, found, prior };
}

/** What a run does to a recorded entry it does not list: release or remove it, or report it gone. */
function unlistedAction(
  recorded: JsonEntry,
  release: readonly JsonEntry[],
  read: (path: string) => JsonFileRead,
): EntryAction {
  const act = (change: EntryChange): EntryAction => ({
    change,
    entry: recorded,
    prior: recorded.value,
  });
  if (includesEntry(release, recorded)) {
    return act('released');
  }
  const found = read(recorded.path);
  const held = holds(found, recorded.pointer, recorded.value);
  return { ...act(held ? 'removed' : 'not-held'), found };
}

/**
 * What a run does to every entry it lists or the plugin's file records, listed ones first, each
 * kind in its own order, and the refusal of each listed file that is not a regular file or nothing.
 */
function planEntries(listing: EntryListing, recorded: readonly JsonEntry[]): EntryPlan {
  const read = onceReader();
  const changing = listing.entries.filter(({ hold }) => hold !== true);
  const refused = [...new Set(changing.map(({ path }) => path))].flatMap((path) => {
    const found = read(path);
    return found.kind === 'not-file' ? [{ path, reason: found.reason }] : [];
  });
  if (refused.length > none) {
    return { actions: [], refused };
  }
  const paired = listing.entries.flatMap((entry) => entry.recorded ?? []);
  const unlisted = recorded.filter((entry) => !includesEntry(paired, entry));
  return {
    actions: [
      ...listing.entries.map((entry) => listedAction(entry, read)),
      ...unlisted.map((entry) => unlistedAction(entry, listing.release, read)),
    ],
    refused,
  };
}

/** What an uninstall does to every recorded entry: release those it names, and remove or report the rest. */
function unlistedEntryActions(
  recorded: readonly JsonEntry[],
  release: readonly JsonEntry[],
): readonly EntryAction[] {
  return planEntries({ entries: [], release }, recorded).actions;
}

/** The changes that write an entry's file. */
const writes: ReadonlySet<EntryChange> = new Set(['added', 'replaced', 'removed']);

/** The changes that leave an entry recorded. */
const records: ReadonlySet<EntryChange> = new Set(['added', 'replaced', 'unchanged', 'held']);

/** The entry an action leaves recorded, if any. */
function committedEntryOf({ change, entry }: EntryAction): JsonEntry[] {
  return records.has(change) ? [entry] : [];
}

/**
 * The pending entry of an action. A released entry has none, so recovery never reads its file, and
 * neither has one the operator added, so recovery never records it.
 */
function pendingEntryOf({ change, entry, prior }: EntryAction): PendingEntry[] {
  if (change === 'released' || change === 'present') {
    return [];
  }
  const { path, pointer, value } = entry;
  return [{ intended: records.has(change) ? value : null, path, pointer, prior }];
}

/** The real paths of the files the actions write, each once, in the order the actions name them. */
function writtenEntryFiles(actions: readonly EntryAction[]): string[] {
  return [
    ...new Set(
      actions.filter(({ change }) => writes.has(change)).map(({ entry }) => realPathOf(entry.path)),
    ),
  ];
}

/** The text every action leaves in a file, each written in the layout of the text the plan read. */
function editedBy(actions: readonly EntryAction[], source: string): string {
  const layout = layoutOf(source);
  return actions.reduce((text, action) => edited(text, action, layout), source);
}

/** The text one action leaves in its file. */
function edited(text: string, { change, entry, prior }: EntryAction, layout: Layout): string {
  const { pointer, value } = entry;
  switch (change) {
    case 'added': {
      return appendItem(text, pointer, { layout, value });
    }
    case 'replaced': {
      return replaceItems(text, pointer, { layout, prior, value });
    }
    case 'removed': {
      return removeItems(text, pointer, prior);
    }
    default: {
      return text;
    }
  }
}

/** The failure of a file whose bytes are not those the run read. */
function changedWhileRead(path: string): FatalError {
  return new FatalError(installationPhrase('jsonFileChanged', path));
}

/** Whether a file still holds the text a run read, in the encoding it was read in. */
function isUnchanged(path: string, { encoding, text }: StartupText): boolean {
  const read = readJsonFile(path);
  return read.kind === 'text' && read.content.text === text && read.content.encoding === encoding;
}

/** Writes a file's new text through a staging file, unless the file changed since it was read. */
function rewrite(path: string, content: StartupText, text: string): void {
  const real = realPathOf(path);
  const mode = statSync(real).mode & permissionBits;
  replaceFile(real, encode(text, content.encoding), {
    beforeRename: () => {
      if (!isUnchanged(path, content)) {
        throw changedWhileRead(path);
      }
    },
    mode,
  });
}

/** Carries out every action on one file in one write, from the bytes the plan read. */
function applyFile(path: string, found: JsonFileRead, actions: readonly EntryAction[]): void {
  if (found.kind === 'text') {
    rewrite(path, found.content, editedBy(actions, found.content.text));
    return;
  }
  replaceFile(path, encode(editedBy(actions, newFile), 'utf8'), {
    beforeRename: () => {
      if (exists(path)) {
        throw changedWhileRead(path);
      }
    },
    mode: createdMode,
  });
}

/**
 * Carries out the actions, one write for each file they change, and answers the paths written. A
 * file that changed since it was read, or one another run created first, fails the run unchanged.
 */
function applyEntries(actions: readonly EntryAction[], written: (path: string) => void): void {
  const changing = actions.filter(({ change }) => writes.has(change));
  for (const real of writtenEntryFiles(changing)) {
    const own = changing.filter(({ entry }) => realPathOf(entry.path) === real);
    const [first] = own;
    if (first?.found !== undefined) {
      const { entry, found } = first;
      const { path } = entry;
      writing(path, () => {
        applyFile(path, found, own);
      });
      written(path);
    }
  }
}

/** What happened to each entry, in the order the run acted. */
function entryOutcomesOf(actions: readonly EntryAction[]): readonly EntryOutcome[] {
  return actions.map(({ change, entry }) => ({ change, entry }));
}

/**
 * The entry a pending one resolves to, read without writing: the prior value when its file holds it,
 * because a replacement leaves none of it, else the intended one when it holds that, else none. One whose two values are equal, as a held
 * entry's are, stays without its file being read. One whose file the module cannot use stays as it
 * was meant to be, so the plugin meets that file and refuses it before anything is written.
 */
function heldEntry({ intended, path, pointer, prior }: PendingEntry): JsonEntry[] {
  const candidates = [prior, intended].filter((value) => value !== null);
  const value = equalJson(intended, prior)
    ? intended
    : heldValue(readJsonFile(path), pointer, candidates);
  return value === undefined || value === null ? [] : [{ path, pointer, value }];
}

/** The first candidate a read file holds, or the first of all when the module cannot use the file. */
function heldValue(
  found: JsonFileRead,
  pointer: readonly string[],
  candidates: readonly unknown[],
): unknown {
  if (found.kind === 'absent') {
    return undefined;
  }
  return found.kind === 'text' && isUsable(found.content.text, pointer)
    ? candidates.find((value) => holds(found, pointer, value))
    : candidates.find(() => true);
}

/** Removes the leftover staging files beside a pending entry's real path, each recorded as removed. */
function removeEntryLeftovers({ path }: PendingEntry, log: Log): void {
  recordLeftovers(log, removeStagingFiles(realPathOf(path)));
}

/** Checks, removing nothing, that `removeEntryLeftovers` can remove what it finds for the entry. */
function checkEntryLeftovers({ path }: PendingEntry): void {
  checkStagingFiles(realPathOf(path));
}

export type { EntryAction, EntryChange, EntryListing, EntryOutcome, InstalledEntry, JsonFileRead };
export {
  applyEntries,
  checkEntryLeftovers,
  committedEntryOf,
  entryOutcomesOf,
  heldEntry,
  pendingEntryOf,
  planEntries,
  readJsonFile,
  removeEntryLeftovers,
  unlistedEntryActions,
  writtenEntryFiles,
};
