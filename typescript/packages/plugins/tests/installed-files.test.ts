/*
 * Acceptance plan for the installation record (docs/core/installation-record.md#installation-record).
 *
 * The installation record is proven when public APIs, process runs, and the module's tests alone
 * produce these results:
 *
 * - The directory. `applicationDirectory` gives each table cell from an overridden `env` and
 *   `platform`, `$HOME/.local/state` for an `XDG_STATE_HOME` that is unset, empty, or relative,
 *   `$HOME/.cache` for such an `XDG_CACHE_HOME`, and `{ variable: 'HOME' }` for a `HOME` that is
 *   unset, empty, or relative whenever the cell needs it, while an absolute `XDG_STATE_HOME` or
 *   `XDG_CACHE_HOME` needs no `HOME` for its kinds, with no file read or created.
 * - The recipe. The shell recipe runs under `/bin/sh` on Linux and macOS against a fixture binary
 *   in a temporary home and writes `install.json` with the pinned bytes. It refuses a target path
 *   holding a quote, a backslash, or a newline, and a relative `HOME` whenever the directory needs
 *   it, with exit 1 and nothing written. On Linux, an absolute `XDG_STATE_HOME` writes the file
 *   with `HOME` unset.
 * - Reading. A compiled fixture binary built with `--release` and recorded by the recipe prints its
 *   `installation` under the temporary home. A symbolic link to the binary, and a recorded path
 *   that is a symbolic link to it, read the same installation. The same binary prints none when
 *   copied to another path, when `install.json` is missing, empty, not JSON, an array, `format`
 *   `2`, an empty `method`, a relative `path`, or an uppercase `digest`, or a directory, and when
 *   the directory's variable is unset; each run exits with its own code and writes nothing to
 *   stderr. A bundle built for Node with `--release` at an ordinary path and a source run both
 *   print none and skip the record. `install.json` with an extra member and its members reordered
 *   reads the same installation. `run({ process: processHandle({ release }) })` reads the override.
 *   It skips the installation lookup.
 * - Derived installations. Run release fixtures from temporary paths under
 *   a Homebrew Cellar and the npm, pnpm, Bun, and Yarn global roots. Core reports the method
 *   with the resolved path and no digest. The Homebrew fact names `notes-cli`.
 *   A project dependency under `code/lib/node_modules/` matches the npm layout by design. Use a
 *   Node bundle with its runtime outside the package tree and compiled launcher payloads in
 *   platform packages. A symlink to a fixture reports the target's facts. A Cellar
 *   ancestor wins when both layouts match, as for `Cellar/notes-cli/1.5.0/libexec/lib/node_modules/`.
 *   A matching script record wins over either layout, keeps its original path and digest, and
 *   carries no formula, whatever its method. A Node bundle ignores a matching record and
 *   derives its installation. A stale or malformed record falls through. A project
 *   dependency under `app/node_modules/`, an npx cache under `.npm/_npx/<hash>/node_modules/`, the
 *   pnpm project and dlx caches, an inner `lib/node_modules/` below an outer `node_modules`,
 *   an ordinary path, a partial directory marker, and a failed realpath each leave the
 *   installation absent.
 * - Installing. Installing two files into a temporary directory writes both and a `committed` file
 *   with their digests and the created directory. A second install with new content replaces both,
 *   and one that lists only the first removes the second. An install over an unrecorded file, a
 *   recorded file changed since, a symbolic link, or a directory refuses, writes nothing, and
 *   reports the path, and so does an install whose plugin's file is damaged or holds an unknown
 *   `format`. Installing a folder writes it whole and records its path; a second install whose
 *   folder drops a file and moves another into a subfolder leaves exactly the new files, even after
 *   someone edited and added files inside it; an install that names it to remove removes it whole.
 *   An install over an unrecorded folder, a file, or a symbolic link at a listed folder's path
 *   refuses and writes nothing, and the force mode replaces each, removing a link without touching
 *   its target. A process killed between moving the old folder aside and renaming the new one into
 *   place leaves a `pending` file whose next install writes the folder and removes the leftovers.
 *   When another run's cleanup or whole write takes a folder write's staging folder mid-fill or at
 *   the swap, the write fails naming the folder and the folder holds the old files or the other
 *   run's files, each whole; a crashed run's staging and retired folders go at the next install and
 *   at recovery.
 * - Keeping. An install leaves a recorded folder it neither lists nor names to remove: it writes,
 *   removes, and reads nothing in it, and records it as it was, by its path alone included. A process
 *   killed partway leaves a `pending` file that recovery resolves to the kept folder's record. An
 *   uninstall given a removal list does the same for each folder not on it, removes none when the
 *   list is empty, and is a whole uninstall when it leaves none recorded. A path on the list that the
 *   plugin's file does not record is passed over.
 * - Uninstalling. Uninstall removes unchanged files and the created directory, keeps and reports a
 *   changed file, passes over a file already gone, and deletes the plugin's file.
 * - Startup lines. Installing a line into a missing startup file creates it with mode `644` and
 *   records the line; into a file that holds it, adds nothing and records nothing unless the
 *   plugin's file already recorded that line; into a file that does not end with a line break, adds
 *   one first; into a file with CRLF endings, adds a CRLF line; into a UTF-8 file with a byte order
 *   mark before the line, finds it; and into a symbolic link or a file with a second hard link,
 *   appends to the one file both name, keeping its inode, owner, and permission bits. Two installs
 *   appending different lines to one file at once leave both. A link to a missing file and a
 *   directory at the path refuse and write nothing. An install listing new text replaces the
 *   recorded line where it stands, and one marked as an update adds no line the file no longer
 *   holds. Uninstall removes every line equal to the recorded text and leaves every other byte,
 *   reports a file that no longer holds it, and never removes the file. A released line is dropped
 *   from the plugin's file and the startup file is neither read nor written. A process killed after
 *   a first line is appended and before the commit leaves a `pending` file whose next run records
 *   the line, and one killed before the append records none; one killed before the rename that
 *   replaces a line records the prior line, and one killed after it records the new one.
 * - Recovery. A process killed between two targets leaves a `pending` file, and the next install
 *   finishes with both targets written and a `committed` file. A process killed before it creates a
 *   listed directory leaves a `pending` file whose next install creates the directory and records
 *   it. A pending path changed by hand before the next run is kept and no longer recorded. A
 *   leftover staging file is removed. Two installs writing one target at once never rename one's
 *   partial staging file into place.
 * - Logging. The logging plugin's default directory follows the `logs` column, and a relative
 *   `HOME`, for the default directory and for a `file` under `~/`, calls `onError` with
 *   `unresolved-directory` and `variable` `HOME`.
 * - Packaging. `pnpm check:packed` compiles a consumer that calls `applicationDirectory` against
 *   core's emitted declarations and runs it under Node and Bun.
 */

import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { setTimeout as after } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { FatalError, nowrap } from '@loomcli/core';
import type { Log } from '@loomcli/core';
import { afterAll, afterEach, beforeAll, expect, test } from 'vite-plus/test';

import { invoke, start } from '../../../scripts/test-process.js';
import { replaceFile } from '../src/installation/disk.js';
import {
  checkUninstall,
  deletePluginFile,
  inspectStartupFile,
  install,
  readRecorded,
  readRegistration,
  writeCommittedRegistration,
  writePendingRegistration,
  folderRefusals,
  targetRefusals,
  uninstall,
} from '../src/installation/files.js';
import type {
  InstalledFile,
  InstalledFolder,
  InstalledLine,
  InstallRequest,
  StartupLinesOutcome,
} from '../src/installation/files.js';
import { fillFolder, removeFolderLeftovers, writeFolder } from '../src/installation/folders.js';
import { interleaved } from './fixtures/interleaved-files.ts';

/** A log that keeps nothing: these cases read the files the module leaves, not its change events. */
const log: Log = { debug() {}, error() {}, info() {}, trace() {}, warn() {}, with: () => log };

/** The SHA-256 digests of the bytes `test`, `abc`, and `new`, from independent sources. */
const digests = {
  abc: 'sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  new: 'sha256:11507a0e2f5e69d5dfa40a62a1bd7b6ee57e6bcd85c67c9b8431b36fff21c437',
  test: 'sha256:9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08',
};

const fixtureDirectory = mkdtempSync(join(tmpdir(), 'loom-installation-fixture-'));
const fixture = pathToFileURL(join(fixtureDirectory, 'installation-run.mjs'));

beforeAll(() => {
  const source = fileURLToPath(new URL('fixtures/installation-run.mjs', import.meta.url));
  const entry = fileURLToPath(fixture);
  // Bundle the fault-injection fixture from source so the published pack needs no private entry.
  const built = spawnSync('bun', ['build', source, '--target', 'node', '--outfile', entry], {
    encoding: 'utf8',
    timeout: 10_000,
  });
  if (built.status !== 0) {
    throw built.error ?? new Error(built.stderr);
  }
});

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { force: true, recursive: true });
  }
});

afterAll(() => {
  rmSync(fixtureDirectory, { force: true, recursive: true });
});

/**
 * A temporary root with a record directory and a target directory, `skills`, that exists, and the
 * two targets the tests install into `skills/notes`, which does not.
 */
function sandbox() {
  const root = mkdtempSync(join(tmpdir(), 'loom-installed-'));
  roots.push(root);
  const skills = join(root, 'skills');
  mkdirSync(skills);
  const directory = join(skills, 'notes');
  return {
    directory,
    first: join(directory, 'SKILL.md'),
    owner: join(root, 'record', 'skill.json'),
    record: join(root, 'record'),
    root,
    second: join(directory, 'reference.md'),
    skills,
  };
}

type Box = ReturnType<typeof sandbox>;

const installationFacts = new URL('fixtures/installation-facts.mjs', import.meta.url);

/** An application file under the sandbox, with no executable runtime needed at that path. */
function applicationFile(box: Box, relative: string): string {
  const path = join(box.root, relative);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, 'notes');
  return path;
}

/** The installation one process reads for a path, run as a kind of artifact, by default on Node. */
function capturedInstallation(
  box: Box,
  path: string,
  kind = 'binary',
  { platform, runtime = 'node' }: { readonly platform?: string; readonly runtime?: string } = {},
): unknown {
  const result = invoke(
    installationFacts,
    [path, kind, ...(platform === undefined ? [] : [platform])],
    {
      cwd: box.root,
      env: {
        GIT_CEILING_DIRECTORIES: realpathSync(box.root),
        HOME: box.root,
        XDG_STATE_HOME: box.root,
      },
      runtime,
    },
  );
  expect(result).toMatchObject({ status: 0, stderr: '' });
  return JSON.parse(result.stdout);
}

test.each([
  ['Cellar/notes-cli/1.5.0/bin/notes', 'binary', { formula: 'notes-cli', method: 'brew' }],
  [
    'Cellar/outer/1/Cellar/notes@2/non-semver/libexec/lib/node_modules/notes/index.js',
    'bundle',
    { formula: 'notes@2', method: 'brew' },
  ],
  ['prefix/lib/node_modules/@acme/notes/index.js', 'bundle', { method: 'npm' }],
  ['prefix/lib/node_modules/@acme/notes/index.js', 'program', { method: 'npm' }],
  [
    'prefix/lib/node_modules/@acme/notes/node_modules/@acme/notes-linux-x64/bin/notes',
    'binary',
    { method: 'npm' },
  ],
  ['prefix/lib/node_modules/@acme/notes/bin/notes', 'compiled', { method: 'npm' }],
  ['code/lib/node_modules/@acme/notes/index.js', 'bundle', { method: 'npm' }],
  ['pnpm/global/5/.pnpm/cowsay@1.6.0/node_modules/cowsay/cli.js', 'bundle', { method: 'pnpm' }],
  [
    'pnpm/store/v11/links/@acme/notes/1.6.0/hash/node_modules/@acme/notes/node_modules/@acme/notes-linux-x64/bin/notes',
    'binary',
    { method: 'pnpm' },
  ],
  [
    '.bun/install/global/node_modules/@acme/notes/node_modules/@acme/notes-linux-x64/bin/notes',
    'binary',
    { method: 'bun' },
  ],
  [
    '.config/yarn/global/node_modules/@acme/notes/node_modules/@acme/notes-linux-x64/bin/notes',
    'binary',
    { method: 'yarn' },
  ],
])('the real path %s gives its installation for a %s', (layout, kind, installation) => {
  const box = sandbox();
  const path = applicationFile(box, layout);
  const link = join(box.root, 'notes-link');
  symlinkSync(path, link);
  expect(capturedInstallation(box, link, kind)).toEqual({
    ...installation,
    path: realpathSync(path),
  });
});

test('a bundle Bun runs gives its installation, past the options host.program holds', () => {
  const box = sandbox();
  const path = applicationFile(box, 'prefix/lib/node_modules/@acme/notes/index.js');
  expect(capturedInstallation(box, path, 'bundle', { runtime: 'bun' })).toEqual({
    method: 'npm',
    path: realpathSync(path),
  });
});

test.each([
  'app/node_modules/@acme/notes/bin/notes',
  '.npm/_npx/hash/node_modules/@acme/notes/bin/notes',
  '.local/share/pnpm/global/5/node_modules/@acme/notes/bin/notes',
  'app/node_modules/.pnpm/cowsay@1.6.0/node_modules/cowsay/cli.js',
  'cache/dlx/hash/id/node_modules/.pnpm/cowsay@1.6.0/node_modules/cowsay/cli.js',
  'app/node_modules/outer/lib/node_modules/notes/bin/notes',
  'notCellar/notes/1/bin/notes',
  'prefix/library/node_modules/notes/bin/notes',
  'prefix/lib/node_modules-old/notes/bin/notes',
  'Cellar/notes/notes',
  'bin/notes',
])('%s gives no installation', (layout) => {
  const box = sandbox();
  expect(capturedInstallation(box, applicationFile(box, layout))).toBeNull();
});

