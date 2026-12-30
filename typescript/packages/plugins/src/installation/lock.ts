/*
 * The installation lock: two commands that change what one plugin installed for an application take
 * turns, so neither plans from a record the other is about to replace. Node and Bun offer no lock
 * of the operating system's, so the lock is a file created exclusively that names its holder, and
 * the next command removes the file of a holder that was killed.
 */
import { closeSync, mkdirSync, openSync, readFileSync, rmSync, writeSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { FatalError } from '@loomcli/core';
import type { Host, Phrase } from '@loomcli/core';

import { nodeCrypto } from '../built-ins.js';
import { errorCode } from './disk.js';
import { installationPhrase } from './phrases.js';

/** What a command needs to wait its turn: the host, the run's signal, and the lane it says so on. */
interface Waiting {
  readonly host: Host;
  readonly signal: AbortSignal;
  readonly info: (message: Phrase) => Promise<void>;
}

/** The record's directory, and the plugin whose files there one command at a time may change. */
interface Locked {
  readonly plugin: string;
  readonly record: string;
}

/** How long a command waits between two tries, before it says so, and before it gives up, in ms. */
const interval = 50;
const saysSo = 1000;
const limit = 10_000;

const tokenBytes = 8;

/** A lock's line: the holder's process, a positive number, and a token no other lock has. */
const lockLine = /^(?<pid>[1-9]\d*) (?<token>[\da-f]{16})\n$/u;

/** The line this command's lock holds. A host without a process number leaves it unnamed. */
function newLine({ pid }: Host): string {
  return `${pid ?? '-'} ${nodeCrypto().randomBytes(tokenBytes).toString('hex')}\n`;
}

/** The text of a lock file, or `undefined` for one that is gone or cannot be read. */
function readLock(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return undefined;
  }
}

/** Creates a file that must not exist yet and writes its text, leaving no file when that fails. */
function createWith(path: string, text: string): void {
  const descriptor = openSync(path, 'wx');
  try {
    writeSync(descriptor, text);
  } catch (error) {
    rmSync(path, { force: true });
    throw error;
  } finally {
    closeSync(descriptor);
  }
}

/** One try at the lock: it is this command's, another's, or cannot be made at all. */
type Try = 'taken' | 'held' | 'impossible';

function tryLock(path: string, line: string): Try {
  try {
    mkdirSync(dirname(path), { recursive: true });
  } catch {
    return 'impossible';
  }
  try {
    createWith(path, line);
    return 'taken';
  } catch (error) {
    const code = errorCode(error);
    // A folder removed since it was made is made again at the next try.
    return code === 'EEXIST' || code === 'ENOENT' ? 'held' : 'impossible';
  }
}

/** The token of a lock whose holder has ended, or `undefined` for any other lock. */
function endedHolder(line: string | undefined, { isRunning }: Host): string | undefined {
  const { pid, token } = lockLine.exec(line ?? '')?.groups ?? {};
  return pid !== undefined && isRunning?.(Number(pid)) === false ? token : undefined;
}

/**
 * Does `remove` as the one remover of a lock, which the file at `claim` admits. The file stays until
 * the removal is over. A removal that fails, or that another command is at, removed nothing.
 */
function claiming(claim: string, remove: () => boolean): boolean {
  try {
    createWith(claim, '');
  } catch {
    return false;
  }
  try {
    return remove();
  } catch {
    return false;
  } finally {
    rmSync(claim, { force: true });
  }
}

/**
 * Removes the lock of a command that was killed, and answers whether it did. A slower remover finds
 * another line in the lock, so it never removes the lock of a command that took it since.
 */
function removeKilled(path: string, host: Host): boolean {
  const held = readLock(path);
  const token = endedHolder(held, host);
  return (
    token !== undefined &&
    claiming(`${path}.${token}`, () => {
      const isSame = readLock(path) === held;
      if (isSame) {
        rmSync(path);
      }
      return isSame;
    })
  );
}

/** Removes this command's own lock. One it cannot remove is left as a killed command's is. */
function release(path: string, line: string): void {
  if (readLock(path) === line) {
    try {
      rmSync(path);
    } catch {
      // The next command finds the process ended and removes the file.
    }
  }
}

/** Waits one interval, says so once at its time, and fails once the command has waited its limit. */
async function waitOnce(
  { host, info, signal }: Waiting,
  path: string,
  waited: number,
): Promise<void> {
  if (waited === limit) {
    throw new FatalError(installationPhrase('changedByAnother', path));
  }
  if (waited === saysSo) {
    await info(installationPhrase('waitingForAnother'));
  }
  await host.wait?.(interval, { signal });
}

/**
 * Waits until the lock is this command's. A lock that cannot be made is not waited for: the folder
 * that refuses it refuses the plugin's file too, so the command can lose nothing there.
 */
async function takeLock(waiting: Waiting, path: string, line: string): Promise<void> {
  let waited = 0;
  while (tryLock(path, line) === 'held') {
    if (!removeKilled(path, waiting.host)) {
      await waitOnce(waiting, path, waited);
      waited += interval;
    }
  }
}

/**
 * Does a command's work on a plugin's installed files while no other command does any: from before
 * the work first reads a plugin's file until its last write. A command that waited too long fails
 * and changes nothing.
 *
 * @example
 * ```ts
 * await takingTurns(run, { plugin: 'manpage', record }, async () => {
 *   await writeSet(run, readRecord(run, 'install'));
 * });
 * ```
 */
async function takingTurns<Result>(
  waiting: Waiting,
  { plugin, record }: Locked,
  work: () => Result | Promise<Result>,
): Promise<Result> {
  const path = join(record, `${plugin}.lock`);
  const line = newLine(waiting.host);
  await takeLock(waiting, path, line);
  try {
    return await work();
  } finally {
    release(path, line);
  }
}

export { takingTurns };
