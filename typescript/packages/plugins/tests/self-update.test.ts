/*
 * Acceptance plan for the self-update plugin (docs/plugins/self-update.md#self-update-plugin).
 *
 * The plugin is proven when in-process tests under Node and Bun produce these results. Each fixture
 * sets `HOME` and `XDG_STATE_HOME` to temporary directories and runs an application that installs
 * `selfUpdate()` through `run({ process: mockProcess({ release }) })`, whose installation names a binary in a
 * temporary directory and whose record lies where `applicationDirectory` resolves for that
 * environment, with a scoped fake that replaces `fetch` with a fake GitHub that serves fixture
 * releases, redirects asset downloads to another HTTPS host as GitHub does, and records each
 * request:
 *
 * - Updating. Under umask `077`, in a real process because a real process owns the umask, a binary
 *   with mode `755` at `1.4.2` on `stable` fetches `releases/latest`, `SHA256SUMS`, and the asset
 *   of the latest release, replaces the file with the asset's bytes and mode `755`, rewrites
 *   `install.json` with the pinned bytes and the new digest, prints the update line, calls `afterReplace` once with `1.4.2`, the new version, and
 *   the recorded path, and exits 0. A leftover staging file from an earlier run is gone afterwards.
 * - Channels. A binary at `1.6.0-next.1` resolves the highest `next` or stable release in the feed,
 *   passing over a `beta` release, a tag that is not a version, and a higher `next` tag whose
 *   `SHA256SUMS` answers `404`, and moves to a stable `1.6.0` that outranks it. `--channel next`
 *   from a stable binary installs the newest `next` release, and `--channel stable` from
 *   `1.6.0-next.1` with `1.5.0` latest prints the newer-only line. A repository named `Acme/Notes`
 *   in the release facts matches feed links for `acme/notes`, and one GitHub redirects to
 *   `acme/notes2` resolves and downloads from `acme/notes2` on both channels. A `releases/latest`
 *   that redirects to `/releases` fails with the no-release sentence.
 * - Versions. `1.4.0` and `v1.4.0` install `v1.4.0` from a binary at `1.5.0`, and the running
 *   version prints that it is already installed. `--channel next 1.4.0`, `1.x`, and `--channel 01`,
 *   which SemVer forbids as an identifier, exit 2, and `--channel 1` follows the channel a version
 *   such as `2.0.0-1` derives.
 * - Newer only and `--check`. The latest release equal to the running version replaces nothing and
 *   calls no hook. `--check` prints the pinned lines for a channel, for a named version, and for
 *   the running version named, requests `SHA256SUMS` and no binary, writes nothing, and calls no
 *   hook.
 * - Package managers. Ordinary `self-update` and `--check` exit 1 with the pinned sentence
 *   for Homebrew, npm, pnpm, Bun, and Yarn installations. Homebrew names `brew upgrade notes-cli`.
 *   The others name their global install command for a named version without the leading `v`,
 *   a selected or running prerelease channel, or `latest` for stable. With no usable package
 *   name or dist-tag, the refusal names the manager. The Command makes no request or write and
 *   refuses before checking the asset or record directory. A matching script record whose path
 *   resolves into a Cellar or a manager's global root gives that manager's refusal.
 * - Refusals. A run with no release group, no asset, no installation, an unknown method, an
 *   unresolvable record directory, a missing file, a symbolic link at the recorded path, a file
 *   whose digest changed, and a read-only directory each exit 1 with the pinned sentence, make no
 *   request, and leave the binary and `install.json` byte for byte. A digest mismatch, no
 *   `SHA256SUMS` line for the asset, two lines with different digests, a `404` for a named version,
 *   a `503`, a redirect to `http:`, 21 redirects, a request that gets no response, and a staging
 *   write that fails each exit 1 with the pinned sentence and leave the binary, `install.json`, and
 *   no staging file. A channel with no release in the feed exits 1.
 * - Cancellation. A run aborted during the asset download exits 130, writes no download failure
 *   sentence, and leaves the binary, `install.json`, and no staging file. A run aborted after the
 *   rename writes the record and the update line, calls the hook with an aborted signal, and exits
 *   130.
 * - The hook. An `afterReplace` that throws exits 1 through the ordinary failure path after the
 *   update line, with the new binary and record in place, and the hook reads the run's host and
 *   signal.
 * - Tag prefixes (ADR-0229). In `acme/tools`, whose latest release is `notes/v1.5.1`, `notes` built
 *   with the prefix `notes/` resolves it through `releases/latest` alone, and `sync`, built with
 *   `sync/`, reads the feed, passes over `notes%2F` links and a bare `v9.0.0`, and installs from
 *   `releases/download/sync/v1.5.1/`, every sentence and `-v` line naming `sync/v1.5.1`. A first page
 *   of ten `notes/` links leads to `releases.atom?after=notes%2Fv1.1.0`, the `SHA256SUMS` requests
 *   coming before the `Resolved` line at `-vv`. Eleven pages with no `sync/` tag end after ten feed
 *   requests, and a page with no link ends the lookup. `--channel next` takes the highest `sync/`
 *   tag on the first page that holds one. A named version, with or without its `v`, installs from
 *   its prefixed tag, and a `404` names that tag. An application with no prefix passes over a
 *   prefixed latest release and requests no feed.
 * - Packaging. `pnpm check:packed` resolves `@loomcli/plugins/self-update` from the packed tarball
 *   under Node and Bun.
 */

import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { ReleaseFacts } from '@loomcli/core';
import { afterEach, expect, test } from 'vite-plus/test';

import { invoke } from '../../../scripts/test-process.js';
import {
  channelOf,
  compareVersions,
  parseVersion,
  versionOfTag,
} from '../src/self-update/version.js';
import { runSelfUpdate } from './fixtures/self-update-mock.ts';

const asset = 'notes-linux-x64';
const oldBytes = 'notes 1.4.2 binary\n';

function digestOf(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/** One release the fake GitHub serves: its binary's bytes and a `SHA256SUMS` that lists them. */
interface FakeRelease {
  readonly sums: string | null;
  readonly assets: Record<string, string>;
}

function githubRelease(
  version: string,
  bytes = `notes ${version} binary\n`,
): [string, FakeRelease] {
  return [`v${version}`, { assets: { [asset]: bytes }, sums: `${digestOf(bytes)}  ${asset}\n` }];
}

interface GitHub {
  readonly repository: string;
  /** Feed entries that link another repository's tag pages. */
  readonly foreign?: readonly { readonly owner: string; readonly tag: string }[];
  readonly renamedFrom?: string;
  readonly latest: string | null;
  readonly feed: readonly string[];
  readonly releases: Record<string, FakeRelease>;
}

const defaultGitHub: GitHub = {
  feed: ['v1.5.0', 'v1.4.2'],
  latest: 'v1.5.0',
  releases: Object.fromEntries([
    githubRelease('1.5.0'),
    githubRelease('1.4.2', oldBytes),
    githubRelease('1.4.0'),
  ]),
  repository: 'acme/notes',
};

/** A sandbox: the home, the state directory, and the install directory holding the binary. */
interface Sandbox {
  readonly root: string;
  readonly home: string;
  readonly state: string;
  readonly bin: string;
  readonly binary: string;
  readonly record: string;
  readonly requests: string;
  readonly hookLog: string;
}

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    chmodTree(root);
    rmSync(root, { force: true, recursive: true });
  }
});

/** Makes every directory under `root` writable, so a test that made one read-only can clean up. */
function chmodTree(root: string): void {
  if (!existsSync(root) || lstatSync(root).isSymbolicLink()) {
    return;
  }
  if (statSync(root).isDirectory()) {
    chmodSync(root, 0o755);
    for (const entry of readdirSync(root)) {
      chmodTree(join(root, entry));
    }
  }
}