test('a Windows host derives no installation', () => {
  const box = sandbox();
  const path = applicationFile(box, 'prefix/lib/node_modules/@acme/notes/bin/notes');
  expect(capturedInstallation(box, path, 'binary', { platform: 'win32' })).toBeNull();
});

test('an application path that cannot be resolved gives no installation', () => {
  const box = sandbox();
  expect(capturedInstallation(box, join(box.root, 'missing'))).toBeNull();
});

function installationRecord(box: Box): string {
  const directory =
    process.platform === 'darwin'
      ? join(box.root, 'Library', 'Application Support', 'notes', 'installation')
      : join(box.root, 'notes', 'installation');
  mkdirSync(directory, { recursive: true });
  return join(directory, 'install.json');
}

test('a Node bundle ignores an installation record for its entry script', () => {
  const box = sandbox();
  const path = applicationFile(box, 'prefix/lib/node_modules/@acme/notes/index.js');
  writeFileSync(path, 'test');
  writeFileSync(
    installationRecord(box),
    JSON.stringify({ digest: digests.test, format: 1, method: 'script', path }),
  );
  expect(capturedInstallation(box, path, 'bundle')).toEqual({
    method: 'npm',
    path: realpathSync(path),
  });
});

test.each([
  ['Cellar/notes-cli/1.5.0/bin/notes', { formula: 'notes-cli', method: 'brew' }],
  ['prefix/lib/node_modules/@acme/notes/bin/notes', { method: 'npm' }],
])('a matching record wins over %s, and a bad record falls through', (layout, derived) => {
  const box = sandbox();
  const path = applicationFile(box, layout);
  const recordedPath = join(box.root, 'recorded-notes');
  symlinkSync(path, recordedPath);
  const record = installationRecord(box);
  const installation = { digest: digests.test, method: 'script', path: recordedPath };
  writeFileSync(record, JSON.stringify({ ...installation, format: 1 }));
  expect(capturedInstallation(box, path)).toEqual(installation);
  writeFileSync(
    record,
    JSON.stringify({ ...installation, format: 1, formula: 'ignored', method: 'brew' }),
  );
  expect(capturedInstallation(box, path)).toEqual({ ...installation, method: 'brew' });
  writeFileSync(
    record,
    JSON.stringify({ ...installation, format: 1, path: applicationFile(box, 'other') }),
  );
  expect(capturedInstallation(box, path)).toEqual({ ...derived, path: realpathSync(path) });
  writeFileSync(record, '{');
  expect(capturedInstallation(box, path)).toEqual({ ...derived, path: realpathSync(path) });
});

/** One install of `files` by the skill plugin, with a signal no one aborts. */
function installed(
  box: Box,
  files: readonly InstalledFile[],
  signal = new AbortController().signal,
) {
  return install({ files, log, plugin: 'skill', record: box.record, signal });
}

/** One uninstall by the skill plugin, with a removal list when one is given. */
function uninstalled(box: Box, remove?: readonly string[]) {
  return uninstall({
    log,
    plugin: 'skill',
    record: box.record,
    signal: new AbortController().signal,
    ...(remove === undefined ? {} : { remove }),
  });
}

/** The skill plugin's file, as bytes. */
function ownerText(box: Box): string {
  return readFileSync(box.owner, 'utf8');
}

/** A committed plugin's file's bytes, as the contract spells them. */
function committed(directories: readonly string[], files: readonly [string, string][]): string {
  const entries = files.map(([path, digest]) => ({ path, digest }));
  return `${JSON.stringify({ format: 1, state: 'committed', directories, files: entries })}\n`;
}

/** Writes a pending plugin's file by hand, as a killed install leaves one. */
function pending(
  box: Box,
  directories: readonly string[],
  files: readonly [string, string | null, string | null][],
): void {
  const entries = files.map(([path, prior, intended]) => ({ path, prior, intended }));
  mkdirSync(box.record, { recursive: true });
  writeFileSync(
    box.owner,
    `${JSON.stringify({ format: 1, state: 'pending', directories, files: entries })}\n`,
  );
}

// Installing

test('installing two files writes both and a committed file with their digests and the created directory', () => {
  const box = sandbox();
  const outcome = installed(box, [
    { content: 'test', path: box.first },
    { content: 'abc', path: box.second },
  ]);
  expect(outcome).toEqual({
    kept: [],
    removed: [],
    status: 'installed',
    written: [box.first, box.second],
  });
  expect(readFileSync(box.first, 'utf8')).toBe('test');
  expect(readFileSync(box.second, 'utf8')).toBe('abc');
  expect(ownerText(box)).toBe(
    committed(
      [box.directory],
      [
        [box.first, digests.test],
        [box.second, digests.abc],
      ],
    ),
  );
  expect(readdirSync(box.directory).toSorted()).toEqual(['SKILL.md', 'reference.md']);
  expect(readdirSync(box.record)).toEqual(['skill.json']);
});

test('a target with a named mode holds that mode under umask 002, and one with none follows the umask', () => {
  const box = sandbox();
  const previous = process.umask(0o002);
  try {
    const outcome = installed(box, [
      { content: 'test', mode: 0o644, path: box.first },
      { content: 'abc', path: box.second },
    ]);
    expect(outcome.status).toBe('installed');
  } finally {
    process.umask(previous);
  }
  expect(statSync(box.first).mode & 0o777).toBe(0o644);
  expect(statSync(box.second).mode & 0o777).toBe(0o664);
  // The mode changes neither the content nor what the plugin's file records.
  expect(readFileSync(box.first, 'utf8')).toBe('test');
  expect(JSON.parse(ownerText(box)).files).toEqual([
    { path: box.first, digest: digests.test },
    { path: box.second, digest: digests.abc },
  ]);
});

test('a named directory mode holds on each created parent under umask 077, and an existing parent keeps its own', () => {
  const box = sandbox();
  const deep = join(box.root, 'a', 'b', 'c.md');
  chmodSync(box.root, 0o700);
  const previous = process.umask(0o077);
  try {
    const outcome = install({
      directoryMode: 0o755,
      files: [{ content: 'test', mode: 0o644, path: deep }],
      log,
      plugin: 'skill',
      record: box.record,
      signal: new AbortController().signal,
    });
    expect(outcome.status).toBe('installed');
  } finally {
    process.umask(previous);
  }
  expect(statSync(join(box.root, 'a')).mode & 0o777).toBe(0o755);
  expect(statSync(join(box.root, 'a', 'b')).mode & 0o777).toBe(0o755);
  expect(statSync(deep).mode & 0o777).toBe(0o644);
  expect(statSync(box.root).mode & 0o777).toBe(0o700);
});

test('each missing parent directory is created and recorded, outermost first', () => {
  const box = sandbox();
  const deep = join(box.root, 'a', 'b', 'c.md');
  installed(box, [{ content: 'test', path: deep }]);
  expect(ownerText(box)).toBe(
    committed([join(box.root, 'a'), join(box.root, 'a', 'b')], [[deep, digests.test]]),
  );
});

test('a second install with new content replaces both', () => {
  const box = sandbox();
  installed(box, [
    { content: 'test', path: box.first },
    { content: 'abc', path: box.second },
  ]);
  const outcome = installed(box, [
    { content: 'new', path: box.first },
    { content: 'new', path: box.second },
  ]);
  expect(outcome).toMatchObject({ status: 'installed', written: [box.first, box.second] });
  expect(readFileSync(box.first, 'utf8')).toBe('new');
  expect(readFileSync(box.second, 'utf8')).toBe('new');
  expect(ownerText(box)).toBe(
    committed(
      [box.directory],
      [
        [box.first, digests.new],
        [box.second, digests.new],
      ],
    ),
  );
});

test('an install that lists only the first file removes the second', () => {
  const box = sandbox();
  installed(box, [
    { content: 'test', path: box.first },
    { content: 'abc', path: box.second },
  ]);
  const outcome = installed(box, [{ content: 'test', path: box.first }]);
  expect(outcome).toEqual({
    kept: [],
    removed: [box.second],
    status: 'installed',
    written: [box.first],
  });
  expect(existsSync(box.second)).toBe(false);
  expect(ownerText(box)).toBe(committed([box.directory], [[box.first, digests.test]]));
});

test('a recorded file the install no longer lists is kept and reported when it changed', () => {
  const box = sandbox();
  installed(box, [
    { content: 'test', path: box.first },
    { content: 'abc', path: box.second },
  ]);
  writeFileSync(box.second, 'mine');
  const outcome = installed(box, [{ content: 'test', path: box.first }]);
  expect(outcome).toEqual({
    kept: [box.second],
    removed: [],
    status: 'installed',
    written: [box.first],
  });
  expect(readFileSync(box.second, 'utf8')).toBe('mine');
  expect(ownerText(box)).toBe(committed([box.directory], [[box.first, digests.test]]));
});

test.each([
  [
    'an unrecorded file',
    'unrecorded',
    (box: Box) => {
      mkdirSync(box.directory);
      writeFileSync(box.second, 'theirs');
    },
  ],
  [
    'a recorded file changed since',
    'changed',
    (box: Box) => {
      installed(box, [
        { content: 'test', path: box.first },
        { content: 'abc', path: box.second },
      ]);
      writeFileSync(box.second, 'changed');
    },
  ],
  [
    'a symbolic link',
    'link',
    (box: Box) => {
      mkdirSync(box.directory);
      writeFileSync(join(box.root, 'elsewhere'), 'abc');
      symlinkSync(join(box.root, 'elsewhere'), box.second);
    },
  ],
  [
    'a directory',
    'directory',
    (box: Box) => {
      mkdirSync(box.second, { recursive: true });
    },
  ],
] as const)(
  'an install over %s refuses, writes nothing, and reports the path',
  (_case, reason, arrange) => {
    const box = sandbox();
    arrange(box);
    const before = existsSync(box.owner) ? ownerText(box) : undefined;
    const firstBefore = existsSync(box.first) ? readFileSync(box.first, 'utf8') : undefined;
    const outcome = installed(box, [
      { content: 'new', path: box.first },
      { content: 'new', path: box.second },
    ]);
    expect(outcome).toEqual({ refused: [{ path: box.second, reason }], status: 'refused' });
    expect(existsSync(box.owner) ? ownerText(box) : undefined).toBe(before);
    expect(existsSync(box.first) ? readFileSync(box.first, 'utf8') : undefined).toBe(firstBefore);
  },
);

test('an install removes leftover staging files of the plugin file', () => {
  const box = sandbox();
  installed(box, [{ content: 'test', path: box.first }]);
  const leftover = join(box.record, '.skill.json.0123456789abcdef.loom-staging');
  writeFileSync(leftover, '{"format":1,');
  installed(box, [{ content: 'test', path: box.first }]);
  expect(readdirSync(box.record)).toEqual(['skill.json']);
});

test('an install reports every path it refuses', () => {
  const box = sandbox();
  mkdirSync(box.directory);
  writeFileSync(box.first, 'theirs');
  writeFileSync(box.second, 'theirs');
  expect(
    installed(box, [
      { content: 'new', path: box.first },
      { content: 'new', path: box.second },
    ]),
  ).toEqual({
    refused: [
      { path: box.first, reason: 'unrecorded' },
      { path: box.second, reason: 'unrecorded' },
    ],
    status: 'refused',
  });
});

test.each([
  ['not JSON', '{"format":1,', 'damaged'],
  ['an array', '[]\n', 'damaged'],
  ['a committed file with a relative path', committed([], [['notes.md', digests.test]]), 'damaged'],
  [
    'a file with an unknown state',
    '{"format":1,"state":"done","directories":[],"files":[]}\n',
    'damaged',
  ],
  [
    'an unknown format',
    '{"format":3,"state":"committed","directories":[],"files":[]}\n',
    'unknown-format',
  ],
])(
  'a plugin file that is %s refuses the install, writes nothing, and reports its path',
  (_case, text, reason) => {
    const box = sandbox();
    mkdirSync(box.record);
    writeFileSync(box.owner, text);
    const leftover = join(box.record, '.skill.json.0123456789abcdef.loom-staging');
    writeFileSync(leftover, '{"format":1,');
    expect(installed(box, [{ content: 'test', path: box.first }])).toEqual({
      refused: [{ path: box.owner, reason }],
      status: 'refused',
    });
    expect(ownerText(box)).toBe(text);
    expect(existsSync(leftover)).toBe(true);
    expect(existsSync(box.directory)).toBe(false);
  },
);

test('an install reads the run signal before it writes and throws its reason', () => {
  const box = sandbox();
  const controller = new AbortController();
  const reason = new Error('Cancelled.');
  controller.abort(reason);
  expect(() => installed(box, [{ content: 'test', path: box.first }], controller.signal)).toThrow(
    reason,
  );
  expect(existsSync(box.record)).toBe(false);
  expect(existsSync(box.directory)).toBe(false);
});

