/*
 * The account a system service runs as: what the platform's user database holds for a name, and
 * whether that account can use a path, which a program run as the account answers.
 */
import { isAbsolute } from 'node:path';

import { FatalError, phrasedIssue } from '@loomcli/core';
import { createValidator } from '@loomcli/validators';

import { expectRead, succeeded } from './manager.js';
import type { Call, Manager } from './manager.js';
import { servicePhrase } from './phrases.js';
import type { PlacesByManager } from './places.js';
import type { ServiceAccount } from './types.js';

/** An account of the user database, with the ids its files belong to. */
interface Account extends ServiceAccount {
  readonly uid: number;
  readonly gid: number;
}

/** An entry as a user database holds it, each value absent when the database gives none. */
interface Entry {
  readonly name: string | undefined;
  readonly uid: string | undefined;
  readonly gid: string | undefined;
  readonly home: string | undefined;
}

/** One platform's user database, and how a program runs as one of its accounts. */
interface Accounts {
  readonly lookup: (name: string) => Call;
  /** The code the lookup exits with for a name the database does not hold. */
  readonly unknown: number;
  readonly entryOf: (stdout: string) => Entry;
  /** The call that asks, as the account, whether `test` accepts a path. */
  readonly ask: (account: string, flag: Access, path: string) => Call;
}

/**
 * What `test` asks of a path: to execute a file or open a folder, to read a file, or to write to a
 * file or create one in a folder.
 */
type Access = '-r' | '-w' | '-x';

const refused = 1;

/** An entry of `getent passwd`: `name:password:uid:gid:comment:home:shell`. */
function passwdEntry(stdout: string): Entry {
  const [line = ''] = stdout.split('\n');
  const [name, , uid, gid, , home] = line.split(':');
  return { gid, home, name, uid };
}

/**
 * The first value of each attribute `dscl . -read` prints: the word after `Name:`, or the whole of
 * the first indented line below it, where `dscl` puts a value that holds a space.
 */
function directoryEntry(stdout: string): Entry {
  const first = (attribute: string): string | undefined => {
    const found = new RegExp(`^${attribute}:(?:\\n (?<line>.*)| (?<word>\\S+))`, 'mu').exec(stdout);
    return found?.groups?.line ?? found?.groups?.word;
  };
  return {
    gid: first('PrimaryGroupID'),
    home: first('NFSHomeDirectory'),
    name: first('RecordName'),
    uid: first('UniqueID'),
  };
}

const noSuchKey = 2;
const noSuchRecord = 56;

const accounts: Readonly<Record<keyof PlacesByManager, Accounts>> = {
  launchd: {
    ask: (account, flag, path) => ({
      args: ['-n', '-u', account, '--', '/bin/test', flag, path],
      program: 'sudo',
    }),
    entryOf: directoryEntry,
    lookup: (name) => ({
      args: [
        '.',
        '-read',
        `/Users/${name}`,
        'RecordName',
        'UniqueID',
        'PrimaryGroupID',
        'NFSHomeDirectory',
      ],
      program: 'dscl',
    }),
    unknown: noSuchRecord,
  },
  systemd: {
    ask: (account, flag, path) => ({
      args: ['-u', account, '--', '/usr/bin/test', flag, path],
      program: 'runuser',
    }),
    entryOf: passwdEntry,
    lookup: (name) => ({ args: ['passwd', name], program: 'getent' }),
    unknown: noSuchKey,
  },
};

/** How many ids there are. A database that counts down from zero, as macOS does for nobody, wraps. */
const idCount = 4_294_967_296;
const firstId = 0;

function idOf(text: string | undefined): number | undefined {
  if (text === undefined || !/^-?\d+$/u.test(text)) {
    return undefined;
  }
  const id = Number(text);
  return id < firstId ? id + idCount : id;
}

/** The account an entry describes, or none when it lacks a name, an id, or an absolute home. */
function accountOf({ gid, home, name, uid }: Entry): Account | undefined {
  const user = idOf(uid);
  const group = idOf(gid);
  if (name === undefined || user === undefined || group === undefined || home === undefined) {
    return undefined;
  }
  return isAbsolute(home) ? { gid: group, home, name, uid: user } : undefined;
}

/** The account the user database holds under `name`, or the refusal of one that can run nothing. */
async function lookUpAccount(
  manager: Manager,
  platform: keyof PlacesByManager,
  { name, option }: { readonly name: string; readonly option: string | undefined },
): Promise<Account> {
  const { entryOf, lookup, unknown } = accounts[platform];
  const { code, stdout } = await expectRead(manager, lookup(name), [succeeded, unknown]);
  const account = code === succeeded ? accountOf(entryOf(stdout)) : undefined;
  if (account === undefined) {
    throw new FatalError(
      option === undefined
        ? servicePhrase('accountMissingFromHost', name)
        : servicePhrase('accountMissing', name, option),
    );
  }
  return account;
}

/**
 * Whether the account can use a path, as `test` answers when the account runs it. The account can
 * read the environment of its own processes, so this one receives none of root's but `PATH`.
 */
async function canUse(
  manager: Manager,
  platform: keyof PlacesByManager,
  {
    account,
    flag,
    path,
  }: { readonly account: string; readonly flag: Access; readonly path: string },
): Promise<boolean> {
  const call = accounts[platform].ask(account, flag, path);
  const { PATH } = manager.env;
  const { code } = await expectRead({ ...manager, env: { PATH } }, call, [succeeded, refused]);
  return code === succeeded;
}

/** A name the user database could hold, and that no lookup reads as an option or as a path. */
const accountForm = /^(?!-)[^\s/\p{Cc}]+$/u;

/** The `--account` value, or the issue that states its rule. */
const accountName = createValidator({
  inputSchema: { type: 'string' },
  parse: (raw: string) =>
    accountForm.test(raw)
      ? { value: raw }
      : { issues: [phrasedIssue(servicePhrase('accountNameIssue'))] },
});

export type { Account };
export { accountName, canUse, lookUpAccount };
