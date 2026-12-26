/*
 * What the plugin creates on the way to a record: the log file and each missing folder above it, and
 * who they belong to. A run as root gives each one away, so a log in a user's home stays the user's.
 */
import {
  closeSync,
  constants,
  fchmodSync,
  fchownSync,
  fstatSync,
  lchownSync,
  lstatSync,
  mkdirSync,
  openSync,
  readlinkSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs';
import type { Stats } from 'node:fs';
import { basename, dirname, isAbsolute } from 'node:path';

import { stagingPath } from '../installation/disk.js';
import { LoggingError } from './error.js';

/** Who a new file or folder belongs to, and a new file's permission bits. */
interface Ownership {
  /** Whether the run is root's, which alone gives away what it creates. */
  readonly asRoot: boolean;
  /** The configured user ID, or the folder's owner when absent. */
  readonly user: number | undefined;
  /** The configured group ID, or the folder's group when absent. */
  readonly group: number | undefined;
  /** The configured permission bits of a new file, or what the umask leaves when absent. */
  readonly mode: number | undefined;
}

const appending = constants.O_WRONLY | constants.O_APPEND;

const none = -1;
const first = 0;

/** The permission bits a file is created with before the umask, when none are configured. */
const defaultMode = 0o666;

/** The system's code on a runtime error. */
function codeOf(error: unknown): unknown {
  return error instanceof Error ? Reflect.get(error, 'code') : undefined;
}

/** Whether a runtime error says the path, or a folder on it, does not exist. */
function isMissing(error: unknown): boolean {
  return codeOf(error) === 'ENOENT';
}

/**
 * Gives what this run created in `folder` to the configured user and group, or to the folder's, when
 * the run is root's and the system did not already.
 */
function give(
  created: Stats,
  folder: string,
  { ownership, to }: { ownership: Ownership; to: (user: number, group: number) => void },
): void {
  if (!ownership.asRoot) {
    return;
  }
  const { gid, uid } = statSync(folder);
  const { group = gid, user = uid } = ownership;
  if (created.uid !== user || created.gid !== group) {
    to(user, group);
  }
}

/** The folders missing on the way to `folder`, itself included, the outermost first. */
function missingFolders(folder: string): readonly string[] {
  const parent = dirname(folder);
  if (parent === folder || statSync(folder, { throwIfNoEntry: false }) !== undefined) {
    return [];
  }
  return [...missingFolders(parent), folder];
}

/** Whether a folder another process made is at `path` now, after creating it there threw `error`. */
function madeByAnother(error: unknown, path: string): boolean {
  const code = codeOf(error);
  return (code === 'EEXIST' || code === 'ENOTEMPTY') && statSync(path).isDirectory();
}

/** Gives a new file away and sets its bits, or removes it, closes it, and throws what refused. */
function settleFile(descriptor: number, path: string, ownership: Ownership): void {
  try {
    give(fstatSync(descriptor), dirname(path), {
      ownership,
      to: (user, group) => {
        fchownSync(descriptor, user, group);
      },
    });
    if (ownership.mode !== undefined) {
      fchmodSync(descriptor, ownership.mode);
    }
  } catch (error) {
    closeSync(descriptor);
    rmSync(path, { force: true });
    throw error;
  }
}

/** The path the link at `path` names, or `undefined` when no link is there. */
function linkedPath(path: string): string | undefined {
  if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() !== true) {
    return undefined;
  }
  const named = readlinkSync(path);
  // Joining the two would drop a `..` the system resolves after the folder's own links.
  return isAbsolute(named) ? named : `${dirname(path)}/${named}`;
}

/** Opens the file at `path` to append, or answers `undefined` when no file is there. */
function openExisting(path: string): number | undefined {
  try {
    return openSync(path, appending);
  } catch (error) {
    if (isMissing(error)) {
      return undefined;
    }
    throw error;
  }
}

/** Creates the file at `path`, or answers `undefined` when something is there already. */
function openNew(path: string, ownership: Ownership): number | undefined {
  let descriptor = 0;
  try {
    descriptor = openSync(
      path,
      appending | constants.O_CREAT | constants.O_EXCL,
      ownership.mode ?? defaultMode,
    );
  } catch (error) {
    if (codeOf(error) === 'EEXIST') {
      return undefined;
    }
    throw error;
  }
  settleFile(descriptor, path, ownership);
  return descriptor;
}