test('an install over a FIFO refuses, writes nothing, and reports the path', () => {
  const box = sandbox();
  mkdirSync(box.directory);
  expect(spawnSync('mkfifo', [box.second]).status).toBe(0);
  expect(
    installed(box, [
      { content: 'new', path: box.first },
      { content: 'new', path: box.second },
    ]),
  ).toEqual({ refused: [{ path: box.second, reason: 'special' }], status: 'refused' });
  expect(existsSync(box.first)).toBe(false);
  expect(existsSync(box.owner)).toBe(false);
});

// Uninstalling

test('an uninstall reads the run signal before the first removal and throws its reason', () => {
  const box = sandbox();
  installed(box, [
    { content: 'test', path: box.first },
    { content: 'abc', path: box.second },
  ]);
  const before = ownerText(box);
  const controller = new AbortController();
  const reason = new Error('Cancelled.');
  controller.abort(reason);
  expect(() =>
    uninstall({ log, plugin: 'skill', record: box.record, signal: controller.signal }),
  ).toThrow(reason);
  expect(readFileSync(box.first, 'utf8')).toBe('test');
  expect(readFileSync(box.second, 'utf8')).toBe('abc');
  expect(ownerText(box)).toBe(before);
});

test('uninstall removes unchanged files and the created directory, and deletes the plugin file', () => {
  const box = sandbox();
  installed(box, [
    { content: 'test', path: box.first },
    { content: 'abc', path: box.second },
  ]);
  expect(uninstalled(box)).toEqual({
    kept: [],
    removed: [box.first, box.second],
    status: 'uninstalled',
  });
  expect(existsSync(box.directory)).toBe(false);
  expect(existsSync(box.skills)).toBe(true);
  expect(existsSync(box.owner)).toBe(false);
});

test('uninstall keeps and reports a changed file, which keeps its directory', () => {
  const box = sandbox();
  installed(box, [
    { content: 'test', path: box.first },
    { content: 'abc', path: box.second },
  ]);
  writeFileSync(box.second, 'mine');
  expect(uninstalled(box)).toEqual({
    kept: [box.second],
    removed: [box.first],
    status: 'uninstalled',
  });
  expect(readFileSync(box.second, 'utf8')).toBe('mine');
  expect(existsSync(box.owner)).toBe(false);
});

test('uninstall passes over a file and a directory already gone', () => {
  const box = sandbox();
  installed(box, [{ content: 'test', path: box.first }]);
  rmSync(box.directory, { recursive: true });
  expect(uninstalled(box)).toEqual({ kept: [], removed: [], status: 'uninstalled' });
  expect(existsSync(box.owner)).toBe(false);
});

test('uninstall removes created directories deepest first', () => {
  const box = sandbox();
  const deep = join(box.root, 'a', 'b', 'c.md');
  installed(box, [{ content: 'test', path: deep }]);
  uninstalled(box);
  expect(existsSync(join(box.root, 'a'))).toBe(false);
});

test('uninstall with no plugin file records nothing and removes nothing', () => {
  const box = sandbox();
  expect(uninstalled(box)).toEqual({ kept: [], removed: [], status: 'uninstalled' });
  expect(existsSync(box.record)).toBe(false);
});

test('uninstall removes leftover staging files of the plugin file', () => {
  const box = sandbox();
  installed(box, [{ content: 'test', path: box.first }]);
  writeFileSync(join(box.record, '.skill.json.0123456789abcdef.loom-staging'), '{"format":1,');
  uninstalled(box);
  expect(readdirSync(box.record)).toEqual([]);
});

test('uninstall refuses a damaged plugin file and reports its path', () => {
  const box = sandbox();
  mkdirSync(box.record);
  writeFileSync(box.owner, 'damaged');
  expect(uninstalled(box)).toEqual({
    refused: [{ path: box.owner, reason: 'damaged' }],
    status: 'refused',
  });
  expect(ownerText(box)).toBe('damaged');
});

// Recovery

test('recovery resolves each pending path by its digest before the install it precedes', () => {
  const box = sandbox();
  mkdirSync(box.directory);
  const written = join(box.directory, 'w.md');
  const unwritten = join(box.directory, 'u.md');
  const removed = join(box.directory, 'r.md');
  const changed = join(box.directory, 'c.md');
  writeFileSync(written, 'new');
  writeFileSync(unwritten, 'test');
  writeFileSync(changed, 'theirs');
  pending(
    box,
    [box.directory, join(box.root, 'gone')],
    [
      [written, digests.test, digests.new],
      [unwritten, digests.test, digests.new],
      [removed, digests.abc, null],
      [changed, null, digests.new],
    ],
  );
  // A directory as a target refuses the install after recovery committed, so the file shows it.
  mkdirSync(box.first);
  expect(installed(box, [{ content: 'test', path: box.first }])).toMatchObject({
    status: 'refused',
  });
  expect(ownerText(box)).toBe(
    committed(
      [box.directory],
      [
        [written, digests.new],
        [unwritten, digests.test],
      ],
    ),
  );
  expect(readFileSync(changed, 'utf8')).toBe('theirs');
});

test('a pending path changed by hand before the next run is kept and no longer recorded', () => {
  const box = sandbox();
  mkdirSync(box.directory);
  writeFileSync(box.second, 'by hand');
  pending(
    box,
    [box.directory],
    [
      [box.first, null, digests.test],
      [box.second, null, digests.abc],
    ],
  );
  const outcome = installed(box, [{ content: 'test', path: box.first }]);
  expect(outcome).toEqual({ kept: [], removed: [], status: 'installed', written: [box.first] });
  expect(readFileSync(box.second, 'utf8')).toBe('by hand');
  expect(ownerText(box)).toBe(committed([box.directory], [[box.first, digests.test]]));
});

test('recovery removes leftover staging files of each pending path and nothing else', () => {
  const box = sandbox();
  mkdirSync(box.directory);
  const leftover = join(box.directory, '.SKILL.md.0123456789abcdef.loom-staging');
  const unrelated = join(box.directory, '.SKILL.md.notes');
  writeFileSync(leftover, 'te');
  writeFileSync(unrelated, 'mine');
  pending(box, [box.directory], [[box.first, null, digests.test]]);
  installed(box, [{ content: 'test', path: box.first }]);
  expect(existsSync(leftover)).toBe(false);
  expect(readFileSync(unrelated, 'utf8')).toBe('mine');
  expect(readdirSync(box.directory).toSorted()).toEqual(['.SKILL.md.notes', 'SKILL.md']);
});

test('recovery runs before an uninstall too', () => {
  const box = sandbox();
  mkdirSync(box.directory);
  writeFileSync(box.first, 'test');
  pending(box, [box.directory], [[box.first, null, digests.test]]);
  expect(uninstalled(box)).toEqual({ kept: [], removed: [box.first], status: 'uninstalled' });
  expect(existsSync(box.directory)).toBe(false);
});

// Recovery from a process that stopped

/** One run of the module in its own process under Node, whose fs traps need Node's ESM builtins. */
function inProcess(request: Record<string, unknown>) {
  return invoke(fixture, [JSON.stringify(request)], { runtime: 'node' });
}

test('a process killed between two targets leaves a pending file, and the next install finishes both', () => {
  const box = sandbox();
  const files = [
    { content: 'test', path: box.first },
    { content: 'abc', path: box.second },
  ];
  const killed = inProcess({ files, killAfterRename: box.first, record: box.record });
  expect(killed).toMatchObject({ status: null, stdout: '' });
  expect(JSON.parse(ownerText(box))).toMatchObject({ state: 'pending' });
  expect(readFileSync(box.first, 'utf8')).toBe('test');
  expect(existsSync(box.second)).toBe(false);
  expect(installed(box, files)).toEqual({
    kept: [],
    removed: [],
    status: 'installed',
    written: [box.first, box.second],
  });
  expect(readFileSync(box.second, 'utf8')).toBe('abc');
  expect(ownerText(box)).toBe(
    committed(
      [box.directory],
      [
        [box.first, digests.test],
        [box.second, digests.abc],
      ],
    ),
  );
});

test('a process killed before it creates a listed directory leaves a pending file whose next install creates and records it', () => {
  const box = sandbox();
  const files = [{ content: 'test', path: box.first }];
  const killed = inProcess({ files, killBeforeMkdir: box.directory, record: box.record });
  expect(killed).toMatchObject({ status: null, stdout: '' });
  expect(JSON.parse(ownerText(box))).toMatchObject({
    directories: [box.directory],
    state: 'pending',
  });
  expect(existsSync(box.directory)).toBe(false);
  expect(installed(box, files)).toMatchObject({ status: 'installed' });
  expect(ownerText(box)).toBe(committed([box.directory], [[box.first, digests.test]]));
});

test('two installs writing one target at once never rename one partial staging file into place', async () => {
  const box = sandbox();
  const size = 4 * 1024 * 1024;
  const children = ['a', 'b'].map((fill) =>
    start(fixture, [
      JSON.stringify({ files: [{ fill, path: box.first, size }], record: box.record, rounds: 15 }),
    ]),
  );
  const running = () => children.some(({ child }) => child.exitCode === null);
  const whole = /^(?:a+|b+)$/u;
  // Each read of the target while both run: whether it held one install's content, whole.
  const reads: boolean[] = [];
  while (running()) {
    if (existsSync(box.first)) {
      const content = readFileSync(box.first, 'latin1');
      reads.push(content.length === size && whole.test(content));
    }
    await after(1);
  }
  const completions = await Promise.all(children.map(({ exit }) => exit));
  expect(reads.length).toBeGreaterThan(0);
  expect(reads.every(Boolean)).toBe(true);
  expect(completions.map(({ status }) => status)).toEqual([0, 0]);
  const outcomes = completions.flatMap(({ stdout }) =>
    stdout
      .trimEnd()
      .split('\n')
      .map((line) => JSON.parse(line)),
  );
  // A run can recover the other's pending file and remove its staging file, so its rename fails.
  const ends = new Set(outcomes.map((outcome) => outcome.status ?? outcome.failed));
  expect([...ends].filter((end) => !['installed', 'refused', 'ENOENT'].includes(end))).toEqual([]);
  expect(ends.has('installed')).toBe(true);
  expect(whole.test(readFileSync(box.first, 'latin1'))).toBe(true);
}, 60_000);

test('a replacement whose rename fails throws the rename error and leaves no staging file', () => {
  const box = sandbox();
  mkdirSync(box.first, { recursive: true });
  expect(() => replaceFile(box.first, 'test')).toThrow(/EISDIR|ENOTEMPTY|EEXIST|EPERM/u);
  expect(readdirSync(dirname(box.first))).toEqual([basename(box.first)]);
});

/** What the skill plugin's file records, read without writing. */
function read(box: Box) {
  return readRecorded({ plugin: 'skill', record: box.record });
}

test('reading what a plugin file records returns each file and digest and writes nothing', () => {
  const box = sandbox();
  expect(read(box)).toEqual({ files: [], status: 'read' });
  expect(existsSync(box.record)).toBe(false);
  installed(box, [{ content: 'test', path: box.first }]);
  const before = ownerText(box);
  const staging = join(box.record, '.skill.json.0123456789abcdef.loom-staging');
  writeFileSync(staging, 'leftover');
  expect(read(box)).toEqual({ files: [{ digest: digests.test, path: box.first }], status: 'read' });
  expect(ownerText(box)).toBe(before);
  expect(existsSync(staging)).toBe(true);
});

test('reading a pending plugin file returns what recovery would keep and writes nothing', () => {
  const box = sandbox();
  mkdirSync(box.directory);
  writeFileSync(box.first, 'new');
  pending(
    box,
    [box.directory],
    [
      [box.first, digests.test, digests.new],
      [box.second, null, digests.abc],
    ],
  );
  const before = ownerText(box);
  expect(read(box)).toEqual({ files: [{ digest: digests.new, path: box.first }], status: 'read' });
  expect(ownerText(box)).toBe(before);
});

test.each([
  ['damaged', 'not json'],
  ['unknown-format', '{"format":3,"state":"committed","directories":[],"files":[]}\n'],
])('reading a %s plugin file refuses it and reports its path', (reason, text) => {
  const box = sandbox();
  mkdirSync(box.record);
  writeFileSync(box.owner, text);
  expect(read(box)).toEqual({ refused: { path: box.owner, reason }, status: 'refused' });
  expect(readFileSync(box.owner, 'utf8')).toBe(text);
});

test('the target refusals read without writing match the ones an install meets', () => {
  const box = sandbox();
  installed(box, [{ content: 'test', path: box.first }]);
  const recorded = read(box);
  if (recorded.status !== 'read') {
    throw new Error('The plugin file did not read.');
  }
  const link = join(box.skills, 'link.md');
  symlinkSync(box.first, link);
  const unrecorded = join(box.skills, 'other.md');
  writeFileSync(unrecorded, 'abc');
  const absent = join(box.skills, 'absent.md');
  const paths = [box.first, absent, unrecorded, link, box.skills];
  expect(targetRefusals(paths, recorded.files)).toEqual([
    { path: unrecorded, reason: 'unrecorded' },
    { path: link, reason: 'link' },
    { path: box.skills, reason: 'directory' },
  ]);
  writeFileSync(box.first, 'abc');
  expect(targetRefusals([box.first], recorded.files)).toEqual([
    { path: box.first, reason: 'changed' },
  ]);
});

// Installed folders

/** A folder of the skill plugin at `path` holding the named files, each with its content. */
function folderOf(path: string, files: Record<string, string>): InstalledFolder {
  return {
    files: Object.entries(files).map(([name, content]) => ({ content, path: name })),
    path,
  };
}

