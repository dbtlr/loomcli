/*
 * Acceptance plan for the installation lock (docs/core/installation-record.md, "Taking turns").
 *
 * One application installs the four plugins that take turns, and every run is in process on a mock
 * whose home is a temporary folder, so the installed files, the record, and the lock are real files.
 *
 * - Overlaps. A second command starts while the first is between its reads and its writes. Both
 *   succeed, and nothing either one recorded is lost: two hook installs, two skill installs, an
 *   update and an uninstall beside an install, and a shared skill removed for each agent.
 * - Waiting. Every command that changes installed files waits for a lock a running process holds,
 *   says so after a second, and fails after ten with nothing changed. A cancelled wait changes
 *   nothing either, and a status never waits.
 * - A killed holder. The next command takes its lock at once and leaves no trace of it.
 * - The lock file. It holds the documented line, is gone after a command that succeeded or failed,
 *   and is never held while a skill loads. A record folder removed during a wait is made again,
 *   and one that cannot be written stops no command that has nothing to write.
 */
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { callbackify } from 'node:util';

import { processHandle } from '@loomcli/core';
import { mockProcess } from '@loomcli/testing';
import type { MockProcess } from '@loomcli/testing';
import { afterEach, describe, expect, it } from 'vite-plus/test';

import { start as startProcess } from '../../../scripts/test-process.js';
import { turnsApplication } from './fixtures/turns-app.js';

const fixture = new URL('fixtures/turns-run.mjs', import.meta.url);

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    chmodSync(join(root, 'record'), 0o755);
    rmSync(root, { force: true, recursive: true });
  }
});

/** A home where Claude Code is found and Codex is not, and the folder that holds the record. */
function machine() {
  const root = mkdtempSync(join(tmpdir(), 'loom-turns-'));
  roots.push(root);
  const home = join(root, 'home');
  const record = join(root, 'record', 'notes', 'installation');
  mkdirSync(join(home, '.claude'), { recursive: true });
  mkdirSync(join(root, 'record'));
  return {
    claude: join(home, '.claude', 'settings.json'),
    home,
    lock: (plugin: string) => join(record, `${plugin}.lock`),
    record,
    root,
    skill: (target: 'agents' | 'claude', name: string) =>
      join(home, `.${target}`, 'skills', name, 'SKILL.md'),
  };
}

type Machine = ReturnType<typeof machine>;

/** The number of another process, and the token its lock holds. */
const other = 777;
const token = '00112233aabbccdd';

interface Scenario {
  readonly isRunning?: (pid: number) => boolean;
  readonly pid?: number;
  readonly waits?: 'instant' | 'real';
  /** What happens once the run writes its first line to stderr, which waits for it. */
  readonly afterFirstLine?: () => Promise<unknown>;
  /** What happens while a skill loads. */
  readonly whileLoading?: () => void;
}

/** A stderr that lets something else happen between the first line it receives and the next. */
function interrupted(recording: Writable, act: () => Promise<unknown>): Writable {
  let pending: (() => Promise<unknown>) | undefined = act;
  return new Writable({
    write(chunk: Uint8Array, encoding, done) {
      const next = pending;
      pending = undefined;
      recording.write(chunk, encoding);
      if (next === undefined) {
        done();
      } else {
        callbackify(next)((error) => {
          done(error);
        });
      }
    },
  });
}

/** Starts `notes <words>`, and answers its mock with the promise of its end. */
function start(on: Machine, words: string, scenario: Scenario = {}) {
  const { afterFirstLine, whileLoading: onLoad, ...facts } = scenario;
  const mock = mockProcess({
    argv: words.split(' '),
    env: { HOME: on.home, SHELL: '/bin/bash', XDG_STATE_HOME: join(on.root, 'record') },
    program: ['/home/me/.local/bin/notes'],
    release: { build: 'distributed' },
    ...facts,
  });
  const handle =
    afterFirstLine === undefined
      ? mock
      : { ...mock, stderr: interrupted(mock.stderr, afterFirstLine) };
  const application = turnsApplication(onLoad === undefined ? {} : { onLoad });
  return { done: application.run({ process: handle }), mock };
}

