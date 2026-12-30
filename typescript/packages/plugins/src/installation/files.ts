/**
 * The installed-files module the first-party plugins that install files outside the application
 * share, such as a completion script, a manual page, an agent skill, or a service unit, the startup
 * lines that load one, and the JSON entries an agent reads from its settings. Each plugin records what it wrote in its own file in the
 * installation record, `<plugin>.json`, and never takes over a file it did not record; a startup
 * file and an agent's settings file are the operator's, and the module changes only the lines and the
 * entries it records there. The MCP plugin
 * records a registration an agent's own CLI holds in its file instead of a file or a line, and the
 * module writes that file pending before the agent's call and committed after it. The module is
 * internal to the pack: no subpath exports it.
 */
import { rmSync } from 'node:fs';

import type { Log } from '@loomcli/core';

import { fileRemoved, fileWritten } from '../change-events.js';
import {
  checkEmptiable,
  checkStagingFiles,
  checkWritable,
  createDirectory,
  digestOf,
  exists,
  folderLeftovers,
  lstatIfPresent,
  mayRemoveIn,
  missingParents,
  observe,
  recordLeftovers,
  removeEmptyDirectory,
  removeStagingFiles,
  replaceFile,
} from './disk.js';
import type { Observed } from './disk.js';
import {
  applyEntries,
  checkEntryLeftovers,
  committedEntryOf,
  entryOutcomesOf,
  heldEntry,
  pendingEntryOf,
  planEntries,
  unlistedEntryActions,
  removeEntryLeftovers,
  writtenEntryFiles,
} from './entries.js';
import type { EntryAction, EntryListing, EntryOutcome, InstalledEntry } from './entries.js';
import {
  changedReferences,
  folderDigests,
  recoveredFolder,
  removeFolderLeftovers,
  removeWhole,
  writeFolder,
} from './folders.js';
import type { FolderFile } from './folders.js';
import {
  applyLine,
  checkLineLeftovers,
  committedOf,
  createdParentsOf,
  heldLine,
  outcomeOf,
  pendingOf,
  planLines,
  removeLineLeftovers,
  unlistedActions,
} from './lines.js';
import type { InstalledLine, LineAction, LineListing, StartupLinesOutcome } from './lines.js';
import { changedMeanwhile, writing } from './reach.js';
import { nothingRecorded, pluginFilePath, readPluginFile, writePluginFile } from './record.js';
import type {
  Committed,
  CommittedFile,
  JsonEntry,
  Pending,
  PendingFile,
  PendingFolder,
  PendingRegistration,
  PluginFileRead,
  RecordedFolder,
  RecordedRegistration,
  RecordModes,
  StartupLine,
} from './record.js';

/**
 * One file an install writes: its absolute path, the content it will hold, and the permission bits
 * it is written with whatever the umask, when the plugin names any.
 */
interface InstalledFile {
  readonly path: string;
  readonly content: string | Uint8Array;
  readonly mode?: number;
}

/**
 * One folder an install writes: its absolute path and the files it holds, which the install
 * writes whole in place of whatever the folder held.
 */
interface InstalledFolder {
  readonly path: string;
  readonly files: readonly FolderFile[];
}

/**
 * Why a path refuses an install or uninstall: a file or folder the plugin did not record, a recorded file
 * whose digest changed, a symbolic link, a directory, another kind of file, or a plugin's file that
 * is damaged or holds an unknown format.
 */
type RefusalReason =
  | 'unrecorded'
  | 'changed'
  | 'link'
  | 'directory'
  | 'special'
  | RecordRefusalReason;

/** Why the plugin's own file refuses an install or uninstall, the one refusal an uninstall has. */
type RecordRefusalReason = 'damaged' | 'unknown-format';

/** A refused installed file or record, or a folder with a changed generated reference. */
type Refusal<Reason extends RefusalReason = RefusalReason> =
  | { readonly path: string; readonly reason: Reason }
  | ('changed' extends Reason ? ChangedFolder : never);

/** A folder refused because a generated reference changed. */
interface ChangedFolder {
  readonly path: string;
  readonly reason: 'changed';
  /** The required relative path of the changed generated reference. */
  readonly file: string;
}

/** The two refusal shapes a listed folder can produce. */
type FolderRefusal = ChangedFolder | { readonly path: string; readonly reason: 'unrecorded' };

/** What the plugin's Command states to the operator: the refused paths, or what was done. */
type InstallOutcome =
  | { readonly status: 'refused'; readonly refused: readonly Refusal[] }
  | {
      readonly status: 'installed';
      /** The files and the folders written. */
      readonly written: readonly string[];
      /** Recorded files the install no longer lists, removed because no one changed them, and recorded folders it names to remove. */
      readonly removed: readonly string[];
      /** Recorded files the install no longer lists and recorded folders it names to remove, kept because someone changed them. */
      readonly kept: readonly string[];
      /** Unrecorded folder paths the force mode took over; the member is absent when it took none. */
      readonly replaced?: readonly string[];
      /** What happened to each startup line listed, recorded, or released; absent when there was none. */
      readonly lines?: StartupLinesOutcome;
      /** What happened to each JSON entry, in the order the run acted; absent when there was none. */
      readonly entries?: readonly EntryOutcome[];
    };

/** What happened to each recorded startup line in an uninstall: removed, no longer held, or released. */
type UninstalledLines = Pick<StartupLinesOutcome, 'removed' | 'noLongerHeld' | 'released'>;

type UninstallOutcome =
  | { readonly status: 'refused'; readonly refused: readonly Refusal<RecordRefusalReason>[] }
  | {
      readonly status: 'uninstalled';
      readonly removed: readonly string[];
      readonly kept: readonly string[];
      /** What happened to each recorded startup line; absent when the plugin's file records none. */
      readonly lines?: UninstalledLines;
      /** What happened to each recorded JSON entry; absent when the plugin's file records none. */
      readonly entries?: readonly EntryOutcome[];
    };

const EMPTY = 0;

/**
 * The record directory, which the caller resolves, and the modes of the plugin's file and of the
 * folders above it, when the caller names any.
 */
interface RecordPlace {
  readonly record: string;
  readonly recordModes?: RecordModes;
}

/** Whose files: the record directory and the plugin. */
interface RecordRequest extends RecordPlace {
  readonly plugin: string;
}

/**
 * Whose files, and the run's log, which records a change event for each file the module writes or
 * removes.
 */
interface RecordChange extends RecordRequest {
  readonly log: Log;
}

/**
 * Whose files, the run's log and signal, the recorded folders the run removes, and the startup files
 * whose recorded lines the plugin releases because it cannot change them: each is dropped from the
 * plugin's file and reported, and its startup file is neither read nor written.
 */