/** One install of `folders` by the skill plugin, with `files` and the force mode when named. */
function installedFolders(
  box: Box,
  folders: readonly InstalledFolder[],
  extra: { files?: readonly InstalledFile[]; force?: boolean; remove?: readonly string[] } = {},
) {
  return install({
    files: extra.files ?? [],
    folders,
    log,
    plugin: 'skill',
    record: box.record,
    signal: new AbortController().signal,
    ...(extra.force === undefined ? {} : { force: extra.force }),
    ...(extra.remove === undefined ? {} : { remove: extra.remove }),
  });
}

/** A committed plugin's file's bytes with the folders it records and no files. */
function committedFolders(
  directories: readonly string[],
  folders: readonly string[],
  contents: readonly Record<string, string>[] = folders.map(() => ({ 'SKILL.md': digests.test })),
): string {
  const entries = folders.map((folderPath, index) => ({
    path: folderPath,
    files: Object.entries(contents[index] ?? {}).map(([path, digest]) => ({ path, digest })),
  }));
  return `${JSON.stringify({ format: 2, state: 'committed', directories, files: [], folders: entries })}\n`;
}

/** Every entry under `directory` as `name`, `name/`, or `name -> target`, sorted, without following links. */
function listing(directory: string, prefix = ''): string[] {
  const lines: string[] = [];
  for (const name of readdirSync(directory).toSorted()) {
    const path = join(directory, name);
    const stats = lstatSync(path);
    if (stats.isSymbolicLink()) {
      lines.push(`${prefix}${name} -> ${readlinkSync(path)}`);
    } else if (stats.isDirectory()) {
      lines.push(`${prefix}${name}/`, ...listing(path, `${prefix}${name}/`));
    } else {
      lines.push(`${prefix}${name}`);
    }
  }
  return lines;
}

/** An outside directory with a file in it, which a link inside an installed folder points at. */
function outside(box: Box): string {
  const directory = join(box.root, 'outside');
  mkdirSync(directory);
  writeFileSync(join(directory, 'keep.txt'), 'keep');
  return directory;
}

test('installing a folder writes it whole, with its modes, and records its path and created parents', () => {
  const box = sandbox();
  const folder = join(box.skills, 'deep', 'notes');
  const outcome = installedFolders(box, [
    {
      files: [
        { content: 'test', path: 'SKILL.md' },
        { content: 'abc', mode: 0o755, path: 'agents/run.sh' },
      ],
      path: folder,
    },
  ]);
  expect(outcome).toEqual({ kept: [], removed: [], status: 'installed', written: [folder] });
  expect(listing(folder)).toEqual(['SKILL.md', 'agents/', 'agents/run.sh']);
  expect(readFileSync(join(folder, 'agents', 'run.sh'), 'utf8')).toBe('abc');
  expect(statSync(join(folder, 'agents', 'run.sh')).mode & 0o7777).toBe(0o755);
  expect(ownerText(box)).toBe(
    committedFolders(
      [join(box.skills, 'deep')],
      [folder],
      [{ 'SKILL.md': digests.test, 'agents/run.sh': digests.abc }],
    ),
  );
  expect(listing(join(box.skills, 'deep'))).toEqual([
    'notes/',
    'notes/SKILL.md',
    'notes/agents/',
    'notes/agents/run.sh',
  ]);
});

test('a second install leaves exactly the new files, even after edits and additions inside the folder', () => {
  const box = sandbox();
  installedFolders(box, [folderOf(box.directory, { 'SKILL.md': 'test', 'old.md': 'abc' })]);
  writeFileSync(join(box.directory, 'SKILL.md'), 'edited');
  writeFileSync(join(box.directory, 'added.md'), 'mine');
  mkdirSync(join(box.directory, 'extra'));
  const outcome = installedFolders(box, [
    folderOf(box.directory, { 'SKILL.md': 'new', 'references/old.md': 'abc' }),
  ]);
  expect(outcome).toEqual({ kept: [], removed: [], status: 'installed', written: [box.directory] });
  expect(listing(box.directory)).toEqual(['SKILL.md', 'references/', 'references/old.md']);
  expect(readFileSync(join(box.directory, 'SKILL.md'), 'utf8')).toBe('new');
  expect(listing(box.skills)).toEqual([
    'notes/',
    'notes/SKILL.md',
    'notes/references/',
    'notes/references/old.md',
  ]);
  expect(ownerText(box)).toBe(
    committedFolders(
      [],
      [box.directory],
      [{ 'SKILL.md': digests.new, 'references/old.md': digests.abc }],
    ),
  );
});

test('an install removes a recorded folder it names whole, edits included', () => {
  const box = sandbox();
  const other = join(box.skills, 'other');
  installedFolders(box, [
    folderOf(box.directory, { 'SKILL.md': 'test' }),
    folderOf(other, { 'a.md': 'abc' }),
  ]);
  writeFileSync(join(box.directory, 'added.md'), 'mine');
  const outcome = installedFolders(box, [folderOf(other, { 'a.md': 'abc' })], {
    remove: [box.directory],
  });
  expect(outcome).toEqual({
    kept: [],
    removed: [box.directory],
    status: 'installed',
    written: [other],
  });
  expect(listing(box.skills)).toEqual(['other/', 'other/a.md']);
  expect(ownerText(box)).toBe(committedFolders([], [other], [{ 'a.md': digests.abc }]));
});

test('files and folders install together and an uninstall removes both', () => {
  const box = sandbox();
  const folder = join(box.skills, 'pack');
  installedFolders(box, [folderOf(folder, { 'a.md': 'abc' })], {
    files: [{ content: 'test', path: box.first }],
  });
  expect(readFileSync(box.first, 'utf8')).toBe('test');
  expect(JSON.parse(ownerText(box))).toMatchObject({
    files: [{ digest: digests.test, path: box.first }],
    folders: [{ path: folder }],
  });
  expect(uninstalled(box)).toEqual({
    kept: [],
    removed: [box.first, folder],
    status: 'uninstalled',
  });
  expect(listing(box.skills)).toEqual([]);
});

// What is at a listed folder's path

/** What can sit at a listed folder's path, each made at `path`, with the outside directory a link points at. */
const occupants: [string, (path: string, target: string) => void][] = [
  [
    'an unrecorded folder',
    (path) => {
      mkdirSync(path);
      writeFileSync(join(path, 'mine.md'), 'mine');
    },
  ],
  ['a regular file', (path) => writeFileSync(path, 'mine')],
  ['a symbolic link to a directory', (path, target) => symlinkSync(target, path)],
];

test.each(occupants)(
  'an install over %s refuses and writes nothing, files and folders alike',
  (_name, occupy) => {
    const box = sandbox();
    const target = outside(box);
    occupy(box.directory, target);
    const before = listing(box.root);
    const outcome = installedFolders(box, [folderOf(box.directory, { 'SKILL.md': 'test' })], {
      files: [{ content: 'abc', path: join(box.skills, 'file.md') }],
    });
    expect(outcome).toEqual({
      refused: [{ path: box.directory, reason: 'unrecorded' }],
      status: 'refused',
    });
    expect(listing(box.root)).toEqual(before);
    expect(readFileSync(join(target, 'keep.txt'), 'utf8')).toBe('keep');
  },
);

test.each(occupants)(
  'the force mode replaces %s, records the folder, and reports the takeover',
  (_name, occupy) => {
    const box = sandbox();
    const target = outside(box);
    occupy(box.directory, target);
    const outcome = installedFolders(box, [folderOf(box.directory, { 'SKILL.md': 'test' })], {
      force: true,
    });
    expect(outcome).toEqual({
      kept: [],
      removed: [],
      replaced: [box.directory],
      status: 'installed',
      written: [box.directory],
    });
    expect(listing(box.directory)).toEqual(['SKILL.md']);
    expect(lstatSync(box.directory).isDirectory()).toBe(true);
    expect(listing(target)).toEqual(['keep.txt']);
    expect(readFileSync(join(target, 'keep.txt'), 'utf8')).toBe('keep');
    expect(ownerText(box)).toBe(committedFolders([], [box.directory]));
    expect(readdirSync(box.skills)).toEqual(['notes']);
  },
);

test('the force mode reports nothing replaced for an absent or a recorded folder', () => {
  const box = sandbox();
  expect(
    installedFolders(box, [folderOf(box.directory, { 'a.md': 'abc' })], { force: true }),
  ).toEqual({
    kept: [],
    removed: [],
    status: 'installed',
    written: [box.directory],
  });
  expect(
    installedFolders(box, [folderOf(box.directory, { 'a.md': 'abc' })], { force: true }),
  ).not.toHaveProperty('replaced');
});

test('a symbolic link inside a recorded folder is never followed when the folder is replaced or removed', () => {
  const box = sandbox();
  const target = outside(box);
  installedFolders(box, [folderOf(box.directory, { 'SKILL.md': 'test' })]);
  symlinkSync(target, join(box.directory, 'link'));
  installedFolders(box, [folderOf(box.directory, { 'SKILL.md': 'new' })]);
  expect(listing(box.directory)).toEqual(['SKILL.md']);
  expect(listing(target)).toEqual(['keep.txt']);
  symlinkSync(target, join(box.directory, 'link'));
  symlinkSync(join(target, 'keep.txt'), join(box.directory, 'file-link'));
  expect(uninstalled(box)).toMatchObject({ removed: [box.directory], status: 'uninstalled' });
  expect(listing(box.skills)).toEqual([]);
  expect(listing(target)).toEqual(['keep.txt']);
  expect(readFileSync(join(target, 'keep.txt'), 'utf8')).toBe('keep');
});

test('a recorded folder replaced by a link or a file is replaced without following the link', () => {
  const box = sandbox();
  const target = outside(box);
  installedFolders(box, [folderOf(box.directory, { 'SKILL.md': 'test' })]);
  rmSync(box.directory, { recursive: true });
  symlinkSync(target, box.directory);
  expect(installedFolders(box, [folderOf(box.directory, { 'SKILL.md': 'new' })]).status).toBe(
    'installed',
  );
  expect(listing(box.directory)).toEqual(['SKILL.md']);
  expect(listing(target)).toEqual(['keep.txt']);
  rmSync(box.directory, { recursive: true });
  symlinkSync(target, box.directory);
  expect(uninstalled(box)).toMatchObject({ removed: [box.directory], status: 'uninstalled' });
  expect(existsSync(box.directory)).toBe(false);
  expect(listing(target)).toEqual(['keep.txt']);
});

// Keeping folders

test('an install leaves a folder it neither lists nor names as it is, on disk and in the record', () => {
  const box = sandbox();
  const other = join(box.skills, 'other');
  installedFolders(box, [
    folderOf(box.directory, { 'SKILL.md': 'test' }),
    folderOf(other, { 'a.md': 'abc' }),
  ]);
  writeFileSync(join(other, 'a.md'), 'edited');
  const outcome = installedFolders(box, [folderOf(box.directory, { 'SKILL.md': 'new' })]);
  expect(outcome).toEqual({
    kept: [],
    removed: [],
    status: 'installed',
    written: [box.directory],
  });
  expect(readFileSync(join(other, 'a.md'), 'utf8')).toBe('edited');
  expect(ownerText(box)).toBe(
    committedFolders(
      [],
      [box.directory, other],
      [{ 'SKILL.md': digests.new }, { 'a.md': digests.abc }],
    ),
  );
});

test('an install that lists no folder removes only the ones it names, and passes over an unrecorded one', () => {
  const box = sandbox();
  const other = join(box.skills, 'other');
  installedFolders(box, [
    folderOf(box.directory, { 'SKILL.md': 'test' }),
    folderOf(other, { 'a.md': 'abc' }),
  ]);
  const alien = join(box.skills, 'alien');
  mkdirSync(alien);
  expect(installedFolders(box, [], { remove: [box.directory, alien] })).toEqual({
    kept: [],
    removed: [box.directory],
    status: 'installed',
    written: [],
  });
  expect(listing(box.skills)).toEqual(['alien/', 'other/', 'other/a.md']);
  expect(ownerText(box)).toBe(committedFolders([], [other], [{ 'a.md': digests.abc }]));
});

test('a folder an earlier format recorded by its path alone is kept that way, a stopped run included', () => {
  const box = sandbox();
  const other = join(box.skills, 'other');
  mkdirSync(box.record);
  for (const path of [box.directory, other]) {
    mkdirSync(path);
    writeFileSync(join(path, 'SKILL.md'), 'test');
  }
  writeFileSync(
    box.owner,
    `${JSON.stringify({ format: 1, state: 'committed', directories: [], files: [], folders: [{ path: box.directory }, { path: other }] })}\n`,
  );
  const killed = inProcess({
    files: [],
    folders: [{ files: [{ content: 'new', path: 'SKILL.md' }], path: box.directory }],
    killAfterMoveAside: box.directory,
    record: box.record,
  });
  expect(killed).toMatchObject({ status: null, stdout: '' });
  expect(read(box)).toMatchObject({ folders: [{ path: box.directory }, { path: other }] });
  installedFolders(box, [folderOf(box.directory, { 'SKILL.md': 'new' })]);
  expect(read(box)).toEqual({
    files: [],
    folders: [
      { files: [{ digest: digests.new, path: 'SKILL.md' }], path: box.directory },
      { path: other },
    ],
    status: 'read',
  });
  expect(readFileSync(join(other, 'SKILL.md'), 'utf8')).toBe('test');
});

