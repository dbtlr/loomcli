/*
 * Acceptance plan for a path or a variable outside UTF-8, which the plugins that write it as text
 * refuse (docs/plugins/agent-hooks.md, docs/plugins/dotenv.md, docs/plugins/mcp.md,
 * docs/plugins/service.md).
 *
 * The runtime replaces a byte outside UTF-8 with U+FFFD before any code runs, so each case starts a
 * real process, whose variables and program path a shell writes by their bytes. The process runs the
 * application on a mock, so it writes under its temporary folder alone and starts no agent or
 * manager. Linux keeps the bytes under `/proc/self` and accepts such a folder name.
 *
 * - The program. From a runtime in a folder whose name is outside UTF-8, each install and `mcp
 *   config` exits 1 with the sentence, writes nothing, and calls no agent or manager. A folder that
 *   the text names changes nothing. From a folder whose name holds a literal U+FFFD, each succeeds.
 * - References. A `.env` value that an import reads through a variable outside UTF-8 fails the run
 *   and names the variable and the file. A value no import reads fails nothing, and a variable that
 *   holds a literal U+FFFD expands.
 * - The service environment. A value that repeats a variable outside UTF-8, alone or joined to other
 *   text, fails the install and names that variable, and a literal U+FFFD installs.
 */
// Substitution syntax is intentional input for the references the plugin expands.
/* oxlint-disable eslint/no-template-curly-in-string */
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vite-plus/test';

import { childEnvironment } from '../../../scripts/test-process.js';

const fixture = fileURLToPath(new URL('fixtures/native-text.mjs', import.meta.url));

/** The executable of the runtime the test run names, not a version manager's shim. */
const { stdout: runtime } = spawnSync(
  process.env.LOOM_TEST_RUNTIME ?? 'node',
  ['-e', 'process.stdout.write(process.execPath)'],
  { encoding: 'utf8' },
);

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { force: true, recursive: true });
  }
});

interface Answer {
  readonly calls: readonly string[];
  readonly status: number;
  readonly stderr: string;
  readonly stdout: string;
}

/** A temporary folder: `home` holds the run's files, and `bin` the runtimes. */
function sandbox() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'loom-native-text-')));
  roots.push(root);
  for (const folder of ['home', 'home/.claude', 'bin']) {
    mkdirSync(join(root, folder));
  }
  return root;
}

/**
 * Runs `notes ...argv` from a shell script that ends in `exec <program> "$FIXTURE" "$@"`, so the
 * script can write a variable or a folder's name by its bytes.
 */
function run(root: string, script: string, argv: readonly string[]): Answer {
  const { status, stderr, stdout } = spawnSync(
    '/bin/sh',
    ['-c', `${script} "$FIXTURE" "$@"`, 'sh', ...argv],
    {
      encoding: 'utf8',
      env: childEnvironment({
        BIN: join(root, 'bin'),
        FIXTURE: fixture,
        ROOT: join(root, 'home'),
        RUNTIME: runtime,
      }),
    },
  );
  expect({ status, stderr }).toEqual({ status: 0, stderr: '' });
  return JSON.parse(stdout);
}

/** Every path under the run's home. */
const written = (root: string): string[] =>
  readdirSync(join(root, 'home'), { encoding: 'utf8', recursive: true }).toSorted();

/** Puts the runtime at a path under `bin`, as a hard link where the file system allows one. */
function place(root: string, name: string): void {
  const program = join(root, 'bin', name);
  try {
    linkSync(runtime, program);
  } catch {
    copyFileSync(runtime, program);
  }
}

const installs = [
  ['hooks', 'install'],
  ['mcp', 'install'],
  ['service', 'install'],
];

