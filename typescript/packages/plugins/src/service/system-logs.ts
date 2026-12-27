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
  realpathSync,
  rmdirSync,
  rmSync,
  statSync,
} from 'node:fs';
import { dirname, join } from 'node:path';

import type { Host, Phrase } from '@loomcli/core';

import { createDirectory, missingParents, realPath } from '../installation/disk.js';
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

/** Whether `path` is `folder` or below it, read from the text of both. */
function isBelow(path: string, folder: string): boolean {
  return path === folder || path.startsWith(`${folder}/`);
}

/** Whether a folder is the account's home or below it, by its text or where its links lead. */
function isInHome(path: string, { home }: Account): boolean {
  const written = home.replace(/\/+$/u, '');
  if (written === '') {
    // Many a system account's home is `/`, which is no home of its own.
    return false;
  }
  if (isBelow(path, written)) {
    return true;
  }
  const real = existsSync(written) ? realpathSync(written) : '/';
  const last = -1;
  return real !== '/' && isBelow(walk(path).at(last)?.path ?? '/', real);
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

/**
 * Whether only root can change the way to a folder: every folder above one that exists, and every
 * one there is for a missing one, with the platform's log folder passing as it does for an output.
 */
function isRootsWay({ path }: LogFolder, places: SystemPlaces): boolean {
  const walked = walk(path);
  const last = -1;
  const above = existsSync(path) ? walked.slice(none, last) : walked;
  return changeableFolder(path, above, places) === undefined;
}

/** Where a path leads through its links, a missing part as written, or the path when none can be read. */
function realOf(path: string): string {
  try {
    return realPath(path);
  } catch {
    return path;
  }
}

/** Whether `path` is `folder` or below it, as both are written or where their links lead. */
function leadsBelow(path: string, folder: string): boolean {
  return isBelow(path, folder) || isBelow(realOf(path), realOf(folder));
}

/** Whether the service's output is in the folder or below it, which only root may change. */
function holdsOutput(path: string, { account, output }: Preparing): boolean {
  return account.uid !== root && output !== undefined && leadsBelow(dirname(output), path);
}

/**
 * Another log whose folder is below this one, or none. The account could put a link in place of a
 * folder below one it has, and a run as root would create its log where the link leads.
 */
function logBelow(path: string, { account, logs }: Preparing): SystemLog | undefined {
  return account.uid === root
    ? undefined
    : logs
        .filter((file) => realOf(dirname(file.path)) !== realOf(path))
        .find((file) => leadsBelow(dirname(file.path), path));
}

/** The folders `install` may work in, and those it gives to the account, the deepest first. */
interface Judged {
  readonly open: readonly LogFolder[];
  /** Loom's own folder, and each one that is missing. */
  readonly given: readonly LogFolder[];
}

function depthOf({ path }: LogFolder): number {
  return path.split('/').length;
}

/** Judges every folder as it is before `install` changes any. */
function judgeFolders(preparing: Preparing, own: string): Judged {
  const { account, logs, places } = preparing;
  const open = foldersOf(logs, own).filter((folder) => {
    const { path } = folder;
    return (
      !holdsOutput(path, preparing) &&
      (path === own || logBelow(path, preparing) === undefined) &&
      attempted(() => (path === own || !isInHome(path, account)) && isRootsWay(folder, places))
    );
  });
  const given = open.filter(({ path }) =>
    attempted(() => {
      const stats = lstatSync(path, { throwIfNoEntry: false });
      return stats === undefined || (path === own && stats.isDirectory());
    }),
  );
  // The filter made a new array, and ES2022 has no toSorted.
  // oxlint-disable-next-line unicorn/no-array-sort
  return { given: given.sort((left, right) => depthOf(right) - depthOf(left)), open };
}

/** Whether a step on disk held. A log never stops an install: a note says what is wrong with it. */
function attempted(step: () => boolean): boolean {
  try {
    return step();
  } catch {
    return false;
  }
}

/** Gives a folder to the account, first creating it, and each one above it, when it is missing. */
function prepareFolder(folder: LogFolder, account: Account): boolean {
  if (lstatSync(folder.path, { throwIfNoEntry: false }) === undefined) {
    createFolder(folder, account);
  } else {
    giveFolder(folder, account);
  }
  return true;
}

/** The group a new file of the service gets in its folder, which the folder or the account gives it. */
function groupIn(file: SystemLog, { account, platform }: Preparing): number {
  const folder = statSync(dirname(file.path));
  if (account.uid === root) {
    return file.group ?? folder.gid;
  }
  return platform === 'launchd' || (folder.mode & setGroupId) !== none ? folder.gid : account.gid;
}

/** Creates a log that is not there, and never one through a link. */
const newFile = constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW | constants.O_WRONLY;

/** Gives a new file to the account, or removes it: it would keep the service from creating its own. */
function settleFile(path: string, give: (descriptor: number) => void): void {
  const descriptor = openSync(path, newFile, none);
  try {
    give(descriptor);
  } catch (error) {
    rmSync(path, { force: true });
    throw error;
  } finally {
    closeSync(descriptor);
  }
}

/** Creates one log file with the owner, the group, and the bits the service would give it there. */
function createFile(file: SystemLog, preparing: Preparing): boolean {
  const group = groupIn(file, preparing);
  const { mode = none } = file;
  const misses = file.group !== undefined && file.group !== group;
  settleFile(file.path, (descriptor) => {
    fchownSync(descriptor, preparing.account.uid, group);
    fchmodSync(descriptor, misses ? mode & ~groupBits : mode);
  });
  return true;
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
  const can = (flag: '-w' | '-x'): Promise<boolean> =>
    canUse(manager, platform, { account: account.name, flag, path: asked });
  // Creating a file in a folder takes the right to open the folder too.
  return (
    statSync(asked).isDirectory() !== present && (await can('-w')) && (present || (await can('-x')))
  );
}

/** Whether the folder of `file` gives a new file another group than the one the author named. */
function missesGroup(file: SystemLog, preparing: Preparing): boolean {
  const { group, mode = none, path } = file;
  return (
    group !== undefined &&
    (mode & groupBits) !== none &&
    existsSync(dirname(path)) &&
    groupIn(file, preparing) !== group
  );
}

/** The note about a file the account cannot write, which names what stands in its way. */
function unwritableNote({ path }: SystemLog, preparing: Preparing): Phrase {
  const { account, label, output } = preparing;
  const folder = dirname(path);
  if (output !== undefined && holdsOutput(folder, preparing)) {
    return servicePhrase('logBesideOutputNote', { folder, label, output, path });
  }
  const below = logBelow(folder, preparing)?.path;
  return below === undefined
    ? servicePhrase('logUnwritableNote', { account: account.name, folder, label, path })
    : servicePhrase('logAboveLogNote', { below, folder, label, path });
}

/** The note about one file, or none for one the account keeps as the author set it. */
async function noteOf(
  file: SystemLog,
  prepared: boolean,
  preparing: Preparing,
): Promise<Phrase | undefined> {
  const { group, path } = file;
  const folder = dirname(path);
  // `install` makes a missing folder of the output after this, so the folders above it say nothing.
  const comesLater = holdsOutput(folder, preparing) && !existsSync(folder);
  if (comesLater || !(await canWrite(file, preparing))) {
    return unwritableNote(file, preparing);
  }
  const inherits = preparing.platform === 'launchd';
  return group !== undefined && !prepared && missesGroup(file, preparing)
    ? servicePhrase('logGroupNote', { folder, group, inherits, path })
    : undefined;
}

/** Whether `install` creates the file: a missing one outside Loom's own folder, where it may write. */
async function isCreatable(file: SystemLog, preparing: Preparing): Promise<boolean> {
  return (
    existsSync(dirname(file.path)) &&
    attempted(() => lstatSync(file.path, { throwIfNoEntry: false }) === undefined) &&
    (await canWrite(file, preparing))
  );
}

/** Creates each missing file a run as root would log to as well, in the folders it may work in. */
async function createFiles(folders: readonly LogFolder[], preparing: Preparing): Promise<void> {
  for (const file of folders.flatMap(({ files }) => files)) {
    if (await isCreatable(file, preparing)) {
      attempted(() => createFile(file, preparing));
    }
  }
}

/** The notes about the files the account cannot keep as set, in declaration order. */
async function notesOf(
  prepared: ReadonlySet<string>,
  preparing: Preparing,
): Promise<readonly Phrase[]> {
  const notes: Phrase[] = [];
  for (const file of preparing.logs) {
    const note = await noteOf(file, prepared.has(dirname(file.path)), preparing);
    if (note !== undefined) {
      notes.push(note);
    }
  }
  return notes;
}

/** Prepares the folders and the files of a system service's log, and answers the notes about them. */
async function prepareLogs(preparing: Preparing): Promise<readonly Phrase[]> {
  const { account, name, places } = preparing;
  const own = join(places.logs, name, account.name);
  const { given, open } = judgeFolders(preparing, own);
  const prepared = given.filter((folder) => attempted(() => prepareFolder(folder, account)));
  await createFiles(
    open.filter(({ path }) => path !== own),
    preparing,
  );
  return await notesOf(new Set(prepared.map(({ path }) => path)), preparing);
}

export type { SystemLog, UnitLogs };
export { prepareLogs, systemLogs };