test('a stopped run keeps a folder recorded with its files, changed or gone', () => {
  const box = sandbox();
  const edited = join(box.skills, 'edited');
  const gone = join(box.skills, 'gone');
  installedFolders(box, [
    folderOf(box.directory, { 'SKILL.md': 'test' }),
    folderOf(edited, { 'a.md': 'abc' }),
    folderOf(gone, { 'a.md': 'abc' }),
  ]);
  writeFileSync(join(edited, 'a.md'), 'mine');
  rmSync(gone, { recursive: true });
  inProcess({
    files: [],
    folders: [{ files: [{ content: 'new', path: 'SKILL.md' }], path: box.directory }],
    killAfterMoveAside: box.directory,
    record: box.record,
  });
  expect(JSON.parse(ownerText(box))).toMatchObject({ state: 'pending' });
  expect(read(box)).toMatchObject({
    folders: [
      { path: box.directory },
      { files: [{ digest: digests.abc, path: 'a.md' }], path: edited },
      { files: [{ digest: digests.abc, path: 'a.md' }], path: gone },
    ],
  });
});

test('an uninstall given a removal list leaves every other folder, the directories and the file', () => {
  const box = sandbox();
  const parent = join(box.skills, 'deep');
  const [first, second] = [join(parent, 'one'), join(parent, 'two')];
  installedFolders(box, [folderOf(first, { 'a.md': 'abc' }), folderOf(second, { 'b.md': 'abc' })], {
    files: [{ content: 'test', path: box.first }],
  });
  writeFileSync(join(second, 'b.md'), 'edited');
  const alien = join(box.skills, 'alien');
  mkdirSync(alien);
  expect(uninstalled(box, [first, alien])).toEqual({
    kept: [],
    removed: [box.first, first],
    status: 'uninstalled',
  });
  expect(listing(box.skills)).toEqual(['alien/', 'deep/', 'deep/two/', 'deep/two/b.md', 'notes/']);
  expect(readFileSync(join(second, 'b.md'), 'utf8')).toBe('edited');
  expect(ownerText(box)).toBe(
    committedFolders([box.directory, parent], [second], [{ 'b.md': digests.abc }]),
  );
});

test('an uninstall given an empty removal list removes no folder', () => {
  const box = sandbox();
  installedFolders(box, [folderOf(box.directory, { 'SKILL.md': 'test' })]);
  const before = ownerText(box);
  expect(uninstalled(box, [])).toEqual({ kept: [], removed: [], status: 'uninstalled' });
  expect(listing(box.skills)).toEqual(['notes/', 'notes/SKILL.md']);
  expect(ownerText(box)).toBe(before);
});

test('an uninstall whose removal list leaves no folder recorded is a whole uninstall', () => {
  const box = sandbox();
  const parent = join(box.skills, 'deep');
  const folder = join(parent, 'one');
  installedFolders(box, [folderOf(folder, { 'a.md': 'abc' })]);
  expect(uninstalled(box, [folder])).toEqual({
    kept: [],
    removed: [folder],
    status: 'uninstalled',
  });
  expect(listing(box.skills)).toEqual([]);
  expect(existsSync(box.owner)).toBe(false);
});

test('an uninstall reads nothing inside a folder it leaves, and its check passes over it too', () => {
  const box = sandbox();
  const other = join(box.skills, 'other');
  installedFolders(box, [
    folderOf(box.directory, { 'SKILL.md': 'test' }),
    { files: [{ content: 'abc', generated: true, path: 'a.md' }], path: other },
  ]);
  // A generated file that became a directory makes its folder a changed one, so an uninstall that
  // Judged this folder would report it kept.
  rmSync(join(other, 'a.md'));
  mkdirSync(join(other, 'a.md'));
  const request = { plugin: 'skill', record: box.record, remove: [box.directory] };
  expect(() => {
    checkUninstall(request);
  }).not.toThrow();
  expect(uninstalled(box, [box.directory])).toEqual({
    kept: [],
    removed: [box.directory],
    status: 'uninstalled',
  });
  expect(read(box)).toMatchObject({ folders: [{ path: other }] });
});

// Uninstalling folders

test('an uninstall removes recorded folders whole, passes over a gone folder, and removes empty created parents', () => {
  const box = sandbox();
  const parent = join(box.skills, 'deep');
  const first = join(parent, 'one');
  const second = join(parent, 'two');
  installedFolders(box, [folderOf(first, { 'a.md': 'abc' }), folderOf(second, { 'b.md': 'abc' })]);
  writeFileSync(join(first, 'edited.md'), 'mine');
  rmSync(second, { recursive: true });
  expect(uninstalled(box)).toEqual({ kept: [], removed: [first], status: 'uninstalled' });
  expect(listing(box.skills)).toEqual([]);
  expect(existsSync(box.owner)).toBe(false);
});

test('an uninstall keeps a created parent that holds something else', () => {
  const box = sandbox();
  const parent = join(box.skills, 'deep');
  const folder = join(parent, 'one');
  installedFolders(box, [folderOf(folder, { 'a.md': 'abc' })]);
  writeFileSync(join(parent, 'mine.md'), 'mine');
  uninstalled(box);
  expect(listing(box.skills)).toEqual(['deep/', 'deep/mine.md']);
});

// Recovery of folders

test('a process killed between moving the old folder aside and renaming the new one leaves a pending file the next install recovers', () => {
  const box = sandbox();
  const other = join(box.skills, 'other');
  installedFolders(box, [
    folderOf(box.directory, { 'SKILL.md': 'test' }),
    folderOf(other, { 'a.md': 'abc' }),
  ]);
  const folders = [
    {
      files: [
        { content: 'new', path: 'SKILL.md' },
        { content: 'abc', path: 'extra.md' },
      ],
      path: box.directory,
    },
    { files: [{ content: 'abc', path: 'a.md' }], path: other },
  ];
  const killed = inProcess({
    files: [],
    folders,
    killAfterMoveAside: box.directory,
    record: box.record,
  });
  expect(killed).toMatchObject({ status: null, stdout: '' });
  expect(JSON.parse(ownerText(box))).toMatchObject({
    folders: [{ path: box.directory }, { path: other }],
    state: 'pending',
  });
  expect(existsSync(box.directory)).toBe(false);
  const leftovers = readdirSync(box.skills).filter(
    (name) => name.endsWith('.loom-retired') || name.endsWith('.loom-staging'),
  );
  expect(leftovers.length).toBeGreaterThan(0);
  const alien = join(box.skills, '.other-name.0123456789abcdef.loom-retired');
  const lookalike = join(box.skills, '.notes.not-sixteen-hex.loom-staging');
  const longer = join(box.skills, '.notes2.0123456789abcdef.loom-staging');
  for (const path of [alien, lookalike, longer]) {
    mkdirSync(path);
  }
  const outcome = installedFolders(box, [
    folderOf(box.directory, { 'SKILL.md': 'new', 'extra.md': 'abc' }),
    folderOf(other, { 'a.md': 'abc' }),
  ]);
  expect(outcome).toEqual({
    kept: [],
    removed: [],
    status: 'installed',
    written: [box.directory, other],
  });
  expect(listing(box.directory)).toEqual(['SKILL.md', 'extra.md']);
  expect(readdirSync(box.skills).toSorted()).toEqual(
    [
      '.notes.not-sixteen-hex.loom-staging',
      '.notes2.0123456789abcdef.loom-staging',
      '.other-name.0123456789abcdef.loom-retired',
      'notes',
      'other',
    ].toSorted(),
  );
  expect(ownerText(box)).toBe(
    committedFolders(
      [],
      [box.directory, other],
      [{ 'SKILL.md': digests.new, 'extra.md': digests.abc }, { 'a.md': digests.abc }],
    ),
  );
});

test('a pending file keeps a folder recorded whether or not it is there, and an uninstall passes over a gone one', () => {
  const box = sandbox();
  mkdirSync(box.record, { recursive: true });
  const retired = join(box.skills, '.notes.0123456789abcdef.loom-retired');
  mkdirSync(retired);
  writeFileSync(join(retired, 'old.md'), 'old');
  writeFileSync(
    box.owner,
    `${JSON.stringify({ format: 1, state: 'pending', directories: [], files: [], folders: [{ path: box.directory }] })}\n`,
  );
  expect(read(box)).toEqual({ files: [], folders: [{ path: box.directory }], status: 'read' });
  expect(existsSync(retired)).toBe(true);
  expect(uninstalled(box)).toEqual({ kept: [], removed: [], status: 'uninstalled' });
  expect(existsSync(retired)).toBe(false);
  expect(existsSync(box.owner)).toBe(false);
});

test('a recorded folder that is gone is written again by the next install', () => {
  const box = sandbox();
  installedFolders(box, [folderOf(box.directory, { 'a.md': 'abc' })]);
  rmSync(box.directory, { recursive: true });
  expect(installedFolders(box, [folderOf(box.directory, { 'a.md': 'abc' })]).status).toBe(
    'installed',
  );
  expect(listing(box.directory)).toEqual(['a.md']);
});

// Reading folders

test('reading a plugin file returns its recorded folders, and none when it records none', () => {
  const box = sandbox();
  installedFolders(box, [folderOf(box.directory, { 'a.md': 'abc' })]);
  expect(read(box)).toEqual({
    files: [],
    folders: [{ path: box.directory, files: [{ path: 'a.md', digest: digests.abc }] }],
    status: 'read',
  });
  installedFolders(box, [], { remove: [box.directory] });
  expect(read(box)).toEqual({ files: [], status: 'read' });
});

test('a plugin file with a folders member that is not a list of absolute paths is damaged', () => {
  const box = sandbox();
  mkdirSync(box.record);
  for (const folders of ['x', [{ path: 'relative' }], [{ path: '/a', digest: 'x' }, 1]]) {
    writeFileSync(
      box.owner,
      `${JSON.stringify({ format: 1, state: 'committed', directories: [], files: [], folders })}\n`,
    );
    expect(read(box)).toEqual({
      refused: { path: box.owner, reason: 'damaged' },
      status: 'refused',
    });
  }
});

test('the folder refusals read without writing match the ones an install meets', () => {
  const box = sandbox();
  installedFolders(box, [folderOf(box.directory, { 'a.md': 'abc' })]);
  const link = join(box.skills, 'link');
  symlinkSync(box.directory, link);
  const file = join(box.skills, 'file');
  writeFileSync(file, 'x');
  const directory = join(box.skills, 'dir');
  mkdirSync(directory);
  const absent = join(box.skills, 'absent');
  expect(
    folderRefusals([box.directory, absent, link, file, directory], [{ path: box.directory }]),
  ).toEqual([
    { path: link, reason: 'unrecorded' },
    { path: file, reason: 'unrecorded' },
    { path: directory, reason: 'unrecorded' },
  ]);
});

// The exact-contents check

const exactFiles = [
  { content: 'test', path: 'SKILL.md' },
  { content: 'abc', mode: 0o755, path: 'agents/run.sh' },
];

// The folder write without a record

test('writing a folder without a record replaces what is there and removes the leftovers of its own name only', () => {
  const box = sandbox();
  const target = outside(box);
  symlinkSync(target, box.directory);
  const own = [
    join(box.skills, '.notes.0123456789abcdef.loom-staging'),
    join(box.skills, '.notes.fedcba9876543210.loom-retired'),
  ];
  const others = [
    join(box.skills, '.other.0123456789abcdef.loom-staging'),
    join(box.skills, '.notes.0123456789ABCDEF.loom-retired'),
  ];
  for (const path of [...own, ...others]) {
    mkdirSync(path);
    symlinkSync(target, join(path, 'link'));
  }
  writeFolder(box.directory, exactFiles);
  expect(readFileSync(join(box.directory, 'SKILL.md'), 'utf8')).toBe('test');
  expect(readFileSync(join(box.directory, 'agents/run.sh'), 'utf8')).toBe('abc');
  expect(existsSync(own[0]!)).toBe(false);
  expect(existsSync(own[1]!)).toBe(false);
  expect(others.every((path) => existsSync(path))).toBe(true);
  expect(listing(target)).toEqual(['keep.txt']);
  expect(existsSync(box.record)).toBe(false);
});

test('writing a folder that fails leaves the old folder and no staging folder', () => {
  const box = sandbox();
  writeFolder(box.directory, [{ content: 'test', path: 'a.md' }]);
  expect(() =>
    writeFolder(box.directory, [
      { content: 'x', path: 'a.md/b.md' },
      { content: 'y', path: 'a.md' },
    ]),
  ).toThrow(/EISDIR|ENOTEMPTY|EEXIST|EPERM|ENOTDIR/u);
  expect(listing(box.skills)).toEqual(['notes/', 'notes/a.md']);
});

test.each([
  ['a file in the staging folder', 'a.md'],
  ['a file in a subfolder', 'sub/deep/a.md'],
])('filling a staging folder that is gone throws and does not make it again: %s', (_name, path) => {
  const box = sandbox();
  const staging = join(box.skills, '.notes.0123456789abcdef.loom-staging');
  expect(() => fillFolder(staging, [{ content: 'abc', path }])).toThrow(/ENOENT/u);
  expect(existsSync(staging)).toBe(false);
});

test('filling a staging folder that goes away between two files throws on the second and does not make it again', () => {
  const box = sandbox();
  const staging = join(box.skills, '.notes.0123456789abcdef.loom-staging');
  mkdirSync(staging);
  let removed = false;
  const files = [
    { content: 'abc', path: 'sub/a.md' },
    {
      content: 'abc',
      get path(): string {
        // The first read comes as the second file starts, after another run's recovery removed the folder.
        if (!removed) {
          removed = true;
          rmSync(staging, { force: true, recursive: true });
        }
        return 'sub/b.md';
      },
    },
    { content: 'abc', path: 'sub/c.md' },
  ];
  expect(() => fillFolder(staging, files)).toThrow(/ENOENT/u);
  expect(existsSync(staging)).toBe(false);
});