interface UninstallRequest extends RecordChange {
  readonly signal: AbortSignal;
  /**
   * The recorded folders the run removes. Every other one stays, on disk and in the record, one
   * another run recorded since the plugin last read the file included. An install that leaves the
   * list out removes none, and an uninstall that leaves it out removes every one it does not
   * release.
   */
  readonly remove?: readonly string[];
  /** The recorded folders the run drops from the plugin's file, reading and writing nothing in them. */
  readonly releaseFolders?: readonly string[];
  readonly release?: readonly string[];
  /** The recorded JSON entries the run drops from the plugin's file, reading no file for them. */
  readonly releaseEntries?: readonly JsonEntry[];
}

/** How a run writes the plugin's file: the log that records each write, and the file's modes. */
type RecordWrite = Pick<RecordChange, 'log' | 'recordModes'>;

/** Writes the plugin's file and records the write. */
function writeRecordFile(
  path: string,
  file: Committed | Pending,
  { log, recordModes }: RecordWrite,
): void {
  writePluginFile(path, file, recordModes);
  fileWritten(log, { path });
}

/**
 * Deletes a file when it is there and records the removal; one already gone records nothing. A
 * removal its folder refuses fails naming the path.
 */
function removeIfPresent(path: string, log: Log): void {
  if (exists(path)) {
    writing(path, () => {
      rmSync(path, { force: true });
    });
    fileRemoved(log, { path });
  }
}

/**
 * What an install writes: files, folders, startup lines, JSON entries, or any of them. The force mode, which only
 * the skills plugin passes, replaces an unrecorded folder at a listed folder's path in place of
 * refusing. An update adds no recorded line its startup file no longer holds, and drops it from the
 * plugin's file. The directory mode is the permission bits of each directory the install creates,
 * whatever the umask. Each target path is absolute and normalized, and each startup line one line
 * of text, as the first-party plugins that call the module build them.
 */
interface InstallRequest extends UninstallRequest {
  readonly files: readonly InstalledFile[];
  readonly folders?: readonly InstalledFolder[];
  /**
   * Recorded folders with the files another of the plugin's records lists there, which this one
   * then records in place of its own. The run reads and writes nothing in them.
   */
  readonly recordAgain?: readonly RecordedFolder[];
  readonly force?: boolean;
  readonly lines?: readonly InstalledLine[];
  readonly update?: boolean;
  readonly directoryMode?: number;
  readonly entries?: readonly InstalledEntry[];
}

/**
 * What a pending plugin's file resolves to by what is on disk, read without writing: a path holding
 * the intended or the prior digest stays recorded with it, and one that is gone or holds any other
 * digest is dropped. A listed directory that exists stays. Each folder keeps its intended files when
 * they match, or its prior files when something is at its path, including a prior path-only record.
 * A pending startup line keeps the intended text or the prior one, whichever its file holds, or no
 * line, and a pending JSON entry keeps the prior or the intended value the same way.
 */
function recoveredOf(pending: Pending): Committed {
  return {
    directories: pending.directories.filter((directory) => observe(directory).kind === 'directory'),
    entries: pending.entries.flatMap(heldEntry),
    files: pending.files.flatMap(recoveredFile),
    folders: pending.folders.flatMap(recoveredFolder),
    lines: pending.lines.flatMap(heldLine),
    registrations: pending.registrations.flatMap(recoveredRegistration),
    state: 'committed',
  };
}

/**
 * Removes what a run a pending plugin's file records left behind: leftover staging files, of
 * targets, of startup files, and of JSON files, and the staging and retired folders beside each listed folder, each
 * recorded as removed.
 */
function removeRecoveryLeftovers(pending: Pending, log: Log): void {
  for (const entry of pending.files) {
    recordLeftovers(log, removeStagingFiles(entry.path));
  }
  for (const folder of pending.folders) {
    recordLeftovers(log, removeFolderLeftovers(folder.path));
  }
  for (const entry of pending.lines) {
    removeLineLeftovers(entry, log);
  }
  for (const entry of pending.entries) {
    removeEntryLeftovers(entry, log);
  }
}

/**
 * Checks, removing nothing, that `removeRecoveryLeftovers` can remove what it finds for a pending
 * plugin's file: each folder that may hold a leftover is listed, and one that holds a leftover is
 * one the run's user may write and search. A leftover staging file fails naming the file it sits
 * beside, and a leftover folder fails naming itself.
 */
function checkRecoveryLeftovers(pending: Pending): void {
  for (const entry of pending.files) {
    checkStagingFiles(entry.path);
  }
  for (const leftover of pending.folders.flatMap((folder) => folderLeftovers(folder.path))) {
    mayRemoveIn(leftover);
  }
  for (const entry of pending.lines) {
    checkLineLeftovers(entry);
  }
  for (const entry of pending.entries) {
    checkEntryLeftovers(entry);
  }
}

/**
 * A pending registration resolved without reading the agent: the command line it intended, or the
 * one it held before when it was being removed, and none when that is `null` too.
 */
function recoveredRegistration(entry: PendingRegistration): RecordedRegistration[] {
  const command = entry.intended ?? entry.prior;
  return command === null ? [] : [{ command, name: entry.name }];
}

function recoveredFile(entry: PendingFile): CommittedFile[] {
  const seen = observe(entry.path);
  if (seen.kind !== 'file' || (seen.digest !== entry.intended && seen.digest !== entry.prior)) {
    return [];
  }
  return [{ digest: seen.digest, path: entry.path }];
}

/**
 * Reads the plugin's file and then every file, folder, and directory it records, so a recorded path
 * where a file sits in place of one of its folders fails the read, naming that path, before the run
 * changes anything. Read as gone, such a path would drop from the record while the folder that
 * holds it may come back.
 */
function readReachable(path: string): PluginFileRead {
  const read = readPluginFile(path);
  if (read.kind === 'read') {
    const { directories, files, folders } = read.file;
    for (const recordedPath of [
      ...files.map((entry) => entry.path),
      ...folders.map((entry) => entry.path),
      ...directories,
    ]) {
      lstatIfPresent(recordedPath);
    }
  }
  return read;
}

/**
 * The plugin's file as a run found it, read without writing: its path, what it holds, a missing one
 * holding nothing, and what it records, a pending one as recovery would resolve it.
 */
interface Found {
  readonly path: string;
  readonly read: Exclude<PluginFileRead, { readonly kind: 'refused' }>;
  readonly committed: Committed;
}

/**
 * Reads the plugin's file and every path it records without writing, or answers the refusal of a
 * file the module cannot read. For a pending file, which every run that examines it recovers before
 * it acts, it also checks that the run's user may empty each leftover staging and retired folder
 * beside each folder the file names, so a leftover recovery could not remove fails the run naming
 * the directory in it that refuses, before the run changes anything.
 */
