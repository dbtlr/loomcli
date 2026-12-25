import { basename, join } from 'node:path';

import { FatalError } from '@loomcli/core';

import { decimal, processId, signalExitCode } from './backend.js';
import type {
  InstallStart,
  Backend,
  ManagerCall,
  Service,
  SessionReading,
  StartMethod,
  StateCall,
} from './backend.js';
import {
  callText,
  expectChange,
  expectRead,
  pause,
  readCall,
  readLimitSeconds,
  succeeded,
} from './manager.js';
import type { Read } from './manager.js';
import { servicePhrase } from './phrases.js';
import { launchdPlist, namedInPlist } from './unit.js';

/** `launchctl`'s code for a service or domain that is not loaded. */
const notLoaded = 113;

/** `launchctl`'s code for a `gui/<uid>` domain it cannot find: an account with no login session. */
const noSuchDomain = 112;

/** `launchctl`'s code on macOS 15 for a `gui/<uid>` domain of an account with no login session. */
const unsupportedDomain = 125;

/**
 * The codes a `print` answers when nothing is loaded: a service that is not loaded, and a domain
 * with no login session, which loads nothing.
 */
const notLoadedCodes = [notLoaded, noSuchDomain, unsupportedDomain];

/** `bootout`'s code for a service with no such process, which is not loaded. */
const noSuchProcess = 3;

/** `bootout`'s code for an unload already in progress. */
const inProgress = 36;

/**
 * `bootout`'s codes that are no failure: not loaded, a domain with no login session, and an
 * unload already in progress.
 */
const unloaded = [succeeded, noSuchProcess, inProgress, ...notLoadedCodes];

/** How long the unload wait pauses between two `print` calls, with no deadline. */
const pollInterval = 250;

/** The plist's file extension. */
const extension = '.plist';

/** The service's launchd domain: the user's login session, or the system. */
function domain({ scope, uid }: Service): string {
  return scope.kind === 'user' ? `gui/${uid}` : 'system';
}

/** The launchd service target of one label in the service's domain. */
function target(service: Service, label: string): string {
  return `${domain(service)}/${label}`;
}

/** One `launchctl` call about `label`, its failure pointing at that service's own report. */
function launchctl(service: Service, label: string, ...args: string[]): ManagerCall {
  return { args, program: 'launchctl', report: `launchctl print ${target(service, label)}` };
}

/** Whether `label`'s agent is loaded: `print` exits 0 when it is, and 112, 113, or 125 when not. */
async function isLoaded(service: Service, label: string): Promise<boolean> {
  const call = launchctl(service, label, 'print', target(service, label));
  const { code } = await expectRead(service.manager, call, [succeeded, ...notLoadedCodes]);
  return code === succeeded;
}

/**
 * Unloads `label`'s agent, then polls `print` every 250 milliseconds until it is not loaded, with no
 * deadline; the run signal ends the wait.
 */
async function unload(service: Service, label: string): Promise<void> {
  const call = launchctl(service, label, 'bootout', target(service, label));
  await expectChange(service.manager, call, unloaded);
  while (await isLoaded(service, label)) {
    await pause(service.manager, pollInterval);
  }
}

/** Enables the label's agent, because launchd refuses to load one that is disabled. */
async function enable(service: Service): Promise<void> {
  const call = launchctl(service, service.label, 'enable', target(service, service.label));
  await expectChange(service.manager, call);
}

/** Loads the plist at the unit's path into the service's domain. */
async function bootstrap(service: Service): Promise<StartMethod> {
  const call = launchctl(service, service.label, 'bootstrap', domain(service), service.unit);
  await expectChange(service.manager, call);
  return 'bootstrap';
}

/** Runs `kickstart` on the label's agent, with `-k` to kill a running process first. */
async function kickstart(service: Service, ...flags: string[]): Promise<StartMethod> {
  const call = launchctl(
    service,
    service.label,
    'kickstart',
    ...flags,
    target(service, service.label),
  );
  await expectChange(service.manager, call);
  return 'start';
}

/** The read of the user's `gui/<uid>` domain, which answers whether there is a login session. */
function domainCall(service: Service): StateCall {
  const name = domain(service);
  return {
    args: ['print', name],
    manager: 'launchctl',
    program: 'launchctl',
    report: `launchctl print ${name}`,
    target: name,
  };
}

/** The session a domain read's code shows, or none for a code that names no session. */
function sessionOf(service: Service, code: number): SessionReading | undefined {
  if (code === succeeded) {
    return { notes: [], session: { loggedIn: true } };
  }
  return notLoadedCodes.includes(code)
    ? { notes: [servicePhrase('noSessionNote', service.label)], session: { loggedIn: false } }
    : undefined;
}

/** The session and its note, from a bounded domain read that fails nothing. */
async function readSession(service: Service): Promise<SessionReading> {
  const answer = await readCall(service.manager, domainCall(service));
  return (answer.kind === 'exited' ? sessionOf(service, answer.code) : undefined) ?? { notes: [] };
}

/**
 * The session check `install`, `start`, and `restart` make before they start the agent: a
 * bounded domain read whose every answer but a session or none fails the child.
 */
async function requireSessionRead(
  service: Service,
  verb: 'install' | 'restart' | 'start',
): Promise<SessionReading> {
  const call = domainCall(service);
  const answer = await readCall(service.manager, call);
  const session = answer.kind === 'exited' ? sessionOf(service, answer.code) : undefined;
  if (session === undefined) {
    throw sessionCheckFailure(service, answer, verb);
  }
  return session;
}

