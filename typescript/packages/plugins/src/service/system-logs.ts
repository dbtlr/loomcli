/*
 * The log files of a system service: which ones its unit's variables give it, the folders `install`
 * prepares for the account, and the notes about a log the account cannot keep as the author set it.
 */
import {
  chmodSync,
  closeSync,
  constants,
  existsSync,
  fchmodSync,
  fchownSync,
  lchownSync,
  lstatSync,
  openSync,
  rmdirSync,
  statSync,
} from 'node:fs';
import { dirname, join } from 'node:path';

import type { Host, Phrase } from '@loomcli/core';

import { createDirectory, missingParents } from '../installation/disk.js';
import type { LoggingFilesFacts, ResolvedLogFile } from '../logging/extension.js';
import { resolveFiles } from '../logging/resolution.js';
import { canUse } from './account.js';
import type { Account } from './account.js';
import type { Manager } from './manager.js';
import { changeableFolder, folderMode } from './output-file.js';
import { walk } from './path-walk.js';
import { servicePhrase } from './phrases.js';
import { root } from './places.js';
import type { PlacesByManager, SystemPlaces } from './places.js';

/** One log file the service writes. */
type SystemLog = Extract<ResolvedLogFile, { readonly path: string }>;

/** What the files are resolved from: the fact, the application, and the variables the unit sets. */
interface UnitLogs {
  readonly facts: LoggingFilesFacts | undefined;
  readonly name: string;
  readonly environment: Readonly<Record<string, string>>;
  readonly platform: Host['platform'];
  readonly places: SystemPlaces;
}

/** The files the service writes, or none when its variables name no system service. */
function systemLogs({
  environment,
  facts,
  name,
  places,
  platform,
}: UnitLogs): readonly SystemLog[] | undefined {
  if (facts === undefined) {
    return undefined;
  }
  const { files, system } = resolveFiles(facts, {
    application: name,
    host: { env: environment, home: '', platform },
    logs: places.logs,
  });
  // The account's home is absolute, so every path of its service resolves.
  return system === undefined ? undefined : files.filter((file) => 'path' in file);
}

/** What `install` prepares the folders with. */
interface Preparing {
  readonly account: Account;
  readonly label: string;
  readonly logs: readonly SystemLog[];
  readonly manager: Manager;
  readonly name: string;
  /** The file the service's console output goes to, whose folder stays root's. */
  readonly output: string | undefined;
  readonly places: SystemPlaces;
  readonly platform: keyof PlacesByManager;
}

/** One folder to prepare, and the files whose protection decides its group and its mode. */
interface LogFolder {
  readonly path: string;
  readonly files: readonly SystemLog[];
}

const none = 0;
/** The account writes in the folder, and every account can pass through it. */
const passMode = 0o711;
const readBits = 0o044;
const groupBits = 0o070;
const setGroupId = 0o2000;

function isBelow(path: string, folder: string): boolean {
  return path === folder || path.startsWith(`${folder}/`);
}

/**
 * The folders the files go in, each once, in declaration order. The account creates what is below
 * Loom's own folder, which takes its group from there, so a file there counts for Loom's own.
 */
function foldersOf(logs: readonly SystemLog[], own: string): readonly LogFolder[] {
  const folders = new Map<string, SystemLog[]>();
  for (const file of logs) {
    const folder = dirname(file.path);
    const prepared = isBelow(folder, own) ? own : folder;
    folders.set(prepared, [...(folders.get(prepared) ?? []), file]);
  }
  return [...folders].map(([path, files]) => ({ files, path }));
}

/** Gives a folder to the account, with the group and the bits its files need. */
function giveFolder({ files, path }: LogFolder, account: Account): void {
  const group = files.find((file) => file.group !== undefined)?.group;
  const reads = files.reduce((bits, { mode = none }) => bits | (mode & readBits), none);
  lchownSync(path, account.uid, group ?? account.gid);
  // The change of owner clears the set-group-ID bit, so the mode comes after it.
  chmodSync(path, passMode | reads | (group === undefined ? none : setGroupId));
}

/** Creates the folder and each missing one above it. A failure leaves no folder only root can use. */
function createFolder(folder: LogFolder, account: Account): void {
  for (const missing of missingParents(folder.path)) {
    createDirectory(missing, folderMode);
  }
  createDirectory(folder.path, folderMode);
  try {
    giveFolder(folder, account);
  } catch (error) {
    rmdirSync(folder.path);
    throw error;
  }
}

/** Whether only root can change every folder on the way to `path`, as an output's are judged. */
function isRootsOwn(path: string, places: SystemPlaces): boolean {
  return changeableFolder(path, walk(path), places) === undefined;
}

/** Creates a log that is not there, and never one through a link. */
const newFile = constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW | constants.O_WRONLY;