function examine(path: string): Found | { readonly refused: Refusal<RecordRefusalReason> } {
  const read = readReachable(path);
  if (read.kind === 'refused') {
    return { refused: { path, reason: read.reason } };
  }
  if (read.kind === 'missing') {
    return { committed: nothingRecorded, path, read };
  }
  if (read.file.state === 'pending') {
    checkEmptiable(read.file.folders.flatMap((folder) => folderLeftovers(folder.path)));
    return { committed: recoveredOf(read.file), path, read };
  }
  return { committed: read.file, path, read };
}

/**
 * The changes a run makes to its plugin's file before it acts, once every read and check passed:
 * the file's leftover staging files removed, and a pending file recovered, its stopped run's
 * leftovers removed and the resolution `recoveredOf` read written as committed.
 */
function settle({ committed, path, read }: Found, write: RecordWrite): void {
  const { log } = write;
  recordLeftovers(log, removeStagingFiles(path));
  if (read.kind === 'read' && read.file.state === 'pending') {
    removeRecoveryLeftovers(read.file, log);
    writeRecordFile(path, committed, write);
  }
}

/**
 * Checks, changing nothing, that `settle` can remove what it removes: the plugin's file's leftover
 * staging files and, for a pending file, the leftovers of the run that stopped. The caller checks
 * that it may write the plugin's file, which `settle` rewrites when it is pending. An uninstall and
 * a handover make the check before they change anything, so a leftover they may not remove fails
 * the run with every target and every plugin's file as it was. An install does not, and meets such
 * a leftover in `settle`.
 */
function checkSettle({ path, read }: Found): void {
  checkStagingFiles(path);
  if (read.kind === 'read' && read.file.state === 'pending') {
    checkRecoveryLeftovers(read.file);
  }
}

/** The plugin's file as `examine` found it when it is there and readable, and none otherwise. */
function examineRecorded(path: string): Found | undefined {
  const found = examine(path);
  return 'refused' in found || found.read.kind === 'missing' ? undefined : found;
}

/** The refusal a target is, or none for an absent target or a recorded file with its digest unchanged. */
function refusalOf(path: string, seen: Observed, digests: ReadonlyMap<string, string>): Refusal[] {
  switch (seen.kind) {
    case 'absent': {
      return [];
    }
    case 'file': {
      const digest = digests.get(path);
      if (digest === undefined) {
        return [{ path, reason: 'unrecorded' }];
      }
      return digest === seen.digest ? [] : [{ path, reason: 'changed' }];
    }
    default: {
      return [{ path, reason: seen.kind }];
    }
  }
}

/**
 * What a run will do to the recorded files and folders it removes, read before it changes anything:
 * the files and the folders it removes, those it keeps because someone changed them, and none of
 * those already gone.
 */
interface Removals {
  readonly files: readonly string[];
  readonly folders: readonly string[];
  readonly kept: readonly string[];
}

/**
 * Reads every recorded file and folder a run removes before it removes any, so a file the run
 * cannot read fails the run with nothing removed: a file whose digest is unchanged and an unchanged
 * folder that is there are removed, each one someone changed is kept, and one that is gone is
 * passed over.
 */
function judgeRemovals(
  files: readonly CommittedFile[],
  folders: readonly RecordedFolder[],
): Removals {
  const seenFiles = files.map((file) => ({ ...file, seen: observe(file.path) }));
  const changedFolders = folders.map((folder) => ({
    changed: changedReferences(folder).length > EMPTY,
    path: folder.path,
  }));
  return {
    files: seenFiles
      .filter(({ digest, seen }) => seen.kind === 'file' && seen.digest === digest)
      .map(({ path }) => path),
    folders: changedFolders
      .filter(({ changed, path }) => !changed && exists(path))
      .map(({ path }) => path),
    kept: [
      ...seenFiles
        .filter(
          ({ digest, seen }) =>
            seen.kind !== 'absent' && !(seen.kind === 'file' && seen.digest === digest),
        )
        .map(({ path }) => path),
      ...changedFolders.filter(({ changed }) => changed).map(({ path }) => path),
    ],
  };
}

/**
 * Removes the files and folders `judgeRemovals` chose, files first, recording each removal as it is
 * made. A removal its folder refuses fails naming the path.
 */
function applyRemovals(removals: Removals, log: Log): { removed: string[]; kept: string[] } {
  for (const path of removals.files) {
    writing(path, () => {
      rmSync(path);
    });
    fileRemoved(log, { path });
  }
  for (const path of removals.folders) {
    writing(path, () => removeWhole(path));
    fileRemoved(log, { path });
  }
  return { kept: [...removals.kept], removed: [...removals.files, ...removals.folders] };
}

/** Each unrecorded listed folder, and each changed generated file in a listed recorded folder. */
function folderRefusals(
  paths: readonly string[],
  folders: readonly RecordedFolder[],
): readonly FolderRefusal[] {
  const recordedPaths = new Set(folders.map(({ path }) => path));
  return [
    ...unrecordedFolders(paths, recordedPaths).map((path): FolderRefusal => ({
      path,
      reason: 'unrecorded',
    })),
    ...folders
      .filter((folder) => paths.includes(folder.path))
      .flatMap((folder): FolderRefusal[] =>
        changedReferences(folder).map((file) => ({ file, path: folder.path, reason: 'changed' })),
      ),
  ];
}

/** The listed folder paths that hold something the plugin's file does not record. */
function unrecordedFolders(paths: readonly string[], recordedPaths: ReadonlySet<string>): string[] {
  return paths.filter((path) => !recordedPaths.has(path) && exists(path));
}

/** What an install will do, written as the pending plugin's file before it touches any target. */
interface InstallPlan {
  readonly pending: Pending;
  readonly created: readonly string[];
  /** The listed files already there with the digest the install would write, which it leaves in place. */
  readonly unchanged: ReadonlySet<string>;
  readonly removals: readonly CommittedFile[];
  readonly folderRemovals: readonly RecordedFolder[];
  readonly replaced: readonly string[];
  readonly lines: readonly LineAction[];
  readonly entries: readonly EntryAction[];
  readonly committed: Committed;
}

/**
 * A kept folder as the pending file holds it: its files as both `prior` and `intended`, so recovery
 * records them whatever the folder holds, or the shape of a folder recorded by its path alone.
 */
function keptFolder({ files, path }: RecordedFolder): PendingFolder {
  return files === undefined
    ? { intended: null, path, prior: 'path' }
    : { intended: files, path, prior: files };
}

