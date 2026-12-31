/*
 * A folder the records of both targets list, as when `~/.claude/skills` links to `~/.agents/skills`.
 * A child deletes it only when it removes the skill for both, and otherwise releases it from the
 * target it acts for, so a command for one target never takes a skill from the other.
 */
import { dirname } from 'node:path';

import { FatalError } from '@loomcli/core';

import { exists, realPath } from '../installation/disk.js';
import { checkInstall, install, listedFolders } from '../installation/files.js';
import { changedReferences } from '../installation/folders.js';
import type { RecordedFolder } from '../installation/record.js';
import { skillOf } from './choice.js';
import type { ChildRun } from './global.js';
import { skillsPhrase } from './phrases.js';
import { isIdle } from './target-plan.js';
import type { Releasing, Removing, Wanted } from './target-plan.js';
import { realFolder, recordName, skillsDirectory, targets } from './targets.js';
import type { Target } from './targets.js';
import { uninstallStep } from './wording.js';

/** The count of an empty list. */
const none = 0;

/** What a child does about the folders both targets record. */
interface Shared {
  /** The targets the child acts for, each folder it leaves to the other target released. */
  readonly targets: readonly Wanted[];
  /** What it removes and releases at a target it does not act for, once it acted for its own. */
  readonly beside: readonly Wanted[];
  /** What it records again at the other target, before it acts. */
  readonly again: readonly { readonly target: Target; readonly folder: RecordedFolder }[];
}

/** One folder both targets record, by the entry of each. */
interface Pair {
  readonly own: RecordedFolder;
  readonly other: RecordedFolder;
}

/** Whether a record marks command references in a folder, and so can say whether they changed. */
const marks = ({ files }: RecordedFolder): boolean =>
  files?.some(({ generated }) => generated === true) === true;

const isChanged = (folder: RecordedFolder): boolean => changedReferences(folder).length > none;

/**
 * Whether someone changed a folder both targets record: at least one record marks command references
 * in it, and every one that does finds them changed. A record that is only out of date is overruled.
 */
function isModified({ other, own }: Pair): boolean {
  const marking = [own, other].filter(marks);
  return marking.length > none && marking.every(isChanged);
}

/**
 * What a path resolves to, or none when it cannot be resolved, as below a folder the run's user may
 * not search or a link that leads to itself. Such a path reaches no folder the two targets share.
 */
function resolved(resolve: () => string): string | undefined {
  try {
    return resolve();
  } catch {
    return undefined;
  }
}

/** Whether two recorded paths are one folder: one path, or one name in one real directory. */
function isSame(first: string, second: string): boolean {
  if (first === second) {
    return true;
  }
  if (skillOf({ path: first }) !== skillOf({ path: second })) {
    return false;
  }
  const real = resolved(() => realFolder(first));
  return real !== undefined && real === resolved(() => realFolder(second));
}

/** The entry a target's record holds of a folder another record lists, by the same path or another. */
function sameFolder(
  folder: RecordedFolder,
  recorded: readonly RecordedFolder[],
): RecordedFolder | undefined {
  return recorded.find((held) => isSame(held.path, folder.path));
}

const otherOf = (target: Target): Target => targets.find((other) => other !== target) ?? target;

/** The line of a folder the child leaves to the other target. */
function leftTo(target: Target, pair: Pair): NonNullable<Releasing['say']> {
  const { path } = pair.own;
  if (!exists(path)) {
    return (run) => run.info(skillsPhrase('folderGone', path));
  }
  const step = (run: ChildRun) =>
    uninstallStep(run.name, {
      agent: run.spell.typed(['skills', 'uninstall'], 'agent'),
      skill: skillOf(pair.own),
      target,
    });
  return (run) => {
    const uninstall = step(run);
    if (isModified(pair)) {
      return run.warn(
        uninstall === undefined
          ? skillsPhrase('sharedModifiedWithoutStep', run.name, path, target)
          : skillsPhrase('sharedModifiedKept', run.name, path, target, uninstall),
      );
    }
    return run.info(
      uninstall === undefined
        ? skillsPhrase('sharedWithoutStep', path, target)
        : skillsPhrase('sharedKept', path, target, uninstall),
    );
  };
}

/**
 * What each target does with a folder the child removes for both. One of them deletes it, the first
 * whose own record finds it unmodified, and the other releases it. Neither deletes one someone
 * changed. Either way one line names it by the first target's path.
 */
