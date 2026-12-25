import { chmodSync, lstatSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { applicationDirectory, FatalError } from '@loomcli/core';
import type { Host, Log, OnShutdown, Phrase } from '@loomcli/core';

import { homeOf } from '../application-folders.js';
import { holdsControlCharacter } from '../control-character.js';
import { digestOf, errorCode, observe } from '../installation/disk.js';
import {
  checkInstall,
  checkUninstall,
  hasPendingRecord,
  install,
  readRecorded,
  targetRefusals,
  uninstall,
} from '../installation/files.js';
import type { Refusal } from '../installation/files.js';
import { writing } from '../installation/reach.js';
import type { CommittedFile } from '../installation/record.js';
import { singleLineOf } from '../lines.js';
import { requiredProgram } from '../native-text.js';
import type { Backend, Reading, Service, SessionReading } from './backend.js';
import { launchd } from './launchd.js';
import type { Child } from './messages.js';
import { servicePhrase } from './phrases.js';
import { confirmStart, startLine } from './stability.js';
import { systemd } from './systemd.js';
import type { ServiceSettings } from './types.js';

/**
 * The unit file's mode whatever the umask: the file holds the unit's environment values, and launchd
 * refuses a plist its group or others can write.
 */
const unitMode = 0o600;

/** The plugin's file in the installation record, `service.json`. */
const recordName = 'service';

/** What a child reads from its action: the application, the run, and the lanes it writes. */
interface ChildRun {
  readonly name: string;
  readonly description: string | undefined;
  readonly label: string;
  readonly host: Host;
  readonly signal: AbortSignal;
  /** The action's log, which records each file the child writes or removes. */
  readonly log: Log;
  readonly onShutdown: OnShutdown;
  readonly info: (message: string | Phrase) => Promise<void>;
  readonly success: (message: string | Phrase) => Promise<void>;
}

/** What the checks found: the run's service, its backend, its home, and its record directory. */
interface Prepared {
  readonly run: ChildRun;
  readonly service: Service;
  readonly backend: Backend;
  readonly home: string;
  readonly record: string;
}

/** What the module did with the recorded files an install or uninstall no longer lists. */
interface Removals {
  readonly removed: readonly string[];
  readonly kept: readonly string[];
}

/** The backend each supported platform selects. */
const backends: Readonly<Record<string, Backend>> = { darwin: launchd, linux: systemd };

/** The run's user id, or the platform refusal where the process has none. */
function userId(name: string, host: Host): number {
  if (host.uid === undefined) {
    throw new FatalError(servicePhrase('platformUnsupported', name, host.platform));
  }
  return host.uid;
}

/**
 * The managers' environment: the host's, which on Linux gains `/run/user/<uid>` for an absent
 * `XDG_RUNTIME_DIR`, because `sudo -u` drops it and `systemctl --user` needs it.
 */
function managerEnv(host: Host, uid: number): Host['env'] {
  if (host.platform !== 'linux' || host.env.XDG_RUNTIME_DIR !== undefined) {
    return host.env;
  }
  return { ...host.env, XDG_RUNTIME_DIR: `/run/user/${uid}` };
}

/** The record directory, which an absolute home always resolves. */
function recordDirectory(run: ChildRun): string {
  const directory = applicationDirectory('installation', run.name, run.host);
  if ('variable' in directory) {
    throw new FatalError(servicePhrase('unitHomeNotAbsolute', run.name));
  }
  return directory.path;
}

/** The platform's backend, or the refusal of a platform with neither manager. */
function backendOf(run: ChildRun): Backend {
  const backend = backends[run.host.platform];
  if (backend === undefined) {
    throw new FatalError(servicePhrase('platformUnsupported', run.name, run.host.platform));
  }
  return backend;
}

/** The absolute home, `host.home`, the unit runs from, or the refusal of any other. */
function unitHome(run: ChildRun): string {
  const home = homeOf(run.host);
  if (home === undefined) {
    throw new FatalError(servicePhrase('unitHomeNotAbsolute', run.name));
  }
  return home;
}

/**
 * The checks every child makes, in order, before it reads or writes anything else: the platform,
 * which selects the backend, and an absolute home.
 */
function prepare(run: ChildRun): Prepared {
  const { host, label, log, name, onShutdown, signal } = run;
  const backend = backendOf(run);
  const home = unitHome(run);
  const uid = userId(name, host);
  const env = managerEnv(host, uid);
  const manager = { env, log, name, onShutdown, signal, spawn: host.spawn, wait: host.wait };
  const unit = backend.unitPath(label, home, host.env);
  const service = { label, manager, name, uid, unit };
  return { backend, home, record: recordDirectory(run), run, service };
}

/** Whether anything is at the path: a file, a link, a directory, or any other kind. */
function isPresent(path: string): boolean {
  return observe(path).kind !== 'absent';
}

/** The refusal of a build that is not distributed, which `install` alone makes. */
function requireDistributed(run: ChildRun): void {
  const { build } = run.host.release;
  if (build !== 'distributed') {
    throw new FatalError(servicePhrase('serviceFromBuild', run.name, build));
  }
}

/** The files the plugin's file records, or the refusal of a damaged or unknown-format file. */
function recordedFiles(prepared: Prepared, child: Child): readonly CommittedFile[] {
  const read = readRecorded({ plugin: recordName, record: prepared.record });
  if (read.status === 'refused') {
    throw new FatalError(
      servicePhrase('recordUnreadable', prepared.run.name, read.refused.path, child),
    );
  }
  return read.files;
}

/** The sentence one refusal of the unit's path states. */
function refusalOf(run: ChildRun, refusal: Refusal): Error {
  switch (refusal.reason) {
    case 'unrecorded': {
      return new FatalError(servicePhrase('unitUnrecorded', run.name, refusal.path));
    }
    case 'changed': {
      return new FatalError(servicePhrase('unitChanged', run.name, refusal.path));
    }
    case 'damaged':
    case 'unknown-format': {
      return new FatalError(servicePhrase('recordUnreadable', run.name, refusal.path, 'install'));
    }
    default: {
      return new FatalError(servicePhrase('unitNotRegular', run.name, refusal.path));
    }
  }
}

/** Throws the first refusal, when there is one. */
function refuse(run: ChildRun, refused: readonly Refusal[]): void {
  const [refusal] = refused;
  if (refusal !== undefined) {
    throw refusalOf(run, refusal);
  }
}

/**
 * The variable of `host.env` outside UTF-8 whose replaced text a value of the unit repeats, alone or
 * joined to other text. One such variable can hold the text of another, as `PATH` holds `HOME`, so
 * the variable the entry is named after comes first, and then the one with the longest text. A value
 * equal to the variable the entry is named after, when that one is UTF-8, is exact.
 */
function repeatedOutsideUtf8(
  host: Host,
  [entry, value]: readonly [string, string],
): string | undefined {
  const variables = host.undecoded?.variables ?? [];
  if (host.env[entry] === value && !variables.includes(entry)) {
    return undefined;
  }
  const repeated = variables.flatMap((variable) => {
    const text = host.env[variable];
    return text !== undefined && value.includes(text) ? [{ length: text.length, variable }] : [];
  });
  if (repeated.some(({ variable }) => variable === entry)) {
    return entry;
  }
  // ES2022 has no toSorted, and flatMap returns a new array.
  // oxlint-disable-next-line unicorn/no-array-sort
  const [longest] = repeated.sort(
    (left, right) =>
      right.length - left.length ||
      Number(left.variable > right.variable) - Number(left.variable < right.variable),
  );
  return longest?.variable;
}

/**
 * The variables the unit sets, sorted by name, or the refusal of one the file cannot hold: a control
 * character, or a value that repeats a variable of `host.env` outside UTF-8, whose text the runtime replaced.
 */
function environmentOf(run: ChildRun, settings: ServiceSettings): readonly [string, string][] {
  const { host, name } = run;
  const variables = settings.environment?.(host) ?? {};
  // ES2022 has no toSorted, and Object.entries returns a new array.
  // oxlint-disable-next-line unicorn/no-array-sort
  const environment = Object.entries(variables).sort(
    ([left], [right]) => Number(left > right) - Number(left < right),
  );
  // XML allows tab, line feed, and carriage return in environment text.
  if (
    environment.some((entry) =>
      entry.some((text) => holdsControlCharacter(text.replaceAll(/[\t\n\r]/gu, ''))),
    )
  ) {
    throw new FatalError(servicePhrase('unitHoldsControl', name));
  }
  for (const entry of environment) {
    const repeated = repeatedOutsideUtf8(host, entry);
    if (repeated !== undefined) {
      throw new FatalError(servicePhrase('variableNotUtf8', name, repeated));
    }
  }
  return environment;
}

/**
 * Renders the unit or refuses a value the file cannot hold. The description is read on one
 * line first, as help reads it.
 */
function renderUnit(
  prepared: Prepared,
  settings: ServiceSettings,
  output: string | undefined,
): string {
  const { run, home } = prepared;
  const description = singleLineOf(run.description) ?? run.name;
  const program = requiredProgram(run.name, run.host);
  if ([...program, description, home, output ?? ''].some(holdsControlCharacter)) {
    throw new FatalError(servicePhrase('unitHoldsControl', run.name));
  }
  const environment = environmentOf(run, settings);
  return prepared.backend.render({
    description,
    environment,
    home,
    label: run.label,
    output,
    stopTimeout: settings.stopTimeout,
    words: [...program, ...settings.run],
  });
}

/** Whether the unit at its path holds the rendered text and the record lists it alone with that digest. */
function isUnchanged(unit: string, text: string, files: readonly CommittedFile[]): boolean {
  const digest = digestOf(text);
  const seen = observe(unit);
  const [only, another] = files;
  const listed = only?.path === unit && only.digest === digest && another === undefined;
  return listed && seen.kind === 'file' && seen.digest === digest;
}

/** States the recorded files the module removed, and those it kept because they changed. */
async function reportRemovals(run: ChildRun, removals: Removals): Promise<void> {
  for (const path of removals.removed) {
    await run.info(servicePhrase('removedFile', path));
  }
  for (const path of removals.kept) {
    await run.info(servicePhrase('fileKept', run.name, path));
  }
}

/** Stops every unit the record lists. */
async function retireAll(prepared: Prepared, files: readonly CommittedFile[]): Promise<void> {
  for (const file of files) {
    await prepared.backend.retire(prepared.service, file.path);
  }
}

/** Stops each earlier unit the record lists at a path other than the unit's. */
async function retireEarlier(prepared: Prepared, files: readonly CommittedFile[]): Promise<void> {
  const { backend, service } = prepared;
  for (const file of files.filter(({ path }) => path !== service.unit)) {
    await backend.retire(service, file.path);
  }
}

/** The installed-files request that writes the unit with `text`. */
function unitRequest({ record, service }: Prepared, text: string) {
  return {
    files: [{ content: text, mode: unitMode, path: service.unit }],
    plugin: recordName,
    record,
  };
}

/**
 * Writes the unit through the installed-files module after stopping each earlier unit the record
 * lists, and states what the module did. The caller makes the module's reads and checks first, so
 * a unit or record it cannot write fails the run before any earlier unit is stopped.
 */
async function writeUnit(
  prepared: Prepared,
  request: ReturnType<typeof unitRequest>,
  files: readonly CommittedFile[],
) {
  const { run, service } = prepared;
  await retireEarlier(prepared, files);
  const outcome = install({ ...request, log: run.log, signal: run.signal });
  if (outcome.status === 'refused') {
    refuse(run, outcome.refused);
    return;
  }
  await run.info(servicePhrase('wroteUnit', service.unit));
  await reportRemovals(run, outcome);
}

/** Resolves the console output path relative to the home the unit runs from. */
function outputPath(home: string, output: string | undefined): string | undefined {
  return output === undefined ? undefined : resolve(home, output);
}

/** Creates the output folder or tells the operator how to make it available. */
function createOutputFolder(name: string, folder: string): void {
  try {
    mkdirSync(folder, { recursive: true });
  } catch (error) {
    const code = errorCode(error);
    if (code === 'ENOTDIR' || code === 'EEXIST') {
      throw new FatalError(servicePhrase('outputFolderBlocked', name, folder));
    }
    if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') {
      throw new FatalError(servicePhrase('outputFolderUnwritable', name, folder, code === 'EROFS'));
    }
    throw error;
  }
}