/** What a run lists of folders: those it writes, removes, releases, and records again. */
type ListedFolders = Pick<Listed, 'folders' | 'remove' | 'releaseFolders' | 'recordAgain'>;

/** What an install does to each folder: the pending and committed entries, and the removals. */
function planFolders(
  { folders, recordAgain, releaseFolders, remove }: ListedFolders,
  recorded: readonly RecordedFolder[],
) {
  const priors = new Map(recorded.map((folder) => [folder.path, folder]));
  const again = recordAgain.filter(({ path }) => priors.has(path));
  const listed = new Map([
    ...again.flatMap(({ files, path }) => (files === undefined ? [] : [[path, files] as const])),
    ...folders.map(({ files, path }) => [path, folderDigests(files)] as const),
  ]);
  const isReleased = (path: string) => releaseFolders.has(path) && !listed.has(path);
  const isKept = (path: string) => !remove.has(path) && !listed.has(path) && !isReleased(path);
  const written = folders.map(({ path }) => path).filter((path) => !priors.has(path));
  const everyPath = [...priors.keys(), ...written];
  return {
    committed: everyPath.flatMap((path): RecordedFolder[] => {
      const files = listed.get(path);
      const prior = priors.get(path);
      if (files !== undefined) {
        return [{ files, path }];
      }
      return prior !== undefined && isKept(path) ? [prior] : [];
    }),
    pending: everyPath.map((path): PendingFolder => {
      const prior = priors.get(path);
      return prior !== undefined && (isKept(path) || isReleased(path))
        ? keptFolder(prior)
        : {
            intended: listed.get(path) ?? null,
            path,
            prior: prior === undefined ? null : (prior.files ?? 'path'),
          };
    }),
    removals: recorded.filter(
      ({ path }) => remove.has(path) && !listed.has(path) && !isReleased(path),
    ),
  };
}

/**
 * The plan for the targets it writes, with no folder taken over yet. The pending file lists
 * every folder recorded before and every folder listed now, so a folder stays recorded wherever a
 * kill leaves the install.
 */
function planInstall(
  targets: readonly { file: InstalledFile; prior: string | null }[],
  listing: ListedFolders,
  committed: Committed,
): InstallPlan {
  const listed = new Set(targets.map(({ file }) => file.path));
  const created = [
    ...new Set(
      [...targets.map(({ file }) => file.path), ...listing.folders.map(({ path }) => path)].flatMap(
        missingParents,
      ),
    ),
  ];
  const directories = [...new Set([...committed.directories, ...created])];
  const removals = committed.files.filter(({ path }) => !listed.has(path));
  const written = targets.map(({ file, prior }) => ({
    intended: digestOf(file.content),
    path: file.path,
    prior,
  }));
  const pendingFiles: PendingFile[] = [
    ...written,
    ...removals.map(({ digest, path }) => ({ intended: null, path, prior: digest })),
  ];
  const planned = planFolders(listing, committed.folders);
  return {
    committed: {
      directories,
      entries: [],
      files: written.map(({ intended, path }) => ({ digest: intended, path })),
      folders: planned.committed,
      lines: [],
      registrations: [],
      state: 'committed',
    },
    created,
    entries: [],
    folderRemovals: planned.removals,
    lines: [],
    pending: {
      directories,
      entries: [],
      files: pendingFiles,
      folders: planned.pending,
      lines: [],
      registrations: [],
      state: 'pending',
    },
    removals,
    replaced: [],
    unchanged: new Set(
      written.filter(({ intended, prior }) => prior === intended).map(({ path }) => path),
    ),
  };
}

/**
 * The plan with the startup lines' actions added: each pending and committed line, and each missing
 * directory above a startup file the install creates, recorded as a directory it created.
 */
function withLines(plan: InstallPlan, actions: readonly LineAction[]): InstallPlan {
  const created = [...new Set([...plan.created, ...actions.flatMap(createdParentsOf)])];
  const directories = [...new Set([...plan.committed.directories, ...created])];
  return {
    ...plan,
    committed: { ...plan.committed, directories, lines: actions.flatMap(committedOf) },
    created,
    lines: actions,
    pending: { ...plan.pending, directories, lines: actions.flatMap(pendingOf) },
  };
}

/** The plan with the JSON entries' actions added, each pending and committed entry. */
function withEntries(plan: InstallPlan, actions: readonly EntryAction[]): InstallPlan {
  return {
    ...plan,
    committed: { ...plan.committed, entries: actions.flatMap(committedEntryOf) },
    entries: actions,
    pending: { ...plan.pending, entries: actions.flatMap(pendingEntryOf) },
  };
}

/**
 * What an install lists: its files, its folders, the recorded folders it removes, releases, and
 * records again, whether it may take over an unrecorded folder, its
 * startup lines with the releases and the update mark, its JSON entries, and the mode of the directories it creates.
 */
interface Listed {
  readonly files: readonly InstalledFile[];
  readonly folders: readonly InstalledFolder[];
  readonly remove: ReadonlySet<string>;
  readonly releaseFolders: ReadonlySet<string>;
  readonly recordAgain: readonly RecordedFolder[];
  readonly force: boolean;
  readonly lines: LineListing;
  readonly entries: EntryListing;
  readonly directoryMode: number | undefined;
}

/**
 * Installs the plugin's files and folders. It reads the plugin's file and every target first: a
 * file target that is absent, or a regular file the plugin recorded with its digest unchanged, may
 * be written. An absent folder or a recorded folder with no changed references may be replaced. An
 * unrecorded or modified folder refuses the whole install unless force takes it over. It reads
 * every recorded file and folder it would remove, and checks that it may write the plugin's file
 * and every target, remove every file it would remove, and empty every folder it would replace or
 * remove and every leftover folder a write or recovery removes, so a path it cannot reach or write
 * fails the run before it changes anything. Then it removes the plugin's file's leftover staging files and recovers a
 * pending plugin's file. It reads the run signal before the pending write and, once it has begun,
 * does not stop between targets. Each file goes through a staging file and a rename, unless it is
 * already there with the digest it would be written with, each folder through a staging folder and
 * renames, and each recorded file the install no longer lists is removed when no one changed it,
 * and each recorded folder it names to remove is removed whole unless its references changed, in
 * which case it is left in place. It keeps every recorded folder it neither lists nor names: when
 * the plugin's file is committed, it reads and writes nothing inside that folder, and checks only
 * that its path can be reached. It leaves that folder recorded as it was. Each listed startup line is added, recorded as held, or replaced where it
 * stands. Each recorded line it no longer lists is removed, and each released line is dropped, as
 * Installed files states. JSON entries are added, recorded, replaced, held, removed, and dropped the
 * same way, and a JSON file that changed since it was read fails the run unchanged.
 */
