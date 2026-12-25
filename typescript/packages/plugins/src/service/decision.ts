/*
 * What a system install runs, where, and with which output: Loom's choices, the facts the author's
 * `system` function reads, the paths it returns in place of Loom's, and the checks of the result,
 * which come before the install changes anything.
 */
import { basename, isAbsolute, join } from 'node:path';

import { FatalError } from '@loomcli/core';
import type { Host, Phrase } from '@loomcli/core';

import { requiredProgram } from '../native-text.js';
import { canUse } from './account.js';
import type { Account } from './account.js';
import { commandOf } from './command-phrases.js';
import type { Subject } from './command-phrases.js';
import type { Manager } from './manager.js';
import { checkOutput } from './output-file.js';
import { firstChangeable } from './path-walk.js';
import { servicePhrase } from './phrases.js';
import { root } from './places.js';
import type { PlacesByManager, SystemPlaces } from './places.js';
import type { ServiceSettings, SystemChoices } from './types.js';

/** What the decision reads: the run, the account it looked up, and the platform's places. */
interface Deciding {
  readonly subject: Subject;
  readonly host: Host;
  readonly manager: Manager;
  readonly platform: keyof PlacesByManager;
  readonly places: SystemPlaces;
  readonly account: Account;
  readonly settings: ServiceSettings;
  readonly options: Readonly<Record<string, unknown>>;
}

/** What the unit runs, from where, and where its output goes. */
interface Decision {
  readonly program: readonly string[];
  readonly workingDirectory: string;
  readonly output: string | undefined;
  /** The note about a root service whose program another account can change. */
  readonly notes: readonly Phrase[];
}

/** The folder a service runs from when its account cannot open its home. */
const anywhere = '/';

/** An absolute output as written, and a relative one's file name in the application's log folder. */
function chosenOutput({ places, settings: { output }, subject }: Deciding): string | undefined {
  return output === undefined || isAbsolute(output)
    ? output
    : join(places.logs, subject.name, basename(output));
}

/** The files of a program: its first word, and each later word that is an absolute path. */
function filesOf([first, ...rest]: readonly string[]): readonly string[] {
  return first === undefined ? [] : [first, ...rest.filter((word) => isAbsolute(word))];
}

/** The first path an account other than root can change on the way to a file of the program. */
function changeableIn(program: readonly string[], places: SystemPlaces): string | undefined {
  for (const file of filesOf(program)) {
    const changeable = firstChangeable(file, places);
    if (changeable !== undefined) {
      return changeable;
    }
  }
  return undefined;
}

function isOpen({ account, manager, platform }: Deciding, folder: string): Promise<boolean> {
  return canUse(manager, platform, { account: account.name, flag: '-x', path: folder });
}

/** The paths the author's function returns in place of Loom's, or none. */
async function authorChoices(
  deciding: Deciding,
  chosen: { readonly output: string | undefined; readonly workingDirectory: string },
): Promise<SystemChoices> {
  const { account, host, options, places, settings } = deciding;
  if (typeof settings.system !== 'function') {
    return {};
  }
  const [path = ''] = host.program;
  const changeable = changeableIn(host.program, places);
  const choices = await settings.system({
    account: { home: account.home, name: account.name },
    host,
    options,
    program: { path, ...(changeable === undefined ? {} : { changeable }) },
    workingDirectory: chosen.workingDirectory,
    ...(chosen.output === undefined ? {} : { output: chosen.output }),
  });
  return typeof choices === 'object' ? choices : {};
}

/** Fails naming the first file of the program the account cannot run or read. */
async function requireRunnable(deciding: Deciding, program: readonly string[]): Promise<void> {
  const { account, manager, platform, subject } = deciding;
  const [first] = program;
  for (const path of filesOf(program)) {
    const flag = path === first ? '-x' : '-r';
    if (!(await canUse(manager, platform, { account: account.name, flag, path }))) {
      throw new FatalError(servicePhrase('accountCannotRun', subject.name, account.name, path));
    }
  }
}

/** Fails when the account cannot open the working directory the author chose. */
async function requireOpen(deciding: Deciding, folder: string): Promise<void> {
  const { account, settings } = deciding;
  if (!(await isOpen(deciding, folder))) {
    throw new FatalError(servicePhrase('accountCannotOpen', account.name, settings.label, folder));
  }
}

/** The note about a root service whose program another account can change, or none. */
function rootNotes(deciding: Deciding, label: string, program: readonly string[]) {
  const { account, places, subject } = deciding;
  const changeable = account.uid === root ? changeableIn(program, places) : undefined;
  return changeable === undefined
    ? []
    : [
        servicePhrase('rootProgramNote', {
          command: commandOf(subject, 'install'),
          label,
          name: subject.name,
          path: changeable,
        }),
      ];
}

/** Checks what the unit will run and where, the author's paths as Loom's own, changing nothing. */
async function check(
  deciding: Deciding,
  { output, program }: Pick<Decision, 'output' | 'program'>,
  returnedDirectory: string | undefined,
): Promise<void> {
  const { account, places, subject } = deciding;
  await requireRunnable(deciding, program);
  if (returnedDirectory !== undefined) {
    await requireOpen(deciding, returnedDirectory);
  }
  if (output !== undefined) {
    checkOutput(subject, output, { account, places });
  }
}

/**
 * Decides one system install. Loom's working directory is the home the account can open, so that
 * one check runs before the author's function, which receives the answer; every other check runs
 * after it: the program, a returned working directory, and the output.
 */
async function decide(deciding: Deciding): Promise<Decision> {
  const { account, host, settings, subject } = deciding;
  const home = (await isOpen(deciding, account.home)) ? account.home : anywhere;
  const chosen = { output: chosenOutput(deciding), workingDirectory: home };
  const choices = await authorChoices(deciding, chosen);
  const { output = chosen.output, workingDirectory = chosen.workingDirectory } = choices;
  const program =
    choices.program === undefined ? requiredProgram(subject.name, host) : [choices.program];
  await check(deciding, { output, program }, choices.workingDirectory);
  return { notes: rootNotes(deciding, settings.label, program), output, program, workingDirectory };
}

export type { Decision };
export { decide };
