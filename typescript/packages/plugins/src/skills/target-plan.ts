/*
 * What a global child does at one target: the skill folders it writes, the recorded ones it removes,
 * and the ones it leaves as they are, planned from the record before anything changes.
 */
import { folderRefusals } from '../installation/files.js';
import type { FolderRefusal, InstalledFolder } from '../installation/files.js';
import { changedReferences, staleFiles } from '../installation/folders.js';
import type { RecordedFolder } from '../installation/record.js';
import { skillOf } from './choice.js';
import type { Place } from './targets.js';
import type { RefusedSkills } from './wording.js';

/** The count of an empty list. */
const none = 0;

/** A folder an install writes, with the name of the skill it holds. */
interface NamedFolder extends InstalledFolder {
  readonly name: string;
}

/** A target's place with the folders its plugin's file records, and whether that file is still `pending`. */
interface Recorded {
  readonly place: Place;
  readonly recorded: readonly RecordedFolder[];
  readonly pending: boolean;
}

/**
 * A recorded target with what a child does there: the folders it writes, the recorded folders it
 * removes, and the paths of the ones it leaves as they are.
 */
interface Wanted extends Recorded {
  readonly wanted: readonly NamedFolder[];
  readonly removing: readonly RecordedFolder[];
  readonly keep: readonly string[];
}

/** A recorded target with the folders it removes, and every other recorded folder kept. */
function wantedAt(
  entry: Recorded,
  wanted: readonly NamedFolder[],
  removes: (folder: RecordedFolder) => boolean,
): Wanted {
  const written = new Set(wanted.map(({ path }) => path));
  const others = entry.recorded.filter(({ path }) => !written.has(path));
  return {
    ...entry,
    keep: others.filter((folder) => !removes(folder)).map(({ path }) => path),
    removing: others.filter(removes),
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
 * the child removes no folder. A `pending` file is never unchanged: the module's install resolves
 * it and removes its leftovers.
 */
function isUnchanged({ pending, recorded, removing, wanted }: Wanted): boolean {
  const priors = new Map(recorded.map((folder) => [folder.path, folder]));
  return (
    !pending &&
    removing.length === none &&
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

/** Whether a child leaves a target no recorded folder, so the module uninstalls what it records. */
function leavesNone({ keep, removing, wanted }: Wanted): boolean {
  return wanted.length === none && keep.length === none && removing.length > none;
}

export type { NamedFolder, Recorded, Wanted };
export { isUnchanged, leavesNone, records, unrecorded, wantedAt };