describe.runIf(process.platform === 'linux')('text outside UTF-8', () => {
  it('refuses to write a program path outside UTF-8, though its text names another program', () => {
    const root = sandbox();
    place(root, 'runtime');
    mkdirSync(join(root, 'bin/b\u{fffd}'));
    place(root, 'b\u{fffd}/runtime');
    const moved = String.raw`F="$BIN/b$(printf '\375')"; mkdir -p "$F"; [ -e "$F/runtime" ] || mv "$BIN/runtime" "$F"; exec "$F/runtime"`;
    for (const argv of [...installs, ['mcp', 'config']]) {
      expect(run(root, moved, argv)).toEqual({
        calls: [],
        status: 1,
        stderr: `notes cannot write the command that starts it, because the path of its program, ${root}/bin/b\\xFD/runtime, is not UTF-8. Move the program to a folder whose path is UTF-8, then run the command again.\n`,
        stdout: '',
      });
      expect(written(root)).toEqual(['.claude']);
    }
  });

  it('writes a program path that holds a literal U+FFFD', () => {
    const root = sandbox();
    mkdirSync(join(root, 'bin/b\u{fffd}'));
    place(root, 'b\u{fffd}/runtime');
    for (const argv of installs) {
      expect(run(root, 'exec "$BIN/b\u{fffd}/runtime"', argv)).toMatchObject({ status: 0 });
    }
  });

  it.each([
    ['.env', 'CONFIG=${DATA}/c.json'],
    ['.env', 'CONFIG="$DATA/c.json"'],
    ['.env', 'UNLISTED=$DATA\nCONFIG=$UNLISTED/c.json'],
    ['.env.local', 'CONFIG=${NONE:-$DATA}'],
  ])('fails a run whose %s reads a variable outside UTF-8: %s', (file, text) => {
    const root = sandbox();
    writeFileSync(join(root, 'home', file), text);
    const script = String.raw`COPIED=DATA DATA="$(printf '/data-\377')" exec "$RUNTIME"`;
    expect(run(root, script, ['show'])).toMatchObject({
      status: 1,
      stderr: `The value of DATA is not UTF-8, so ${file} cannot refer to it. Set DATA to a UTF-8 value, or remove the reference from ${file}.\n`,
      stdout: '',
    });
  });

  it.each([
    ['a name the plugin does not import', 'UNLISTED=$DATA\nCONFIG=kept'],
    ['a name the environment holds', 'DATA=$DATA\nCONFIG=kept'],
    ['an assignment a later line replaces', 'CONFIG=$DATA\nCONFIG=kept'],
  ])('fails nothing for a reference in %s', (_name, text) => {
    const root = sandbox();
    writeFileSync(join(root, 'home/.env'), text);
    const script = String.raw`COPIED=DATA DATA="$(printf '/data-\377')" exec "$RUNTIME"`;
    expect(run(root, script, ['show'])).toMatchObject({
      status: 0,
      stderr: '',
      stdout: '"kept"\n',
    });
  });

  it('expands a variable that holds a literal U+FFFD', () => {
    const root = sandbox();
    writeFileSync(join(root, 'home/.env'), 'CONFIG=${DATA}/c.json');
    const script = 'COPIED=DATA DATA="/data-\u{fffd}" exec "$RUNTIME"';
    expect(run(root, script, ['show'])).toMatchObject({
      status: 0,
      stderr: '',
      stdout: '"/data-\u{fffd}/c.json"\n',
    });
  });

  it.each([
    ['copies', 'PATH', String.raw`COPIED=PATH PATH="$PATH:/opt/$(printf '\377')"`],
    [
      'adds a folder to',
      'PATH',
      String.raw`B="$(printf '/home-\377')"; COPIED="HOME PATH" PREFIX=/opt/notes/bin: HOME="$B" PATH="$PATH:$B/bin"`,
    ],
    [
      'copies, when another variable holds the same value,',
      'WORKSPACE',
      String.raw`B="$(printf '/data-\377')"; COPIED="PWD WORKSPACE" PWD="$B" WORKSPACE="$B"`,
    ],
  ])('refuses a service unit that %s a variable outside UTF-8: %s', (_name, variable, set) => {
    const root = sandbox();
    expect(run(root, `${set} exec "$RUNTIME"`, ['service', 'install'])).toEqual({
      calls: [],
      status: 1,
      stderr: `notes cannot write the value of ${variable} into its service unit, because the value is not UTF-8. Set ${variable} to a UTF-8 value, then run notes service install again.\n`,
      stdout: '',
    });
    expect(written(root)).toEqual(['.claude']);
  });

  it('writes a service unit that copies an exact variable another one outside UTF-8 reads like', () => {
    const root = sandbox();
    const script = String.raw`COPIED="OLD_DATA PATH WORKSPACE" OLD_DATA="$(printf '/data-\377')" WORKSPACE="$(printf '/data-\357\277\275')" exec "$RUNTIME"`;
    expect(run(root, script, ['service', 'install'])).toMatchObject({ status: 0 });
  });

  it('writes a service unit that copies a literal U+FFFD', () => {
    const root = sandbox();
    const script = 'COPIED=PATH PREFIX=/opt/notes/bin: PATH="$PATH:/opt/\u{fffd}" exec "$RUNTIME"';
    expect(run(root, script, ['service', 'install'])).toMatchObject({ status: 0 });
  });
});
