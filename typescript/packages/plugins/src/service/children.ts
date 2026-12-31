import { chmodSync, lstatSync } from 'node:fs';

import { FatalError } from '@loomcli/core';
import type { Host, Phrase } from '@loomcli/core';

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
import { systemServiceValue, systemServiceVariable } from '../logging/system-service.js';
import { readUserSession } from './backend.js';
import type { Reading, Service, SessionReading } from './backend.js';
import {
  commandOf,
  recordUnreadable,
  serviceFromBuild,
  serviceNotInstalled,
  unitChanged,
  unitHoldsControl,
  unitNotRegular,
  unitOwnedByAnother,
  unitUnrecorded,
  variableNotUtf8,
} from './command-phrases.js';
import { requireOutput } from './installed-unit.js';
import type { Child } from './messages.js';
import { servicePhrase } from './phrases.js';
import { makeOutput, planInstall } from './plan.js';
import type { InstallPlan, UnitPlan } from './plan.js';
import { isInstalled, isSystemInstead, prepare } from './prepare.js';
import type { ChildRun, Prepared } from './prepare.js';
import { confirmStart, startLine } from './stability.js';
import { prepareLogs, systemLogs } from './system-logs.js';
import type { EnvironmentContext, ServiceSettings } from './types.js';

/**
 * The unit file's mode whatever the umask. A user's file holds the unit's environment values, which
 * a system's manager shows to every account, and launchd refuses a plist its group or others can
 * write.
 */
const unitModes = { system: 0o644, user: 0o600 } as const;

/** The plugin's file in the installation record, `service.json`. */
const recordName = 'service';

/** What the module did with the recorded files an install or uninstall no longer lists. */
interface Removals {
  readonly removed: readonly string[];
  readonly kept: readonly string[];
}

/** The refusal of a build that is not distributed, which `install` alone makes. */
function requireDistributed(run: ChildRun): void {
  const { build } = run.host.release;
  if (build !== 'distributed') {
    throw new FatalError(serviceFromBuild(run, build));
  }
}

/** The files the plugin's file records, or the refusal of a damaged or unknown-format file. */
function recordedFiles(prepared: Prepared, child: Child): readonly CommittedFile[] {
  const read = readRecorded({ plugin: recordName, ...prepared.record });
  if (read.status === 'refused') {
    throw new FatalError(recordUnreadable(prepared.service, read.refused.path, child));
  }
  return read.files;
}

/** The sentence one refusal of the unit's path states. */
function refusalOf(service: Service, refusal: Refusal): Error {
  switch (refusal.reason) {
    case 'unrecorded': {
      return new FatalError(unitUnrecorded(service, refusal.path));
    }
    case 'changed': {
      return new FatalError(unitChanged(service, refusal.path));
    }
    case 'damaged':
    case 'unknown-format': {
      return new FatalError(recordUnreadable(service, refusal.path, 'install'));
    }
    default: {
      return new FatalError(unitNotRegular(service, refusal.path));
    }
  }
}

