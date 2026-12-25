import { basename, isAbsolute, join } from 'node:path';

import { observe } from '../installation/disk.js';
import { decimal, processId, signalExitCode } from './backend.js';
import type {
  Backend,
  ManagerCall,
  Service,
  SessionReading,
  StartMethod,
  StateCall,
} from './backend.js';
import { expectChange, readCall, succeeded } from './manager.js';
import { servicePhrase } from './phrases.js';
import { namedInUnit, systemdUnit } from './unit.js';

/** `systemctl stop`'s code for a unit that is not loaded. */
const notLoaded = 5;

/** The unit name systemd knows the label's unit by. */
function unitName(label: string): string {
  return `${label}.service`;
}

/** The option that names the user's manager, which a system service's calls leave out. */
function managerWords({ scope }: Service): readonly string[] {
  return scope.kind === 'user' ? ['--user'] : [];
}

/** The service's manager as a sentence names it. */
function managerName(service: Service): string {
  return ['systemctl', ...managerWords(service)].join(' ');
}

/** One `systemctl` call to the service's manager, its failure pointing at the status of `name`. */
function systemctl(service: Service, name: string, ...args: string[]): ManagerCall {
  return {
    args: [...managerWords(service), ...args],
    program: 'systemctl',
    report: `${managerName(service)} status ${name}`,
  };
}

/** Reloads the manager's units, its failure pointing at the label's unit. */
async function reload(service: Service): Promise<void> {
  await expectChange(service.manager, systemctl(service, unitName(service.label), 'daemon-reload'));
}

/** Runs one `systemctl` call about the label's unit. */
async function unitCall(service: Service, verb: string): Promise<void> {
  const name = unitName(service.label);
  await expectChange(service.manager, systemctl(service, name, verb, name));
}

async function startUnit(service: Service, verb: 'start' | 'restart'): Promise<StartMethod> {
  await unitCall(service, verb);
  return 'start';
}

/** The folder of the user's units: `<config>/systemd/user`. */
function userUnits(home: string, env: Readonly<Record<string, string | undefined>>): string {
  const configured = env.XDG_CONFIG_HOME;
  const config =
    configured !== undefined && isAbsolute(configured) ? configured : join(home, '.config');
  return join(config, 'systemd', 'user');
}

/** The values one `systemctl show` output holds, by property name. */
function shownProperties(stdout: string): ReadonlyMap<string, string> {
  const properties = new Map<string, string>();
  for (const line of stdout.split('\n')) {
    const property = /^(?<key>[^=]+)=(?<value>.*)$/u.exec(line)?.groups;
    if (property?.key !== undefined && property.value !== undefined) {
      properties.set(property.key, property.value.trim());
    }
  }
  return properties;
}

/** Converts the main process's exit or signal to an exit code. Result can report success for a restart. */
function lastExitOf(properties: ReadonlyMap<string, string>): number | undefined {
  const status = decimal(properties.get('ExecMainStatus'));
  if (status === undefined) {
    return undefined;
  }
  switch (properties.get('ExecMainCode')) {
    case '1':
    case 'exited': {
      return status;
    }
    case '2':
    case '3':
    case 'killed':
    case 'dumped': {
      return signalExitCode(status);
    }
    default: {
      return undefined;
    }
  }
}

/** Reads the active state, a pending automatic restart, and the main process's facts. */
function readShown(stdout: string, installed: boolean): ReturnType<Backend['readState']> {
  const properties = shownProperties(stdout);
  const active = properties.get('ActiveState') ?? 'unknown';
  if (active === 'unknown' || (!installed && active === 'inactive')) {
    return {
      kind: 'state',
      running: false,
      state: active === 'inactive' ? 'not installed' : active,
    };
  }
  const pid = processId(properties.get('MainPID'));
  const restarts = decimal(properties.get('NRestarts'));
  const lastExitCode = lastExitOf(properties);
  const restarting =
    active === 'activating' && properties.get('SubState')?.startsWith('auto-restart');
  return {
    kind: 'state',
    running: active === 'active' && pid !== undefined,
    state: restarting ? 'restarting' : active,
    ...(pid === undefined ? {} : { pid }),
    ...(restarts === undefined ? {} : { restarts }),
    ...(lastExitCode === undefined ? {} : { lastExitCode }),
  };
}

/** The `State` values of a user logind counts as logged in. */
const loggedInStates = new Set(['active', 'online']);

/** `Linger` as a flag, or `undefined` for any other value. */
function lingeringOf(value: string | undefined): boolean | undefined {
  if (value === 'yes') {
    return true;
  }
  return value === 'no' ? false : undefined;
}

/**
 * The session `loginctl show-user` reports, and the note `Linger=no` adds. A read that fails in
 * any way gives no session and no note, and so does one with no `State` line, except for the note.
 */
async function readSession(service: Service): Promise<SessionReading> {
  const answer = await readCall(service.manager, {
    // Unlike systemctl, loginctl reads a comma as part of the name, prints nothing and exits 0.
    args: ['show-user', String(service.uid), '--property=State', '--property=Linger'],
    program: 'loginctl',
    report: '',
  });
  if (answer.kind !== 'exited' || answer.code !== succeeded) {
    return { notes: [] };
  }
  const properties = shownProperties(answer.stdout);
  const state = properties.get('State');
  const lingering = lingeringOf(properties.get('Linger'));
  const notes = lingering === false ? [servicePhrase('lingerNote', service.label)] : [];
  if (state === undefined) {
    return { notes };
  }
  return {
    notes,
    session: {
      loggedIn: loggedInStates.has(state),
      ...(lingering === undefined ? {} : { lingering }),
    },
  };
}

function stateCall(service: Service): StateCall {
  const name = unitName(service.label);
  return {
    ...systemctl(
      service,
      name,
      'show',
      name,
      '--property=ActiveState,SubState,MainPID,NRestarts,Result,ExecMainCode,ExecMainStatus',
    ),
    manager: managerName(service),
    target: name,
  };
}

/** The systemd backend: `systemctl` for the unit, and `loginctl` for a user's lingering. */
const systemd: Backend = {
  afterRemoval: reload,
  install: async (service, written) => {
    if (written) {
      await reload(service);
    }
    await unitCall(service, 'enable');
    return { kind: 'now', method: await startUnit(service, 'restart') };
  },
  name: 'systemd',
  namedIn: namedInUnit,
  readSession,
  readState: readShown,
  render: systemdUnit,
  restart: (service) => startUnit(service, 'restart'),
  retire: async (service, path) => {
    const name = basename(path);
    await expectChange(service.manager, systemctl(service, name, 'stop', name), [
      succeeded,
      notLoaded,
    ]);
    if (observe(path).kind !== 'absent') {
      await expectChange(service.manager, systemctl(service, name, 'disable', name));
    }
  },
  start: (service) => startUnit(service, 'start'),
  stateCall,
  stop: (service) => unitCall(service, 'stop'),
  unitFile: unitName,
  userUnits,
};

export { readShown, systemd };