// Two runs that write one folder at once

/** The sentence of the run whose staging folder another run took. */
const changedMeanwhile = (path: string) =>
  new FatalError(
    `Cannot write ${nowrap(path)} because another run changed the folder at the same time. Wait for that run to finish, then run the command again.`,
  );

const oldFiles = [
  { content: 'old', path: 'SKILL.md' },
  { content: 'old', path: 'references/a.md' },
];
const firstRun = [
  { content: 'first', path: 'SKILL.md' },
  { content: 'first', path: 'references/a.md' },
  { content: 'first', path: 'references/b.md' },
];
const secondRun = [
  { content: 'second', path: 'SKILL.md' },
  { content: 'second', path: 'references/a.md' },
];

/** Every file below `folder` with its content. */
function folderContents(folder: string): Record<string, string> {
  return Object.fromEntries(
    listing(folder)
      .filter((entry) => !entry.endsWith('/'))
      .map((entry) => [entry, readFileSync(join(folder, entry), 'utf8')]),
  );
}

test.each([
  ['mid-fill', 'cleanup', 1, oldFiles],
  ['mid-fill', 'write', 1, secondRun],
  ['at the swap', 'cleanup', firstRun.length, oldFiles],
  ['at the swap', 'write', firstRun.length, secondRun],
])(
  'another run that takes a staging folder %s, by its %s, fails the run that owned it and the folder holds one whole content',
  (_when, other, at, expected) => {
    const box = sandbox();
    writeFolder(box.directory, oldFiles);
    const step =
      other === 'cleanup'
        ? () => {
            removeFolderLeftovers(box.directory);
          }
        : () => {
            writeFolder(box.directory, secondRun);
          };
    expect(() => writeFolder(box.directory, interleaved(firstRun, at, step))).toThrow(
      changedMeanwhile(box.directory),
    );
    expect(folderContents(box.directory)).toEqual(
      Object.fromEntries(expected.map((file) => [file.path, file.content])),
    );
    expect(readdirSync(box.skills)).toEqual(['notes']);
  },
);

/** A crashed run's staging folder, half filled, and retired folder beside the folder. */
function crashedLeftovers(box: Box): string[] {
  const staging = join(box.skills, '.notes.0123456789abcdef.loom-staging');
  const retired = join(box.skills, '.notes.fedcba9876543210.loom-retired');
  mkdirSync(join(staging, 'references'), { recursive: true });
  writeFileSync(join(staging, 'SKILL.md'), 'half');
  mkdirSync(retired);
  writeFileSync(join(retired, 'SKILL.md'), 'old');
  return [staging, retired];
}

test("the next install removes a crashed run's staging and retired folders at once", () => {
  const box = sandbox();
  installedFolders(box, [folderOf(box.directory, { 'SKILL.md': 'test' })]);
  crashedLeftovers(box);
  expect(installedFolders(box, [folderOf(box.directory, { 'SKILL.md': 'new' })]).status).toBe(
    'installed',
  );
  expect(readdirSync(box.skills)).toEqual(['notes']);
  expect(folderContents(box.directory)).toEqual({ 'SKILL.md': 'new' });
});

test("recovery removes a crashed run's staging and retired folders at once", () => {
  const box = sandbox();
  mkdirSync(box.record, { recursive: true });
  crashedLeftovers(box);
  writeFileSync(
    box.owner,
    `${JSON.stringify({ format: 2, state: 'pending', directories: [], files: [], folders: [{ path: box.directory, prior: null, intended: [{ path: 'SKILL.md', digest: digests.test }] }] })}\n`,
  );
  expect(uninstalled(box)).toEqual({ kept: [], removed: [], status: 'uninstalled' });
  expect(readdirSync(box.skills)).toEqual([]);
});

// Startup lines

/** The line the tests add to a startup file, and the text that replaces it. */
const loader =
  "if [ -f '/data/notes/_loom_notes' ]; then . '/data/notes/_loom_notes'; fi # added by notes completion install";
const newer =
  "fpath=('/data/notes' $fpath); . '/data/notes/_loom_notes' # added by notes completion install";

/** A sandbox with a home directory that exists and the startup file `.zshrc` in it, which does not. */
function homeBox() {
  const box = sandbox();
  const home = join(box.root, 'home');
  mkdirSync(home);
  return { ...box, home, rc: join(home, '.zshrc') };
}

type HomeBox = ReturnType<typeof homeBox>;

/** One install by the skill plugin of the startup lines and, when named, the rest of a request. */
function installedLines(
  box: Box,
  lines: readonly InstalledLine[],
  extra: Partial<Omit<InstallRequest, 'log' | 'plugin' | 'record' | 'signal'>> = {},
) {
  return install({
    files: [],
    lines,
    log,
    plugin: 'skill',
    record: box.record,
    signal: new AbortController().signal,
    ...extra,
  });
}

/** One uninstall by the skill plugin, releasing the named startup files' lines. */
function uninstalledLines(box: Box, release: readonly string[] = []) {
  return uninstall({
    log,
    plugin: 'skill',
    record: box.record,
    release,
    signal: new AbortController().signal,
  });
}

/** What happened to the startup lines, with each list the case does not name empty. */
function linesOutcome(named: Partial<StartupLinesOutcome>): StartupLinesOutcome {
  return {
    added: [],
    held: [],
    noLongerHeld: [],
    released: [],
    removed: [],
    replaced: [],
    ...named,
  };
}

/** A committed plugin's file's bytes with the directories and startup lines it records and no files. */
function committedLines(
  directories: readonly string[],
  lines: readonly [string, string][],
): string {
  const entries = lines.map(([path, line]) => ({ path, line }));
  return `${JSON.stringify({ format: 1, state: 'committed', directories, files: [], lines: entries })}\n`;
}

/** UTF-8 bytes of some text, after the byte order mark `EF BB BF`. */
function utf8WithMark(text: string): Buffer {
  return Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text, 'utf8')]);
}

/**
 * Records the line `line` for the startup file `.zshrc` through an install that adds it, then
 * leaves the file holding `text`, because an install records no line it finds already there.
 */
function recordedIn(box: HomeBox, text: string | Buffer, line = loader): void {
  rmSync(box.rc, { force: true });
  installedLines(box, [{ line, path: box.rc }]);
  writeFileSync(box.rc, text);
}

/** What `run` answers when the process runs it under the umask `mask`, which is restored after. */
function underUmask<Result>(mask: number, run: () => Result): Result {
  const previous = process.umask(mask);
  try {
    return run();
  } finally {
    process.umask(previous);
  }
}

test.each([
  ['002', 0o002],
  ['077', 0o077],
])(
  'installing a line into a missing startup file under umask %s creates it with mode 644 and its parent with the named mode, and records both',
  (_mask, mask) => {
    const box = homeBox();
    const rc = join(box.home, 'zdot', '.zshrc');
    const outcome = underUmask(mask, () =>
      installedLines(box, [{ line: loader, path: rc }], { directoryMode: 0o755 }),
    );
    expect(outcome).toEqual({
      kept: [],
      lines: linesOutcome({ added: [{ line: loader, path: rc }] }),
      removed: [],
      status: 'installed',
      written: [],
    });
    expect(readFileSync(rc, 'utf8')).toBe(`${loader}\n`);
    expect(statSync(rc).mode & 0o777).toBe(0o644);
    expect(statSync(dirname(rc)).mode & 0o777).toBe(0o755);
    expect(ownerText(box)).toBe(committedLines([dirname(rc)], [[rc, loader]]));
  },
);

test('a created directory takes the named mode whatever the umask, and follows the umask when none is named', () => {
  const box = sandbox();
  const named = join(box.root, 'named');
  const previous = process.umask(0o077);
  try {
    installed(box, [{ content: 'test', path: box.first }]);
    install({
      directoryMode: 0o755,
      files: [{ content: 'abc', path: join(named, 'a.md') }],
      log,
      plugin: 'other',
      record: box.record,
      signal: new AbortController().signal,
    });
  } finally {
    process.umask(previous);
  }
  expect(statSync(box.directory).mode & 0o777).toBe(0o700);
  expect(statSync(named).mode & 0o777).toBe(0o755);
});

test('installing a line into a file that holds it adds nothing and records it only when the record already held it', () => {
  const box = homeBox();
  const text = `export A=1\n${loader}\nexport B=2\n`;
  writeFileSync(box.rc, text);
  expect(installedLines(box, [{ line: loader, path: box.rc }])).toMatchObject({
    lines: linesOutcome({ held: [{ line: loader, path: box.rc }] }),
    status: 'installed',
  });
  expect(readFileSync(box.rc, 'utf8')).toBe(text);
  expect(ownerText(box)).toBe(
    `${JSON.stringify({ format: 1, state: 'committed', directories: [], files: [] })}\n`,
  );
  writeFileSync(box.rc, 'export A=1\n');
  installedLines(box, [{ line: loader, path: box.rc }]);
  expect(installedLines(box, [{ line: loader, path: box.rc }])).toMatchObject({
    lines: linesOutcome({ held: [{ line: loader, path: box.rc }] }),
  });
  expect(ownerText(box)).toBe(committedLines([], [[box.rc, loader]]));
});

test.each([
  ['a file that ends with a line feed', 'export A=1\n', `export A=1\n${loader}\n`],
  ['a file that does not end with a line break', 'export A=1', `export A=1\n${loader}\n`],
  ['an empty file', '', `${loader}\n`],
  ['a file with CRLF endings', 'a\r\nb\r\n', `a\r\nb\r\n${loader}\r\n`],
  ['a CRLF file that does not end with a line break', 'a\r\nb', `a\r\nb\r\n${loader}\r\n`],
  ['a file whose first line break is a line feed', 'a\nb\r\n', `a\nb\r\n${loader}\n`],
])(
  'installing a line into %s appends it with the file’s own line ending',
  (_case, text, appended) => {
    const box = homeBox();
    writeFileSync(box.rc, text);
    expect(installedLines(box, [{ line: loader, path: box.rc }])).toMatchObject({
      lines: linesOutcome({ added: [{ line: loader, path: box.rc }] }),
    });
    expect(readFileSync(box.rc, 'utf8')).toBe(appended);
  },
);

test('installing a line into a UTF-8 file with a byte order mark appends it with no second mark', () => {
  const box = homeBox();
  writeFileSync(box.rc, utf8WithMark('export A=1\n'));
  installedLines(box, [{ line: loader, path: box.rc }]);
  expect(readFileSync(box.rc)).toEqual(utf8WithMark(`export A=1\n${loader}\n`));
});

test('a UTF-8 file with a byte order mark right before the line holds it', () => {
  const box = homeBox();
  writeFileSync(box.rc, utf8WithMark(`${loader}\n`));
  expect(installedLines(box, [{ line: loader, path: box.rc }])).toMatchObject({
    lines: linesOutcome({ held: [{ line: loader, path: box.rc }] }),
  });
  expect(readFileSync(box.rc)).toEqual(utf8WithMark(`${loader}\n`));
});

test('a last line that differs by a carriage return with no line feed after it does not hold the line', () => {
  const box = homeBox();
  writeFileSync(box.rc, `${loader}\r`);
  expect(installedLines(box, [{ line: loader, path: box.rc }])).toMatchObject({
    lines: linesOutcome({ added: [{ line: loader, path: box.rc }] }),
  });
});

test.each([
  [
    'a symbolic link',
    (box: HomeBox, real: string) => {
      symlinkSync(real, box.rc);
    },
    (box: HomeBox) => lstatSync(box.rc).isSymbolicLink(),
  ],
  [
    'a second hard link',
    (box: HomeBox, real: string) => {
      linkSync(real, box.rc);
    },
    (box: HomeBox) => lstatSync(box.rc).nlink === 2,
  ],
])(
  'installing a line into %s appends to the one file both name, keeping its inode, owner, and mode',
  (_case, arrange, stillLinked) => {
    const box = homeBox();
    const real = join(box.root, 'dotfiles-zshrc');
    writeFileSync(real, 'export A=1\n');
    chmodSync(real, 0o640);
    const before = statSync(real);
    arrange(box, real);
    installedLines(box, [{ line: loader, path: box.rc }]);
    const grown = statSync(real);
    expect(readFileSync(real, 'utf8')).toBe(`export A=1\n${loader}\n`);
    expect(readFileSync(box.rc, 'utf8')).toBe(`export A=1\n${loader}\n`);
    expect([grown.ino, grown.uid, grown.mode & 0o7777]).toEqual([before.ino, before.uid, 0o640]);
    expect(stillLinked(box)).toBe(true);
  },
);

test.each([
  [
    'a link to a missing file',
    'link',
    (box: HomeBox) => {
      symlinkSync(join(box.root, 'missing'), box.rc);
    },
  ],
  [
    'a directory',
    'directory',
    (box: HomeBox) => {
      mkdirSync(box.rc);
    },
  ],
  [
    'a link to a directory',
    'directory',
    (box: HomeBox) => {
      symlinkSync(box.skills, box.rc);
    },
  ],
  [
    'a link to a device',
    'special',
    (box: HomeBox) => {
      symlinkSync('/dev/null', box.rc);
    },
  ],
] as const)(
  'a startup file that is %s refuses the install and writes nothing',
  (_case, reason, arrange) => {
    const box = homeBox();
    arrange(box);
    expect(
      installedLines(box, [{ line: loader, path: box.rc }], {
        files: [{ content: 'test', path: box.first }],
      }),
    ).toEqual({ refused: [{ path: box.rc, reason }], status: 'refused' });
    expect(existsSync(box.record)).toBe(false);
    expect(existsSync(box.directory)).toBe(false);
    expect(existsSync(join(box.root, 'missing'))).toBe(false);
  },
);

