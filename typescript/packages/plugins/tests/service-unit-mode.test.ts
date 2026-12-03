/*
 * The mode step of `service install` when the system refuses the change, under "The text" in
 * docs/plugins/service.md#the-children. No test can make a file another account owns, so each case
 * runs the real `install` on mockProcess in a sandbox, finds its own unit unchanged with mode
 * `644`, and has `chmodSync` fail with the system error under test.
 *
 * - `EPERM` on a unit the run's user does not own fails with the ownership sentence for the unit.
 * - `EPERM` on a unit the run's user owns, as the system answers for a file marked immutable, keeps
 *   the installed-files module's write sentence.
 * - `EROFS` and `EACCES` keep the installed-files module's write sentences, whoever owns the unit.
 * - Each failure exits 1, calls no manager, and leaves the unit as it was.
 */
import { chmodSync, mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Application, Command } from '@loomcli/core';
import { service } from '@loomcli/plugins/service';
import { afterEach, expect, test, vi } from 'vite-plus/test';

import { runOnMock } from './fixtures/in-process.ts';

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<{ chmodSync: typeof chmodSync }>();
  return { ...actual, chmodSync: vi.fn(actual.chmodSync) };
});

const roots: string[] = [];

afterEach(() => {
  vi.mocked(chmodSync).mockReset();
  for (const root of roots.splice(0)) {
    rmSync(root, { force: true, recursive: true });
  }
});

/** A sandbox with a home and the XDG config and state folders. */
function sandbox() {
  const root = mkdtempSync(join(tmpdir(), 'loom-service-unit-mode-'));
  roots.push(root);
  const box = {
    config: join(root, 'config'),
    home: join(root, 'home'),
    state: join(root, 'state'),
  };
  for (const folder of [box.config, box.home, box.state]) {
    mkdirSync(folder);
  }
  return box;
}

type Box = ReturnType<typeof sandbox>;

/** The user that owns each file a test writes, and another user. */
const me = process.getuid?.() ?? 0;
const another = me + 1;

/** Runs `notes service install` on linux as the user `uid`, recording each manager call in `calls`. */
async function install(box: Box, uid: number, calls: string[] = []) {
  const app = new Application('notes', {
    description: 'Keep notes in sync.',
    plugins: [service({ label: 'com.acme.notes', run: ['serve'] })],
  }).command(new Command('serve').action(() => {}));
  const answer = (call: { readonly args: readonly string[] }) => {
    calls.push(call.args.join(' '));
    return {};
  };
  return runOnMock(app, {
    argv: ['service', 'install'],
    env: {
      HOME: box.home,
      XDG_CONFIG_HOME: box.config,
      XDG_RUNTIME_DIR: '/run/user/501',
      XDG_STATE_HOME: box.state,
    },
    home: box.home,
    platform: 'linux',
    program: ['/opt/notes/bin/notes'],
    programs: { loginctl: answer, systemctl: answer },
    release: { build: 'distributed' },
    uid,
  });
}

/** An error the runtime throws for a system call, carrying its code. */
function systemError(code: string): Error {
  return Object.assign(new Error(code), { code });
}

/**
 * Installs the unit, widens its mode, and installs again with the mode change refused with `code`.
 * Answers the second run, the manager calls it made, and the unit's path and mode after it.
 */
async function refusedModeChange(code: string, uid: number) {
  const box = sandbox();
  const unit = join(box.config, 'systemd', 'user', 'com.acme.notes.service');
  await expect(install(box, uid)).resolves.toMatchObject({ status: 0 });
  chmodSync(unit, 0o644);
  vi.mocked(chmodSync).mockImplementationOnce(() => {
    throw systemError(code);
  });
  const calls: string[] = [];
  const result = await install(box, uid, calls);
  return { calls, mode: statSync(unit).mode & 0o777, result, unit };
}

/** The last line a failed run wrote, without the failure glyph. */
const lastLine = (stderr: string) => stderr.trimEnd().split('\n').at(-1)?.replace(/^✖ /u, '');

test('a mode change refused with EPERM on a unit another user owns fails install with the ownership sentence and calls no manager', async () => {
  const { calls, mode, result, unit } = await refusedModeChange('EPERM', another);
  expect(result.status).toBe(1);
  expect(lastLine(result.stderr)).toBe(
    `Cannot set the mode of ${unit} because another account owns the file. Remove it or change its owner, then run notes service install again.`,
  );
  expect(calls).toEqual([]);
  expect(mode).toBe(0o644);
});

const denied =
  'you do not have permission to write or search there. Make the location writable and searchable';

test.each([
  ['EPERM', me, denied],
  ['EROFS', another, 'the file system is read-only. Make the location writable'],
  ['EACCES', another, denied],
])(
  'a mode change refused with %s for the user %i keeps the write sentence',
  async (code, uid, cause) => {
    const { calls, mode, result, unit } = await refusedModeChange(code, uid);
    expect(result.status).toBe(1);
    expect(lastLine(result.stderr)).toBe(
      `Cannot write ${unit} because ${cause}, then run the command again.`,
    );
    expect(calls).toEqual([]);
    expect(mode).toBe(0o644);
  },
);