function install(request: InstallRequest): InstallOutcome {
  const listed = listedOf(request);
  const path = pluginFilePath(request.record, request.plugin);
  const prepared = prepareInstall(path, listed);
  if ('refused' in prepared) {
    if (prepared.found !== undefined) {
      settle(prepared.found, request);
    }
    return { refused: prepared.refused, status: 'refused' };
  }
  settle(prepared.found, request);
  request.signal.throwIfAborted();
  return carryOut(path, prepared.plan, {
    listed,
    log: request.log,
    removals: prepared.removals,
    ...(request.recordModes === undefined ? {} : { recordModes: request.recordModes }),
  });
}

/**
 * Makes every read and check an install makes before it changes anything, and changes nothing: a
 * plugin that installs into several targets checks each before it installs any, so a path one
 * target cannot reach or write fails the run with no target changed. A refusal is left to the
 * install, which reports it.
 */
function checkInstall(request: Omit<InstallRequest, 'log' | 'signal'>): void {
  const listed = listedOf(request);
  prepareInstall(pluginFilePath(request.record, request.plugin), listed);
}

/** What an install request lists, each list it leaves out empty, with its releases and update mark. */
function listedOf(request: Omit<InstallRequest, 'log' | 'signal'>): Listed {
  return {
    directoryMode: request.directoryMode,
    entries: {
      entries: request.entries ?? [],
      release: request.releaseEntries ?? [],
    },
    files: request.files,
    folders: request.folders ?? [],
    force: request.force === true,
    lines: {
      lines: request.lines ?? [],
      release: new Set(request.release),
      update: request.update === true,
    },
    recordAgain: request.recordAgain ?? [],
    releaseFolders: new Set(request.releaseFolders),
    remove: new Set(request.remove),
  };
}

/** The refusals of the file targets against the files the plugin's file records. */
function fileRefusals(
  observed: readonly { file: InstalledFile; seen: Observed }[],
  committed: Committed,
): Refusal[] {
  const digests = new Map(committed.files.map(({ digest, path }) => [path, digest]));
  return observed.flatMap(({ file, seen }) => refusalOf(file.path, seen, digests));
}

/** Each observed file target with the digest it held before, `null` when it held nothing. */
function withPriors(
  observed: readonly { file: InstalledFile; seen: Observed }[],
): { file: InstalledFile; prior: string | null }[] {
  return observed.map(({ file, seen }) => ({
    file,
    prior: seen.kind === 'file' ? seen.digest : null,
  }));
}

/**
 * Every target an install lists, read against what the plugin's file records: each file observed,
 * the refusals of every kind of target, the unrecorded or modified folders the force mode takes
 * over, and what the install does to each startup line.
 */
function readTargets(listed: Listed, committed: Committed) {
  const observed = listed.files.map((file) => ({ file, seen: observe(file.path) }));
  const unrecorded = folderRefusals(
    listed.folders.map((folder) => folder.path),
    committed.folders,
  );
  const lines = planLines(listed.lines, committed.lines);
  const entries = planEntries(listed.entries, committed.entries);
  const refused = [
    ...fileRefusals(observed, committed),
    ...(listed.force ? [] : unrecorded),
    ...lines.refused,
    ...entries.refused,
  ];
  return {
    entries: entries.actions,
    lines: lines.actions,
    observed,
    refused,
    replaced: [...new Set(unrecorded.map(({ path }) => path))],
  };
}

/**
 * Checks that an install may write the plugin's file at `path`, every target it writes, and every
 * file and folder it removes, and may empty every folder it replaces or removes and every leftover
 * staging and retired folder beside a folder it writes, which the write removes first.
 */
function checkInstallWrites(
  path: string,
  listed: Listed,
  {
    entries,
    removals,
    unchanged,
  }: {
    readonly entries: readonly EntryAction[];
    readonly removals: Removals;
    readonly unchanged: ReadonlySet<string>;
  },
): void {
  const folders = listed.folders.map((folder) => folder.path);
  checkWritable([
    path,
    ...listed.files.map((file) => file.path).filter((target) => !unchanged.has(target)),
    ...folders,
    ...writtenEntryFiles(entries),
    ...removals.files,
    ...removals.folders,
  ]);
  checkEmptiable([...folders, ...removals.folders, ...folders.flatMap(folderLeftovers)]);
}

/**
 * Everything an install reads and checks before it writes, without changing anything: the plugin's
 * file, resolved as recovery would resolve it when pending, every target, every startup file it
 * would change, and every recorded file and folder it would remove, and then whether it may write
 * the plugin's file and every target, remove every file it would remove, and empty every folder it
 * would replace or remove. It answers each path that refuses the install, with the plugin's file
 * when it could read it, or the plan it carries out.
 */
function prepareInstall(
  path: string,
  listed: Listed,
):
  | { readonly refused: readonly Refusal[]; readonly found?: Found }
  | { readonly plan: InstallPlan; readonly removals: Removals; readonly found: Found } {
  const found = examine(path);
  if ('refused' in found) {
    return { refused: [found.refused] };
  }
  const targets = readTargets(listed, found.committed);
  if (targets.refused.length !== EMPTY) {
    return { found, refused: targets.refused };
  }
  const plan = planInstall(withPriors(targets.observed), listed, found.committed);
  const removals = judgeRemovals(plan.removals, plan.folderRemovals);
  checkInstallWrites(path, listed, {
    entries: targets.entries,
    removals,
    unchanged: plan.unchanged,
  });
  return {
    found,
    plan: withEntries(
      withLines({ ...plan, replaced: targets.replaced }, targets.lines),
      targets.entries,
    ),
    removals,
  };
}

/**
 * The writes of the files, folders, startup lines, and JSON entries, in that order, after the missing parents are
 * created with the directory mode the plugin names. A file already there with the digest it would
 * be written with, which the plugin's file records, is left in place and records nothing; every
 * other file, folder, changed startup file, and changed JSON file records its write.
 */
function writeTargets(plan: InstallPlan, { listed, log }: Carrying): void {
  for (const directory of plan.created) {
    writing(directory, () => {
      createDirectory(directory, listed.directoryMode);
    });
  }
  for (const file of listed.files.filter(({ path }) => !plan.unchanged.has(path))) {
    writing(file.path, () => {
      replaceFile(file.path, file.content, file.mode === undefined ? {} : { mode: file.mode });
    });
    fileWritten(log, { path: file.path });
  }
  for (const folder of listed.folders) {
    recordLeftovers(log, writeFolder(folder.path, folder.files));
    fileWritten(log, { path: folder.path });
  }
  applyLines(plan.lines, log);
  writeEntries(plan.entries, log);
}