/** Checks the installation and renders the unit, the output path it names, and the recorded files. */
function prepareInstall(run: ChildRun, settings: ServiceSettings) {
  const prepared = prepare(run);
  requireDistributed(run);
  const output = outputPath(prepared.home, settings.output);
  const text = renderUnit(prepared, settings, output);
  const files = recordedFiles(prepared, 'install');
  refuse(run, targetRefusals([prepared.service.unit], files));
  return { files, output, prepared, text };
}

/**
 * Everything `install` does before it changes the unit: the checks and refusals, whether the unit
 * is unchanged, and, unless it is, the module's reads and checks of the unit and its record, then
 * the output folder created. A pending plugin's file is never unchanged: the module's install
 * recovers and commits it, and the manager reloads the unit the run that left it wrote. So a unit
 * or record the module cannot write fails the run with no output folder created.
 */
function readyInstall(run: ChildRun, settings: ServiceSettings) {
  const { files, output, prepared, text } = prepareInstall(run, settings);
  const { record, service } = prepared;
  const unchanged =
    !hasPendingRecord({ plugin: recordName, record }) && isUnchanged(service.unit, text, files);
  const request = unitRequest(prepared, text);
  if (!unchanged) {
    checkInstall(request);
  }
  if (output !== undefined) {
    createOutputFolder(run.name, dirname(output));
  }
  return { files, prepared, request, unchanged };
}

