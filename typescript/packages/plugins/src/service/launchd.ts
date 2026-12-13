import { basename, join } from 'node:path';

import type { Phrase } from '@loomcli/core';

import { decimal, processId, signalExitCode } from './backend.js';
import type { Backend, Service, StartMethod, StateCall } from './backend.js';
import { expectChange, expectRead, pause, readCall, succeeded } from './manager.js';
import type { Call } from './manager.js';
import { servicePhrase } from './phrases.js';
import { launchdPlist } from './unit.js';

/** `launchctl`'s code for a service or domain that is not loaded. */
const notLoaded = 113;

/** `bootout`'s code for a service with no such process, which is not loaded. */
const noSuchProcess = 3;

/** `bootout`'s code for an unload already in progress. */
const inProgress = 36;

/** `bootout`'s codes that are no failure: not loaded, and an unload already in progress. */
const unloaded = [succeeded, noSuchProcess, inProgress, notLoaded];

/** How long the unload wait pauses between two `print` calls, with no deadline. */
const pollInterval = 250;

/** The plist's file extension. */
const extension = '.plist';

/** The user's launchd domain. */
function domain(service: Service): string {
  return `gui/${service.uid}`;
}

/** The launchd service target of one label in the user's domain. */
function target(service: Service, label: string): string {
  return `${domain(service)}/${label}`;
}

/** One `launchctl` call about `label`, its failure pointing at that service's own report. */
function launchctl(service: Service, label: string, ...args: string[]): Call {
  return { args, program: 'launchctl', report: `launchctl print ${target(service, label)}` };
}

/** Whether `label`'s agent is loaded: `print` exits 0 when it is and 113 when it is not. */
async function isLoaded(service: Service, label: string): Promise<boolean> {
  const call = launchctl(service, label, 'print', target(service, label));
  const { code } = await expectRead(service.manager, call, [succeeded, notLoaded]);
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
    await pause(pollInterval, service.manager.signal);
  }
}

/** Loads the plist at the unit's path into the user's domain. */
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

/** Kickstarts a loaded agent with `flags`, or bootstraps one that is not loaded. */
async function kickstartOrBootstrap(service: Service, ...flags: string[]): Promise<StartMethod> {
  return (await isLoaded(service, service.label))
    ? kickstart(service, ...flags)
    : bootstrap(service);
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

/** The note a domain with no login session adds, or none for any other answer. */
async function sessionNotes(service: Service): Promise<readonly Phrase[]> {
  const answer = await readCall(service.manager, {
    args: ['print', domain(service)],
    program: 'launchctl',
    report: '',
  });
  return answer.kind === 'exited' && answer.code === notLoaded
    ? [servicePhrase('noSessionNote', service.label)]
    : [];
}

function stateCall(service: Service): StateCall {
  const name = target(service, service.label);
  return {
    ...launchctl(service, service.label, 'print', name),
    manager: 'launchctl',
    target: name,
  };
}

/** The launchd backend: `launchctl` in the user's `gui/<uid>` domain. */
const launchd: Backend = {
  afterRemoval: async () => {},
  // Changed or not, the agent is unloaded and loaded again, so launchd always runs the plist on disk.
  // An earlier install that stopped between its write and its bootstrap is finished this way.
  install: async (service) => {
    const call = launchctl(service, service.label, 'enable', target(service, service.label));
    await expectChange(service.manager, call);
    await unload(service, service.label);
    return bootstrap(service);
  },
  name: 'launchd',
  notLoadedCode: notLoaded,
  readState: readPrinted,
  render: launchdPlist,
  restart: (service) => kickstartOrBootstrap(service, '-k'),
  retire: (service, path) => unload(service, basename(path, extension)),
  sessionNotes,
  start: (service) => kickstartOrBootstrap(service),
  stateCall,
  stop: (service) => unload(service, service.label),
  unitPath: (label, home) => join(home, 'Library', 'LaunchAgents', `${label}${extension}`),
};

export { launchd, readPrinted };