/** Carries out each startup line's action, recording each startup file it changed. */
function applyLines(actions: readonly LineAction[], log: Log): void {
  for (const action of actions) {
    const changed = applyLine(action);
    if (changed !== undefined) {
      fileWritten(log, { path: changed });
    }
  }
}

/** Carries out each JSON entry's action, recording each file it changed. */
function writeEntries(actions: readonly EntryAction[], log: Log): void {
  applyEntries(actions, (path) => {
    fileWritten(log, { path });
  });
}

/** The JSON entries' outcome member, absent when no entry was listed or recorded. */
function entriesMember(actions: readonly EntryAction[]): {
  readonly entries?: readonly EntryOutcome[];
} {
  return actions.length === EMPTY ? {} : { entries: entryOutcomesOf(actions) };
}

/**
 * What carrying out an install reads beside its plan: what it lists, the run's log, and what it
 * removes of the recorded files it no longer lists and the folders it names to remove.
 */
interface Carrying extends RecordWrite {
  readonly listed: Listed;
  readonly removals: Removals;
}

/** The startup lines' outcome member, absent when no line was listed, recorded, or released. */
function linesMember(actions: readonly LineAction[]): { readonly lines?: StartupLinesOutcome } {
  return actions.length === EMPTY ? {} : { lines: outcomeOf(actions) };
}

/** The writes of an install, which do not stop between targets once the pending file is written. */
function carryOut(path: string, plan: InstallPlan, carrying: Carrying): InstallOutcome {
  const { listed, log } = carrying;
  writeRecordFile(path, plan.pending, carrying);
  writeTargets(plan, carrying);
  const { kept, removed } = applyRemovals(carrying.removals, log);
  writeRecordFile(path, plan.committed, carrying);
  return {
    kept,
    removed,
    status: 'installed',
    written: [...listed.files, ...listed.folders].map((target) => target.path),
    ...(plan.replaced.length === EMPTY ? {} : { replaced: plan.replaced }),
    ...linesMember(plan.lines),
    ...entriesMember(plan.entries),
  };
}

/** Removes each recorded directory that is empty, deepest first, so a parent empties before its turn. */
function removeDirectories(directories: readonly string[]): void {
  // The pack's ES2022 library has no toSorted, and this sorts a copy the call owns.
  // oxlint-disable-next-line unicorn/no-array-sort
  const deepestFirst = [...directories].sort((first, second) => second.length - first.length);
  for (const directory of deepestFirst) {
    removeEmptyDirectory(directory);
  }
}

/**
 * Uninstalls the plugin's files and folders. It reads the plugin's file, every recorded file, every
 * recorded folder it removes, and the file of every recorded startup line and JSON entry first, and checks that it may remove the leftover
 * staging files and folders `settle` removes, every file, folder, and directory it would remove,
 * and the plugin's file, and empty every folder it would remove, so a path it cannot reach, read,
 * or remove fails the run before it removes anything. Then it removes the plugin's file's leftover
 * staging files, recovers a pending plugin's file, removes each recorded file whose digest is
 * unchanged, keeps each one someone changed, removes each unchanged recorded folder whole and keeps
 * each changed one, removes each recorded startup line and JSON entry from its file, removes each recorded
 * directory that is then empty, deepest first, and deletes the plugin's file. A released line or
 * entry is dropped without reading or writing its file, and a file that no longer holds one is
 * reported. A request with a removal list removes only the folders on it. When that leaves a folder
 * recorded, the uninstall reads nothing inside that folder of a committed file, writes the plugin's
 * file pending and then committed as an install does, and leaves the directories and the plugin's
 * file in place. It reads the run signal before the first removal. A path already gone is no
 * error, and a startup file or a JSON file is never removed.
 */
function uninstall(request: UninstallRequest): UninstallOutcome {
  const path = pluginFilePath(request.record, request.plugin);
  const prepared = prepareUninstall(path, request);
  if ('refused' in prepared) {
    return { refused: [prepared.refused], status: 'refused' };
  }
  settle(prepared.found, request);
  request.signal.throwIfAborted();
  return carryOutRemovals(path, prepared, request);
}

/**
 * The removals of an uninstall. One that leaves a folder recorded writes the plugin's file pending
 * before them and committed after, and any other removes the directories and the plugin's file.
 */
function carryOutRemovals(
  path: string,
  plan: UninstallPlan,
  request: UninstallRequest,
): UninstallOutcome {
  const { found, leaving } = plan;
  if (leaving !== undefined) {
    writeRecordFile(path, leaving.pending, request);
  }
  const outcome = removeRecorded(plan, request.log);
  if (leaving === undefined) {
    removeDirectories(found.committed.directories);
    removeIfPresent(path, request.log);
  } else {
    writeRecordFile(path, leaving.committed, request);
  }
  return outcome;
}

/**
 * Makes every read and check an uninstall makes before it removes anything, and removes nothing: a
 * plugin that uninstalls from several targets checks each before it uninstalls any, so a path one
 * target cannot reach or remove fails the run with nothing removed. A refusal is left to the
 * uninstall, which reports it.
 */
function checkUninstall(request: RecordRequest & Removing): void {
  prepareUninstall(pluginFilePath(request.record, request.plugin), request);
}

/** What an uninstall request names to remove and to release. */
type Removing = Pick<UninstallRequest, 'release' | 'releaseEntries' | 'releaseFolders' | 'remove'>;

/** What an uninstall read before it removes anything: the plugin's file, its removals, and its lines. */
interface UninstallPlan {
  readonly found: Found;
  /** The plugin's file as the run writes it when it leaves a folder recorded, and none otherwise. */
  readonly leaving: Pick<InstallPlan, 'pending' | 'committed'> | undefined;
  readonly removals: Removals;
  readonly lines: readonly LineAction[];
  readonly entries: readonly EntryAction[];
}

/**
 * What an uninstall removes of what the plugin's file records: the plan of an install that lists
 * nothing, removing the folders the request names, or every one it does not release when it gives no list.
 */
function planUninstall(
  found: Found,
  { release, releaseEntries, releaseFolders, remove }: Removing,
): UninstallPlan {
  const { committed } = found;
  const entries = unlistedEntryActions(committed.entries, releaseEntries ?? []);
  const lines = unlistedActions(committed.lines, new Set(release));
  const releasing = new Set(releaseFolders);
  const removing = new Set(remove ?? committed.folders.map((folder) => folder.path));
  const emptied = withEntries(
    withLines(
      planInstall(
        [],
        {
          folders: [],
          recordAgain: [],
          releaseFolders: releasing,
          remove: removing,
        },
        committed,
      ),
      lines,
    ),
    entries,
  );
  return {
    entries,
    found,
    leaving: emptied.committed.folders.length === EMPTY ? undefined : emptied,
    lines,
    removals: judgeRemovals(emptied.removals, emptied.folderRemovals),
  };
}