/** A sandbox for the application `name`, whose binary and record carry that name. */
function sandbox(name = 'notes'): Sandbox {
  const root = mkdtempSync(join(tmpdir(), 'loom-self-update-'));
  roots.push(root);
  const home = join(root, 'home');
  const state = join(root, 'state');
  const bin = join(root, 'bin');
  for (const directory of [home, state, bin, join(state, name, 'installation')]) {
    mkdirSync(directory, { recursive: true });
  }
  const binary = join(bin, name);
  writeFileSync(binary, oldBytes, { mode: 0o755 });
  chmodSync(binary, 0o755);
  const record = join(state, name, 'installation', 'install.json');
  writeFileSync(record, recordLine(binary, oldBytes));
  return {
    bin,
    binary,
    home,
    hookLog: join(root, 'hook.jsonl'),
    record,
    requests: join(root, 'requests.txt'),
    root,
    state,
  };
}

/** The line the installation record holds for a binary at `path` with these bytes. */
function recordLine(path: string, bytes: string): string {
  // The members keep the record's order, which an object literal would not survive formatting in.
  return `{"format":1,"method":"script","path":${JSON.stringify(path)},"digest":"sha256:${digestOf(bytes)}"}\n`;
}

interface Scenario {
  /** The application's name, `notes` when it is not named. */
  readonly name?: string;
  /** Installs the verbose plugin, so `-v` and `-vv` show the run's lines. */
  readonly verbose?: boolean;
  readonly version?: string;
  readonly release?: ReleaseFacts['release'] | undefined;
  readonly installation?: ReleaseFacts['installation'] | undefined;
  readonly github?: Partial<GitHub>;
  readonly rules?: Record<string, string | number | { readonly hops: number }>;
  readonly hook?: 'record' | 'throw';
  readonly abortAfterRename?: boolean;
  readonly env?: Record<string, string>;
  readonly umask?: number;
}

/** The release facts a binary at `version` reads, recorded at the sandbox's binary. */
function facts(box: Sandbox, version: string, overrides: Scenario = {}): ReleaseFacts {
  const [, prerelease = ''] = version.split('-');
  const channel = version.includes('-') ? (prerelease.split('.')[0] ?? 'stable') : 'stable';
  const installation =
    'installation' in overrides
      ? overrides.installation
      : { digest: `sha256:${digestOf(oldBytes)}`, method: 'script', path: box.binary };
  const release =
    'release' in overrides
      ? overrides.release
      : { asset, channel, repository: 'acme/notes', version };
  return {
    build: 'distributed',
    ...(installation === undefined ? {} : { installation }),
    ...(release === undefined ? {} : { release }),
  };
}

const fixture = new URL('fixtures/self-update-run.mjs', import.meta.url);

/**
 * Runs `notes self-update ...argv` in the sandbox, its fake GitHub built from the scenario. A run
 * under a scenario's umask is a real process, because a real process owns the umask; every other
 * run is in-process.
 */
async function run(box: Sandbox, argv: string[], scenario: Scenario = {}) {
  const env = { HOME: box.home, XDG_STATE_HOME: box.state, ...scenario.env };
  const release = facts(box, scenario.version ?? '1.4.2', scenario);
  const application = {
    abortAfterRename: scenario.abortAfterRename,
    github: { ...defaultGitHub, ...scenario.github },
    hook: scenario.hook ?? 'record',
    hookLog: box.hookLog,
    name: scenario.name,
    release,
    requests: box.requests,
    rules: scenario.rules,
    verbose: scenario.verbose,
  };
  if (scenario.umask !== undefined) {
    const file = join(box.root, 'scenario.json');
    writeFileSync(file, JSON.stringify({ ...application, env }));
    return invoke(fixture, [file, 'self-update', ...argv], {
      env: { FIXTURE_UMASK: scenario.umask.toString(8) },
    });
  }
  return await runSelfUpdate(application, {
    argv: ['self-update', ...argv],
    env,
    home: env.HOME,
    release,
  });
}

function requests(box: Sandbox): string[] {
  return existsSync(box.requests) ? readFileSync(box.requests, 'utf8').trim().split('\n') : [];
}

function hookCalls(box: Sandbox): unknown[] {
  return existsSync(box.hookLog)
    ? readFileSync(box.hookLog, 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line))
    : [];
}

function stagingFiles(directory: string): string[] {
  return readdirSync(directory).filter((name) => name.endsWith('.loom-staging'));
}

/** The binary and the record, read back to show a run left them alone. */
function untouched(box: Sandbox): void {
  expect(readFileSync(box.binary, 'utf8')).toBe(oldBytes);
  expect(readFileSync(box.record, 'utf8')).toBe(recordLine(box.binary, oldBytes));
  expect(stagingFiles(box.bin)).toEqual([]);
}

/** The lines a run wrote to stderr, each with any lane glyph and the space after it removed. */
function lines(stderr: string): string[] {
  return stderr
    .trim()
    .split('\n')
    .map((line) => line.replace(/^\P{ASCII} /u, ''));
}

test('a stable binary updates to the latest release, keeps its mode, rewrites the record, and calls the hook', async () => {
  const box = sandbox();
  writeFileSync(join(box.bin, '.notes.0123456789abcdef.loom-staging'), 'leftover');
  const recordStaging = join(
    box.state,
    'notes',
    'installation',
    '.install.json.0123456789abcdef.loom-staging',
  );
  writeFileSync(recordStaging, 'leftover');
  const result = await run(box, [], { umask: 0o077 });
  expect(result.status).toBe(0);
  expect(lines(result.stderr)).toEqual([
    'Downloading notes-linux-x64 from v1.5.0 of acme/notes.',
    'Updated notes from 1.4.2 to 1.5.0.',
  ]);
  expect(result.stdout).toBe('');
  expect(readFileSync(box.binary, 'utf8')).toBe('notes 1.5.0 binary\n');
  expect(statSync(box.binary).mode & 0o777).toBe(0o755);
  expect(readFileSync(box.record, 'utf8')).toBe(recordLine(box.binary, 'notes 1.5.0 binary\n'));
  expect(existsSync(recordStaging)).toBe(false);
  // The record keeps the mode the installer script's mktemp gives it.
  expect(statSync(box.record).mode & 0o777).toBe(0o600);
  expect(stagingFiles(box.bin)).toEqual([]);
  expect(hookCalls(box)).toEqual([
    { aborted: false, current: '1.5.0', host: '1.4.2', path: box.binary, previous: '1.4.2' },
  ]);
  expect(requests(box)).toEqual([
    'https://github.com/acme/notes/releases/latest',
    'https://github.com/acme/notes/releases/download/v1.5.0/SHA256SUMS',
    'https://release-assets.example/v1.5.0/SHA256SUMS',
    'https://github.com/acme/notes/releases/download/v1.5.0/notes-linux-x64',
    'https://release-assets.example/v1.5.0/notes-linux-x64',
  ]);
});

const channelGitHub: Partial<GitHub> = {
  feed: ['v1.7.0-next.1', 'v1.6.0-beta.1', 'nightly', 'v1.6.0', 'v1.6.0-next.2', 'v1.5.0'],
  latest: 'v1.5.0',
  releases: Object.fromEntries([
    githubRelease('1.6.0'),
    githubRelease('1.6.0-next.2'),
    githubRelease('1.6.0-beta.1'),
    githubRelease('1.5.0'),
  ]),
};

test('a prerelease binary follows its channel past a tag with no release onto a stable release that outranks it', async () => {
  const box = sandbox();
  const result = await run(box, [], { github: channelGitHub, version: '1.6.0-next.1' });
  expect(result.status).toBe(0);
  expect(lines(result.stderr).at(-1)).toBe('Updated notes from 1.6.0-next.1 to 1.6.0.');
  expect(readFileSync(box.binary, 'utf8')).toBe('notes 1.6.0 binary\n');
  expect(requests(box).slice(0, 3)).toEqual([
    'https://github.com/acme/notes/releases.atom',
    'https://github.com/acme/notes/releases/download/v1.7.0-next.1/SHA256SUMS',
    'https://github.com/acme/notes/releases/download/v1.6.0/SHA256SUMS',
  ]);
});