/** Throws the first refusal, when there is one. */
function refuse(service: Service, refused: readonly Refusal[]): void {
  const [refusal] = refused;
  if (refusal !== undefined) {
    throw refusalOf(service, refusal);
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

/** What the author's `environment` reads beside the host. */
function environmentContext({ account, prepared }: InstallPlan): EnvironmentContext {
  const { options } = prepared.run;
  return account === undefined
    ? { options }
    : { account: { home: account.home, name: account.name }, options };
}

/**
 * The variables a system service's plist holds unless the author returns others: launchd sets the
 * three from `UserName`, except for root. systemd sets them from `User=` for every account.
 */
function loginVariables({ account, prepared }: InstallPlan): Readonly<Record<string, string>> {
  return account === undefined || prepared.backend.name !== 'launchd'
    ? {}
    : { HOME: account.home, LOGNAME: account.name, USER: account.name };
}

/** The variable that tells a system service where its log goes, for an application that keeps one. */
function systemServiceVariables({ account, prepared }: InstallPlan): Record<string, string> {
  const { logFiles, name } = prepared.run;
  const [file] = logFiles?.files ?? [];
  return account === undefined || file === undefined
    ? {}
    : {
        [systemServiceVariable(name)]: systemServiceValue({
          account: account.name,
          home: account.home,
          uid: account.uid,
        }),
      };
}

/**
 * The variables the unit sets, sorted by name, or the refusal of one the file cannot hold: a control
 * character, or a value that repeats a variable of `host.env` outside UTF-8, whose text the runtime replaced.
 */
function environmentOf(plan: InstallPlan, settings: ServiceSettings): readonly [string, string][] {
  const {
    run: { host },
    service,
  } = plan.prepared;
  const variables = {
    ...loginVariables(plan),
    ...settings.environment?.(host, environmentContext(plan)),
    ...systemServiceVariables(plan),
  };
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
    throw new FatalError(unitHoldsControl(service));
  }
  for (const entry of environment) {
    const repeated = repeatedOutsideUtf8(host, entry);
    if (repeated !== undefined) {
      throw new FatalError(variableNotUtf8(service, repeated));
    }
  }
  return environment;
}

/**
 * Renders the unit or refuses a value the file cannot hold, and answers the plan with what the unit
 * sets. The description is read on one line first, as help reads it.
 */
function renderUnit(
  plan: InstallPlan,
  settings: ServiceSettings,
): { readonly plan: UnitPlan; readonly text: string } {
  const { account, output, prepared, program, workingDirectory } = plan;
  const { backend, run, service } = prepared;
  const description = singleLineOf(run.description) ?? run.name;
  if ([...program, description, workingDirectory, output ?? ''].some(holdsControlCharacter)) {
    throw new FatalError(unitHoldsControl(service));
  }
  const environment = environmentOf(plan, settings);
  const text = backend.render({
    account: account?.name,
    description,
    environment,
    label: run.label,
    output,
    stopTimeout: settings.stopTimeout,
    words: [...program, ...settings.run],
    workingDirectory,
  });
  const variables = Object.fromEntries(environment);
  return { plan: { ...plan, environment: variables, logs: logsOf(prepared, variables) }, text };
}

/** The log files the unit's variables give a system service, and none for a user's. */
function logsOf(
  { place, run }: Prepared,
  environment: Readonly<Record<string, string>>,
): UnitPlan['logs'] {
  const { host, logFiles, name } = run;
  return place.kind === 'user'
    ? undefined
    : systemLogs({
        environment,
        facts: logFiles,
        name,
        places: place.places,
        platform: host.platform,
      });
}

/** The plan with the notes about its logs, whose folders this prepares for a system service. */
async function withLogs(plan: UnitPlan): Promise<UnitPlan> {
  const { account, logs, output, prepared } = plan;
  const { backend, place, run, service } = prepared;
  if (account === undefined || logs === undefined || place.kind === 'user') {
    return plan;
  }
  const notes = await prepareLogs({
    account,
    label: run.label,
    logs,
    manager: service.manager,
    name: run.name,
    output,
    places: place.places,
    platform: backend.name,
  });
  return { ...plan, notes: [...plan.notes, ...notes] };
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
    files: [{ content: text, mode: unitModes[service.scope.kind], path: service.unit }],
    plugin: recordName,
    ...record,
    ...(record.recordModes === undefined ? {} : { directoryMode: record.recordModes.folder }),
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
    refuse(service, outcome.refused);
    return;
  }
  await run.info(servicePhrase('wroteUnit', service.unit));
  await reportRemovals(run, outcome);
}

/** Checks the installation, plans it, and renders the unit beside the recorded files. */
async function prepareInstall(run: ChildRun, settings: ServiceSettings) {
  const checked = prepare(run);
  requireDistributed(run);
  const { plan, text } = renderUnit(await planInstall(checked, settings), settings);
  const files = recordedFiles(plan.prepared, 'install');
  refuse(plan.prepared.service, targetRefusals([plan.prepared.service.unit], files));
  return { files, plan, text };
}

/**
 * Everything `install` does before it changes the unit: the checks and refusals, whether the unit
 * is unchanged, and, unless it is, the module's reads and checks of the unit and its record, then
 * the output's folder, or a system service's output file and log folders, created. A pending plugin's file is never
 * unchanged: the module's install recovers and commits it, and the manager reloads the unit the run
 * that left it wrote. So a unit or record the module cannot write fails the run with no output
 * folder created.
 */