/**
 * Everything an uninstall reads and checks before it removes anything, without changing anything:
 * the plugin's file, every recorded file, every recorded folder it removes, the file of each
 * recorded startup line and JSON entry it does not release, and whether it may remove the leftovers
 * `settle` removes, each file, folder, and directory it removes, and write or remove the plugin's
 * file, and empty each folder it removes. It answers the refusal of a plugin's file it cannot read,
 * or what it removes.
 */
function prepareUninstall(
  path: string,
  request: Removing,
): UninstallPlan | { readonly refused: Refusal<RecordRefusalReason> } {
  const found = examine(path);
  if ('refused' in found) {
    return found;
  }
  checkSettle(found);
  const plan = planUninstall(found, request);
  checkUninstallWrites(path, plan);
  return plan;
}

/**
 * Checks that an uninstall may remove each file, folder, and directory it removes, write or remove
 * the plugin's file at `path`, write each JSON file it takes an entry from, and empty each folder it
 * removes.
 */
function checkUninstallWrites(
  path: string,
  { entries, found, leaving, removals }: UninstallPlan,
): void {
  const directories = leaving === undefined ? found.committed.directories : [];
  checkWritable([
    ...removals.files,
    ...removals.folders,
    ...writtenEntryFiles(entries),
    ...directories.filter((directory) => exists(directory)),
    ...(found.read.kind === 'read' ? [path] : []),
  ]);
  checkEmptiable(removals.folders);
}

/**
 * The removals of an uninstall before its directories: each unchanged recorded file, each recorded
 * folder it removes, and each recorded startup line and JSON entry as its action says.
 */
function removeRecorded(
  { entries, lines, removals }: UninstallPlan,
  log: Log,
): UninstallOutcome & { readonly status: 'uninstalled' } {
  const { kept, removed } = applyRemovals(removals, log);
  applyLines(lines, log);
  writeEntries(entries, log);
  return {
    kept,
    removed,
    status: 'uninstalled',
    ...uninstalledLinesMember(lines),
    ...entriesMember(entries),
  };
}

/** The uninstall outcome's startup lines member, absent when the plugin's file recorded none. */
function uninstalledLinesMember(actions: readonly LineAction[]): {
  readonly lines?: UninstalledLines;
} {
  if (actions.length === EMPTY) {
    return {};
  }
  const { noLongerHeld, released, removed } = outcomeOf(actions);
  return { lines: { noLongerHeld, released, removed } };
}

/**
 * What a plugin's file records, read without writing: its files and, when it records any, its
 * folders, its startup lines, and its JSON entries, or the refusal of its file.
 */
type RecordedRead =
  | { readonly status: 'refused'; readonly refused: Refusal<RecordRefusalReason> }
  | {
      readonly status: 'read';
      readonly files: readonly CommittedFile[];
      readonly folders?: readonly RecordedFolder[];
      readonly lines?: readonly StartupLine[];
      readonly entries?: readonly JsonEntry[];
    };

/**
 * What the plugin's file records, read without writing anything: each recorded file with its
 * digest, each recorded folder, each recorded startup line, and each recorded JSON entry, none for a
 * missing file, and for a pending file what recovery would keep, reading the file of each pending
 * line and entry. A damaged file
 * or one of an unknown format refuses, as it refuses an install or uninstall.
 */
function readRecorded(request: RecordRequest): RecordedRead {
  const path = pluginFilePath(request.record, request.plugin);
  const read = readReachable(path);
  if (read.kind === 'refused') {
    return { refused: { path, reason: read.reason }, status: 'refused' };
  }
  if (read.kind === 'missing') {
    return { files: [], status: 'read' };
  }
  const { file } = read;
  const lines = file.state === 'pending' ? file.lines.flatMap(heldLine) : file.lines;
  const entries = file.state === 'pending' ? file.entries.flatMap(heldEntry) : file.entries;
  return {
    files: file.state === 'pending' ? file.files.flatMap(recoveredFile) : file.files,
    ...(file.folders.length === EMPTY
      ? {}
      : {
          folders: file.state === 'pending' ? file.folders.flatMap(recoveredFolder) : file.folders,
        }),
    ...(lines.length === EMPTY ? {} : { lines }),
    ...(entries.length === EMPTY ? {} : { entries }),
    status: 'read',
  };
}

/** The folders a plugin's file lists of those asked about, or the refusal of its file. */
type FoldersRead =
  | { readonly status: 'refused'; readonly refused: Refusal<RecordRefusalReason> }
  | {
      readonly status: 'read';
      /** Each one recorded, a pending one as recovery would resolve it. */
      readonly folders: readonly RecordedFolder[];
      /** The path of each one the file names, whatever recovery makes of it. */
      readonly named: readonly string[];
    };

/**
 * The folders a plugin's file lists of those `concerns` answers for, read without checking that any
 * other path in it can be reached, so a plugin with a file for each target can ask whether another
 * target uses a folder. A pending file's entry is resolved as recovery would, so the answer is the
 * one that target's own run would find.
 */
function listedFolders(request: RecordRequest, concerns: (path: string) => boolean): FoldersRead {
  const path = pluginFilePath(request.record, request.plugin);
  const read = readPluginFile(path);
  if (read.kind === 'refused') {
    return { refused: { path, reason: read.reason }, status: 'refused' };
  }
  if (read.kind === 'missing') {
    return { folders: [], named: [], status: 'read' };
  }
  const { file } = read;
  const concerned = ({ path: folder }: { readonly path: string }) => concerns(folder);
  return {
    folders:
      file.state === 'pending'
        ? file.folders.filter(concerned).flatMap(recoveredFolder)
        : file.folders.filter(concerned),
    named: file.folders.filter(concerned).map(({ path: folder }) => folder),
    status: 'read',
  };
}

/**
 * The path of every folder a pending plugin's file names, whatever recovery makes of it, and none
 * for a file that is not pending. A run that deletes a folder drops each such entry of it, which
 * recovery would take for the stopped run's own once nothing is at the path.
 */
function pendingFolders(request: RecordRequest): readonly string[] {
  const read = readPluginFile(pluginFilePath(request.record, request.plugin));
  return read.kind === 'read' && read.file.state === 'pending'
    ? read.file.folders.map(({ path }) => path)
    : [];
}

/**
 * The directories the plugin's file records the module created, read without writing: for a
 * pending file, those that exist, as recovery keeps them, and none for a missing, damaged, or
 * unknown file. A plugin that keeps one file per shell or target reads them to hand a directory
 * two of its files share to the file that outlives the other.
 */
