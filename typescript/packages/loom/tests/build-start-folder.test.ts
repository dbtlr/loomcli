/*
 * Acceptance plan for the folder an artifact starts in (docs/toolchain/build.md#loom-build and
 * docs/core/host.md#how-bun-starts-a-bundle).
 *
 * One application prints a variable, with and without the dotenv plugin. Each artifact runs in a
 * project's folder whose `.env` sets the variable and whose `bunfig.toml` holds a `preload` that
 * prints, one Bun cannot find, or text Bun cannot parse.
 *
 * - A compiled binary prints its own output alone and exits 0 in each folder, and the variable does
 *   not reach it. With the dotenv plugin, the plugin reads the variable.
 * - The command `hooks install` writes for a Bun bundle does the same, run by a shell as an agent
 *   runs it.
 *
 * The artifacts need Bun whichever runtime the suite runs on, so every case names it.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, expect, test, vi } from 'vite-plus/test';

import { childEnvironment } from '../../../scripts/test-process.js';
import { hostTarget, slow } from './build-helpers.js';
import { put, removeRoots, temporaryRoot } from './fixture.js';
import { execute, fixturePackage, loom, loomTimeout } from './package.js';

// Ceil the toolchain's walks up from a fixture at the sandbox (see ./ceiling.ts).
vi.mock(import('node:fs'), async (importOriginal) => {
  const { ceiled } = await import('./ceiling.js');
  return ceiled(await importOriginal());
});

afterEach(() => {
  removeRoots();
});

/** What a project's `bunfig.toml` may hold that an application started there must not feel. */
const projects = [
  ['a preload that prints', 'preload = ["./setup.ts"]\n'],
  ['a preload Bun cannot find', 'preload = ["missing/register"]\n'],
  ['text Bun cannot parse', 'preload = [\n'],
] as const;

/** A package whose application prints a variable and adds that Command to an agent's hooks. */
function notesPackage(plugins: string): string {
  return fixturePackage(
    {
      'package.json': `${JSON.stringify({ name: '@acme/notes', type: 'module', version: '1.0.0' })}\n`,
      'src/main.ts': `import { Application, Command } from '@loomcli/core';
import { agentHooks } from '@loomcli/plugins/agent-hooks';
import { dotenv } from '@loomcli/plugins/dotenv';

const hooks = agentHooks({ hooks: [{ event: 'SessionStart', run: ['place'] }] });
void dotenv;

await new Application('notes', { description: 'Keep notes.', plugins: [${plugins}] })
  .command(
    new Command('place', { description: 'Print the place.' }).action(({ host, out }) =>
      out.print(host.env.NOTES_PLACE ?? 'unset'),
    ),
  )
  .run();
`,
    },
    ['core', 'plugins'],
  );
}

/** Another project's folder, with the supplied `bunfig.toml`. */
function projectFolder(bunfig: string): string {
  const folder = temporaryRoot('loom-project-');
  put(folder, 'bunfig.toml', bunfig);
  put(folder, 'setup.ts', "console.log('The project started.');\n");
  put(folder, '.env', 'NOTES_PLACE=the-project\n');
  return folder;
}

/** One run in a folder, with the environment an operator's shell gives. */
function runIn(cwd: string, command: string, args: readonly string[]) {
  const { status, stderr, stdout } = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    env: childEnvironment(),
    timeout: loomTimeout,
  });
  return { status, stderr, stdout };
}

async function built(root: string, target: string, out: string): Promise<string> {
  const result = await loom(root, ['build', '--target', target, '--out', out]);
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);
  return join(root, out);
}

test(
  'a compiled binary ignores the bunfig.toml and the .env of the folder it starts in',
  async () => {
    const binary = await built(notesPackage('hooks'), hostTarget(), 'bin/notes');
    for (const [, bunfig] of projects) {
      expect(runIn(projectFolder(bunfig), binary, ['place'])).toEqual({
        status: 0,
        stderr: '',
        stdout: 'unset\n',
      });
    }
  },
  slow,
);

test(
  'a compiled binary with the dotenv plugin reads the .env of the folder it starts in',
  async () => {
    const binary = await built(notesPackage('dotenv(), hooks'), hostTarget(), 'bin/notes');
    for (const [, bunfig] of projects) {
      expect(runIn(projectFolder(bunfig), binary, ['place'])).toEqual({
        status: 0,
        stderr: '',
        stdout: 'the-project\n',
      });
    }
  },
  slow,
);

test('the command hooks install writes for a Bun bundle ignores both files too', async () => {
  const main = join(await built(notesPackage('hooks'), 'bun', 'dist'), 'main.js');
  const home = temporaryRoot('loom-agent-home-');
  mkdirSync(join(home, '.claude'));
  const installed = execute(main, ['hooks', 'install', '--agent', 'claude'], {
    env: childEnvironment({ HOME: home, XDG_STATE_HOME: join(home, 'state') }),
    runtime: 'bun',
  });
  expect(installed.status).toBe(0);
  const settings = JSON.parse(readFileSync(join(home, '.claude/settings.json'), 'utf8'));
  const { command } = settings.hooks.SessionStart[0].hooks[0];
  for (const [, bunfig] of projects) {
    expect(runIn(projectFolder(bunfig), 'sh', ['-c', command])).toEqual({
      status: 0,
      stderr: '',
      stdout: 'unset\n',
    });
  }
});
