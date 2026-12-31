import type { Phrase } from '@loomcli/core';

import { readCall, succeeded } from './manager.js';
import type { Call, Manager, Read } from './manager.js';
import type { ServiceSession, ServiceStatus } from './types.js';
import type { UnitNames, UnitValues } from './unit.js';

/**
 * Whose service a child acts on: the user's own, or the system's, with the account it runs as when
 * the run knows it.
 */
type Scope =
  | { readonly kind: 'user' }
  | { readonly account?: string | undefined; readonly kind: 'system' };

/** The `--system` and `--account` of the `service` children, as a command line types them. */
interface SystemSpellings {
  readonly system: string | undefined;
  readonly account: string | undefined;
}

/** One run's service: who runs it, its label, where its unit lives, and how its calls run. */
interface Service {
  /** The application's name. */
  readonly name: string;
  readonly label: string;
  readonly scope: Scope;
  /** The options a system service's Command takes, as a command line types them. */
  readonly spelled: SystemSpellings;
  /** The user id the service belongs to: the process's, or the home's owner for root on macOS. */
  readonly uid: number;
  /** The unit file's path. */
  readonly unit: string;
  readonly manager: Manager;
}

/** What a manager reports about the unit, before status reads the session. */
type State = Pick<ServiceStatus, 'state' | 'running' | 'pid' | 'restarts' | 'lastExitCode'>;
type Reading = State &
  (
    | { readonly kind: 'state'; readonly firstLaunchPending?: true }
    | { readonly kind: 'unreadable'; readonly call: StateCall; readonly answer: Read }
  );

/** A call of a service manager, whose own report a failure points at. */
interface ManagerCall extends Call {
  readonly report: string;
}

/** A bounded state read, with the manager and target as its failure names them. */
interface StateCall extends ManagerCall {
  readonly manager: string;
  readonly target: string;
}

/** Whether the start call accepted by the manager was a launchd bootstrap. */
type StartMethod = 'bootstrap' | 'start';

/** What a session read found: the session when it answered, and the note it adds. */
interface SessionReading {
  readonly session?: ServiceSession;
  readonly notes: readonly Phrase[];
}

/**
 * How install started the unit: now, by a call the start window confirms, with the session
 * when the manager read it first, or left for the next login with the session that showed none.
 */
type InstallStart =
  | { readonly kind: 'now'; readonly method: StartMethod; readonly session?: SessionReading }
  | { readonly kind: 'at-login'; readonly session: SessionReading };

/** What one platform's manager does for each child. The plugin exports no such seam. */
interface Backend {
  readonly name: 'systemd' | 'launchd';
  /** The name of the label's unit file. */
  readonly unitFile: (label: string) => string;
  /** The folder of a user's units under the home directory and the environment. */
  readonly userUnits: (home: string, env: Manager['env']) => string;
  readonly render: (values: UnitValues) => string;
  /** The account and the output a rendered unit names, each absent when it names none. */
  readonly namedIn: (unit: string) => UnitNames;
  /**
   * Loads and starts the unit once its file is in place, `written` when the file changed, or
   * leaves it for the next login when the manager has no session to load it in.
   */
  readonly install: (service: Service, written: boolean) => Promise<InstallStart>;
  /** Stops a recorded unit, and disables it where the manager does, before its file is removed. */
  readonly retire: (service: Service, path: string) => Promise<void>;
  /** What the manager needs once recorded files are removed. */
  readonly afterRemoval: (service: Service) => Promise<void>;
  readonly start: (service: Service) => Promise<StartMethod>;
  readonly stop: (service: Service) => Promise<void>;
  readonly restart: (service: Service) => Promise<StartMethod>;
  readonly stateCall: (service: Service) => StateCall;
  readonly readState: (stdout: string, installed: boolean) => Extract<Reading, { kind: 'state' }>;
  /** The user's session and its note, from a bounded read that fails nothing. */
  readonly readSession: (service: Service) => Promise<SessionReading>;
  /** The codes a state read answers for a unit the manager has not loaded. */
  readonly notLoadedCodes?: readonly number[];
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
    if (backend.notLoadedCodes?.includes(answer.code) === true) {
      return { kind: 'state', running: false, state: installed ? 'not loaded' : 'not installed' };
    }
  }
  return { answer, call, kind: 'unreadable', running: false, state: 'unknown' };
}

/** The user's session. A system service needs none, so nothing is read for one. */
async function readUserSession({ backend, service }: ManagedUnit): Promise<SessionReading> {
  return service.scope.kind === 'user' ? await backend.readSession(service) : { notes: [] };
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

export type {
  InstallStart,
  Backend,
  ManagedUnit,
  ManagerCall,
  Reading,
  Scope,
  Service,
  SystemSpellings,
  SessionReading,
  StartMethod,
  StateCall,
};
export { decimal, processId, readUnit, readUserSession, signalExitCode };