/** Creates one folder and gives it away, or throws the failure, which names it as `folder`. */
function stageFolder(staged: string, folder: string, ownership: Ownership): void {
  mkdirSync(staged);
  try {
    give(lstatSync(staged), dirname(staged), {
      ownership,
      to: (user, group) => {
        lchownSync(staged, user, group);
      },
    });
  } catch (error) {
    throw new LoggingError('create-directory', { cause: error, path: folder });
  }
}

/** Creates one empty log file, or throws the failure, which names it as `path`. */
function stageFile(staged: string, path: string, ownership: Ownership): void {
  try {
    const descriptor = openNew(staged, ownership);
    if (descriptor !== undefined) {
      closeSync(descriptor);
    }
  } catch (error) {
    throw new LoggingError('append', { cause: error, path });
  }
}

/** A staging path beside `folder`. Joining the two would drop a `..` the system resolves after a link. */
function stagingBeside(folder: string): string {
  return `${dirname(folder)}/${basename(stagingPath(folder))}`;
}

/** Whether a path ends in `.` or `..`, which name a folder that is there once the one before it is. */
function endsInDots(path: string): boolean {
  return ['.', '..'].includes(basename(path));
}

/** What a run creates at once: folders, the outermost first, and the log file. */
interface Placing {
  readonly folders: readonly string[];
  readonly outermost: string;
  /** The log file, or `undefined` when more folders are missing after these. */
  readonly file: string | undefined;
}

/** The missing folders up to a `.` or `..`, and the log file when none is missing after them. */
function placingOf(missing: readonly string[], outermost: string, path: string): Placing {
  const dots = missing.findIndex(endsInDots);
  return dots === none
    ? { file: path, folders: missing, outermost }
    : { file: undefined, folders: missing.slice(first, dots), outermost };
}

/** Creates the folders and the log file under `staging`, each given away. */
function stage(staging: string, { file, folders, outermost }: Placing, ownership: Ownership): void {
  const staged = (place: string): string => `${staging}${place.slice(outermost.length)}`;
  for (const folder of folders) {
    stageFolder(staged(folder), folder, ownership);
  }
  if (file !== undefined) {
    stageFile(staged(file), file, ownership);
  }
}

/**
 * Creates the folders and the log file beside the outermost folder's place, and renames them there
 * at once when each has its owner. So no other run finds a folder that is still root's and leaves
 * what it creates inside to root, and none finds an empty one, which another run's rename would
 * replace while a file is created inside. A folder another process made first stays.
 */
function placeFolders(placing: Placing, ownership: Ownership): void {
  const { outermost } = placing;
  const staging = stagingBeside(outermost);
  try {
    stage(staging, placing, ownership);
    if (statSync(outermost, { throwIfNoEntry: false }) === undefined) {
      renameSync(staging, outermost);
    }
  } catch (error) {
    if (!madeByAnother(error, outermost)) {
      throw error;
    }
  } finally {
    rmSync(staging, { force: true, recursive: true });
  }
}

/** Creates the missing folders and the log file, until no folder is missing. */
function createMissing(path: string, ownership: Ownership): void {
  const missing = missingFolders(dirname(path));
  const [outermost] = missing;
  if (outermost === undefined) {
    return;
  }
  if (!endsInDots(outermost)) {
    placeFolders(placingOf(missing, outermost, path), ownership);
  }
  // Another process may have made only the first of them, and more may follow a `..`.
  createMissing(path, ownership);
}

/**
 * Creates each folder missing on the way to the log at `path`, and the log file with them. It
 * answers the failure, which names the log's folder when a folder could not be created, and
 * otherwise the folder or file that could not be given away.
 */
function createFolders(path: string, ownership: Ownership): LoggingError | undefined {
  try {
    createMissing(path, ownership);
    return undefined;
  } catch (error) {
    return error instanceof LoggingError
      ? error
      : new LoggingError('create-directory', { cause: error, path: dirname(path) });
  }
}

/**
 * Opens the log file to append, creating it in a folder that is there. Only a file this call created
 * changes hands. One another process created first is opened, and one it then rotated away is
 * created again, so only a link to a missing file is left without one. A run that is not root's
 * creates the file the link names. Root creates nothing there, because it would keep the file or
 * hand it over wherever the link points.
 */
function openLog(path: string, ownership: Ownership): number {
  for (;;) {
    const descriptor = openExisting(path) ?? openNew(path, ownership);
    if (descriptor !== undefined) {
      return descriptor;
    }
    const linked = linkedPath(path);
    if (linked !== undefined) {
      // Opening the link again as root throws the system's own error for the missing file.
      return ownership.asRoot ? openSync(path, appending) : openLog(linked, ownership);
    }
  }
}

export type { Ownership };
export { createFolders, isMissing, openLog };