/** Creates one log file for the account, with its bits. */
function giveFile({ group, mode = none, path }: SystemLog, account: Account): void {
  const descriptor = openSync(path, newFile, none);
  try {
    fchownSync(descriptor, account.uid, group ?? account.gid);
    fchmodSync(descriptor, mode);
  } finally {
    closeSync(descriptor);
  }
}

/** Whether the service's output is in the folder or below it, which only root may change. */
function holdsOutput(path: string, output: string | undefined): boolean {
  return output !== undefined && isBelow(dirname(output), path);
}

/** Prepares Loom's own folder, which gets its owner, group, and bits again at each install. */
function prepareOwn(folder: LogFolder, account: Account): boolean {
  const stats = lstatSync(folder.path, { throwIfNoEntry: false });
  if (stats === undefined) {
    createFolder(folder, account);
    return true;
  }
  if (stats.isDirectory()) {
    giveFolder(folder, account);
  }
  return stats.isDirectory();
}

/**
 * Prepares a folder the author or the operator chose, with its files, because a run as root, such
 * as this install, logs to them as well and would create them for others to read. One at or below
 * the account's home is the account's, and one that exists keeps what it has.
 */
function prepareChosen(folder: LogFolder, account: Account): boolean {
  const { files, path } = folder;
  if (isBelow(path, account.home) || lstatSync(path, { throwIfNoEntry: false }) !== undefined) {
    return false;
  }
  createFolder(folder, account);
  for (const file of files) {
    giveFile(file, account);
  }
  return true;
}

/** Prepares one folder where only root can change the way to it, and answers whether it did. */
function prepareFolder(folder: LogFolder, own: string, preparing: Preparing): boolean {
  const { account, output, places } = preparing;
  if (holdsOutput(folder.path, output) || !isRootsOwn(dirname(folder.path), places)) {
    return false;
  }
  return folder.path === own ? prepareOwn(folder, account) : prepareChosen(folder, account);
}

/** The nearest folder at or above `path` that exists, or the thing that is there in place of one. */
function nearest(path: string): string {
  return existsSync(path) || dirname(path) === path ? path : nearest(dirname(path));
}

/** Whether the account can append to the file, or create it. */
async function canWrite(
  { path }: SystemLog,
  { account, manager, platform }: Preparing,
): Promise<boolean> {
  const present = existsSync(path);
  const asked = present ? path : nearest(dirname(path));
  return (
    statSync(asked).isDirectory() !== present &&
    (await canUse(manager, platform, { account: account.name, flag: '-w', path: asked }))
  );
}

/** Whether a new file in the folder of `file` gets a group other than the one the author named. */
function missesGroup({ group, mode = none, path }: SystemLog, preparing: Preparing): boolean {
  const folder = statSync(dirname(path), { throwIfNoEntry: false });
  // Root gives each file its group itself.
  if (
    group === undefined ||
    folder === undefined ||
    preparing.account.uid === root ||
    (mode & groupBits) === none
  ) {
    return false;
  }
  const inherits = preparing.platform === 'launchd' || (folder.mode & setGroupId) !== none;
  return folder.gid !== group || !inherits;
}

/** The note about one file, or none for one the account keeps as the author set it. */
async function noteOf(
  file: SystemLog,
  prepared: boolean,
  preparing: Preparing,
): Promise<Phrase | undefined> {
  const { account, label, output, platform } = preparing;
  const { group, path } = file;
  const folder = dirname(path);
  if (!(await canWrite(file, preparing))) {
    if (output !== undefined && holdsOutput(folder, output)) {
      return servicePhrase('logBesideOutputNote', label, path, output);
    }
    return existsSync(path)
      ? servicePhrase('logFileUnwritableNote', account.name, label, path)
      : servicePhrase('logFolderUnwritableNote', { account: account.name, folder, label, path });
  }
  return group !== undefined && !prepared && missesGroup(file, preparing)
    ? servicePhrase('logGroupNote', { folder, group, inherits: platform === 'launchd', path })
    : undefined;
}

/** Prepares each folder it can, and answers those it did. A log never stops an install. */
function prepareFolders(preparing: Preparing): ReadonlySet<string> {
  const { account, logs, name, places } = preparing;
  const own = join(places.logs, name, account.name);
  const prepared = foldersOf(logs, own).filter((folder) => {
    try {
      return prepareFolder(folder, own, preparing);
    } catch {
      // The note about each file in the folder says what the account cannot do there.
      return false;
    }
  });
  return new Set(prepared.map(({ path }) => path));
}

/**
 * Prepares the folder of each file for the account and answers a note for each file it cannot keep
 * as set.
 */
async function prepareLogs(preparing: Preparing): Promise<readonly Phrase[]> {
  const prepared = prepareFolders(preparing);
  const notes: Phrase[] = [];
  for (const file of preparing.logs) {
    const note = await noteOf(file, prepared.has(dirname(file.path)), preparing);
    if (note !== undefined) {
      notes.push(note);
    }
  }
  return notes;
}

export type { SystemLog, UnitLogs };
export { prepareLogs, systemLogs };