function recordedDirectories(request: RecordRequest): readonly string[] {
  const read = readReachable(pluginFilePath(request.record, request.plugin));
  if (read.kind !== 'read') {
    return [];
  }
  const { directories, state } = read.file;
  return state === 'pending'
    ? directories.filter((directory) => observe(directory).kind === 'directory')
    : directories;
}

/**
 * Checks, changing nothing, that the plugin's file can receive directories: it is there and reads,
 * `settle` can make its changes to it, and the run's user may write it. Answers whether it can; a
 * missing, damaged, or unknown file records none and answers `false`. A plugin that hands
 * directories to several files checks each before it writes any.
 */
function checkAdoption(request: RecordRequest): boolean {
  const path = pluginFilePath(request.record, request.plugin);
  const found = examineRecorded(path);
  if (found === undefined) {
    return false;
  }
  checkSettle(found);
  checkWritable([path]);
  return true;
}

/**
 * Adds directories to those the plugin's file records the module created, so the plugin's own
 * uninstall removes each once it is empty: a plugin that keeps one file per shell or target hands
 * a directory two of its files share to the file that outlives the other. A pending file is
 * recovered first. The caller made `checkAdoption` and it answered `true`, so a file that is
 * missing, damaged, or unknown by now was changed by another run, and fails the run saying so.
 */
function adoptDirectories(
  request: RecordChange & { readonly directories: readonly string[] },
): void {
  const path = pluginFilePath(request.record, request.plugin);
  const found = examineRecorded(path);
  if (found === undefined) {
    throw changedMeanwhile(path);
  }
  settle(found, request);
  const { committed } = found;
  const directories = [...new Set([...committed.directories, ...request.directories])];
  if (directories.length !== committed.directories.length) {
    writeRecordFile(path, { ...committed, directories }, request);
  }
}

/**
 * Whether the plugin's file is `pending`, which an install or uninstall resolves before it acts,
 * read without writing. A missing, damaged, or unknown file is not pending.
 */
function hasPendingRecord(request: RecordRequest): boolean {
  const read = readReachable(pluginFilePath(request.record, request.plugin));
  return read.kind === 'read' && read.file.state === 'pending';
}

/**
 * The refusal each target path would meet from an install against the recorded files, read
 * without writing: none for an absent target or a recorded file with its digest unchanged.
 */
function targetRefusals(
  paths: readonly string[],
  files: readonly CommittedFile[],
): readonly Refusal[] {
  const digests = new Map(files.map(({ digest, path }) => [path, digest]));
  return paths.flatMap((path) => refusalOf(path, observe(path), digests));
}

/** What a plugin's file lists as registered, or the refusal of its file. */
type RegistrationRead =
  | { readonly status: 'refused'; readonly refused: Refusal<RecordRefusalReason> }
  | { readonly status: 'read'; readonly registration: RecordedRegistration | undefined };

/**
 * The registration the plugin's file records, read without writing: none for a missing file, and
 * for a pending file the one recovery would keep. A damaged file or one of an unknown format
 * refuses, as it refuses an install or uninstall.
 */
function readRegistration(request: RecordRequest): RegistrationRead {
  const path = pluginFilePath(request.record, request.plugin);
  const read = readReachable(path);
  if (read.kind === 'refused') {
    return { refused: { path, reason: read.reason }, status: 'refused' };
  }
  if (read.kind === 'missing') {
    return { registration: undefined, status: 'read' };
  }
  const { file } = read;
  const [registration] =
    file.state === 'pending'
      ? file.registrations.flatMap(recoveredRegistration)
      : file.registrations;
  return { registration, status: 'read' };
}

/** What a plugin says before it runs the agent's call: the command line held, and the one wanted. */
interface PendingRegistrationRequest extends RecordChange {
  readonly name: string;
  /** The command line recorded before, and none when the plugin's file recorded none. */
  readonly prior: readonly string[] | undefined;
  /** The command line the call will leave, and none when the call removes the registration. */
  readonly intended: readonly string[] | undefined;
}

/** Writes the plugin's file pending, before the agent's call that adds or removes the registration. */
function writePendingRegistration(request: PendingRegistrationRequest): void {
  const { name, plugin, record } = request;
  const prior = request.prior ?? null;
  const intended = request.intended ?? null;
  const file: Pending = {
    directories: [],
    entries: [],
    files: [],
    folders: [],
    lines: [],
    registrations: [{ intended, name, prior }],
    state: 'pending',
  };
  writeRecordFile(pluginFilePath(record, plugin), file, request);
}

/**
 * Removes the staging files a killed write left beside the plugin's file, which it never reads,
 * recording each one removed.
 */
function removeStagingOfPluginFile(request: RecordChange): void {
  recordLeftovers(request.log, removeStagingFiles(pluginFilePath(request.record, request.plugin)));
}

/** Writes the plugin's file committed, once the agent's call settled, with what it holds now. */
function writeCommittedRegistration(request: RecordChange & RecordedRegistration): void {
  const { command, name, plugin, record } = request;
  const file: Committed = {
    directories: [],
    entries: [],
    files: [],
    folders: [],
    lines: [],
    registrations: [{ command, name }],
    state: 'committed',
  };
  writeRecordFile(pluginFilePath(record, plugin), file, request);
}

/** Deletes the plugin's file, which records nothing once nothing is registered. */
function deletePluginFile(request: RecordChange): void {
  removeIfPresent(pluginFilePath(request.record, request.plugin), request.log);
}

export type {
  InstalledFile,
  InstalledFolder,
  InstallOutcome,
  InstallRequest,
  RecordedRead,
  RecordChange,
  RecordPlace,
  RecordRefusalReason,
  RecordRequest,
  Refusal,
  RefusalReason,
  FolderRefusal,
  RegistrationRead,
  UninstalledLines,
  UninstallOutcome,
  UninstallRequest,
};
export type { EntryChange, EntryOutcome, InstalledEntry } from './entries.js';
export { readJsonFile } from './entries.js';
export type { InstalledLine, StartupLinesOutcome } from './lines.js';
export type { JsonEntry, StartupLine } from './record.js';
export type { StartupEncoding, StartupFileState } from './startup.js';
export { inspectStartupFile } from './startup.js';
export {
  adoptDirectories,
  checkAdoption,
  checkInstall,
  checkUninstall,
  deletePluginFile,
  folderRefusals,
  hasPendingRecord,
  install,
  listedFolders,
  pendingFolders,
  readRecorded,
  readRegistration,
  recordedDirectories,
  removeStagingOfPluginFile,
  targetRefusals,
  uninstall,
  writeCommittedRegistration,
  writePendingRegistration,
};
