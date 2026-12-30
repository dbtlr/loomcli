/*
 * What a global child does at one target: the skill folders it writes and the recorded ones it removes,
 * planned from the record before anything changes.
 */
import { join } from 'node:path';

import { folderRefusals } from '../installation/files.js';
import type { FolderRefusal, InstalledFolder } from '../installation/files.js';
import { changedReferences, staleFiles } from '../installation/folders.js';
import type { RecordedFolder } from '../installation/record.js';
import { skillOf } from './choice.js';
import type { ChildRun } from './global.js';
import { realFolder } from './targets.js';
import type { Place } from './targets.js';
import type { RefusedSkills } from './wording.js';

/** The count of an empty list. */
const none = 0;

/** A folder an install writes, with the name of the skill it holds. */
interface NamedFolder extends InstalledFolder {
  readonly name: string;
}

/**
 * A target's place with the folders its plugin's file records, whether that file is still `pending`,
 * and every folder a pending one names, whatever recovery makes of it.
 */
interface Recorded {
  readonly place: Place;
  readonly recorded: readonly RecordedFolder[];
  readonly pending: boolean;
  readonly named: readonly string[];
}

/** A recorded folder a child removes, and the path its line names when both targets record it. */
interface Removing extends RecordedFolder {
  readonly shown?: string;
}

/** A recorded folder a child drops from a target's record, with the line it states, if any. */
interface Releasing {
  readonly path: string;
  readonly say?: (run: ChildRun) => Promise<void>;
}

/**
 * A recorded target with what a child does there: the folders it writes, and the recorded folders it
 * removes and releases. The module keeps every other recorded folder, one another run records after
 * this plan included.
 */
interface Wanted extends Recorded {
  readonly wanted: readonly NamedFolder[];
  readonly removing: readonly Removing[];
  readonly releasing: readonly Releasing[];
}

/**
 * The path of a skill's folder at a target: the recorded one when the record lists the same folder
 * by another path, as through a link, so no child takes the one folder for two and removes what it
 * wrote; else the one under the skills directory. Links are read only when the paths differ.
 */
function folderPath(directory: string, name: string, recorded: readonly RecordedFolder[]): string {
  const current = join(directory, name);
  const paths = recorded.filter((folder) => skillOf(folder) === name).map(({ path }) => path);
  return paths.includes(current)
    ? current
    : (paths.find((path) => realFolder(path) === realFolder(current)) ?? current);
}

/**
 * Whether a recorded path reaches a folder the child writes, by the same path or another. A stopped
 * run can leave one folder recorded by two paths. Links are read only for a skill the child writes
 * at another path.
 */
function isWritten(folder: RecordedFolder, wanted: readonly NamedFolder[]): boolean {
  return wanted.some(
    ({ name, path }) =>
      path === folder.path ||
      (name === skillOf(folder) && realFolder(path) === realFolder(folder.path)),
  );
}

/** A recorded target with the folders it writes, and the recorded ones among the rest it removes. */
function wantedAt(
  entry: Recorded,
  wanted: readonly NamedFolder[],
  removes: (folder: RecordedFolder) => boolean,
): Wanted {
  return {
    ...entry,
    releasing: [],
    removing: entry.recorded.filter((folder) => removes(folder) && !isWritten(folder, wanted)),
    wanted,
  };
}

/** Whether the target records a skill, wherever agents read skills from when it was installed. */
function records({ recorded }: Recorded, name: string): boolean {
  return recorded.some((folder) => skillOf(folder) === name);
}

/** The skills whose folders refuse the run at one target, with each refusal. */
interface Refused extends RefusedSkills {
  readonly refusals: readonly FolderRefusal[];
}

/** The refusals of every wanted folder that something other than the record's folder holds. */
function unrecorded(entries: readonly Wanted[]): readonly Refused[] {
  return entries
    .map(({ place, recorded, wanted }) => {
      const refusals = folderRefusals(
        wanted.map(({ path }) => path),
        recorded,
      );
      const paths = new Set(refusals.map(({ path }) => path));
      return {
        refusals,
        skills: wanted.filter(({ path }) => paths.has(path)).map(({ name }) => name),
        target: place.target,
      };
    })
    .filter(({ refusals }) => refusals.length > none);
}

/**
 * Whether every wanted folder is recorded with digests, unchanged references and current files, and
 * the child removes and releases no folder. A `pending` file is never unchanged: the module's install resolves
 * it and removes its leftovers.
 */
function isUnchanged({ pending, recorded, releasing, removing, wanted }: Wanted): boolean {
  const priors = new Map(recorded.map((folder) => [folder.path, folder]));
  return (
    !pending &&
    removing.length + releasing.length === none &&
    wanted.every(({ files, path }) => {
      const prior = priors.get(path);
      return (
        prior?.files !== undefined &&
        changedReferences(prior).length === none &&
        staleFiles(path, files, prior.files).length === none
      );
    })
  );
}

/**
 * Whether a child only removes and releases folders at a target, which the module's uninstall does.
 * One that does nothing there goes to the module's install, which recovers a `pending` file.
 */
function onlyRemoves({ releasing, removing, wanted }: Wanted): boolean {
  return wanted.length === none && removing.length + releasing.length > none;
}

/** Whether a child writes, removes, and releases no folder at a target. */
function isIdle({ releasing, removing, wanted }: Wanted): boolean {
  return wanted.length + removing.length + releasing.length === none;
}

export type { NamedFolder, Recorded, Releasing, Removing, Wanted };
export { folderPath, isIdle, isUnchanged, onlyRemoves, records, unrecorded, wantedAt };