async function readyInstall(run: ChildRun, settings: ServiceSettings) {
  const { files, plan, text } = await prepareInstall(run, settings);
  const { prepared } = plan;
  const { record, service } = prepared;
  const unchanged =
    !hasPendingRecord({ plugin: recordName, ...record }) && isUnchanged(service.unit, text, files);
  const request = unitRequest(prepared, text);
  if (!unchanged) {
    checkInstall(request);
  }
  // The folders come first, because the output's own log event can be written to one of them.
  const logged = await withLogs(plan);
  makeOutput(plan);
  return { files, plan: logged, request, unchanged };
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
function modeFailure(service: Service, error: unknown): unknown {
  const { uid, unit } = service;
  return errorCode(error) === 'EPERM' && ownedByAnother(unit, uid)
    ? new FatalError(unitOwnedByAnother(service, unit))
    : error;
}

/**
 * Gives the unit file its mode when it holds another. A mode the run may not change fails with the
 * ownership sentence when another user owns the unit, and else with the installed-files module's
 * write sentence for the unit.
 */
function giveUnitMode(service: Service): void {
  const { scope, unit } = service;
  const unitMode = unitModes[scope.kind];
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

/** What `install` did: its plan, whether it wrote the unit, and how it starts. */
interface Installed {
  readonly plan: UnitPlan;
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
  const { files, plan, request, unchanged } = await readyInstall(run, settings);
  const { prepared } = plan;
  const { service } = prepared;
  await (unchanged
    ? run.info(servicePhrase('unitUnchanged', service.unit))
    : writeUnit(prepared, request, files));
  giveUnitMode(service);
  return { plan, written: !unchanged, ...(await startUnit(prepared, !unchanged)) };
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
  const session = began.session ?? (await readUserSession(prepared));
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
  checkUninstall({ plugin: recordName, ...record });
  await retireAll(prepared, files);
  const outcome = uninstall({
    log: run.log,
    plugin: recordName,
    ...record,
    signal: run.signal,
  });
  if (outcome.status === 'refused') {
    const [refusal] = outcome.refused;
    throw new FatalError(recordUnreadable(service, refusal?.path ?? record.record, 'uninstall'));
  }
  await backend.afterRemoval(service);
  for (const file of files) {
    await run.info(removalLine(run, file.path, outcome));
  }
}

/** Refuses a child that would act on the user's service when only the system's is installed. */
function refuseSystemInstead(prepared: Prepared): void {
  const { child, label, name } = prepared.run;
  if (isSystemInstead(prepared)) {
    if (prepared.run.spelled.system === undefined) {
      throw new FatalError(servicePhrase('installedAsSystemOnly', label));
    }
    const command = commandOf(
      { name, scope: { kind: 'system' }, spelled: prepared.run.spelled },
      child,
    );
    throw new FatalError(servicePhrase('installedAsSystem', label, command));
  }
}

/** `uninstall`: the checks and refusals, then every recorded unit stopped and its file removed. */
async function uninstallChild(run: ChildRun): Promise<void> {
  const prepared = prepare(run);
  const { unit } = prepared.service;
  const files = recordedFiles(prepared, 'uninstall');
  if (isInstalled(prepared) && !files.some(({ path }) => path === unit)) {
    throw new FatalError(servicePhrase('unitUnrecordedUninstall', run.name, unit));
  }
  const [recorded] = files;
  if (recorded === undefined) {
    refuseSystemInstead(prepared);
  }
  await (recorded === undefined
    ? run.success(servicePhrase('noServiceToRemove', run.label))
    : removeUnits(prepared, files));
}

/** The service a child that needs an installed unit acts on, or the not-installed refusal. */
function installedService(run: ChildRun): Prepared {
  const prepared = prepare(run);
  if (!isInstalled(prepared)) {
    refuseSystemInstead(prepared);
    throw new FatalError(serviceNotInstalled(run, run.label));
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
  requireOutput(prepared);
  const method = await backend[verb](service);
  const last = await confirmStart(prepared, verb, method);
  await run.success(startLine(run.label, verb, last.pid));
}

export type { Installed };
export { control, installChild, logsOf, uninstallChild };