test.each([
  ['a UTF-16LE byte order mark', [0xff, 0xfe, 0x61, 0x00]],
  ['a UTF-16BE byte order mark', [0xfe, 0xff, 0x00, 0x61]],
  ['a UTF-32LE byte order mark', [0xff, 0xfe, 0x00, 0x00, 0x61, 0x00, 0x00, 0x00]],
  ['bytes that are not UTF-8', [0x61, 0xc3, 0x28, 0x0a]],
])('a listed startup file with %s throws a TypeError and writes nothing', (_case, bytes) => {
  const box = homeBox();
  writeFileSync(box.rc, Buffer.from(bytes));
  expect(() => installedLines(box, [{ line: loader, path: box.rc }])).toThrow(
    new TypeError(`Startup file "${box.rc}" is not in an encoding the module reads.`),
  );
  expect(existsSync(box.record)).toBe(false);
  expect(readFileSync(box.rc)).toEqual(Buffer.from(bytes));
});

// Replacing and removing startup lines

test('an install listing new text replaces the recorded line where it stands, through a link, keeping its mode and encoding', () => {
  const box = homeBox();
  const real = join(box.root, 'dotfiles-zshrc');
  writeFileSync(real, 'a\r\n');
  chmodSync(real, 0o640);
  symlinkSync(real, box.rc);
  installedLines(box, [{ line: loader, path: box.rc }]);
  writeFileSync(real, `a\r\n${loader}\r\nb\r\n${loader}\r\n${loader} # mine\r\nc`);
  expect(installedLines(box, [{ line: newer, path: box.rc }])).toMatchObject({
    lines: linesOutcome({ replaced: [{ line: newer, path: box.rc }] }),
  });
  expect(readFileSync(real, 'utf8')).toBe(
    `a\r\n${newer}\r\nb\r\n${newer}\r\n${loader} # mine\r\nc`,
  );
  expect(lstatSync(box.rc).isSymbolicLink()).toBe(true);
  expect(statSync(real).mode & 0o7777).toBe(0o640);
  expect(readdirSync(box.root).filter((name) => name.endsWith('.loom-staging'))).toEqual([]);
  expect(ownerText(box)).toBe(committedLines([], [[box.rc, newer]]));
});

test('an install listing new text replaces the recorded line even where the file already holds the new one', () => {
  const box = homeBox();
  recordedIn(box, `${loader}\n`);
  writeFileSync(box.rc, `${loader}\n${newer}\n`);
  expect(installedLines(box, [{ line: newer, path: box.rc }])).toMatchObject({
    lines: linesOutcome({ replaced: [{ line: newer, path: box.rc }] }),
  });
  expect(readFileSync(box.rc, 'utf8')).toBe(`${newer}\n${newer}\n`);
});

test('replacing a line in a UTF-8 file with a byte order mark keeps the mark', () => {
  const box = homeBox();
  recordedIn(box, utf8WithMark(`export A=1\r\n${loader}\r\n`));
  installedLines(box, [{ line: newer, path: box.rc }]);
  expect(readFileSync(box.rc)).toEqual(utf8WithMark(`export A=1\r\n${newer}\r\n`));
});

test('an install with new text where the file holds neither line adds the new one, and an update adds none', () => {
  const box = homeBox();
  writeFileSync(box.rc, 'a\n');
  installedLines(box, [{ line: loader, path: box.rc }]);
  writeFileSync(box.rc, 'a\n');
  expect(installedLines(box, [{ line: newer, path: box.rc }], { update: true })).toMatchObject({
    lines: linesOutcome({ noLongerHeld: [{ line: loader, path: box.rc }] }),
  });
  expect(readFileSync(box.rc, 'utf8')).toBe('a\n');
  installedLines(box, [{ line: loader, path: box.rc }]);
  writeFileSync(box.rc, 'a\n');
  expect(installedLines(box, [{ line: newer, path: box.rc }])).toMatchObject({
    lines: linesOutcome({ added: [{ line: newer, path: box.rc }] }),
  });
  expect(readFileSync(box.rc, 'utf8')).toBe(`a\n${newer}\n`);
});

test('a recorded line the file no longer holds is added again by an install, and an update adds none and drops it', () => {
  const box = homeBox();
  writeFileSync(box.rc, 'a\n');
  installedLines(box, [{ line: loader, path: box.rc }]);
  writeFileSync(box.rc, 'a\n');
  expect(installedLines(box, [{ line: loader, path: box.rc }], { update: true })).toEqual({
    kept: [],
    lines: linesOutcome({ noLongerHeld: [{ line: loader, path: box.rc }] }),
    removed: [],
    status: 'installed',
    written: [],
  });
  expect(readFileSync(box.rc, 'utf8')).toBe('a\n');
  expect(ownerText(box)).toBe(
    `${JSON.stringify({ format: 1, state: 'committed', directories: [], files: [] })}\n`,
  );
  installedLines(box, [{ line: loader, path: box.rc }]);
  writeFileSync(box.rc, 'a\n');
  expect(installedLines(box, [{ line: loader, path: box.rc }])).toMatchObject({
    lines: linesOutcome({ added: [{ line: loader, path: box.rc }] }),
  });
  expect(readFileSync(box.rc, 'utf8')).toBe(`a\n${loader}\n`);
});

test('an update replaces a recorded line whose text changed where the file still holds it', () => {
  const box = homeBox();
  recordedIn(box, `a\n${loader}\nb\n`);
  expect(installedLines(box, [{ line: newer, path: box.rc }], { update: true })).toMatchObject({
    lines: linesOutcome({ replaced: [{ line: newer, path: box.rc }] }),
  });
  expect(readFileSync(box.rc, 'utf8')).toBe(`a\n${newer}\nb\n`);
});

test('an install that no longer lists a recorded line removes it, and moves it to the startup file it lists', () => {
  const box = homeBox();
  const profile = join(box.home, '.bash_profile');
  recordedIn(box, `a\n${loader}\nb\n`);
  expect(installedLines(box, [{ line: loader, path: profile }])).toMatchObject({
    lines: linesOutcome({
      added: [{ line: loader, path: profile }],
      removed: [{ line: loader, path: box.rc }],
    }),
  });
  expect(readFileSync(box.rc, 'utf8')).toBe('a\nb\n');
  expect(readFileSync(profile, 'utf8')).toBe(`${loader}\n`);
  expect(ownerText(box)).toBe(committedLines([], [[profile, loader]]));
});

test('uninstall removes every line equal to the recorded text and keeps every other byte and the file', () => {
  const box = homeBox();
  writeFileSync(box.rc, '# top\r\n');
  installedLines(box, [{ line: loader, path: box.rc }]);
  writeFileSync(
    box.rc,
    `# top\r\n${loader}\r\nmiddle\r\n\r\n${loader}\r\n ${loader}\r\n${loader} # mine\r\n${loader}`,
  );
  expect(uninstalledLines(box)).toEqual({
    kept: [],
    lines: { noLongerHeld: [], released: [], removed: [{ line: loader, path: box.rc }] },
    removed: [],
    status: 'uninstalled',
  });
  expect(readFileSync(box.rc, 'utf8')).toBe(
    `# top\r\nmiddle\r\n\r\n ${loader}\r\n${loader} # mine\r\n`,
  );
  expect(existsSync(box.owner)).toBe(false);
});

test('uninstall reports a startup file that no longer holds the line, never removes a file it created, and keeps its parent', () => {
  const box = homeBox();
  const rc = join(box.home, 'zdot', '.zshrc');
  installedLines(box, [{ line: loader, path: rc }]);
  writeFileSync(rc, 'mine\n');
  expect(uninstalledLines(box)).toEqual({
    kept: [],
    lines: { noLongerHeld: [{ line: loader, path: rc }], released: [], removed: [] },
    removed: [],
    status: 'uninstalled',
  });
  expect(readFileSync(rc, 'utf8')).toBe('mine\n');
  installedLines(box, [{ line: loader, path: rc }]);
  uninstalledLines(box);
  expect(readFileSync(rc, 'utf8')).toBe('mine\n');
});

test('an uninstall of a startup file that is gone reports the line no longer held', () => {
  const box = homeBox();
  installedLines(box, [{ line: loader, path: box.rc }]);
  rmSync(box.rc);
  expect(uninstalledLines(box)).toMatchObject({
    lines: { noLongerHeld: [{ line: loader, path: box.rc }], released: [], removed: [] },
  });
  expect(existsSync(box.rc)).toBe(false);
});

test.skipIf(process.getuid?.() === 0)(
  'a released line is dropped from the plugin file and its startup file is neither read nor written, by an install or an uninstall',
  () => {
    const box = homeBox();
    const text = `a\n${loader}\n`;
    recordedIn(box, text);
    // A file no one may read throws on any read, so an outcome proves the module read none.
    chmodSync(box.rc, 0o000);
    const before = statSync(box.rc).mtimeMs;
    try {
      expect(installedLines(box, [], { release: [box.rc] })).toEqual({
        kept: [],
        lines: linesOutcome({ released: [{ line: loader, path: box.rc }] }),
        removed: [],
        status: 'installed',
        written: [],
      });
      expect(ownerText(box)).toBe(
        `${JSON.stringify({ format: 1, state: 'committed', directories: [], files: [] })}\n`,
      );
      expect(statSync(box.rc).mtimeMs).toBe(before);
      chmodSync(box.rc, 0o644);
      recordedIn(box, text);
      chmodSync(box.rc, 0o000);
      const recorded = statSync(box.rc).mtimeMs;
      expect(uninstalledLines(box, [box.rc])).toEqual({
        kept: [],
        lines: { noLongerHeld: [], released: [{ line: loader, path: box.rc }], removed: [] },
        removed: [],
        status: 'uninstalled',
      });
      expect(statSync(box.rc).mtimeMs).toBe(recorded);
    } finally {
      chmodSync(box.rc, 0o644);
    }
    expect(readFileSync(box.rc, 'utf8')).toBe(text);
    expect(existsSync(box.owner)).toBe(false);
  },
);

test('an uninstall of a recorded startup file in an encoding the module does not read throws a TypeError and changes nothing', () => {
  const box = homeBox();
  installedLines(box, [{ line: loader, path: box.rc }]);
  const before = ownerText(box);
  writeFileSync(box.rc, Buffer.from([0xfe, 0xff, 0x00, 0x61]));
  expect(() => uninstalledLines(box)).toThrow(
    new TypeError(`Startup file "${box.rc}" is not in an encoding the module reads.`),
  );
  expect(ownerText(box)).toBe(before);
});

// Reading startup lines

test('reading a plugin file returns its recorded startup lines, and a pending one what its files hold', () => {
  const box = homeBox();
  const profile = join(box.home, '.profile');
  expect(read(box)).toEqual({ files: [], status: 'read' });
  installedLines(box, [{ line: loader, path: box.rc }]);
  expect(read(box)).toEqual({ files: [], lines: [{ line: loader, path: box.rc }], status: 'read' });
  writeFileSync(box.rc, `${newer}\n`);
  writeFileSync(profile, `${loader}\n`);
  mkdirSync(box.record, { recursive: true });
  writeFileSync(
    box.owner,
    `${JSON.stringify({
      format: 1,
      state: 'pending',
      directories: [],
      files: [],
      lines: [
        { path: box.rc, prior: loader, intended: newer },
        { path: profile, prior: loader, intended: null },
        { path: join(box.home, '.bashrc'), prior: null, intended: loader },
      ],
    })}\n`,
  );
  const before = ownerText(box);
  expect(read(box)).toEqual({
    files: [],
    lines: [
      { line: newer, path: box.rc },
      { line: loader, path: profile },
    ],
    status: 'read',
  });
  expect(ownerText(box)).toBe(before);
});

test.each([
  ['a line with a line break', { path: '/home/me/.zshrc', line: 'a\nb' }],
  ['an empty line', { path: '/home/me/.zshrc', line: '' }],
  ['a relative path', { path: '.zshrc', line: 'a' }],
  ['no text', { path: '/home/me/.zshrc' }],
])('a plugin file whose startup line is %s is damaged', (_case, entry) => {
  const box = homeBox();
  mkdirSync(box.record);
  const text = `${JSON.stringify({ format: 1, state: 'committed', directories: [], files: [], lines: [entry] })}\n`;
  writeFileSync(box.owner, text);
  expect(read(box)).toEqual({ refused: { path: box.owner, reason: 'damaged' }, status: 'refused' });
  expect(installedLines(box, [])).toEqual({
    refused: [{ path: box.owner, reason: 'damaged' }],
    status: 'refused',
  });
});