function removedForBoth(pair: Pair): {
  readonly own: { readonly remove?: Removing; readonly release?: Releasing };
  readonly other: { readonly remove?: Removing; readonly release?: Releasing };
} {
  const shown = pair.own.path;
  const release = { other: { path: pair.other.path }, own: { path: shown } };
  if (isModified(pair)) {
    const say = (run: ChildRun) => run.warn(skillsPhrase('modifiedKept', run.name, shown));
    return { other: { release: release.other }, own: { release: { ...release.own, say } } };
  }
  return isChanged(pair.own)
    ? { other: { remove: { ...pair.other, shown } }, own: { release: release.own } }
    : { other: { release: release.other }, own: { remove: { ...pair.own, shown } } };
}

/** The defined ones of some values. */
const present = <Value>(values: readonly (Value | undefined)[]): Value[] =>
  values.flatMap((value) => (value === undefined ? [] : [value]));

/** The folders of a removal list that no pair covers, which the child removes as any other. */
const unpaired = (
  removing: readonly Removing[],
  paired: readonly RecordedFolder[],
): readonly Removing[] =>
  removing.filter(({ path }) => !paired.some((folder) => folder.path === path));

/** Each folder a target's child removes that the other target's record lists too, with both entries. */
function pairsOf(
  removing: readonly RecordedFolder[],
  recorded: readonly RecordedFolder[],
): readonly Pair[] {
  return removing.flatMap((own) => {
    const other = sameFolder(own, recorded);
    return other === undefined ? [] : [{ other, own }];
  });
}

const isIn = (folder: RecordedFolder, removing: readonly RecordedFolder[]): boolean =>
  removing.some(({ path }) => path === folder.path);

/** A target's plan with each folder of the pairs released to the other target, and its line. */
function leaving(entry: Wanted, target: Target, pairs: readonly Pair[]): Wanted {
  return {
    ...entry,
    releasing: [
      ...entry.releasing,
      ...pairs.map((pair) => ({ path: pair.own.path, say: leftTo(target, pair) })),
    ],
    removing: unpaired(
      entry.removing,
      pairs.map(({ own }) => own),
    ),
  };
}

/**
 * A target's plan that also drops each entry a stopped run left in its file of a folder the other
 * target's plan deletes. Recovery finds such a folder unrecorded while the other target's files are
 * in it, and would record it once it is gone.
 */
function clearing(entry: Wanted, other: Wanted): Wanted {
  const settled = new Set([...entry.recorded, ...entry.releasing].map(({ path }) => path));
  const left = entry.named.filter(
    (path) => !settled.has(path) && other.removing.some((folder) => isSame(path, folder.path)),
  );
  return { ...entry, releasing: [...entry.releasing, ...left.map((path) => ({ path }))] };
}

/** A target's plan with the folders removed for both taken from its removals and put as each says. */
function settling(
  entry: Wanted,
  removing: readonly Removing[],
  removed: readonly { readonly remove?: Removing; readonly release?: Releasing }[],
): Wanted {
  return {
    ...entry,
    releasing: present(removed.map(({ release }) => release)),
    removing: [...removing, ...present(removed.map(({ remove }) => remove))],
  };
}

/** The targets of a child that acts for both, or for one and removes at the other beside it. */
function sharedByBoth(first: Wanted, second: Wanted): readonly [Wanted, Wanted] {
  const pairs = pairsOf(first.removing, second.recorded);
  const both = pairs.filter(({ other }) => isIn(other, second.removing));
  const removed = both.map(removedForBoth);
  const own = unpaired(
    first.removing,
    both.map((pair) => pair.own),
  );
  const others = unpaired(
    second.removing,
    both.map(({ other }) => other),
  );
  const left = pairs.filter((pair) => !both.includes(pair));
  const kept = pairsOf(others, first.recorded).filter(({ other }) => !isIn(other, first.removing));
  const ours = settling(
    first,
    own,
    removed.map((pair) => pair.own),
  );
  const theirs = settling(
    second,
    others,
    removed.map((pair) => pair.other),
  );
  return cleared(
    leaving(ours, second.place.target, left),
    leaving(theirs, first.place.target, kept),
  );
}

/** Two targets' plans, each clearing what a stopped run left of the folders the other deletes. */
const cleared = (first: Wanted, second: Wanted): readonly [Wanted, Wanted] => [
  clearing(first, second),
  clearing(second, first),
];

/** What the other target's file lists of the folders a child removes. */
type Listed = Pick<
  Extract<ReturnType<typeof listedFolders>, { status: 'read' }>,
  'folders' | 'named'
>;