/** The failure of a session check that answered neither a session nor none. */
function sessionCheckFailure(
  service: Service,
  answer: Read,
  verb: 'install' | 'restart' | 'start',
): FatalError {
  const call = domainCall(service);
  if (answer.kind === 'missing') {
    return new FatalError(
      servicePhrase('managerMissing', service.manager.name, call.program),
      answer.error === undefined ? undefined : { cause: answer.error },
    );
  }
  return new FatalError(
    answer.kind === 'timedOut'
      ? servicePhrase('startReadTimedOut', call, readLimitSeconds, verb)
      : servicePhrase('managerExited', callText(call), answer.code, call.report),
  );
}

/**
 * Fails `start` or `restart` with the plain sentence when there is no login session. A system
 * service needs none, so launchd is not asked.
 */
async function requireSession(service: Service, verb: 'restart' | 'start'): Promise<void> {
  if (service.scope.kind === 'system') {
    return;
  }
  const { session } = await requireSessionRead(service, verb);
  if (session?.loggedIn !== true) {
    throw new FatalError(servicePhrase('noSessionToStart', service.label, verb));
  }
}

/**
 * Kickstarts a loaded agent with `flags`, or bootstraps one that is not loaded. A system service is
 * enabled first, so one an earlier `launchctl disable` disabled starts.
 */
async function kickstartOrBootstrap(service: Service, ...flags: string[]): Promise<StartMethod> {
  if (await isLoaded(service, service.label)) {
    return kickstart(service, ...flags);
  }
  if (service.scope.kind === 'system') {
    await enable(service);
  }
  return bootstrap(service);
}

/** Enables, unloads, and loads the agent, so launchd runs the plist on disk. */
async function reload(service: Service): Promise<StartMethod> {
  await enable(service);
  await unload(service, service.label);
  return bootstrap(service);
}

/** The members of `print`'s top level, one tab in, by name. */
function topLevel(stdout: string): ReadonlyMap<string, string> {
  const members = new Map<string, string>();
  for (const line of stdout.split('\n')) {
    const member = /^\t(?<name>[^\t=]+?) = (?<value>.*)$/u.exec(line)?.groups;
    if (member?.name !== undefined && member.value !== undefined && !members.has(member.name)) {
      members.set(member.name, member.value.trim());
    }
  }
  return members;
}

/** Reads the prior process's exit code or terminating signal. */
function lastExitOf(members: ReadonlyMap<string, string>): number | undefined {
  const [exit] = /^\d+/u.exec(members.get('last exit code') ?? '') ?? [];
  const [signal] = /\d+$/u.exec(members.get('last terminating signal') ?? '') ?? [];
  return decimal(exit) ?? signalExitCode(decimal(signal));
}

const noRuns = 0;
const firstRun = 1;

/** A scheduled spawn following a run or an exit is a restart. */
function reportedState(state: string, hasHistory: boolean): string {
  if (state === 'spawn scheduled') {
    return hasHistory ? 'restarting' : 'activating';
  }
  return state;
}

/** The process and its history in a loaded agent with a reported state. */
function printedProcess(
  state: string,
  members: ReadonlyMap<string, string>,
): ReturnType<Backend['readState']> {
  const pid = processId(members.get('pid'));
  const runs = decimal(members.get('runs'));
  const lastExitCode = lastExitOf(members);
  const reported = reportedState(state, (runs ?? noRuns) > noRuns || lastExitCode !== undefined);
  const running =
    reported !== 'restarting' &&
    reported !== 'activating' &&
    (reported === 'running' || pid !== undefined);
  return {
    kind: 'state',
    running,
    state: reported,
    ...(pid === undefined ? {} : { pid }),
    ...(runs === undefined ? {} : { restarts: Math.max(noRuns, runs - firstRun) }),
    ...(lastExitCode === undefined ? {} : { lastExitCode }),
    ...(!running &&
    reported !== 'restarting' &&
    reported !== 'failed' &&
    runs === noRuns &&
    lastExitCode === undefined
      ? { firstLaunchPending: true }
      : {}),
  };
}

/** Reads a loaded agent's state from the top level of `print`. */
function readPrinted(stdout: string): ReturnType<Backend['readState']> {
  const members = topLevel(stdout);
  const state = members.get('state') ?? 'unknown';
  return state === 'unknown'
    ? { kind: 'state', running: false, state }
    : printedProcess(state, members);
}

function stateCall(service: Service): StateCall {
  const name = target(service, service.label);
  return {
    ...launchctl(service, service.label, 'print', name),
    manager: 'launchctl',
    target: name,
  };
}

/** The launchd backend: `launchctl` in the user's `gui/<uid>` domain, or in `system`. */
const launchd: Backend = {
  afterRemoval: async () => {},
  // Changed or not, the agent is unloaded and loaded again, so launchd always runs the plist on disk.
  // An earlier install that stopped between its write and its bootstrap is finished this way.
  // With no login session, launchd loads the plist at the next login and RunAtLoad starts it.
  install: async (service): Promise<InstallStart> => {
    if (service.scope.kind === 'system') {
      return { kind: 'now', method: await reload(service) };
    }
    const session = await requireSessionRead(service, 'install');
    if (session.session?.loggedIn !== true) {
      return { kind: 'at-login', session };
    }
    return { kind: 'now', method: await reload(service), session };
  },
  name: 'launchd',
  namedIn: namedInPlist,
  notLoadedCodes,
  readSession,
  readState: readPrinted,
  render: launchdPlist,
  restart: async (service) => {
    await requireSession(service, 'restart');
    return kickstartOrBootstrap(service, '-k');
  },
  retire: (service, path) => unload(service, basename(path, extension)),
  start: async (service) => {
    await requireSession(service, 'start');
    return kickstartOrBootstrap(service);
  },
  stateCall,
  stop: (service) => unload(service, service.label),
  unitFile: (label) => `${label}${extension}`,
  userUnits: (home) => join(home, 'Library', 'LaunchAgents'),
};

export { launchd, readPrinted };
