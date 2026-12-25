import { FatalError } from '@loomcli/core';
import type { Phrase } from '@loomcli/core';

import { readUnit, readUserSession } from './backend.js';
import type { ManagedUnit, Reading, SessionReading, StartMethod } from './backend.js';
import {
  checkServiceStopped,
  serviceNotInstalled,
  startKeepsRestarting,
} from './command-phrases.js';
import { callText, pause, readLimitSeconds } from './manager.js';
import { servicePhrase } from './phrases.js';

type StartVerb = 'install' | 'start' | 'restart';

/** The interval begins when the first state read returns. */
const startWindow = 3000;
const noRestarts = 0;

function changed(before: number | undefined, after: number | undefined): boolean {
  return before !== undefined && after !== undefined && before !== after;
}

/** Waits after a running reading or a launchd agent awaiting its first process after bootstrap. */
async function compare(unit: ManagedUnit, installed: boolean, first: Reading) {
  await pause(unit.service.manager, startWindow);
  const last = await readUnit(unit, installed);
  const replaced =
    last.running &&
    (first.running
      ? changed(first.pid, last.pid) || changed(first.restarts, last.restarts)
      : (last.restarts ?? noRestarts) > noRestarts || last.lastExitCode !== undefined);
  return { last, replaced };
}

/** The note from a state read the manager could not supply. */
function unreadableNote(name: string, reading: Extract<Reading, { kind: 'unreadable' }>): Phrase {
  const { answer, call } = reading;
  if (answer.kind === 'missing') {
    return servicePhrase('managerMissing', name, call.program);
  }
  return answer.kind === 'timedOut'
    ? servicePhrase('timedOutNote', call, readLimitSeconds)
    : servicePhrase('callUnreadableNote', call, answer.code);
}

/** The state read failed after the manager accepted a start. */
function unreadableStart(
  name: string,
  reading: Extract<Reading, { kind: 'unreadable' }>,
  verb: StartVerb,
): FatalError {
  const { answer, call } = reading;
  if (answer.kind === 'missing') {
    return new FatalError(
      unreadableNote(name, reading),
      answer.error === undefined ? undefined : { cause: answer.error },
    );
  }
  return new FatalError(
    answer.kind === 'timedOut'
      ? servicePhrase('startReadTimedOut', call, readLimitSeconds, verb)
      : servicePhrase('managerExited', callText(call), answer.code, call.report),
  );
}

function startFailure(
  { backend, service }: ManagedUnit,
  reading: Reading,
  verb: StartVerb,
): FatalError {
  if (reading.kind === 'unreadable') {
    return unreadableStart(service.name, reading, verb);
  }
  const { label } = service;
  const { report } = backend.stateCall(service);
  const exit = reading.lastExitCode;
  return new FatalError(
    reading.state === 'restarting'
      ? startKeepsRestarting(service, { exit, label, manager: backend.name, report })
      : servicePhrase('startNotRunning', { exit, label, report, state: reading.state }),
  );
}

function replacementFailure({ backend, service }: ManagedUnit, last: Reading): FatalError {
  return new FatalError(
    servicePhrase(
      'replacedDuringCheck',
      service.label,
      backend.stateCall(service).report,
      last.lastExitCode,
    ),
  );
}

/** The line `start` or `restart` prints once the start window passed. */
function startLine(label: string, verb: 'restart' | 'start', pid: number | undefined): Phrase {
  if (verb === 'restart') {
    return pid === undefined
      ? servicePhrase('restartedService', label)
      : servicePhrase('restartedServiceWithPid', label, pid);
  }
  return pid === undefined
    ? servicePhrase('startedService', label)
    : servicePhrase('startedServiceWithPid', label, pid);
}

/**
 * Confirms an accepted start without reading the session or probing the application, and answers
 * the final reading, which is running.
 */
async function confirmStart(
  unit: ManagedUnit,
  verb: StartVerb,
  method: StartMethod,
): Promise<Reading> {
  const first = await readUnit(unit, true);
  const firstLaunch =
    method === 'bootstrap' && first.kind === 'state' && first.firstLaunchPending === true;
  if (!first.running && !firstLaunch) {
    throw startFailure(unit, first, verb);
  }
  const { last, replaced } = await compare(unit, true, first);
  if (!last.running) {
    throw startFailure(unit, last, verb);
  }
  if (replaced) {
    throw replacementFailure(unit, last);
  }
  return last;
}

/** What a status check judges: the final reading, and the note about a system service, if any. */
interface Checked extends Pick<SessionReading, 'session'> {
  readonly last: Reading;
  readonly replaced: boolean;
  /** Says that the system service is the one installed, for a check of the user's. */
  readonly systemNote?: Phrase | undefined;
}

/**
 * The failure of a status check that found the unit not installed or stopped, with the missing
 * login session named for a launchd agent that has none, or none for any other state.
 */
function stoppedFailure(
  { service }: ManagedUnit,
  { last: reading, session, systemNote }: Checked,
): FatalError | undefined {
  const { label } = service;
  if (reading.state === 'not installed') {
    return new FatalError(systemNote ?? serviceNotInstalled(service, label));
  }
  if (reading.state !== 'not loaded' && reading.state !== 'inactive') {
    return undefined;
  }
  const waitsForLogin = session?.loggedIn === false && reading.state === 'not loaded';
  return new FatalError(
    waitsForLogin
      ? servicePhrase('checkNoSession', label)
      : checkServiceStopped(service, label, reading.state),
  );
}

/** A failed status check explains the final reading after the ordinary status report. */
function checkFailure(unit: ManagedUnit, read: Checked): FatalError {
  const { last: reading } = read;
  const { label, name } = unit.service;
  if (read.replaced) {
    return replacementFailure(unit, reading);
  }
  const stopped = stoppedFailure(unit, read);
  if (stopped !== undefined) {
    return stopped;
  }
  if (reading.kind === 'unreadable' && reading.answer.kind === 'missing') {
    return new FatalError(unreadableNote(name, reading));
  }
  return new FatalError(
    servicePhrase(
      'checkServiceState',
      label,
      reading.state,
      unit.backend.stateCall(unit.service).report,
    ),
  );
}

/** Reads the unit and any session note, comparing two states only for a running status check. */
async function readForStatus(unit: ManagedUnit, installed: boolean, check: boolean) {
  const { service } = unit;
  const first = await readUnit(unit, installed);
  const { last, replaced } =
    check && first.running
      ? await compare(unit, installed, first)
      : { last: first, replaced: false };
  const sessionRead: SessionReading = installed ? await readUserSession(unit) : { notes: [] };
  const notes =
    last.kind === 'unreadable'
      ? [unreadableNote(service.name, last), ...sessionRead.notes]
      : sessionRead.notes;
  return { ...sessionRead, last, notes, replaced };
}

export { checkFailure, confirmStart, readForStatus, startLine };