/** Runs `notes <words>` to its end. */
async function run(on: Machine, words: string, scenario: Scenario = {}) {
  const { done, mock } = start(on, words, scenario);
  const code = await done;
  return { code, said: mock.stderr.text, waited: mock.waited };
}

/** Resolves on the event loop's next turn. */
async function turn(): Promise<false> {
  return await new Promise((resolve) => {
    setImmediate(() => {
      resolve(false);
    });
  });
}

/** Resolves once a run ended or waits its turn. */
async function settled({ done, mock }: { done: Promise<unknown>; mock: MockProcess }) {
  const ended = done.then(() => true);
  while (mock.waited.length === 0 && !(await Promise.race([ended, turn()]))) {
    // Each turn asks again.
  }
}

/**
 * Starts `notes <words>` in a process of its own that stops between its read of the record and its
 * writes, and answers once it has stopped there.
 */
async function stopped(on: Machine, words: string) {
  const marker = join(on.root, 'pause');
  const { child, exit } = startProcess(fixture, words.split(' '), {
    env: { HOME: on.home, TURNS_PAUSE: marker, XDG_STATE_HOME: join(on.root, 'record') },
  });
  while (!existsSync(`${marker}.paused`)) {
    if (child.exitCode !== null) {
      const { stderr } = await exit;
      throw new Error(`notes ${words} ended before it wrote: ${stderr}`);
    }
    await delay(5);
  }
  return {
    child,
    exit,
    goOn: () => {
      writeFileSync(`${marker}.go`, '');
    },
  };
}

/**
 * Runs `second` while `first` is stopped between its read of the record and its writes. The first
 * goes on once the second ended or waits its turn. Answers both exit codes.
 */
async function overlap(on: Machine, first: string, second: string) {
  const { exit, goOn } = await stopped(on, first);
  const beside = start(on, second, { isRunning: () => true, waits: 'real' });
  await settled(beside);
  goOn();
  const { status } = await exit;
  return [status, await beside.done];
}

/** The skills a target's record lists. */
function recorded(on: Machine, target: 'agents' | 'claude'): string[] {
  const path = join(on.record, `skills.${target}.json`);
  if (!existsSync(path)) {
    return [];
  }
  const { folders = [] }: { folders?: { path: string }[] } = JSON.parse(readFileSync(path, 'utf8'));
  return folders.map(({ path: folder }) => folder.split('/').at(-1) ?? '').toSorted();
}

/** Every file under a folder with its content. */
function files(root: string): Record<string, string> {
  return Object.fromEntries(
    readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map(({ name, parentPath }) => join(parentPath, name))
      .map((path) => [path, readFileSync(path, 'utf8')]),
  );
}

/** Leaves the lock another process took. */
function hold(on: Machine, plugin: string, line = `${other} ${token}\n`): void {
  mkdirSync(on.record, { recursive: true });
  writeFileSync(on.lock(plugin), line);
}

const running = { isRunning: (pid: number) => pid === other };

const waitingLine = 'ℹ Waiting for another command to finish changing the same files.';
const blocked = (lock: string) =>
  `Cannot change the installed files because another command is still changing them. Wait for that command to finish, then run the command again. If no other command is running, delete ${lock} first.`;

/** Every command that changes installed files, with the plugin whose lock it takes. */
const changing: [plugin: string, words: string][] = [
  ['agent-hooks', 'hooks install'],
  ['agent-hooks', 'hooks uninstall'],
  ['completion', 'completion install'],
  ['completion', 'completion update'],
  ['completion', 'completion uninstall'],
  ['manpage', 'manpage install'],
  ['manpage', 'manpage update'],
  ['manpage', 'manpage uninstall'],
  ['skills', 'skills install alpha'],
  ['skills', 'skills update'],
  ['skills', 'skills uninstall'],
];