/** Whether a user other than `uid` owns the file at `path`; a file that cannot be read has no known owner. */
function ownedByAnother(path: string, uid: number): boolean {
  try {
    return lstatSync(path).uid !== uid;
  } catch {
    return false;
  }
}

/**
 * What a failed change of the unit's mode fails the run with. The system answers `EPERM` to a user
 * who does not own the unit, and also for a file marked immutable, so the ownership sentence is
 * said only when another user owns the unit. Any other error is returned as it is, for the
 * installed-files module's write mapping.
 */
function modeFailure({ name, uid, unit }: Service, error: unknown): unknown {
  return errorCode(error) === 'EPERM' && ownedByAnother(unit, uid)
    ? new FatalError(servicePhrase('unitOwnedByAnother', name, unit))
    : error;
}

/**
 * Gives the unit file its mode when it holds another. A mode the run may not change fails with the
 * ownership sentence when another user owns the unit, and else with the installed-files module's
 * write sentence for the unit.
 */
function giveUnitMode(service: Service): void {
  const { unit } = service;
  const seen = observe(unit);
  if (seen.kind === 'file' && seen.mode !== unitMode) {
    writing(unit, () => {
      try {
        chmodSync(unit, unitMode);
      } catch (error) {
        throw modeFailure(service, error);
      }
    });
  }
}

