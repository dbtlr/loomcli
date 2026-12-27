/*
 * The file a system service writes its output to. Root creates it for the account before the
 * manager opens it, in folders only root can change, so nobody can point root's file elsewhere.
 */
import {
  closeSync,
  constants,
  existsSync,
  fchmodSync,
  fchownSync,
  lstatSync,
  openSync,
  realpathSync,
  rmSync,
} from 'node:fs';
import { dirname } from 'node:path';

import { FatalError } from '@loomcli/core';
import type { Log } from '@loomcli/core';

import { fileWritten } from '../change-events.js';
import { createDirectory, lstatIfPresent, missingParents } from '../installation/disk.js';
import { reading, writing } from '../installation/reach.js';
import type { Account } from './account.js';
import { outputFolderBlocked } from './command-phrases.js';
import type { Subject } from './command-phrases.js';
import { creatingOutputFolder } from './output-folder.js';
import { isChangeable, walk } from './path-walk.js';
import type { Reached } from './path-walk.js';
import { servicePhrase } from './phrases.js';
import type { SystemPlaces } from './places.js';

/** The mode of each folder root creates, whatever the umask. */
const folderMode = 0o755;

/** The mode of the output file, which the account alone reads and writes. */
const fileMode = 0o600;

/** Creates a file that is not there, and never opens one through a link. */
const newFile = constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW | constants.O_WRONLY;

const last = -1;

/** Where a path leads through its links, or the path itself when nothing is there. */
function realOf(path: string): string {
  return existsSync(path) ? realpathSync(path) : path;
}

/**
 * The first folder on the way to the output's own folder that an account other than root can
 * change. The platform's log folder passes above that folder, because the system owns its mode.
 */
function changeableFolder(
  folder: string,
  walked: readonly Reached[],
  places: SystemPlaces,
): string | undefined {
  const logs = realOf(places.logs);
  const own = realOf(folder);
  return walked.find(
    ({ path, stats }) =>
      stats.isDirectory() &&
      isChangeable({ path, stats }, places) &&
      (path !== logs || path === own),
  )?.path;
}

/**
 * Refuses anything at the output's path but a regular file the account owns, and a path below a link
 * to a folder that is not there.
 */
function requireOwnFile(path: string, account: Account): void {
  const stats = lstatIfPresent(path);
  if (stats !== undefined && !(stats.isFile() && stats.uid === account.uid)) {
    throw new FatalError(servicePhrase('outputNotOwned', account.name, path));
  }
}

/** Judges where the output goes, changing nothing: its folders, then what is at its path. */
function checkOutput(
  subject: Subject,
  path: string,
  { account, places }: { readonly account: Account; readonly places: SystemPlaces },
): void {
  const folder = dirname(path);
  const walked = walk(folder);
  const changeable = changeableFolder(folder, walked, places);
  if (changeable !== undefined) {
    throw new FatalError(servicePhrase('outputFolderChangeable', subject.name, changeable));
  }
  if (walked.at(last)?.stats.isDirectory() !== true) {
    throw new FatalError(outputFolderBlocked(subject, folder));
  }
  requireOwnFile(path, account);
}

/** Gives the open file to the account. A failure removes the file this run created. */
function giveTo(account: Account, path: string, descriptor: number): void {
  try {
    fchownSync(descriptor, account.uid, account.gid);
    fchmodSync(descriptor, fileMode);
  } catch (error) {
    rmSync(path, { force: true });
    throw error;
  } finally {
    closeSync(descriptor);
  }
}

/** Creates the output file for the account when it is missing, and each missing folder above it. */
function createOutput(
  subject: Subject,
  path: string,
  { account, log }: { readonly account: Account; readonly log: Log },
): void {
  creatingOutputFolder(subject, dirname(path), () => {
    for (const folder of missingParents(path)) {
      createDirectory(folder, folderMode);
    }
  });
  if (reading(path, () => lstatSync(path, { throwIfNoEntry: false })) !== undefined) {
    return;
  }
  writing(path, () => {
    giveTo(account, path, openSync(path, newFile, fileMode));
  });
  fileWritten(log, { path });
}

export { changeableFolder, checkOutput, createOutput, folderMode };