/** The folder a child would remove from the other target's own skills directory, if any. */
function inOwnDirectory(
  { run }: Where,
  target: Target,
  removing: readonly RecordedFolder[],
): RecordedFolder | undefined {
  const directory = skillsDirectory(target, run.host);
  const real = directory === undefined ? undefined : resolved(() => realPath(directory));
  return real === undefined
    ? undefined
    : removing.find(({ path }) => resolved(() => realPath(dirname(path))) === real);
}

/**
 * What the other target's file lists of the folders a child removes, for a child that acts for one
 * target alone. A file it cannot read fails the run when the child would remove a folder from that
 * target's own skills directory, because the target may use it, and lists nothing otherwise.
 */
function foldersOf(where: Where, target: Target, removing: readonly RecordedFolder[]): Listed {
  const { record, run } = where;
  const doubted = () => inOwnDirectory(where, target, removing);
  const concerns = (path: string) => removing.some((folder) => isSame(path, folder.path));
  const read = readOr(
    () => listedFolders({ plugin: recordName(target), record }, concerns),
    () => doubted() === undefined,
  );
  if (read?.status === 'read') {
    return read;
  }
  const folder = read === undefined ? undefined : doubted();
  if (read !== undefined && folder !== undefined) {
    throw new FatalError(
      skillsPhrase('sharedRecordUnreadable', run.name, read.refused.path, target, folder.path),
    );
  }
  return { folders: [], named: [] };
}

/** What a read answers, or none when it fails and the failure may be passed over. */
function readOr<Value>(read: () => Value, passes: () => boolean): Value | undefined {
  try {
    return read();
  } catch (error) {
    if (passes()) {
      return undefined;
    }
    throw error;
  }
}

/** Where a child runs: the record's directory and the run. */
interface Where {
  readonly record: string;
  readonly run: ChildRun;
}

/**
 * What a child that acts once for a folder both targets reach does: it removes each folder at the
 * other target too, when its record lists it.
 */
function removedBeside(entry: Wanted, target: Target, { folders, named }: Listed): Shared {
  const recorded = named.map(
    (path): RecordedFolder => folders.find((folder) => folder.path === path) ?? { path },
  );
  const [own, beside] = sharedByBoth(entry, {
    named: [],
    pending: false,
    place: { directory: entry.place.directory, target },
    recorded,
    releasing: [],
    removing: recorded,
    wanted: [],
  });
  return { again: [], beside: isIdle(beside) ? [] : [beside], targets: [own] };
}

/**
 * What a child given one target does: it releases each folder the other target's record lists, and
 * first records again each one its own record knows and the other's is out of date for, so the step
 * its line gives removes a folder nobody changed.
 */
function releasedByOne(entry: Wanted, target: Target, recorded: readonly RecordedFolder[]): Shared {
  const pairs = pairsOf(entry.removing, recorded);
  return {
    again: pairs
      .filter(({ other, own }) => marks(own) && !isChanged(own) && isChanged(other))
      .map(({ other, own }) => ({ folder: { ...own, path: other.path }, target })),
    beside: [],
    targets: [leaving(entry, target, pairs)],
  };
}

/**
 * What a child does about the folders both targets record, planned before anything changes. A child
 * acts once when both targets reach one skills directory and it acts for the first alone.
 */
function sharePlans(where: Where, acting: readonly Wanted[], actsOnce: boolean): Shared {
  const [first, second] = acting;
  if (first !== undefined && second !== undefined) {
    return { again: [], beside: [], targets: sharedByBoth(first, second) };
  }
  if (first === undefined || first.removing.length === none) {
    return { again: [], beside: [], targets: acting };
  }
  const target = otherOf(first.place.target);
  const listed = foldersOf(where, target, first.removing);
  return actsOnce
    ? removedBeside(first, target, listed)
    : releasedByOne(first, target, listed.folders);
}

/** The install that records folders again in the other target's record, and writes none. */
function againOf(record: string, { folder, target }: Shared['again'][number]) {
  return { files: [], plugin: recordName(target), record, recordAgain: [folder] };
}

/** The module's reads and checks of the folders a child records again. */
function checkAgain(record: string, { again }: Shared): void {
  for (const entry of again) {
    checkInstall(againOf(record, entry));
  }
}

/** Records again, in the other target's record, the files the released folders hold. */
function recordAgain({ record, run }: Where, { again }: Shared): void {
  for (const entry of again) {
    install({ ...againOf(record, entry), log: run.log, signal: run.signal });
  }
}

export { checkAgain, recordAgain, sharePlans };
export type { Shared };