/** What `install` did: the checks' findings, whether it wrote the unit, and how it starts. */
interface Installed {
  readonly prepared: Prepared;
  readonly written: boolean;
  readonly start: 'now' | 'at-login';
  /** The start window's final reading, which is running, for a unit install started. */
  readonly reading?: Reading;
  readonly session: SessionReading;
}

/**
 * `install`: what `readyInstall` does, then the unit written unless unchanged, given the unit's mode
 * either way, loaded, and started, or on launchd with no login session left for the next login.
 * An unchanged unit is not rewritten, so setting the mode here tightens one an earlier release
 * wrote with a wider mode. The session is the one the manager read before it started the unit,
 * or, on systemd, the one it reads once the start window passed.
 */
async function installChild(run: ChildRun, settings: ServiceSettings): Promise<Installed> {
  const { files, prepared, request, unchanged } = readyInstall(run, settings);
  const { service } = prepared;
  await (unchanged
    ? run.info(servicePhrase('unitUnchanged', service.unit))
    : writeUnit(prepared, request, files));
  giveUnitMode(service);
  return { prepared, written: !unchanged, ...(await startUnit(prepared, !unchanged)) };
}

/**
 * Starts an installed unit, or leaves it for the next login, and reads the session: the one the
 * manager read before it started the unit, or, on systemd, the one read once the start window passed.
 */