test('--channel next moves a stable binary onto the newest next release', async () => {
  const box = sandbox();
  const result = await run(box, ['--channel', 'next'], {
    github: { ...channelGitHub, feed: ['v1.6.0-next.2', 'v1.5.0'] },
  });
  expect(result.status).toBe(0);
  expect(lines(result.stderr).at(-1)).toBe('Updated notes from 1.4.2 to 1.6.0-next.2.');
});

test('--channel stable from a newer prerelease replaces nothing and names the older version', async () => {
  const box = sandbox();
  const result = await run(box, ['--channel', 'stable'], { version: '1.6.0-next.1' });
  expect(result.status).toBe(0);
  expect(lines(result.stderr)).toEqual([
    'notes 1.6.0-next.1 is newer than the newest release on the stable channel, 1.5.0. Name that version to install it: notes self-update 1.5.0.',
  ]);
  untouched(box);
  expect(hookCalls(box)).toEqual([]);
});

test('a repository named in another case matches the feed, and a renamed one resolves and downloads from its new name', async () => {
  const cased = sandbox();
  const result = await run(cased, [], {
    github: { ...channelGitHub, feed: ['v1.6.0-next.2'] },
    release: { asset, channel: 'next', repository: 'Acme/Notes', version: '1.6.0-next.1' },
  });
  expect(result.status).toBe(0);
  expect(readFileSync(cased.binary, 'utf8')).toBe('notes 1.6.0-next.2 binary\n');

  for (const version of ['1.4.2', '1.6.0-next.1']) {
    const box = sandbox();
    const moved = await run(box, [], {
      github: {
        ...channelGitHub,
        feed: ['v1.6.0-next.2', 'v1.5.0'],
        renamedFrom: 'acme/notes',
        repository: 'acme/notes2',
      },
      version,
    });
    expect(moved.status).toBe(0);
    expect(lines(moved.stderr)[0]).toMatch(/ of acme\/notes2\.$/u);
    // Only the first request names the old repository; every later one uses the name GitHub gave.
    const [first, ...later] = requests(box);
    expect(first).toMatch(/^https:\/\/github\.com\/acme\/notes\//u);
    expect(later.filter((url) => url.startsWith('https://github.com/acme/notes/'))).toEqual([]);
  }
});

test('a repository with no stable release and a channel with none in the feed fail with the no-release sentence', async () => {
  const box = sandbox();
  const stable = await run(box, [], { github: { latest: null } });
  expect(stable.status).toBe(1);
  expect(stable.stderr).toBe(
    'notes found no release on the stable channel of acme/notes. Name a version to install, such as notes self-update 1.4.0.\n',
  );
  // A prerelease channel also takes stable releases, so the feed holds neither.
  const next = await run(box, ['--channel', 'rc'], { github: { feed: ['v1.6.0-beta.1'] } });
  expect(next.status).toBe(1);
  expect(next.stderr).toBe(
    'notes found no release on the rc channel of acme/notes. Name a version to install, such as notes self-update 1.4.0.\n',
  );
  untouched(box);
});

test('a named version installs in either direction, with or without its v', async () => {
  for (const named of ['1.4.0', 'v1.4.0']) {
    const box = sandbox();
    const result = await run(box, [named]);
    expect(result.status).toBe(0);
    expect(lines(result.stderr).at(-1)).toBe('Updated notes from 1.4.2 to 1.4.0.');
    expect(readFileSync(box.binary, 'utf8')).toBe('notes 1.4.0 binary\n');
    expect(requests(box)[0]).toBe(
      'https://github.com/acme/notes/releases/download/v1.4.0/SHA256SUMS',
    );
  }
});

test('the running version, newest or named, replaces nothing and calls no hook', async () => {
  const box = sandbox();
  const newest = await run(box, [], { github: { latest: 'v1.4.2' } });
  expect(newest.status).toBe(0);
  expect(lines(newest.stderr)).toEqual([
    'notes 1.4.2 is the newest release on the stable channel.',
  ]);
  const named = await run(box, ['1.4.2']);
  expect(named.status).toBe(0);
  expect(lines(named.stderr)).toEqual(['notes 1.4.2 is already installed.']);
  untouched(box);
  expect(hookCalls(box)).toEqual([]);
});

test('--check reports what an update would do, requests SHA256SUMS and no binary, and writes nothing', async () => {
  const box = sandbox();
  const channel = await run(box, ['--check']);
  expect(channel.status).toBe(0);
  expect(lines(channel.stderr)).toEqual([
    'notes can update from 1.4.2 to 1.5.0 on the stable channel.',
  ]);
  const named = await run(box, ['--check', '1.4.0']);
  expect(lines(named.stderr)).toEqual(['notes can install 1.4.0 in place of 1.4.2.']);
  const running = await run(box, ['--check', '1.4.2']);
  expect(lines(running.stderr)).toEqual(['notes 1.4.2 is already installed.']);
  expect(requests(box)).toContain(
    'https://github.com/acme/notes/releases/download/v1.4.2/SHA256SUMS',
  );
  expect(requests(box).filter((url) => url.endsWith(asset))).toEqual([]);
  expect(requests(box)).toContain(
    'https://github.com/acme/notes/releases/download/v1.5.0/SHA256SUMS',
  );
  untouched(box);
  expect(hookCalls(box)).toEqual([]);
});

test.each([
  [['--channel', 'next', '1.4.0'], 'Option "--channel" cannot be given with a version.'],
  [['1.x'], 'version'],
  [['--channel', '01'], 'channel'],
])('self-update %j is a usage error', async (argv, fragment) => {
  const box = sandbox();
  const result = await run(box, argv);
  expect(result.status).toBe(2);
  expect(result.stderr).toContain(fragment);
  expect(requests(box)).toEqual([]);
});

test('--channel 1 follows the channel a version such as 2.0.0-1 derives', async () => {
  const box = sandbox();
  const result = await run(box, ['--channel', '1'], {
    github: { feed: ['v2.0.0-1'], releases: Object.fromEntries([githubRelease('2.0.0-1')]) },
  });
  expect(result.status).toBe(0);
  expect(readFileSync(box.binary, 'utf8')).toBe('notes 2.0.0-1 binary\n');
});

/** A refusal: the sentence it pins and the scenario that reaches it. */
const refusals: [string, (box: Sandbox) => Scenario, string][] = [
  [
    'no release group',
    () => ({ release: undefined }),
    'notes was not built as a release binary, so it cannot update itself. Update it the way you installed it.',
  ],
  [
    'no asset',
    () => ({ release: { channel: 'stable', repository: 'acme/notes', version: '1.4.2' } }),
    'notes was not built as a release binary, so it cannot update itself. Update it the way you installed it.',
  ],
  [
    'a relative HOME',
    () => ({ env: { HOME: 'home', XDG_STATE_HOME: '' } }),
    'notes cannot find its installation record because HOME is not an absolute path. Set HOME to an absolute path, then run self-update again.',
  ],
  [
    'no installation',
    () => ({ installation: undefined }),
    'notes was installed some other way, so self-update cannot replace it. Update it the way you installed it.',
  ],
  [
    'an unknown installation method',
    (box) => ({
      installation: { digest: `sha256:${digestOf(oldBytes)}`, method: 'other', path: box.binary },
    }),
    'notes was installed some other way, so self-update cannot replace it. Update it the way you installed it.',
  ],
];

test.each(refusals)(
  'a run with %s refuses before any request',
  async (_label, scenario, sentence) => {
    const box = sandbox();
    const result = await run(box, [], scenario(box));
    expect(result.status).toBe(1);
    expect(result.stderr).toBe(`${sentence}\n`);
    expect(requests(box)).toEqual([]);
    untouched(box);
  },
);

test.each([
  { argv: [], channel: 'stable', suffix: 'latest', version: '1.4.2' },
  { argv: ['1.4.2'], channel: 'stable', suffix: '1.4.2', version: '1.4.2' },
  { argv: ['v1.4.2'], channel: 'stable', suffix: '1.4.2', version: '1.4.2' },
  { argv: ['--channel', 'next'], channel: 'stable', suffix: 'next', version: '1.4.2' },
  { argv: ['--check'], channel: 'next', suffix: 'next', version: '1.6.0-next.1' },
  { argv: [], channel: 'next', suffix: 'next', version: '1.6.0-next.1' },
  { argv: ['--channel', 'stable'], channel: 'next', suffix: 'latest', version: '1.6.0-next.1' },
  { argv: [], channel: '0', version: '1.1.0-0' },
  { argv: [], channel: '1', version: '1.1.0-1' },
  { argv: ['--channel', 'x'], channel: 'stable', version: '1.4.2' },
  { argv: [], channel: 'X', version: '1.1.0-X' },
  { argv: [], channel: '*', version: '1.4.2' },
  { argv: [], channel: 'v1', version: '1.1.0-v1' },
  { argv: [], channel: 'v01', version: '1.1.0-v01' },
  { argv: [], channel: 'vx', version: '1.1.0-vx' },
  { argv: [], channel: 'v1-preview', suffix: 'v1-preview', version: '1.1.0-v1-preview' },
  { argv: ['1.1.0-0'], channel: '0', suffix: '1.1.0-0', version: '1.1.0-0' },
])(
  'npm refuses $argv on $channel with suffix $suffix',
  async ({ argv, channel, version, suffix }) => {
    const box = sandbox();
    const result = await run(box, argv, {
      env: { HOME: 'home', XDG_STATE_HOME: '' },
      installation: { method: 'npm', path: box.binary },
      release: { channel, npmPackage: '@acme/notes', repository: 'acme/notes', version },
    });
    const correction =
      suffix === undefined ? 'Update it with npm.' : `Run npm install -g @acme/notes@${suffix}.`;
    expect(result).toMatchObject({
      status: 1,
      stderr: `notes was installed with npm, so self-update cannot replace it. ${correction}\n`,
    });
    expect(requests(box)).toEqual([]);
    untouched(box);
  },
);

test.each(
  [
    { install: 'pnpm add -g', manager: 'pnpm', method: 'pnpm' },
    { install: 'bun add -g', manager: 'Bun', method: 'bun' },
    { install: 'yarn global add', manager: 'Yarn', method: 'yarn' },
  ].flatMap(({ install, manager, method }) =>
    [
      {
        argv: [],
        channel: 'stable',
        npmPackage: '@acme/notes',
        suffix: 'latest',
        version: '1.4.2',
      },
      {
        argv: ['v1.4.2'],
        channel: 'stable',
        npmPackage: '@acme/notes',
        suffix: '1.4.2',
        version: '1.4.2',
      },
      {
        argv: ['--channel', 'next'],
        channel: 'stable',
        npmPackage: '@acme/notes',
        suffix: 'next',
        version: '1.4.2',
      },
      {
        argv: [],
        channel: 'next',
        npmPackage: '@acme/notes',
        suffix: 'next',
        version: '1.6.0-next.1',
      },
      {
        argv: ['--check'],
        channel: 'next',
        npmPackage: '@acme/notes',
        suffix: 'next',
        version: '1.6.0-next.1',
      },
      { argv: ['--channel', 'v1'], channel: 'stable', npmPackage: '@acme/notes', version: '1.4.2' },
      { argv: [], channel: 'stable', version: '1.4.2' },
    ].map(({ argv, channel, npmPackage, suffix, version }) => ({
      argv,
      channel,
      install,
      manager,
      method,
      npmPackage,
      suffix,
      version,
    })),
  ),
)(
  '$manager refuses $argv on $channel with package $npmPackage and suffix $suffix',
  async ({ argv, channel, install, manager, method, npmPackage, suffix, version }) => {
    const box = sandbox();
    const result = await run(box, argv, {
      env: { HOME: 'home', XDG_STATE_HOME: '' },
      installation: { method, path: box.binary },
      release: {
        channel,
        ...(npmPackage === undefined ? {} : { npmPackage }),
        repository: 'acme/notes',
        version,
      },
    });
    const correction =
      suffix === undefined ? `Update it with ${manager}.` : `Run ${install} @acme/notes@${suffix}.`;
    expect(result).toMatchObject({
      status: 1,
      stderr: `notes was installed with ${manager}, so self-update cannot replace it. ${correction}\n`,
    });
    expect(requests(box)).toEqual([]);
    untouched(box);
  },
);

test.each([{ argv: [] }, { argv: ['1.4.2'] }, { argv: ['--check'] }])(
  'Homebrew refuses $argv and names the formula upgrade',
  async ({ argv }) => {
    const box = sandbox();
    const result = await run(box, argv, {
      installation: { formula: 'notes-cli', method: 'brew', path: box.binary },
      release: undefined,
    });
    expect(result).toMatchObject({
      status: 1,
      stderr:
        'notes was installed with Homebrew, so self-update cannot replace it. Run brew upgrade notes-cli.\n',
    });
    expect(requests(box)).toEqual([]);
    untouched(box);
  },
);

test.each([undefined, '@Acme/notes', 'a b', 'a\nb'])(
  'npm falls back to naming the manager for package %s',
  async (npmPackage) => {
    const box = sandbox();
    const result = await run(box, [], {
      installation: { method: 'npm', path: box.binary },
      release: {
        channel: 'stable',
        ...(npmPackage === undefined ? {} : { npmPackage }),
        repository: 'acme/notes',
        version: '1.4.2',
      },
    });
    expect(result).toMatchObject({
      status: 1,
      stderr:
        'notes was installed with npm, so self-update cannot replace it. Update it with npm.\n',
    });
    expect(requests(box)).toEqual([]);
    untouched(box);
  },
);

test.each([
  ['a binary link', 'Cellar/notes-cli/1.4.2/bin', 'Homebrew', 'brew upgrade notes-cli'],
  ['a parent link', 'Cellar/notes-cli/1.4.2/bin', 'Homebrew', 'brew upgrade notes-cli'],
  [
    'a parent link',
    'prefix/lib/node_modules/@acme/notes/bin',
    'npm',
    'npm install -g @acme/notes@latest',
  ],
  [
    'a binary link',
    'pnpm/global/5/.pnpm/@acme+notes@1.4.2/node_modules/@acme/notes/bin',
    'pnpm',
    'pnpm add -g @acme/notes@latest',
  ],
  [
    'a parent link',
    '.bun/install/global/node_modules/@acme/notes/bin',
    'Bun',
    'bun add -g @acme/notes@latest',
  ],
  [
    'a parent link',
    '.config/yarn/global/node_modules/@acme/notes/bin',
    'Yarn',
    'yarn global add @acme/notes@latest',
  ],
])(
  'a matching script record through %s into %s refuses replacement',
  (link, path, manager, command) => {
    const box = sandbox();
    const managed = join(box.root, path);
    const executable = join(managed, 'notes');
    mkdirSync(managed, { recursive: true });
    writeFileSync(executable, oldBytes, { mode: 0o755 });
    if (link === 'a binary link') {
      renameSync(box.binary, join(box.bin, 'retired-notes'));
      symlinkSync(executable, box.binary);
    } else {
      renameSync(box.bin, join(box.root, 'retired-bin'));
      symlinkSync(managed, box.bin);
    }
    const scenario = join(box.root, 'scenario.json');
    writeFileSync(
      scenario,
      JSON.stringify({
        executable,
        github: defaultGitHub,
        release: {
          release: { asset, npmPackage: '@acme/notes', repository: 'acme/notes', version: '1.4.2' },
        },
        requests: box.requests,
      }),
    );
    const result = invoke(fixture, [scenario, 'self-update'], {
      cwd: box.root,
      env: {
        GIT_CEILING_DIRECTORIES: realpathSync(box.root),
        HOME: box.home,
        XDG_STATE_HOME: box.state,
      },
      runtime: 'node',
    });
    expect(result).toMatchObject({
      status: 1,
      stderr: `notes was installed with ${manager}, so self-update cannot replace it. Run ${command}.\n`,
    });
    expect(requests(box)).toEqual([]);
    expect(lstatSync(link === 'a binary link' ? box.binary : box.bin).isSymbolicLink()).toBe(true);
    expect(readFileSync(executable, 'utf8')).toBe(oldBytes);
    untouched(box);
  },
);

test('a missing binary, a symbolic link, and a changed binary refuse before any request', async () => {
  const missing = sandbox();
  rmSync(missing.binary);
  const gone = await run(missing, []);
  expect(gone.status).toBe(1);
  expect(gone.stderr).toBe(
    `notes cannot find its binary at ${missing.binary}. Install it again with install.sh.\n`,
  );

  const linked = sandbox();
  const target = join(linked.root, 'store-notes');
  writeFileSync(target, oldBytes, { mode: 0o755 });
  rmSync(linked.binary);
  symlinkSync(target, linked.binary);
  const link = await run(linked, []);
  expect(link.status).toBe(1);
  expect(link.stderr).toBe(
    `notes at ${linked.binary} is a symbolic link, so self-update will not replace what it points to. Install it again with install.sh.\n`,
  );
  expect(readFileSync(target, 'utf8')).toBe(oldBytes);

  const changed = sandbox();
  writeFileSync(changed.binary, 'patched by hand\n');
  const edited = await run(changed, []);
  expect(edited.status).toBe(1);
  expect(edited.stderr).toBe(
    `notes at ${changed.binary} changed since it was installed, so self-update will not replace it. Install it again with install.sh.\n`,
  );
  for (const box of [missing, linked, changed]) {
    expect(requests(box)).toEqual([]);
    expect(readFileSync(box.record, 'utf8')).toBe(recordLine(box.binary, oldBytes));
  }
});

test.skipIf(process.getuid?.() === 0)(
  'a read-only install directory refuses before any request',
  async () => {
    const box = sandbox();
    chmodSync(box.bin, 0o555);
    const result = await run(box, []);
    expect(result.status).toBe(1);
    expect(result.stderr).toBe(
      `notes cannot write to ${box.bin}. Run self-update as the user who installed notes.\n`,
    );
    expect(requests(box)).toEqual([]);
    chmodSync(box.bin, 0o755);
    untouched(box);
  },
);

const corrupt = 'not the release bytes\n';

/** A download failure: the scenario that reaches it and the sentence it pins. */
const downloadFailures: [string, string[], Scenario, string][] = [
  [
    'a digest mismatch',
    [],
    {
      github: {
        releases: {
          'v1.5.0': { assets: { [asset]: corrupt }, sums: `${digestOf('x')}  ${asset}\n` },
        },
      },
    },
    'notes-linux-x64 from v1.5.0 of acme/notes does not match its SHA256SUMS digest. Run self-update again later.',
  ],
  [
    'no SHA256SUMS line',
    [],
    {
      github: {
        releases: { 'v1.5.0': { assets: { [asset]: corrupt }, sums: `${digestOf('x')}  other\n` } },
      },
    },
    'Release v1.5.0 of acme/notes has no notes-linux-x64 in its SHA256SUMS. Install a release that lists it, or ask its maintainers to publish one.',
  ],
  [
    'two different lines',
    [],
    {
      github: {
        releases: {
          'v1.5.0': {
            assets: { [asset]: corrupt },
            sums: `${digestOf(corrupt)}  ${asset}\n${digestOf('x')} *${asset}\n`,
          },
        },
      },
    },
    'Release v1.5.0 of acme/notes lists notes-linux-x64 twice in its SHA256SUMS with different digests. Run self-update again once the release is fixed.',
  ],
  [
    'a 404 for a named version',
    ['9.9.9'],
    {},
    'notes could not download https://github.com/acme/notes/releases/download/v9.9.9/SHA256SUMS (404). Check that release v9.9.9 exists, then run self-update again.',
  ],
  [
    'a 503 for a named version',
    ['1.4.0'],
    { rules: { '/v1.4.0/SHA256SUMS': 503 } },
    'notes could not download https://github.com/acme/notes/releases/download/v1.4.0/SHA256SUMS (503). Run self-update again later.',
  ],
  [
    'a 21st redirect on the way to the asset',
    [],
    { rules: { [`/releases/download/v1.5.0/${asset}`]: { hops: 20 } } },
    'notes was redirected too many times while downloading https://github.com/acme/notes/releases/download/v1.5.0/notes-linux-x64. Run self-update again later.',
  ],
  [
    'a SHA256SUMS cut off',
    [],
    { rules: { 'release-assets.example/v1.5.0/SHA256SUMS': 'cut' } },
    'notes could not download https://github.com/acme/notes/releases/download/v1.5.0/SHA256SUMS (no response). Run self-update again later.',
  ],
  [
    'a feed cut off',
    ['--channel', 'next'],
    { rules: { 'releases.atom': 'cut' } },
    'notes could not download https://github.com/acme/notes/releases.atom (no response). Run self-update again later.',
  ],
  [
    'a 21st redirect that reaches the tag page',
    [],
    { rules: { 'releases/latest': { hops: 20 } } },
    'notes was redirected too many times while downloading https://github.com/acme/notes/releases/latest. Run self-update again later.',
  ],
  [
    'a 503 for a feed candidate',
    ['--channel', 'next'],
    {
      github: { ...channelGitHub, feed: ['v1.7.0-next.1', 'v1.6.0'] },
      rules: { '/v1.7.0-next.1/SHA256SUMS': 503 },
    },
    'notes could not download https://github.com/acme/notes/releases/download/v1.7.0-next.1/SHA256SUMS (503). Run self-update again later.',
  ],
  [
    '--check on a release that does not list the asset',
    ['--check'],
    {
      github: {
        releases: { 'v1.5.0': { assets: { [asset]: corrupt }, sums: `${digestOf('x')}  other\n` } },
      },
    },
    'Release v1.5.0 of acme/notes has no notes-linux-x64 in its SHA256SUMS. Install a release that lists it, or ask its maintainers to publish one.',
  ],
  [
    'a 503',
    [],
    { rules: { [`/v1.5.0/${asset}`]: 503 } },
    'notes could not download https://github.com/acme/notes/releases/download/v1.5.0/notes-linux-x64 (503). Run self-update again later.',
  ],
  [
    'a redirect to http',
    [],
    { rules: { [`release-assets.example/v1.5.0/${asset}`]: 'insecure' } },
    'notes was redirected away from HTTPS while downloading https://github.com/acme/notes/releases/download/v1.5.0/notes-linux-x64. Run self-update again later.',
  ],
  [
    'a 21st redirect',
    [],
    { rules: { [`release-assets.example/v1.5.0/${asset}`]: 'loop' } },
    'notes was redirected too many times while downloading https://github.com/acme/notes/releases/download/v1.5.0/notes-linux-x64. Run self-update again later.',
  ],
  [
    'a download cut off',
    [],
    { rules: { [`release-assets.example/v1.5.0/${asset}`]: 'cut' } },
    'notes could not download https://github.com/acme/notes/releases/download/v1.5.0/notes-linux-x64 (no response). Run self-update again later.',
  ],
  [
    'no response',
    [],
    { rules: { 'releases/latest': 'no-response' } },
    'notes could not download https://github.com/acme/notes/releases/latest (no response). Run self-update again later.',
  ],
];

test.each(downloadFailures)(
  '%s fails, leaving the binary, the record, and no staging file',
  async (_label, argv, scenario, sentence) => {
    const box = sandbox();
    const result = await run(box, argv, scenario);
    expect(result.status).toBe(1);
    expect(lines(result.stderr).at(-1)).toBe(sentence);
    untouched(box);
    expect(hookCalls(box)).toEqual([]);
  },
);

test.skipIf(process.getuid?.() === 0)(
  'a staging write that fails reports the write sentence and leaves the binary',
  async () => {
    const box = sandbox();
    const result = await run(box, [], {
      rules: { [`release-assets.example/v1.5.0/${asset}`]: 'lock' },
    });
    expect(result.status).toBe(1);
    expect(lines(result.stderr).at(-1)).toBe(
      `notes could not write the new binary to ${box.bin}. Free space there or check its permissions, then run self-update again.`,
    );
    chmodSync(box.bin, 0o755);
    untouched(box);
  },
);

test('a run aborted during the download exits 130 with no failure sentence and leaves everything', async () => {
  const box = sandbox();
  const result = await run(box, [], {
    rules: { [`release-assets.example/v1.5.0/${asset}`]: 'abort' },
  });
  expect(result.status).toBe(130);
  expect(lines(result.stderr)).toEqual(['Downloading notes-linux-x64 from v1.5.0 of acme/notes.']);
  untouched(box);
  expect(hookCalls(box)).toEqual([]);
});

test('a run aborted after the rename writes the record, calls the hook with an aborted signal, and exits 130', async () => {
  const box = sandbox();
  const result = await run(box, [], { abortAfterRename: true });
  expect(result.status).toBe(130);
  expect(readFileSync(box.record, 'utf8')).toBe(recordLine(box.binary, 'notes 1.5.0 binary\n'));
  expect(hookCalls(box)).toEqual([
    { aborted: true, current: '1.5.0', host: '1.4.2', path: box.binary, previous: '1.4.2' },
  ]);
});

test('a throwing hook fails the run after the update line, and the new binary and record stay', async () => {
  const box = sandbox();
  const result = await run(box, [], { hook: 'throw' });
  expect(result.status).toBe(1);
  expect(lines(result.stderr)[1]).toBe('Updated notes from 1.4.2 to 1.5.0.');
  expect(readFileSync(box.binary, 'utf8')).toBe('notes 1.5.0 binary\n');
  expect(readFileSync(box.record, 'utf8')).toBe(recordLine(box.binary, 'notes 1.5.0 binary\n'));
});

test('twenty redirects on the way to the asset are followed', async () => {
  const box = sandbox();
  // Nineteen hops on github.com, then GitHub's own redirect to the asset host.
  const result = await run(box, [], {
    rules: { [`/releases/download/v1.5.0/${asset}`]: { hops: 19 } },
  });
  expect(result.status).toBe(0);
  expect(readFileSync(box.binary, 'utf8')).toBe('notes 1.5.0 binary\n');
});

test('a run cancelled after the download and before the rename exits 130 and leaves everything', async () => {
  const box = sandbox();
  const result = await run(box, [], {
    rules: { [`release-assets.example/v1.5.0/${asset}`]: 'late-abort' },
  });
  expect(result.status).toBe(130);
  untouched(box);
  expect(hookCalls(box)).toEqual([]);
});

test('the refusals keep their order', async () => {
  const unresolved = sandbox();
  const first = await run(unresolved, [], {
    env: { HOME: 'home', XDG_STATE_HOME: '' },
    installation: {
      digest: `sha256:${digestOf(oldBytes)}`,
      method: 'other',
      path: unresolved.binary,
    },
  });
  expect(first.stderr).toBe(
    'notes cannot find its installation record because HOME is not an absolute path. Set HOME to an absolute path, then run self-update again.\n',
  );
  const directory = sandbox();
  rmSync(directory.binary);
  mkdirSync(directory.binary);
  const second = await run(directory, []);
  expect(second.stderr).toBe(
    `notes cannot find its binary at ${directory.binary}. Install it again with install.sh.\n`,
  );
});

test.skipIf(process.getuid?.() === 0)(
  'a changed binary refuses before an unwritable directory',
  async () => {
    const box = sandbox();
    writeFileSync(box.binary, 'patched by hand\n');
    chmodSync(box.bin, 0o555);
    const result = await run(box, []);
    expect(result.stderr).toBe(
      `notes at ${box.binary} changed since it was installed, so self-update will not replace it. Install it again with install.sh.\n`,
    );
  },
);

test('the feed passes over another repository and another channel, and stable passes over a prerelease or offsite answer', async () => {
  const box = sandbox();
  const feed = await run(box, [], {
    github: {
      ...channelGitHub,
      feed: ['v1.8.0-beta.1', 'v1.6.0-next.2'],
      foreign: [{ owner: 'other/repo', tag: 'v9.0.0' }],
      releases: Object.fromEntries([githubRelease('1.8.0-beta.1'), githubRelease('1.6.0-next.2')]),
    },
    version: '1.6.0-next.1',
  });
  expect(feed.status).toBe(0);
  expect(readFileSync(box.binary, 'utf8')).toBe('notes 1.6.0-next.2 binary\n');
  // Another repository's tag is never a candidate, so nothing asks for its version.
  expect(requests(box).filter((url) => url.includes('v9.0.0'))).toEqual([]);

  const noRelease =
    'notes found no release on the stable channel of acme/notes. Name a version to install, such as notes self-update 1.4.0.\n';
  const prerelease = sandbox();
  const prereleaseResult = await run(prerelease, [], { github: { latest: 'v1.6.0-next.2' } });
  expect(prereleaseResult.stderr).toBe(noRelease);
  const offsite = sandbox();
  const offsiteResult = await run(offsite, [], { rules: { 'releases/latest': 'offsite' } });
  expect(offsiteResult.stderr).toBe(noRelease);
});

test('versions compare by SemVer precedence, and a version reads its channel', () => {
  const ordered = [
    '1.0.0-alpha',
    '1.0.0-alpha.1',
    '1.0.0-alpha.2',
    '1.0.0-alpha.10',
    '1.0.0-alpha.beta',
    '1.0.0-beta',
    '1.0.0-beta.2',
    '1.0.0-beta.11',
    '1.0.0-rc.1',
    '1.0.0',
    '1.0.1',
    '1.1.0',
    '2.0.0',
  ]
    .map((text) => parseVersion(text))
    .filter((version) => version !== undefined);
  expect(ordered).toHaveLength(13);
  // Each version against the one after it: lower one way, higher the other.
  const comparisons = ordered.slice(1).map((higher, index) => {
    const lower = ordered[index];
    return lower === undefined
      ? 'missing'
      : [compareVersions(lower, higher), compareVersions(higher, lower)];
  });
  expect(comparisons).toEqual(comparisons.map(() => [-1, 1]));
  const [built, plain] = ['1.0.0+linux', '1.0.0'].map((text) => parseVersion(text));
  expect(built !== undefined && plain !== undefined && compareVersions(built, plain)).toBe(0);
  expect(['01.0.0', '1.0.0-01', '1.0', 'v1.0.0'].map((text) => parseVersion(text))).toEqual([
    undefined,
    undefined,
    undefined,
    undefined,
  ]);
  expect(versionOfTag('V1.0.0')).toBeUndefined();
  const next = versionOfTag('v1.6.0-next.2');
  expect(next === undefined ? undefined : channelOf(next)).toBe('next');
});

/*
 * Tag prefixes, under ADR-0229. One repository, `acme/tools`, releases two applications: `notes`,
 * tagged `notes/v<version>`, whose releases GitHub marks latest, and `sync`, tagged
 * `sync/v<version>`. The feed writes each tag's `/` as `%2F`, as GitHub's does.
 */

/** A release of the application `name` under `tag`, such as `sync/v1.5.1`, listing its asset. */
function taggedRelease(name: string, tag: string): [string, FakeRelease] {
  const bytes = `${name} ${tag} binary\n`;
  const file = `${name}-linux-x64`;
  return [tag, { assets: { [file]: bytes }, sums: `${digestOf(bytes)}  ${file}\n` }];
}

/** The repository's releases, including a bare `v9.0.0` and a bare `v1.4.0` that list sync's asset. */
const toolsReleases = Object.fromEntries([
  taggedRelease('notes', 'notes/v1.5.1'),
  taggedRelease('notes', 'notes/v1.4.0'),
  taggedRelease('sync', 'sync/v1.6.0-next.2'),
  taggedRelease('sync', 'sync/v1.5.1'),
  taggedRelease('sync', 'sync/v1.5.0'),
  taggedRelease('sync', 'sync/v1.4.0'),
  taggedRelease('sync', 'v9.0.0'),
  taggedRelease('sync', 'v1.4.0'),
]);

const toolsGitHub: Partial<GitHub> = {
  feed: ['notes%2Fv1.5.1', 'v9.0.0', 'sync%2Fv1.5.1', 'sync%2Fv1.5.0', 'notes%2Fv1.5.0'],
  latest: 'notes/v1.5.1',
  releases: toolsReleases,
  repository: 'acme/tools',
};

/**
 * The scenario of the application `name` at `version`, built from `repository` with `tagPrefix`
 * when it has one.
 */
function tools(
  name: string,
  version: string,
  tagPrefix?: string,
  repository = 'acme/tools',
): Scenario {
  const channel = version.includes('-') ? 'next' : 'stable';
  return {
    name,
    release: {
      asset: `${name}-linux-x64`,
      channel,
      repository,
      ...(tagPrefix === undefined ? {} : { tagPrefix }),
      version,
    },
    version,
  };
}

/** `count` tags of notes, newest first, each written as the feed writes it, ending at `last`. */
function notesTags(count: number, last = 1): string[] {
  return Array.from({ length: count }, (_tag, index) => `notes%2Fv1.${count - index + last - 1}.0`);
}

const github = 'https://github.com/acme/tools';
const assets = 'https://release-assets.example';

test('the owner of the latest release resolves it from releases/latest, requests no feed, and downloads under its prefix', async () => {
  const box = sandbox();
  const result = await run(box, [], { ...tools('notes', '1.5.0', 'notes/'), github: toolsGitHub });
  expect(lines(result.stderr)).toEqual([
    'Downloading notes-linux-x64 from notes/v1.5.1 of acme/tools.',
    'Updated notes from 1.5.0 to 1.5.1.',
  ]);
  expect(result.status).toBe(0);
  expect(readFileSync(box.binary, 'utf8')).toBe('notes notes/v1.5.1 binary\n');
  expect(requests(box)).toEqual([
    `${github}/releases/latest`,
    `${github}/releases/download/notes/v1.5.1/SHA256SUMS`,
    `${assets}/notes/v1.5.1/SHA256SUMS`,
    `${github}/releases/download/notes/v1.5.1/notes-linux-x64`,
    `${assets}/notes/v1.5.1/notes-linux-x64`,
  ]);
});

test('the other application reads the feed, passes over another prefix and a bare tag, and names its own tag', async () => {
  const box = sandbox('sync');
  const result = await run(box, ['-v'], {
    ...tools('sync', '1.5.0', 'sync/'),
    github: toolsGitHub,
    verbose: true,
  });
  expect(lines(result.stderr)).toEqual([
    'Resolved sync/v1.5.1 on the stable channel.',
    'Downloading sync-linux-x64 from sync/v1.5.1 of acme/tools.',
    'Verified sync-linux-x64 against SHA256SUMS.',
    `Binary replaced. from=1.5.0 path=${box.binary} to=1.5.1`,
    `File written. path=${box.record}`,
    'Updated sync from 1.5.0 to 1.5.1.',
    'The hook ran for sync.',
  ]);
  expect(result.status).toBe(0);
  expect(readFileSync(box.binary, 'utf8')).toBe('sync sync/v1.5.1 binary\n');
  expect(requests(box)).toEqual([
    `${github}/releases/latest`,
    `${github}/releases.atom`,
    `${github}/releases/download/sync/v1.5.1/SHA256SUMS`,
    `${assets}/sync/v1.5.1/SHA256SUMS`,
    `${github}/releases/download/sync/v1.5.1/sync-linux-x64`,
    `${assets}/sync/v1.5.1/sync-linux-x64`,
  ]);
});

test("the sentences about a prefixed release's SHA256SUMS name its tag", async () => {
  const [, release] = taggedRelease('sync', 'sync/v1.5.1');
  const cases: [FakeRelease, string][] = [
    [
      { ...release, sums: `${digestOf('other')}  other-linux-x64\n` },
      'Release sync/v1.5.1 of acme/tools has no sync-linux-x64 in its SHA256SUMS. Install a release that lists it, or ask its maintainers to publish one.',
    ],
    [
      { ...release, sums: `${digestOf('a')}  sync-linux-x64\n${digestOf('b')}  sync-linux-x64\n` },
      'Release sync/v1.5.1 of acme/tools lists sync-linux-x64 twice in its SHA256SUMS with different digests. Run self-update again once the release is fixed.',
    ],
    [
      { ...release, sums: `${digestOf('other')}  sync-linux-x64\n` },
      'sync-linux-x64 from sync/v1.5.1 of acme/tools does not match its SHA256SUMS digest. Run self-update again later.',
    ],
  ];
  for (const [served, sentence] of cases) {
    const box = sandbox('sync');
    const result = await run(box, [], {
      ...tools('sync', '1.5.0', 'sync/'),
      github: { ...toolsGitHub, releases: { ...toolsReleases, 'sync/v1.5.1': served } },
    });
    expect(result.status).toBe(1);
    expect(lines(result.stderr).at(-1)).toBe(sentence);
    untouched(box);
  }
});

test('a later page of the feed gives the release, its request names the last tag encoded once, and -vv puts each SHA256SUMS before the Resolved line', async () => {
  const box = sandbox('sync');
  const firstPage = notesTags(10);
  expect(firstPage.at(-1)).toBe('notes%2Fv1.1.0');
  const result = await run(box, ['-vv'], {
    ...tools('sync', '1.5.0', 'sync/'),
    github: { ...toolsGitHub, feed: [...firstPage, 'sync%2Fv1.5.1'] },
    verbose: true,
  });
  expect(result.status).toBe(0);
  expect(requests(box)).toEqual([
    `${github}/releases/latest`,
    `${github}/releases.atom`,
    `${github}/releases.atom?after=notes%2Fv1.1.0`,
    `${github}/releases/download/sync/v1.5.1/SHA256SUMS`,
    `${assets}/sync/v1.5.1/SHA256SUMS`,
    `${github}/releases/download/sync/v1.5.1/sync-linux-x64`,
    `${assets}/sync/v1.5.1/sync-linux-x64`,
  ]);
  // The query is left out of the line, which shows the URL's scheme, host, and path alone. A trace
  // Line after another trace line continues it under the gutter.
  expect(lines(result.stderr)).toEqual([
    `Requested ${github}/releases/latest.`,
    `  ┆ Requested ${github}/releases.atom.`,
    `  ┆ Requested ${github}/releases.atom.`,
    `  ┆ Requested ${github}/releases/download/sync/v1.5.1/SHA256SUMS.`,
    `  ┆ Requested ${assets}/sync/v1.5.1/SHA256SUMS.`,
    'Resolved sync/v1.5.1 on the stable channel.',
    'Downloading sync-linux-x64 from sync/v1.5.1 of acme/tools.',
    `  ┆ Requested ${github}/releases/download/sync/v1.5.1/sync-linux-x64.`,
    `  ┆ Requested ${assets}/sync/v1.5.1/sync-linux-x64.`,
    'Verified sync-linux-x64 against SHA256SUMS.',
    `Binary replaced. from=1.5.0 path=${box.binary} to=1.5.1`,
    `File written. path=${box.record}`,
    'Updated sync from 1.5.0 to 1.5.1.',
    'The hook ran for sync.',
    '  ┆ Skipped the update check: stdout is not a terminal.',
  ]);
});

test('the feed is read for at most ten pages, and a page with no tag link ends the lookup', async () => {
  const noRelease =
    'sync found no release on the stable channel of acme/tools. Name a version to install, such as sync self-update 1.4.0.\n';
  const box = sandbox('sync');
  const feed = notesTags(110);
  const result = await run(box, [], {
    ...tools('sync', '1.5.0', 'sync/'),
    github: { ...toolsGitHub, feed },
  });
  expect(result.stderr).toBe(noRelease);
  expect(result.status).toBe(1);
  const pages = Array.from({ length: 9 }, (_page, index) => feed[index * 10 + 9] ?? '');
  expect(requests(box)).toEqual([
    `${github}/releases/latest`,
    `${github}/releases.atom`,
    ...pages.map((tag) => `${github}/releases.atom?after=${tag}`),
  ]);
  untouched(box);

  const short = sandbox('sync');
  const ended = await run(short, [], {
    ...tools('sync', '1.5.0', 'sync/'),
    github: { ...toolsGitHub, feed: notesTags(3) },
  });
  expect(ended.stderr).toBe(noRelease);
  expect(requests(short)).toEqual([
    `${github}/releases/latest`,
    `${github}/releases.atom`,
    `${github}/releases.atom?after=notes%2Fv1.1.0`,
  ]);
});

test('a prerelease channel takes the highest of its own and stable tags on the first page that holds one, and never another prefix', async () => {
  const box = sandbox('sync');
  const result = await run(box, ['--channel', 'next'], {
    ...tools('sync', '1.5.0', 'sync/'),
    github: {
      ...toolsGitHub,
      feed: [
        'notes%2Fv1.7.0-next.1',
        ...notesTags(9),
        'sync%2Fv1.5.1',
        'notes%2Fv1.8.0-next.1',
        'sync%2Fv1.6.0-next.2',
        ...notesTags(7, 20),
        'sync%2Fv1.9.0-next.1',
      ],
      releases: {
        ...toolsReleases,
        ...Object.fromEntries([
          taggedRelease('notes', 'notes/v1.8.0-next.1'),
          taggedRelease('sync', 'sync/v1.9.0-next.1'),
        ]),
      },
    },
  });
  expect(lines(result.stderr)).toEqual([
    'Downloading sync-linux-x64 from sync/v1.6.0-next.2 of acme/tools.',
    'Updated sync from 1.5.0 to 1.6.0-next.2.',
  ]);
  expect(result.status).toBe(0);
  expect(requests(box)).toEqual([
    `${github}/releases.atom`,
    `${github}/releases.atom?after=notes%2Fv1.1.0`,
    `${github}/releases/download/sync/v1.6.0-next.2/SHA256SUMS`,
    `${assets}/sync/v1.6.0-next.2/SHA256SUMS`,
    `${github}/releases/download/sync/v1.6.0-next.2/sync-linux-x64`,
    `${assets}/sync/v1.6.0-next.2/sync-linux-x64`,
  ]);
});

test('a named version installs from its tag under the prefix, with or without its v, and a 404 names that tag', async () => {
  for (const named of ['1.4.0', 'v1.4.0']) {
    const box = sandbox('sync');
    const result = await run(box, [named], {
      ...tools('sync', '1.5.0', 'sync/'),
      github: toolsGitHub,
    });
    expect(lines(result.stderr)).toEqual([
      'Downloading sync-linux-x64 from sync/v1.4.0 of acme/tools.',
      'Updated sync from 1.5.0 to 1.4.0.',
    ]);
    expect(result.status).toBe(0);
    expect(readFileSync(box.binary, 'utf8')).toBe('sync sync/v1.4.0 binary\n');
    expect(requests(box)).toEqual([
      `${github}/releases/download/sync/v1.4.0/SHA256SUMS`,
      `${assets}/sync/v1.4.0/SHA256SUMS`,
      `${github}/releases/download/sync/v1.4.0/sync-linux-x64`,
      `${assets}/sync/v1.4.0/sync-linux-x64`,
    ]);
  }
  const withoutIt = Object.fromEntries(
    Object.entries(toolsReleases).filter(([tag]) => tag !== 'sync/v1.4.0'),
  );
  const box = sandbox('sync');
  const missing = await run(box, ['1.4.0'], {
    ...tools('sync', '1.5.0', 'sync/'),
    github: { ...toolsGitHub, releases: withoutIt },
  });
  expect(missing.stderr).toBe(
    'sync could not download https://github.com/acme/tools/releases/download/sync/v1.4.0/SHA256SUMS (404). Check that release sync/v1.4.0 exists, then run self-update again.\n',
  );
  expect(missing.status).toBe(1);
  untouched(box);
});

test('an application with no prefix passes over a prefixed latest release and requests no feed', async () => {
  const box = sandbox('sync');
  const result = await run(box, [], { ...tools('sync', '1.5.0'), github: toolsGitHub });
  expect(result.stderr).toBe(
    'sync found no release on the stable channel of acme/tools. Name a version to install, such as sync self-update 1.4.0.\n',
  );
  expect(result.status).toBe(1);
  expect(requests(box)).toEqual([`${github}/releases/latest`]);
  // A named version reads the bare tag, as before.
  const named = await run(box, ['1.4.0', '--check'], {
    ...tools('sync', '1.5.0'),
    github: toolsGitHub,
  });
  expect(lines(named.stderr)).toEqual(['sync can install 1.4.0 in place of 1.5.0.']);
  expect(requests(box).slice(1)).toEqual([
    `${github}/releases/download/v1.4.0/SHA256SUMS`,
    `${assets}/v1.4.0/SHA256SUMS`,
  ]);
});

test.each([
  ['a tag page that names another release', 'notes/v1.5.1', [`${github}/releases/latest`]],
  ['a 200 at the end of the redirects', null, [`${github}/releases/latest`, `${github}/releases`]],
])(
  'after a rename, a prefixed application whose latest lookup ends with %s starts the feed from the repository it reached',
  async (_label, latest, followed) => {
    const box = sandbox('sync');
    const result = await run(box, [], {
      ...tools('sync', '1.5.0', 'sync/', 'acme/old-tools'),
      github: { ...toolsGitHub, latest, renamedFrom: 'acme/old-tools' },
    });
    expect(lines(result.stderr)).toEqual([
      'Downloading sync-linux-x64 from sync/v1.5.1 of acme/tools.',
      'Updated sync from 1.5.0 to 1.5.1.',
    ]);
    expect(result.status).toBe(0);
    expect(requests(box)).toEqual([
      'https://github.com/acme/old-tools/releases/latest',
      ...followed,
      `${github}/releases.atom`,
      `${github}/releases/download/sync/v1.5.1/SHA256SUMS`,
      `${assets}/sync/v1.5.1/SHA256SUMS`,
      `${github}/releases/download/sync/v1.5.1/sync-linux-x64`,
      `${assets}/sync/v1.5.1/sync-linux-x64`,
    ]);
  },
);
