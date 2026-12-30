/*
 * What every child does first: the checks that come before it reads or writes anything else, and
 * the service, the manager, and the record they lead to, the user's own or the system's.
 */
import { statSync } from 'node:fs';
import { join } from 'node:path';

import { applicationDirectory, FatalError } from '@loomcli/core';
import type { Host, Log, OnShutdown, Phrase } from '@loomcli/core';

import { homeOf } from '../application-folders.js';
import { exists, observe } from '../installation/disk.js';
import type { RecordPlace } from '../installation/files.js';
import type { LoggingFilesFacts } from '../logging/extension.js';
import type { Backend, Scope, Service, SystemSpellings } from './backend.js';
import { launchd } from './launchd.js';
import type { ServiceChild } from './messages.js';
import { folderMode } from './output-file.js';
import { servicePhrase } from './phrases.js';
import { root } from './places.js';
import type { PlacesByManager, SystemPlaces } from './places.js';
import { systemd } from './systemd.js';

/** What a child reads from its action: the application, the run, and the lanes it writes. */
interface ChildRun {
  readonly child: ServiceChild;
  readonly name: string;
  readonly description: string | undefined;
  readonly label: string;
  /** The logging plugin's file fact, when it is installed. */
  readonly logFiles: LoggingFilesFacts | undefined;
  readonly scope: Scope;
  /** The options a system service's Command takes, as a command line types them. */
  readonly spelled: SystemSpellings;
  /** `--account` as a sentence of this run names it. */
  readonly accountOption: string;
  /** Where a system service lives, when the author allows one. */
  readonly system: PlacesByManager | undefined;
  readonly host: Host;
  /** Every option the action received, which the author's callbacks read. */
  readonly options: Readonly<Record<string, unknown>>;
  readonly signal: AbortSignal;
  /** The action's log, which records each file the child writes or removes. */
  readonly log: Log;
  readonly onShutdown: OnShutdown;
  readonly info: (message: string | Phrase) => Promise<void>;
  readonly success: (message: string | Phrase) => Promise<void>;
}

/** Where the service lives: under the user's home, or in the system's folders. */
type Place =
  | { readonly home: string; readonly kind: 'user' }
  | { readonly kind: 'system'; readonly places: SystemPlaces };

/** What the checks found: the run's service, its backend, its place, and its record directory. */
interface Prepared {
  readonly run: ChildRun;
  readonly service: Service;
  readonly backend: Backend;
  readonly place: Place;
  readonly record: RecordPlace;
}

/** The record file's mode for a system service, whatever the umask. */
const recordMode = 0o600;

/** The folders a system service's programs are looked for in, before the run's own `PATH`. */
const systemPath = '/usr/bin:/bin:/usr/sbin:/sbin';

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
function userEnv(host: Host, uid: number): Host['env'] {
  if (host.platform !== 'linux' || host.env.XDG_RUNTIME_DIR !== undefined) {
    return host.env;
  }
  return { ...host.env, XDG_RUNTIME_DIR: `/run/user/${uid}` };
}

/** The host's environment with the system's program folders first, so root runs the system's copy. */
function systemEnv({ env }: Host): Host['env'] {
  const { PATH: own = '' } = env;
  return { ...env, PATH: own === '' ? systemPath : `${systemPath}:${own}` };
}

/** The user's record directory, which an absolute home always resolves. */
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

/** The service with its manager, which runs each call in `env`. */
function serviceOf(
  run: ChildRun,
  { env, uid, unit }: { readonly env: Host['env']; readonly uid: number; readonly unit: string },
): Service {
  const { host, label, log, name, onShutdown, scope, signal, spelled } = run;
  const manager = { env, log, name, onShutdown, signal, spawn: host.spawn, wait: host.wait };
  return { label, manager, name, scope, spelled, uid, unit };
}

/** The user ID that owns the folder `home` leads to through any link, or root when none can be read. */
function homeOwner(home: string): number {
  try {
    return statSync(home).uid;
  } catch {
    return root;
  }
}

/**
 * Whose agent a child acts on: the run's own user, or, for root on macOS, the owner of the home,
 * which `sudo` keeps there. launchd loads that home's agents in its owner's domain, not in root's.
 */
function serviceUser(run: ChildRun, home: string): number {
  const uid = userId(run.name, run.host);
  return uid === root && run.host.platform === 'darwin' ? homeOwner(home) : uid;
}

function prepareUser(run: ChildRun, backend: Backend): Prepared {
  const { host, label } = run;
  const home = unitHome(run);
  const uid = serviceUser(run, home);
  const unit = join(backend.userUnits(home, host.env), backend.unitFile(label));
  return {
    backend,
    place: { home, kind: 'user' },
    record: { record: recordDirectory(run) },
    run,
    service: serviceOf(run, { env: userEnv(host, uid), uid, unit }),
  };
}

/** Every child that changes the system service runs as root. */
function prepareSystem(run: ChildRun, backend: Backend, places: SystemPlaces): Prepared {
  const { child, host, label, name } = run;
  const uid = userId(name, host);
  if (child !== 'status' && uid !== root) {
    throw new FatalError(servicePhrase('systemNeedsRoot', name, child));
  }
  return {
    backend,
    place: { kind: 'system', places },
    record: {
      record: join(places.records, name, 'installation'),
      recordModes: { file: recordMode, folder: folderMode },
    },
    run,
    service: serviceOf(run, {
      env: systemEnv(host),
      uid,
      unit: join(places.units, backend.unitFile(label)),
    }),
  };
}

/**
 * The checks every child makes, in order, before it reads or writes anything else: the platform,
 * which selects the backend, and then an absolute home, or root for a system service.
 */
function prepare(run: ChildRun): Prepared {
  const backend = backendOf(run);
  return run.scope.kind === 'system' && run.system !== undefined
    ? prepareSystem(run, backend, run.system[backend.name])
    : prepareUser(run, backend);
}

/** Whether anything is at the unit's path: a file, a link, a directory, or any other kind. */
function isInstalled({ place, service: { unit } }: Prepared): boolean {
  // Any account reads a system service's status, even of a unit an operator closed to it.
  return place.kind === 'system' ? exists(unit) : observe(unit).kind !== 'absent';
}

/** Whether the system service is the one installed, for a child that acts on the user's. */
function isSystemInstead(prepared: Prepared): boolean {
  const {
    backend,
    place,
    run: { label, system },
  } = prepared;
  return (
    place.kind === 'user' &&
    system !== undefined &&
    !isInstalled(prepared) &&
    exists(join(system[backend.name].units, backend.unitFile(label)))
  );
}

export type { ChildRun, Place, Prepared };
export { homeOwner, isInstalled, isSystemInstead, prepare };
