/*
 * What one install will run and write: the user's plan from the settings and the home, and the
 * system's from the account and the author's decision.
 */
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { FatalError } from '@loomcli/core';
import type { Phrase } from '@loomcli/core';

import { requiredProgram } from '../native-text.js';
import { lookUpAccount } from './account.js';
import type { Account } from './account.js';
import { commandOf } from './command-phrases.js';
import { decide } from './decision.js';
import { createOutput } from './output-file.js';
import { creatingOutputFolder } from './output-folder.js';
import { servicePhrase } from './phrases.js';
import { root } from './places.js';
import type { SystemPlaces } from './places.js';
import { homeOwner } from './prepare.js';
import type { Prepared } from './prepare.js';
import type { SystemLog } from './system-logs.js';
import type { ServiceSettings } from './types.js';

/** What an install writes into the unit, and what its result repeats. */
interface InstallPlan {
  /** The service the install acts on, a system one with the account as the database names it. */
  readonly prepared: Prepared;
  readonly program: readonly string[];
  readonly workingDirectory: string;
  readonly output: string | undefined;
  readonly account: Account | undefined;
  readonly notes: readonly Phrase[];
}

/** A plan with what its unit sets, and the log files a system service writes with it. */
interface UnitPlan extends InstallPlan {
  readonly environment: Readonly<Record<string, string>>;
  readonly logs: readonly SystemLog[] | undefined;
}

/** The configured output's path, a relative one under the user's home. */
function userOutput(home: string, output: string | undefined): string | undefined {
  return output === undefined ? undefined : resolve(home, output);
}

/**
 * Refuses root's install of a user service in another user's home, as under `sudo` on macOS, unless
 * the author allows it.
 */
function requireOwnHome({ run }: Prepared, home: string, settings: ServiceSettings): void {
  if (settings.allowRootInstall === true || run.host.uid !== root || homeOwner(home) === root) {
    return;
  }
  if (
    run.system === undefined ||
    run.spelled.system === undefined ||
    run.spelled.account === undefined
  ) {
    throw new FatalError(servicePhrase('rootInAnotherHome', run.name, home));
  }
  const command = commandOf(
    { name: run.name, scope: { kind: 'system' }, spelled: run.spelled },
    'install',
  );
  throw new FatalError(servicePhrase('rootInAnotherHomeOrSystem', run.name, home, command));
}

function planUser(prepared: Prepared, home: string, settings: ServiceSettings): InstallPlan {
  requireOwnHome(prepared, home, settings);
  return {
    account: undefined,
    notes: [],
    output: userOutput(home, settings.output),
    prepared,
    program: requiredProgram(prepared.run.name, prepared.run.host),
    workingDirectory: home,
  };
}

async function planSystem(
  prepared: Prepared,
  places: SystemPlaces,
  settings: ServiceSettings,
): Promise<InstallPlan> {
  const { backend, run, service } = prepared;
  const named = service.scope.kind === 'system' ? (service.scope.account ?? '') : '';
  const account = await lookUpAccount(service.manager, backend.name, {
    name: named,
    option: run.spelled.account,
  });
  const scope = { account: account.name, kind: 'system' } as const;
  const decision = await decide({
    account,
    host: run.host,
    manager: service.manager,
    options: run.options,
    places,
    platform: backend.name,
    settings,
    subject: { name: run.name, scope, spelled: run.spelled },
  });
  return { ...decision, account, prepared: { ...prepared, service: { ...service, scope } } };
}

/** Plans the install and makes every check of it that comes before the unit's own. */
async function planInstall(prepared: Prepared, settings: ServiceSettings): Promise<InstallPlan> {
  const { place } = prepared;
  return place.kind === 'user'
    ? planUser(prepared, place.home, settings)
    : await planSystem(prepared, place.places, settings);
}

/**
 * Makes what the output needs before the unit is written: its folder for a user service, whose
 * manager creates the file, and the file itself for a system service.
 */
function makeOutput({ account, output, prepared: { run, service } }: InstallPlan): void {
  if (output === undefined) {
    return;
  }
  if (account !== undefined) {
    createOutput(service, output, { account, log: run.log });
    return;
  }
  const folder = dirname(output);
  creatingOutputFolder(service, folder, () => {
    mkdirSync(folder, { recursive: true });
  });
}

export type { InstallPlan, UnitPlan };
export { makeOutput, planInstall, userOutput };