async function startUnit(
  prepared: Prepared,
  written: boolean,
): Promise<Pick<Installed, 'start' | 'reading' | 'session'>> {
  const { backend, service } = prepared;
  const began = await backend.install(service, written);
  if (began.kind === 'at-login') {
    return { session: began.session, start: 'at-login' };
  }
  const reading = await confirmStart(prepared, 'install', began.method);
  const session = began.session ?? (await backend.readSession(service));
  return { reading, session, start: 'now' };
}

/** The line one recorded file's removal states: removed, kept because it changed, or already gone. */
function removalLine(run: ChildRun, path: string, removals: Removals): Phrase {
  if (removals.removed.includes(path)) {
    return servicePhrase('removedFile', path);
  }
  return removals.kept.includes(path)
    ? servicePhrase('fileKept', run.name, path)
    : servicePhrase('fileGone', path);
}

/**
 * Stops every recorded unit, removes the recorded files, and states each one. The module's reads
 * and checks come first, so a unit it cannot remove fails the run before any unit is stopped.
 */
async function removeUnits(prepared: Prepared, files: readonly CommittedFile[]): Promise<void> {
  const { backend, record, run, service } = prepared;
  checkUninstall({ plugin: recordName, record });
  await retireAll(prepared, files);
  const outcome = uninstall({ log: run.log, plugin: recordName, record, signal: run.signal });
  if (outcome.status === 'refused') {
    const [refusal] = outcome.refused;
    throw new FatalError(
      servicePhrase('recordUnreadable', run.name, refusal?.path ?? record, 'uninstall'),
    );
  }
  await backend.afterRemoval(service);
  for (const file of files) {
    await run.info(removalLine(run, file.path, outcome));
  }
}

/** `uninstall`: the checks and refusals, then every recorded unit stopped and its file removed. */
async function uninstallChild(run: ChildRun): Promise<void> {
  const prepared = prepare(run);
  const { unit } = prepared.service;
  const files = recordedFiles(prepared, 'uninstall');
  if (isPresent(unit) && !files.some(({ path }) => path === unit)) {
    throw new FatalError(servicePhrase('unitUnrecordedUninstall', run.name, unit));
  }
  const [recorded] = files;
  await (recorded === undefined
    ? run.success(servicePhrase('noServiceToRemove', run.label))
    : removeUnits(prepared, files));
}

/** The service a child that needs an installed unit acts on, or the not-installed refusal. */
function installedService(run: ChildRun): Prepared {
  const prepared = prepare(run);
  if (!isPresent(prepared.service.unit)) {
    throw new FatalError(servicePhrase('serviceNotInstalled', run.name, run.label));
  }
  return prepared;
}

/** `start`, `stop`, and `restart`: the manager's call for an installed unit, then its line. */
async function control(run: ChildRun, verb: 'restart' | 'start' | 'stop'): Promise<void> {
  const prepared = installedService(run);
  const { backend, service } = prepared;
  if (verb === 'stop') {
    await backend.stop(service);
    await run.success(servicePhrase('stoppedService', run.label));
    return;
  }
  const method = await backend[verb](service);
  const last = await confirmStart(prepared, verb, method);
  await run.success(startLine(run.label, verb, last.pid));
}

export type { ChildRun, Installed, Prepared };
export { control, installChild, isPresent, outputPath, prepare, uninstallChild };
