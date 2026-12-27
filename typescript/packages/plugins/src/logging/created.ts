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
  rmSync,
  rmdirSync,
  statSync,
} from 'node:fs';
import type { Stats } from 'node:fs';
import { dirname, isAbsolute } from 'node:path';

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
  /** Whether the run is the system service, whose folder decides a new file's group. */
  readonly service: boolean;
}

const appending = constants.O_WRONLY | constants.O_APPEND;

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

/** Creates one folder and answers whether this run made it: another process may have, just before. */
function makeFolder(folder: string): boolean {
  try {
    mkdirSync(folder);
    return true;
  } catch (error) {
    if (codeOf(error) === 'EEXIST' && statSync(folder).isDirectory()) {
      return false;
    }
    throw error;
  }
}

/** Gives one new folder away, or removes it and throws the failure, which names it. */
function giveFolder(folder: string, ownership: Ownership): void {
  try {
    give(lstatSync(folder), dirname(folder), {
      ownership,
      to: (user, group) => {
        lchownSync(folder, user, group);
      },
    });
  } catch (error) {
    rmdirSync(folder);
    throw new LoggingError('create-directory', { cause: error, path: folder });
  }
}

/** Creates each missing folder as root, giving it away before it creates the next. */
function makeAndGive(directory: string, ownership: Ownership): void {
  for (const folder of missingFolders(directory)) {
    if (makeFolder(folder)) {
      giveFolder(folder, ownership);
    }
  }
}

/**
 * Creates the log's folder and each one missing above it. It answers the failure, which names the
 * log's folder when one could not be created, and the folder itself when root could not give it away.
 */
function createFolders(directory: string, ownership: Ownership): LoggingError | undefined {
  try {
    if (ownership.asRoot) {
      makeAndGive(directory, ownership);
    } else {
      mkdirSync(directory, { recursive: true });
    }
    return undefined;
  } catch (error) {
    return error instanceof LoggingError
      ? error
      : new LoggingError('create-directory', { cause: error, path: directory });
  }
}

/** The permission bits of the group. */
const groupBits = 0o070;

/**
 * The bits a new file gets. A service's account cannot choose a file's group, so a file whose folder
 * gave it another than the author named is closed to that group.
 */
function modeOf(descriptor: number, { group, mode, service }: Ownership): number | undefined {
  const misses = service && group !== undefined && fstatSync(descriptor).gid !== group;
  return mode !== undefined && misses ? mode & ~groupBits : mode;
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
    const mode = modeOf(descriptor, ownership);
    if (mode !== undefined) {
      fchmodSync(descriptor, mode);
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