describe('two commands that overlap', () => {
  it('two hook installs leave the hook in the file and in the record', async () => {
    const on = machine();
    // The first line, that Codex was skipped, falls between an install's plan and its write.
    const besides: ReturnType<typeof start>[] = [];
    const { code } = await run(on, 'hooks install', {
      afterFirstLine: async () => {
        const beside = start(on, 'hooks install', { waits: 'real' });
        besides.push(beside);
        await settled(beside);
      },
    });
    expect(code).toBe(0);
    await expect(Promise.all(besides.map(async ({ done }) => await done))).resolves.toEqual([0]);
    expect(JSON.parse(readFileSync(on.claude, 'utf8')).hooks.SessionStart).toHaveLength(1);
    const record = readFileSync(join(on.record, 'agent-hooks.claude.json'), 'utf8');
    expect(JSON.parse(record)).toMatchObject({ entries: [{}], state: 'committed' });
  });

  it('two installs of different skills record both', async () => {
    const on = machine();
    const codes = await overlap(on, 'skills install alpha', 'skills install beta');
    expect(codes).toEqual([0, 0]);
    for (const target of ['claude', 'agents'] as const) {
      expect(recorded(on, target)).toEqual(['alpha', 'beta']);
    }
  });

  it('an update beside an install keeps what the install recorded', async () => {
    const on = machine();
    await run(on, 'skills install alpha');
    writeFileSync(on.skill('claude', 'alpha'), '# an earlier alpha\n');
    const codes = await overlap(on, 'skills update', 'skills install beta');
    expect(codes).toEqual([0, 0]);
    expect(recorded(on, 'claude')).toEqual(['alpha', 'beta']);
  });

  it('an uninstall beside an install keeps what the install recorded', async () => {
    const on = machine();
    await run(on, 'skills install alpha gamma');
    const codes = await overlap(on, 'skills uninstall gamma', 'skills install beta');
    expect(codes).toEqual([0, 0]);
    for (const target of ['claude', 'agents'] as const) {
      expect(recorded(on, target)).toEqual(['alpha', 'beta']);
    }
  });

  it('a shared skill removed for each agent at once is removed', async () => {
    const on = machine();
    mkdirSync(join(on.home, '.agents', 'skills'), { recursive: true });
    symlinkSync(join(on.home, '.agents', 'skills'), join(on.home, '.claude', 'skills'));
    await run(on, 'skills install alpha beta --agent claude');
    await run(on, 'skills install alpha beta --agent agents --force');
    expect([recorded(on, 'claude'), recorded(on, 'agents')]).toEqual([
      ['alpha', 'beta'],
      ['alpha', 'beta'],
    ]);
    const codes = await overlap(
      on,
      'skills uninstall alpha --agent claude',
      'skills uninstall alpha --agent agents',
    );
    expect(codes).toEqual([0, 0]);
    expect([recorded(on, 'claude'), recorded(on, 'agents')]).toEqual([['beta'], ['beta']]);
    expect(existsSync(on.skill('agents', 'alpha'))).toBe(false);
    expect(existsSync(on.skill('agents', 'beta'))).toBe(true);
  });
});

describe('waiting for a lock a running process holds', () => {
  it.each(changing)('%s: %s says so, then fails with nothing changed', async (plugin, words) => {
    const on = machine();
    hold(on, plugin);
    const before = files(on.root);
    const { code, said, waited } = await run(on, words, running);
    expect(code).toBe(1);
    expect(said.split('\n').filter((line) => line !== '')).toEqual([
      waitingLine,
      blocked(on.lock(plugin)),
    ]);
    expect(waited).toEqual(Array.from({ length: 200 }, () => 50));
    expect(files(on.root)).toEqual(before);
  });

  it('a command that gets the lock within a second says nothing of it', async () => {
    const on = machine();
    hold(on, 'skills');
    let asked = 0;
    const { code, said } = await run(on, 'skills install alpha', {
      isRunning: () => {
        asked += 1;
        if (asked === 19) {
          rmSync(on.lock('skills'));
        }
        return true;
      },
    });
    expect(code).toBe(0);
    expect(said).not.toContain(waitingLine);
    expect(recorded(on, 'claude')).toEqual(['alpha']);
  });

  it('Ctrl-C ends the wait with nothing changed', async () => {
    const on = machine();
    hold(on, 'skills');
    const before = files(on.root);
    const { done, mock } = start(on, 'skills install alpha', { ...running, waits: 'real' });
    await settled({ done, mock });
    mock.signals.raise('SIGINT');
    await expect(done).resolves.toBe(130);
    expect(files(on.root)).toEqual(before);
  });

  it.each(['hooks status', 'skills status'])('%s never waits', async (words) => {
    const on = machine();
    hold(on, 'skills');
    hold(on, 'agent-hooks');
    const { code, waited } = await run(on, words, running);
    expect([code, waited]).toEqual([0, []]);
  });

  it('one plugin does not wait for another', async () => {
    const on = machine();
    hold(on, 'skills');
    const { code, waited } = await run(on, 'manpage install', running);
    expect([code, waited]).toEqual([0, []]);
  });

  it.each([
    ['is empty', ''],
    ['names no process', `- ${token}\n`],
    ['names a process group', `-1 ${token}\n`],
  ])('a lock that %s counts as held', async (_name, line) => {
    const on = machine();
    hold(on, 'skills', line);
    const { code } = await run(on, 'skills install alpha');
    expect(code).toBe(1);
    expect(readFileSync(on.lock('skills'), 'utf8')).toBe(line);
  });

  it('makes the record folder again when it is removed meanwhile', async () => {
    const on = machine();
    hold(on, 'skills');
    const { code } = await run(on, 'skills install alpha', {
      isRunning: () => {
        rmSync(on.record, { recursive: true });
        return true;
      },
    });
    expect(code).toBe(0);
    expect(readdirSync(on.record).toSorted()).toEqual(['skills.agents.json', 'skills.claude.json']);
  });
});