test('reading a startup file tells whether it is there, a file, in an encoding the module reads, and holding the line', () => {
  const box = homeBox();
  expect(inspectStartupFile(box.rc, loader)).toEqual({ kind: 'absent' });
  symlinkSync(join(box.root, 'missing'), box.rc);
  expect(inspectStartupFile(box.rc, loader)).toEqual({ kind: 'not-file' });
  rmSync(box.rc);
  mkdirSync(box.rc);
  expect(inspectStartupFile(box.rc, loader)).toEqual({ kind: 'not-file' });
  rmSync(box.rc, { recursive: true });
  writeFileSync(box.rc, Buffer.from([0xfe, 0xff, 0x00, 0x61]));
  expect(inspectStartupFile(box.rc, loader)).toEqual({ kind: 'unknown-encoding' });
  writeFileSync(box.rc, `a\n${loader}\r\n`);
  expect(inspectStartupFile(box.rc, loader)).toEqual({
    encoding: 'utf8',
    holds: true,
    kind: 'text',
  });
  writeFileSync(box.rc, utf8WithMark('a\n'));
  expect(inspectStartupFile(box.rc, loader)).toEqual({
    encoding: 'utf8-bom',
    holds: false,
    kind: 'text',
  });
  writeFileSync(box.rc, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(loader, 'utf16le')]));
  expect(inspectStartupFile(box.rc, loader)).toEqual({ kind: 'unknown-encoding' });
});

// Startup lines from a process that stopped

/** The text a pending plugin's file records for the startup file `.zshrc`, read as recovery would. */
function recordedLines(box: Box) {
  const recorded = read(box);
  return recorded.status === 'read' ? (recorded.lines ?? []) : recorded;
}

test('a process killed after a first line is appended and before the commit leaves a pending file whose next run records the line', () => {
  const box = homeBox();
  writeFileSync(box.rc, 'a\n');
  const killed = inProcess({
    files: [],
    killAfterAppend: box.rc,
    lines: [{ line: loader, path: box.rc }],
    record: box.record,
  });
  expect(killed).toMatchObject({ status: null, stdout: '' });
  expect(JSON.parse(ownerText(box))).toMatchObject({
    lines: [{ intended: loader, path: box.rc, prior: null }],
    state: 'pending',
  });
  expect(readFileSync(box.rc, 'utf8')).toBe(`a\n${loader}\n`);
  expect(uninstalledLines(box)).toMatchObject({
    lines: { removed: [{ line: loader, path: box.rc }] },
  });
  expect(readFileSync(box.rc, 'utf8')).toBe('a\n');
});

test('a process killed before the append leaves a pending file whose next run records no line', () => {
  const box = homeBox();
  writeFileSync(box.rc, 'a\n');
  const killed = inProcess({
    files: [],
    killBeforeAppend: box.rc,
    lines: [{ line: loader, path: box.rc }],
    record: box.record,
  });
  expect(killed).toMatchObject({ status: null, stdout: '' });
  expect(JSON.parse(ownerText(box))).toMatchObject({ state: 'pending' });
  expect(uninstalledLines(box)).toEqual({ kept: [], removed: [], status: 'uninstalled' });
  expect(readFileSync(box.rc, 'utf8')).toBe('a\n');
});

test.each([
  ['before', 'killBeforeRename', loader],
  ['after', 'killAfterRename', newer],
])(
  'a process killed %s the rename that replaces a line leaves a pending file whose next run records the line the file holds',
  (_when, trap, kept) => {
    const box = homeBox();
    recordedIn(box, `a\n${loader}\nb\n`);
    const killed = inProcess({
      files: [],
      [trap]: realpathSync(box.rc),
      lines: [{ line: newer, path: box.rc }],
      record: box.record,
    });
    expect(killed).toMatchObject({ status: null, stdout: '' });
    expect(JSON.parse(ownerText(box))).toMatchObject({
      lines: [{ intended: newer, path: box.rc, prior: loader }],
      state: 'pending',
    });
    expect(recordedLines(box)).toEqual([{ line: kept, path: box.rc }]);
    expect(uninstalledLines(box)).toMatchObject({
      lines: { removed: [{ line: kept, path: box.rc }] },
    });
    expect(readFileSync(box.rc, 'utf8')).toBe('a\nb\n');
    expect(readdirSync(box.home)).toEqual(['.zshrc']);
  },
);

test('two installs appending different lines to one startup file at once leave both', async () => {
  const box = homeBox();
  writeFileSync(box.rc, '# mine\n');
  const count = 12;
  const lines = Array.from({ length: count }, (_entry, index) => `${loader} ${index}`);
  const children = lines.map((line, index) =>
    start(fixture, [
      JSON.stringify({
        files: [],
        lines: [{ line, path: box.rc }],
        plugin: `completion${index}`,
        record: box.record,
      }),
    ]),
  );
  const completions = await Promise.all(children.map(({ exit }) => exit));
  expect(completions.map(({ status }) => status)).toEqual(lines.map(() => 0));
  const held = readFileSync(box.rc, 'utf8').split('\n');
  expect(held[0]).toBe('# mine');
  expect(held.slice(1, -1).toSorted()).toEqual(lines.toSorted());
}, 60_000);

test('a run whose missing startup file another run creates first appends its line after the other’s', () => {
  const box = homeBox();
  const other = `${loader} other`;
  const result = inProcess({
    createBeforeCreate: { content: `${other}\n`, path: box.rc },
    files: [],
    lines: [{ line: loader, path: box.rc }],
    record: box.record,
  });
  expect(result.status).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({
    lines: { added: [{ line: loader, path: box.rc }] },
    status: 'installed',
  });
  expect(readFileSync(box.rc, 'utf8')).toBe(`${other}\n${loader}\n`);
  expect(recordedLines(box)).toEqual([{ line: loader, path: box.rc }]);
});

test('a run whose missing startup file another run creates first with the same line leaves the line there once', () => {
  const box = homeBox();
  const result = inProcess({
    createBeforeCreate: { content: `${loader}\n`, path: box.rc },
    files: [],
    lines: [{ line: loader, path: box.rc }],
    record: box.record,
  });
  expect(result.status).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({
    lines: { added: [{ line: loader, path: box.rc }] },
    status: 'installed',
  });
  expect(readFileSync(box.rc, 'utf8')).toBe(`${loader}\n`);
  expect(recordedLines(box)).toEqual([{ line: loader, path: box.rc }]);
});

test('a line another run appends to a startup file this run has just created lands whole beside this run’s own', () => {
  const box = homeBox();
  const other = `${loader} other`;
  const result = inProcess({
    appendAfterCreate: { content: `${other}\n`, path: box.rc },
    files: [],
    lines: [{ line: loader, path: box.rc }],
    record: box.record,
  });
  expect(result.status).toBe(0);
  expect(readFileSync(box.rc, 'utf8')).toBe(`${other}\n${loader}\n`);
  expect(statSync(box.rc).mode & 0o777).toBe(0o644);
  expect(readdirSync(box.home)).toEqual(['.zshrc']);
});

test('a process killed before the rename that removes a line leaves a pending file whose next run records the line the file still holds', () => {
  const box = homeBox();
  recordedIn(box, `a\n${loader}\n`);
  const killed = inProcess({
    files: [],
    killBeforeRename: realpathSync(box.rc),
    record: box.record,
  });
  expect(killed).toMatchObject({ status: null, stdout: '' });
  expect(readFileSync(box.rc, 'utf8')).toBe(`a\n${loader}\n`);
  expect(recordedLines(box)).toEqual([{ line: loader, path: box.rc }]);
});

test('a process killed while it keeps a recorded line the file holds leaves a pending file whose next run records the line', () => {
  const box = homeBox();
  recordedIn(box, `a\n${loader}\n`);
  const killed = inProcess({
    files: [{ content: 'test', path: box.first }],
    killAfterRename: box.first,
    lines: [{ line: loader, path: box.rc }],
    record: box.record,
  });
  expect(killed).toMatchObject({ status: null, stdout: '' });
  expect(JSON.parse(ownerText(box))).toMatchObject({ state: 'pending' });
  expect(recordedLines(box)).toEqual([{ line: loader, path: box.rc }]);
});

test('a process killed before it creates a startup file leaves a pending file whose next run records no line', () => {
  const box = homeBox();
  const rc = join(box.home, 'zdot', '.zshrc');
  const killed = inProcess({
    files: [],
    killBeforeMkdir: dirname(rc),
    lines: [{ line: loader, path: rc }],
    record: box.record,
  });
  expect(killed).toMatchObject({ status: null, stdout: '' });
  expect(JSON.parse(ownerText(box))).toMatchObject({ state: 'pending' });
  expect(uninstalledLines(box)).toEqual({ kept: [], removed: [], status: 'uninstalled' });
  expect(existsSync(rc)).toBe(false);
  expect(existsSync(box.owner)).toBe(false);
});

test('recovery removes the leftover staging files beside a linked startup file’s real file', () => {
  const box = homeBox();
  const dotfiles = join(box.root, 'dotfiles');
  mkdirSync(dotfiles);
  const real = join(dotfiles, 'zshrc');
  writeFileSync(real, `a\n${loader}\n`);
  symlinkSync(real, box.rc);
  mkdirSync(box.record, { recursive: true });
  writeFileSync(
    box.owner,
    `${JSON.stringify({
      directories: [],
      files: [],
      format: 1,
      lines: [{ intended: newer, path: box.rc, prior: loader }],
      state: 'pending',
    })}\n`,
  );
  // A rewrite stages beside the real file, which the link names, so its leftover sits there.
  writeFileSync(join(dotfiles, '.zshrc.0123456789abcdef.loom-staging'), 'partial');
  expect(uninstalledLines(box)).toMatchObject({ status: 'uninstalled' });
  expect(readdirSync(dotfiles)).toEqual(['zshrc']);
});

// Registrations

const mcpCommand = ['/home/me/.local/bin/notes', 'mcp'];

test('a pending registration is written and a committed one replaces it, as the contract spells them', () => {
  const box = sandbox();
  const request = { log, plugin: 'mcp.claude', record: box.record };
  const file = join(box.record, 'mcp.claude.json');
  writePendingRegistration({ ...request, intended: mcpCommand, name: 'notes', prior: undefined });
  expect(readFileSync(file, 'utf8')).toBe(
    '{"format":1,"state":"pending","directories":[],"files":[],"registrations":[{"name":"notes","prior":null,"intended":["/home/me/.local/bin/notes","mcp"]}]}\n',
  );
  writeCommittedRegistration({ ...request, command: mcpCommand, name: 'notes' });
  expect(readFileSync(file, 'utf8')).toBe(
    '{"format":1,"state":"committed","directories":[],"files":[],"registrations":[{"name":"notes","command":["/home/me/.local/bin/notes","mcp"]}]}\n',
  );
  expect(readRegistration(request)).toEqual({
    registration: { command: mcpCommand, name: 'notes' },
    status: 'read',
  });
  expect(readdirSync(box.record)).toEqual(['mcp.claude.json']);
});

test('a pending registration resolves to its intended command line, or its prior one when removing', () => {
  const box = sandbox();
  const request = { log, plugin: 'mcp.codex', record: box.record };
  writePendingRegistration({
    ...request,
    intended: mcpCommand,
    name: 'notes',
    prior: ['/old', 'mcp'],
  });
  expect(readRegistration(request)).toMatchObject({ registration: { command: mcpCommand } });
  writePendingRegistration({
    ...request,
    intended: undefined,
    name: 'notes',
    prior: ['/old', 'mcp'],
  });
  expect(readRegistration(request)).toMatchObject({ registration: { command: ['/old', 'mcp'] } });
  writePendingRegistration({ ...request, intended: undefined, name: 'notes', prior: undefined });
  expect(readRegistration(request)).toEqual({ registration: undefined, status: 'read' });
});

test('a missing plugin file lists no registration, and deleting one removes it', () => {
  const box = sandbox();
  const request = { log, plugin: 'mcp.codex', record: box.record };
  expect(readRegistration(request)).toEqual({ registration: undefined, status: 'read' });
  writeCommittedRegistration({ ...request, command: mcpCommand, name: 'notes' });
  deletePluginFile(request);
  expect(existsSync(join(box.record, 'mcp.codex.json'))).toBe(false);
  expect(() => deletePluginFile(request)).not.toThrow();
});

test.each([
  ['not JSON', '{nope'],
  ['an array', '[]'],
  [
    'an empty command line',
    '{"format":1,"state":"committed","directories":[],"files":[],"registrations":[{"name":"notes","command":[]}]}',
  ],
  [
    'a command word that is not text',
    '{"format":1,"state":"committed","directories":[],"files":[],"registrations":[{"name":"notes","command":["a",1]}]}',
  ],
  [
    'a pending entry without intended',
    '{"format":1,"state":"pending","directories":[],"files":[],"registrations":[{"name":"notes","prior":null}]}',
  ],
])('a plugin file with %s refuses as damaged', (_label, text) => {
  const box = sandbox();
  mkdirSync(box.record, { recursive: true });
  writeFileSync(join(box.record, 'mcp.claude.json'), text);
  expect(readRegistration({ plugin: 'mcp.claude', record: box.record })).toMatchObject({
    refused: { reason: 'damaged' },
    status: 'refused',
  });
});

test('a plugin file of an unknown format refuses', () => {
  const box = sandbox();
  mkdirSync(box.record, { recursive: true });
  writeFileSync(join(box.record, 'mcp.claude.json'), '{"format":3}');
  expect(readRegistration({ plugin: 'mcp.claude', record: box.record })).toMatchObject({
    refused: { reason: 'unknown-format' },
    status: 'refused',
  });
});

test('a file with no registrations member still reads, and an install of files writes none', () => {
  const box = sandbox();
  installed(box, [{ content: 'test', path: box.first }]);
  expect(JSON.parse(ownerText(box))).not.toHaveProperty('registrations');
  expect(readRegistration({ plugin: 'skill', record: box.record })).toEqual({
    registration: undefined,
    status: 'read',
  });
});
