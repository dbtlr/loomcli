import type { Phrase } from '@loomcli/core';

import { readCall, succeeded } from './manager.js';
import type { Call, Manager, Read } from './manager.js';
import type { ServiceState } from './types.js';
import type { UnitValues } from './unit.js';

/** One run's service: who runs it, its label, where its unit lives, and how its calls run. */
interface Service {
  /** The application's name. */
  readonly name: string;
  readonly label: string;
  /** The process's user id, the one fact the plugin reads from the process. */
  readonly uid: number;
  /** The unit file's path. */
  readonly unit: string;
  readonly manager: Manager;
}

/** What a manager reports about the unit, before status adds the probe's rows. */
type State = Pick<ServiceState, 'state' | 'running' | 'pid' | 'restarts' | 'lastExitCode'>;
type Reading = State &
  (
    | { readonly kind: 'state'; readonly firstLaunchPending?: true }
    | { readonly kind: 'unreadable'; readonly call: StateCall; readonly answer: Read }
  );

/** A bounded state read, with the manager and target as its failure names them. */
interface StateCall extends Call {
  readonly manager: string;
  readonly target: string;
}

/** Whether the start call accepted by the manager was a launchd bootstrap. */
type StartMethod = 'bootstrap' | 'start';

/** What one platform's manager does for each child. The plugin exports no such seam. */
interface Backend {
  readonly name: 'systemd' | 'launchd';
  /** The unit's path under the home directory and the environment. */
  readonly unitPath: (label: string, home: string, env: Manager['env']) => string;
  readonly render: (values: UnitValues) => string;
  /** Loads and starts the unit once its file is in place, `written` when the file changed. */
  readonly install: (service: Service, written: boolean) => Promise<StartMethod>;
  /** Stops a recorded unit, and disables it where the manager does, before its file is removed. */
  readonly retire: (service: Service, path: string) => Promise<void>;
  /** What the manager needs once recorded files are removed. */
  readonly afterRemoval: (service: Service) => Promise<void>;
  readonly start: (service: Service) => Promise<StartMethod>;
  readonly stop: (service: Service) => Promise<void>;
  readonly restart: (service: Service) => Promise<StartMethod>;
  readonly stateCall: (service: Service) => StateCall;
  readonly readState: (stdout: string, installed: boolean) => Extract<Reading, { kind: 'state' }>;
  readonly sessionNotes: (service: Service) => Promise<readonly Phrase[]>;
  readonly notLoadedCode?: number;
}

/** The service and the backend selected by this run. */
interface ManagedUnit {
  readonly backend: Backend;
  readonly service: Service;
}

/** Reads just the unit. The status action reads the session after choosing its final reading. */
async function readUnit({ backend, service }: ManagedUnit, installed: boolean): Promise<Reading> {
  const call = backend.stateCall(service);
  const answer = await readCall(service.manager, call);
  if (answer.kind === 'exited') {
    if (answer.code === succeeded) {
      return backend.readState(answer.stdout, installed);
    }
    if (answer.code === backend.notLoadedCode) {
      return { kind: 'state', running: false, state: installed ? 'not loaded' : 'not installed' };
    }
  }
  return { answer, call, kind: 'unreadable', running: false, state: 'unknown' };
}

/** Reads the manager's unsigned decimal values, which can be absent. */
function decimal(value: string | undefined): number | undefined {
  if (value === undefined || !/^\d+$/u.test(value)) {
    return undefined;
  }
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : undefined;
}

/** The managers report a zero pid when they have no process. */
function processId(value: string | undefined): number | undefined {
  const noPid = 0;
  const pid = decimal(value);
  return pid === noPid ? undefined : pid;
}

/** The exit code reported for a process that ended on a signal. */
function signalExitCode(signal: number | undefined): number | undefined {
  const signalOffset = 128;
  return signal === undefined ? undefined : signalOffset + signal;
}

export type { Backend, ManagedUnit, Reading, Service, StartMethod, StateCall };
export { decimal, processId, readUnit, signalExitCode };