describe('a lock whose command was killed', () => {
  it.each(changing)('%s: %s takes it at once and leaves no trace of it', async (plugin, words) => {
    const on = machine();
    hold(on, plugin);
    const { code, waited } = await run(on, words);
    expect([code, waited]).toEqual([0, []]);
    expect(readdirSync(on.record).filter((name) => name.includes('.lock'))).toEqual([]);
  });

  it('is taken from a process that really was killed, and its work is finished', async () => {
    const on = machine();
    const { child, exit } = await stopped(on, 'skills install alpha');
    child.kill('SIGKILL');
    await exit;
    expect(existsSync(on.lock('skills'))).toBe(true);
    const machineWide = processHandle();
    const { code } = await run(on, 'skills install beta', {
      isRunning: (pid) => machineWide.isRunning?.(pid) === true,
    });
    expect(code).toBe(0);
    expect(recorded(on, 'claude')).toContain('beta');
    expect(readdirSync(on.record).filter((name) => name.includes('.lock'))).toEqual([]);
  });

  it('is left to the command that is already taking it', async () => {
    const on = machine();
    hold(on, 'skills');
    writeFileSync(`${on.lock('skills')}.${token}`, '');
    const { code } = await run(on, 'skills install alpha');
    expect(code).toBe(1);
    expect(existsSync(on.lock('skills'))).toBe(true);
  });
});

describe('the lock file', () => {
  it('holds the process and a token while the command runs, and is gone once it ends', async () => {
    const on = machine();
    let line = '';
    const { code } = await run(on, 'skills install alpha', {
      afterFirstLine: async () => {
        line = readFileSync(on.lock('skills'), 'utf8');
        await Promise.resolve();
      },
      pid: 31,
    });
    expect(code).toBe(0);
    expect(line).toMatch(/^31 [\da-f]{16}\n$/u);
    expect(existsSync(on.lock('skills'))).toBe(false);
  });

  it('is gone after a command that failed', async () => {
    const on = machine();
    mkdirSync(join(on.home, '.claude', 'skills', 'alpha'), { recursive: true });
    const { code } = await run(on, 'skills install alpha');
    expect(code).toBe(1);
    expect(readdirSync(on.record)).toEqual([]);
  });

  it('is not held while a skill loads', async () => {
    const on = machine();
    const held: boolean[] = [];
    await run(on, 'skills install alpha', {
      whileLoading: () => {
        held.push(existsSync(on.lock('skills')));
      },
    });
    expect(held).toEqual([false]);
  });

  it('is no obstacle where its folder cannot be written and nothing is to be done', async () => {
    const on = machine();
    chmodSync(join(on.root, 'record'), 0o555);
    const { code, said } = await run(on, 'skills uninstall');
    expect(code).toBe(0);
    expect(said).toContain('nothing');
  });
});
