/**
 * What the runtime could not decode as UTF-8 (docs/core/host.md#text-outside-utf-8).
 *
 * The runtime replaces a byte outside UTF-8 before any code runs, so each case starts a real
 * process, whose variables and program path a shell writes by their bytes. Linux alone keeps the
 * bytes where the handle reads them, and accepts such a folder name.
 *
 * - Variables. Each name whose value holds a byte outside UTF-8 is listed, a malformed sequence and
 *   a truncated one included. A literal U+FFFD and a supplied environment list nothing.
 * - The program. A runtime in a folder whose name is outside UTF-8 gives its path with each such
 *   byte as `\xFF` and every other character as it is.
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, linkSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vite-plus/test';

import { childEnvironment } from '../../../scripts/test-process.js';

const fixture = fileURLToPath(new URL('fixtures/undecoded.mjs', import.meta.url));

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

/** Runs a shell script whose `$RUNTIME` and `$FIXTURE` start the fixture, and reads its answer. */
function facts(script: string, env: Record<string, string> = {}): unknown {
  const { status, stderr, stdout } = spawnSync('/bin/sh', ['-c', script], {
    encoding: 'utf8',
    env: childEnvironment({ ...env, FIXTURE: fixture, RUNTIME: runtime }),
  });
  expect({ status, stderr }).toEqual({ status: 0, stderr: '' });
  return JSON.parse(stdout);
}

describe.runIf(process.platform === 'linux')('text outside UTF-8', () => {
  it.each([
    ['a byte that starts no sequence', String.raw`a\377b`],
    ['a sequence cut short', String.raw`/data-\342\202`],
    ['a surrogate', String.raw`\355\240\200`],
  ])('lists a variable that holds %s', (_name, value) => {
    expect(facts(`DATA="$(printf '${value}')" exec "$RUNTIME" "$FIXTURE"`)).toEqual({
      variables: ['DATA'],
    });
  });

  it('is absent for a literal U+FFFD', () => {
    expect(facts('exec "$RUNTIME" "$FIXTURE"', { DATA: '/data-\u{fffd}' })).toBeNull();
  });

  it('is absent for a supplied environment and program', () => {
    const script = String.raw`DATA="$(printf '\377')" exec "$RUNTIME" "$FIXTURE" supplied`;
    expect(facts(script)).toBeNull();
  });

  it('gives the path of a program outside UTF-8', () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'loom-undecoded-')));
    roots.push(root);
    const program = join(root, 'runtime');
    try {
      linkSync(runtime, program);
    } catch {
      copyFileSync(runtime, program);
    }
    const script = String.raw`F="$ROOT/é😀-$(printf '\342\202-\375')"; mkdir "$F"; mv "$ROOT/runtime" "$F"; exec "$F/runtime" "$FIXTURE"`;
    expect(facts(script, { ROOT: root })).toEqual({
      program: `${root}/é😀-\\xE2\\x82-\\xFD/runtime`,
      variables: [],
    });
  });
});
