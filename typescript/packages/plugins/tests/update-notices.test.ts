/*
 * Acceptance plan for update notices (docs/plugins/self-update.md#update-notices).
 *
 * The cases run on mockProcess under Node and Bun. The shared application installs selfUpdate()
 * and declares a Command that prints through out.success, with the same fake GitHub as Self-update
 * acceptance (packages/plugins/tests/self-update.test.ts). Its release facts name a script
 * installation and its terminal is 80 columns. The refresh program the run spawns runs the same
 * application in-process with the words, directory, and environment of the spawn. The session and
 * process group a refresh child leads are a real process's, so that case alone starts the process
 * fixture (signals and process identity).
 *
 * - The notice. A fresh cache naming `1.5.1` on the running `stable` channel prints the Command's
 *   line and then the pinned notice on stderr, the notice through `lanes.info`, wrapped at the
 *   fixture's 80 columns with the info gutter on its continuation line, starts no child, and exits
 *   0; an override of `lanes.info` restyles it. A cache naming the running version, an older one,
 *   `null`, or another channel or repository prints no notice. A fresh cache with an extra member
 *   and its members reordered reads the same. A cache whose `format` is `2`, whose `checked` is not
 *   a time, or that is a directory is stale.
 * - Package managers. An eligible terminal run with a newer GitHub release in the cache shows
 *   the pinned `brew upgrade notes-cli` line for a Homebrew installation and the pinned
 *   global install command for npm, pnpm, Bun, and Yarn, naming the exact cached version on
 *   stable and prerelease channels, including for an assetless release bundle. A matching
 *   script installation still shows the script command. A matching script record whose path
 *   resolves into a Cellar or a package manager's global root shows that manager's command,
 *   as the refusal of `self-update` does. An npm installation with no
 *   baked package name, a package name or formula outside its grammar, such as `-rf`, `@Acme/x`,
 *   or `a b`, shows no notice, starts no refresh, and names the third skip reason at `-vv`. A
 *   run with no release group and one with no installation each name their own pinned reason. A
 *   repository with no GitHub releases yields no notice.
 * - The refresh. A missing cache, one whose `checked` is 25 hours old, one dated an hour ahead, one
 *   for another channel, and one holding `{` each start one child, which finds the run's `checked`
 *   already in `update.json` when it starts; the run returns before the child's first request, and
 *   the child then writes the pinned line with the latest version. A compiled fixture binary built with `--release` starts its child from
 *   `[execPath]` alone, with the same result. A cache naming `1.5.1` whose `checked` is 25 hours
 *   old, an hour ahead, or not a time prints the notice and starts a child, and the run's `checked`
 *   keeps `1.5.1` as `latest`. A fresh cache starts none. A `503` from the fake makes the child
 *   exit 1 and write nothing, leaving the run's `checked` in place, and a second run then starts no
 *   child.
 * - The child. `self-update --refresh-notice` resolves `stable` through `releases/latest` and a
 *   `next` binary through the feed, passing over a tag whose `SHA256SUMS` answers `404`, requests
 *   no asset, writes the pinned line, prints nothing, and exits 0; a channel with no release writes
 *   `null`. Beside a version, `--channel`, or `--check` it exits 2 with the pinned sentence. With
 *   no asset it can still refresh from GitHub. With no release group it exits 1 with the
 *   release-facts refusal. A relative `HOME` without `XDG_CACHE_HOME` gives the pinned
 *   cache-directory sentence. A cache directory it cannot write exits 1 with the pinned write
 *   sentence. It is listed by no help page and offered by no completion.
 * - Left out. A run whose action fails, a run cancelled during its action, `--help` under the help
 *   plugin, `self-update` itself, stderr that is not a terminal, stdout that is not a terminal
 *   while stderr is one, `CI=1`, `NO_UPDATE_NOTIFIER=1`, the author's `env` set to `1`, a source
 *   build, a script installation with no release asset, no installation, and a
 *   relative `HOME` with no `XDG_CACHE_HOME` each print no notice, write no cache, and start no
 *   child, with the cache naming `1.5.1` on the running channel. `NO_UPDATE_NOTIFIER` set to the
 *   empty string does not turn notices off, and neither does `CI=false`. `selfUpdate({ notices: false })` declares no
 *   middleware.
 * - Quiet. Under the verbose plugin's `-q`, a qualifying run prints no notice and still refreshes a
 *   stale cache.
 * - Silent faults. A cache directory that cannot be written, and a `program` naming a missing file,
 *   each exit 0 with the Command's line alone on stderr and nothing on stdout.
 * - Tag prefixes. An application built with the prefix `notes/` writes
 *   `"tagPrefix":"notes/"` last in the run's write and the refresh's, finds a cache with no member
 *   or with `sync/` stale, prints no notice from it, and writes `null` before it refreshes. A cache
 *   with the member is stale for an application with no prefix. With the refresh failing, a second
 *   run within the day starts no child. Its refresh reads the feed when the latest release is
 *   another package's.
 * - Settings. `notices: { env: '1X' }` throws its pinned diagnostic at the call.
 * - Packaging. `pnpm check:packed` compiles a consumer that passes `NoticeSettings` against the
 *   emitted declarations.
 */

import { createHash } from 'node:crypto';
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { stripVTControlCharacters } from 'node:util';

import type { ReleaseFacts } from '@loomcli/core';
import { Application, locate } from '@loomcli/core';
import type { NoticeSettings } from '@loomcli/plugins/self-update';
import type { MockProcess, Program, ProgramAnswer, ProgramCall } from '@loomcli/testing';
import { afterEach, expect, test } from 'vite-plus/test';

import { invoke } from '../../../scripts/test-process.js';
import { answer } from '../src/completion/answer.js';
import { judgeCache } from '../src/self-update/cache.js';
import { selfUpdate } from '../src/self-update/plugin.js';
import { runSelfUpdate } from './fixtures/self-update-mock.ts';

const fixture = new URL('fixtures/self-update-run.mjs', import.meta.url);

const asset = 'notes-linux-x64';
const binaryBytes = 'notes 1.5.0 binary\n';

/** The notice a run of notes 1.5.0 prints for a cache naming 1.5.1 on the stable channel. */
const notice =
  'notes 1.5.1 is available on the stable channel. Run notes self-update to update from 1.5.0.';

/**
 * The same notice as the info lane writes it on the 80-column terminal the fixture reports: wider
 * than the 78 columns right of the gutter, so it wraps, with the gutter on its continuation line.
 */
const noticeLines = [
  'notes 1.5.1 is available on the stable channel. Run notes self-update to',
  '  update from 1.5.0.',
];

/**
 * How long a test waits for a child that should never start before it concludes none did. A
 * refresh program starts once `spawn` returns, within the run's own turns, so a short wait holds.
 */
const quiet = 100;

/** How long a test waits for a refresh child to end. */
const childDeadline = 10_000;

function digestOf(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function githubRelease(
  version: string,
): [string, { assets: Record<string, string>; sums: string }] {
  const bytes = `notes ${version} binary\n`;
  return [`v${version}`, { assets: { [asset]: bytes }, sums: `${digestOf(bytes)}  ${asset}\n` }];
}

interface GitHub {
  readonly repository: string;
  readonly latest: string | null;
  readonly feed: readonly string[];
  readonly releases: Record<string, { assets: Record<string, string>; sums: string | null }>;
}

const defaultGitHub: GitHub = {
  feed: ['v1.5.1', 'v1.5.0'],
  latest: 'v1.5.1',
  releases: Object.fromEntries([githubRelease('1.5.1'), githubRelease('1.5.0')]),
  repository: 'acme/notes',
};

/** A sandbox: the home, the cache and state directories, the binary, and the logs a run appends. */
interface Sandbox {
  readonly root: string;
  readonly home: string;
  readonly cacheHome: string;
  readonly state: string;
  readonly binary: string;
  /** The application's cache directory, `$XDG_CACHE_HOME/notes`. */
  readonly cache: string;
  /** The cache file, `update.json` in the cache directory. */
  readonly file: string;
  readonly requests: string;
  readonly events: string;
}

const roots: string[] = [];

/**
 * Refresh children still running. Each swaps its own fake GitHub into `fetch` while it runs, so
 * every test waits for its children before the next begins, whether or not it read them.
 */
const running = new Set<Promise<unknown>>();

afterEach(async () => {
  await Promise.allSettled(running);
  for (const root of roots.splice(0)) {
    chmodSync(root, 0o755);
    const cache = join(root, 'cache', 'notes');
    if (existsSync(cache)) {
      chmodSync(cache, 0o755);
    }
    rmSync(root, { force: true, recursive: true });
  }
});

function sandbox(): Sandbox {
  // Resolved, so a child's working directory compares equal where the temporary folder is a link, as on macOS.
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'loom-update-notices-')));
  roots.push(root);
  const home = join(root, 'home');
  const cacheHome = join(root, 'cache');
  const state = join(root, 'state');
  const bin = join(root, 'bin');
  for (const directory of [home, cacheHome, bin, join(state, 'notes', 'installation')]) {
    mkdirSync(directory, { recursive: true });
  }
  const binary = join(bin, 'notes');
  writeFileSync(binary, binaryBytes, { mode: 0o755 });
  // The record lets `self-update` itself pass its refusals, so leaving it out is the plugin's choice.
  writeFileSync(
    join(state, 'notes', 'installation', 'install.json'),
    `{"format":1,"method":"script","path":${JSON.stringify(binary)},"digest":"sha256:${digestOf(binaryBytes)}"}\n`,
  );
  const cache = join(cacheHome, 'notes');
  return {
    binary,
    cache,
    cacheHome,
    events: join(root, 'events.jsonl'),
    file: join(cache, 'update.json'),
    home,
    requests: join(root, 'requests.txt'),
    root,
    state,
  };
}

/** What a cache line holds, each member optional so a case can leave one at its default. */
interface CacheFacts {
  readonly checked?: string;
  readonly repository?: string;
  readonly channel?: string;
  readonly latest?: string | null;
  /** The tag prefix, written last when it is given, as an application with one writes it. */
  readonly tagPrefix?: string;
}

const hour = 3_600_000;

/** A time `hours` before now, in the `toISOString()` form, or after now for a negative count. */
function hoursAgo(hours: number): string {
  return new Date(Date.now() - hours * hour).toISOString();
}

/** The pinned cache line, its members in the contract's order. */
function cacheLine(written: CacheFacts = {}): string {
  const {
    checked = hoursAgo(1),
    repository = 'acme/notes',
    channel = 'stable',
    latest = '1.5.1',
    tagPrefix,
  } = written;
  const prefix = tagPrefix === undefined ? '' : `,"tagPrefix":${JSON.stringify(tagPrefix)}`;
  // The members keep the cache's order, which an object literal would not survive formatting in.
  return `{"format":1,"checked":${JSON.stringify(checked)},"repository":${JSON.stringify(repository)},"channel":${JSON.stringify(channel)},"latest":${JSON.stringify(latest)}${prefix}}\n`;
}

/** Writes `update.json` with these bytes, creating the cache directory. */
function writeCache(box: Sandbox, content: string): void {
  mkdirSync(box.cache, { recursive: true });
  writeFileSync(box.file, content);
}

interface Scenario {
  readonly version?: string;
  readonly channel?: string;
  /** The release facts, replacing the default `distributed` ones whole. */
  readonly releaseFacts?: ReleaseFacts;
  readonly github?: Partial<GitHub>;
  readonly rules?: Record<string, string | number>;
  readonly env?: Record<string, string>;
  readonly tty?: { readonly stdout: boolean; readonly stderr: boolean };
  readonly notices?: false | NoticeSettings;
  /** The name of the refresh option, or false to turn off CLI input for it. */
  readonly refreshName?: string | false;
  /** Where the help plugin sits beside `selfUpdate()`, when the application installs it. */
  readonly help?: 'before' | 'after';
  readonly restyle?: boolean;
  readonly verbose?: boolean;
  /** Each run and refresh child records its process group and session. */
  readonly session?: boolean;
  /**
   * `fixture` starts the fixture again with its scenario; `inert` starts a runtime that does
   * nothing; words name a program, which under `run` is a missing file that cannot start.
   */
  readonly program?: 'fixture' | 'inert' | readonly string[];
}

/** The release facts of a script-installed binary at `version`, on the channel it derives. */
function scriptFacts(box: Sandbox, version: string, channel: string): ReleaseFacts {
  return {
    build: 'distributed',
    installation: { digest: `sha256:${digestOf(binaryBytes)}`, method: 'script', path: box.binary },
    release: { asset, channel, repository: 'acme/notes', version },
  };
}

/**
 * Moves the sandbox's binary into `managed`, a package manager's layout under the sandbox root, and
 * leaves a link at the recorded path, answering the binary's new real path.
 */
function moveIntoManaged(box: Sandbox, managed: string): string {
  const directory = join(box.root, managed);
  const executable = join(directory, 'notes');
  mkdirSync(directory, { recursive: true });
  renameSync(box.binary, executable);
  symlinkSync(executable, box.binary);
  return executable;
}

/** The script release facts of the sandbox's record, with `npmPackage` baked when given. */
function managedScriptFacts(box: Sandbox, npmPackage: string | undefined): ReleaseFacts {
  const facts = scriptFacts(box, '1.5.0', 'stable');
  return {
    ...facts,
    release: {
      asset,
      channel: 'stable',
      ...(npmPackage === undefined ? {} : { npmPackage }),
      repository: 'acme/notes',
      version: '1.5.0',
    },
  };
}

/**
 * Runs `notes ...argv` as a real process at a terminal in the sandbox, the fixture its own refresh
 * program, for the one case that reads a real session and process group.
 */
function runProcess(box: Sandbox, argv: string[], scenario: Scenario = {}) {
  const file = join(box.root, 'scenario.json');
  const program =
    scenario.program === 'inert' ? [process.execPath, '-e', ''] : (scenario.program ?? 'fixture');
  writeFileSync(
    file,
    JSON.stringify({
      cache: box.cache,
      env: {
        CI: '',
        HOME: box.home,
        NO_COLOR: '1',
        NO_UPDATE_NOTIFIER: '',
        XDG_CACHE_HOME: box.cacheHome,
        XDG_STATE_HOME: box.state,
        ...scenario.env,
      },
      events: box.events,
      github: { ...defaultGitHub, ...scenario.github },
      help: scenario.help,
      ...('notices' in scenario ? { notices: scenario.notices } : {}),
      program,
      release:
        'releaseFacts' in scenario
          ? scenario.releaseFacts
          : scriptFacts(box, scenario.version ?? '1.5.0', scenario.channel ?? 'stable'),
      requests: box.requests,
      restyle: scenario.restyle,
      rules: scenario.rules,
      session: scenario.session,
      tty: scenario.tty ?? { stderr: true, stdout: true },
    }),
  );
  return invoke(fixture, [file, ...argv]);
}

/** What `update.json` in a directory holds, or `null` when nothing readable is there. */
function cacheIn(directory: string): string | null {
  try {
    return readFileSync(join(directory, 'update.json'), 'utf8');
  } catch {
    return null;
  }
}

/** Appends one event to the sandbox's events file. */
function record(box: Sandbox, event: FixtureEvent): void {
  appendFileSync(box.events, `${JSON.stringify(event)}\n`);
}

/**
 * Runs `notes ...argv` on sealed facts at an 80-column terminal. The refresh program runs the same
 * application in-process with the words, directory, and environment the run spawned it with, and
 * records when it started, what the cache held then, and its exit; `inert` answers and records
 * nothing.
 */
async function run(box: Sandbox, argv: readonly string[], scenario: Scenario = {}) {
  const env = {
    CI: '',
    HOME: box.home,
    NO_COLOR: '1',
    NO_UPDATE_NOTIFIER: '',
    XDG_CACHE_HOME: box.cacheHome,
    XDG_STATE_HOME: box.state,
    ...scenario.env,
  };
  const release =
    'releaseFacts' in scenario
      ? scenario.releaseFacts
      : scriptFacts(box, scenario.version ?? '1.5.0', scenario.channel ?? 'stable');
  const tty = scenario.tty ?? { stderr: true, stdout: true };
  const streams: ('stdout' | 'stderr')[] = [];
  if (tty.stdout) {
    streams.push('stdout');
  }
  if (tty.stderr) {
    streams.push('stderr');
  }
  const application = {
    github: { ...defaultGitHub, ...scenario.github },
    help: scenario.help,
    notices: scenario.notices,
    refreshName: scenario.refreshName,
    release,
    requests: box.requests,
    restyle: scenario.restyle,
    rules: scenario.rules,
    verbose: scenario.verbose,
  };
  const runReturned = Promise.withResolvers<void>();
  const refresh: Program = (call) => {
    const child = refreshOnce(call);
    running.add(child);
    return child.finally(() => running.delete(child));
  };
  const refreshOnce = async (call: ProgramCall): Promise<ProgramAnswer> => {
    if (scenario.program === 'inert') {
      return {};
    }
    record(box, { cache: cacheIn(call.cwd), cwd: call.cwd, event: 'start', role: 'child' });
    /*
     * One fake GitHub replaces fetch at a time, so the refresh runs once the run that started it
     * has returned, as the process fixture held a child's requests until its run had exited.
     */
    await runReturned.promise;
    const child = await runSelfUpdate(
      application,
      {
        argv: call.args,
        cwd: call.cwd,
        env: call.env,
        ...(release === undefined ? {} : { release }),
      },
      { requested: (url) => record(box, { event: 'request', role: 'child', url }) },
    );
    record(box, {
      cache: cacheIn(box.cache),
      code: child.status,
      event: 'exit',
      role: 'child',
      stderr: child.stderr,
    });
    return { code: child.status, stderr: child.stderr, stdout: child.stdout };
  };
  const program =
    scenario.program === undefined || typeof scenario.program === 'string'
      ? ['notice-refresh']
      : scenario.program;
  /*
   * A program the scenario names stands for a file that is not there: it cannot start, so its exit
   * settles as `unstarted`, as a real spawn of a missing file does.
   */
  const programs: Record<string, Program> = { 'notice-refresh': refresh };
  const [named] = program;
  if (named !== undefined && named !== 'notice-refresh') {
    programs[named] = () => {
      throw new Error(`spawn ${named} ENOENT`);
    };
  }
  try {
    const result = await runSelfUpdate(
      application,
      {
        argv,
        env,
        home: env.HOME,
        ...(release === undefined ? {} : { release }),
        program,
        programs,
        ...(streams.length === 0 ? {} : { terminal: { columns: 80, rows: 24, streams } }),
      },
      { afterRun: (mock) => runMocks.set(box, mock) },
    );
    record(box, { cache: cacheIn(box.cache), code: result.status, event: 'exit', role: 'run' });
    return result;
  } finally {
    runReturned.resolve();
  }
}

/** The mock of the last run in each sandbox, which keeps recording after the run returns. */
const runMocks = new WeakMap<Sandbox, MockProcess>();

/**
 * What the last run's own streams hold now. Read after `childrenDone`, it shows whether a refresh
 * child, which runs after its run returned, wrote anything there.
 */
function runStreams(box: Sandbox): { stderr: string; stdout: string } {
  const mock = runMocks.get(box);
  if (mock === undefined) {
    throw new Error('No run has recorded its mock in this sandbox.');
  }
  return { stderr: mock.stderr.text, stdout: mock.stdout.text };
}

/** One event the fixture recorded: a run's or a child's start, request, exit, or session. */
interface FixtureEvent {
  readonly event: 'start' | 'request' | 'exit' | 'session';
  readonly role: 'run' | 'child';
  readonly cache?: string | null;
  readonly cwd?: string;
  readonly code?: number;
  /** What a refresh child answered on stderr, on its exit. */
  readonly stderr?: string;
  readonly url?: string;
  readonly group?: number;
  readonly session?: number;
}

function events(box: Sandbox): FixtureEvent[] {
  return existsSync(box.events)
    ? readFileSync(box.events, 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line))
    : [];
}

function childEvents(box: Sandbox): FixtureEvent[] {
  return events(box).filter(({ role }) => role === 'child');
}

/** Waits until every refresh child that started has exited, failing past the deadline. */
async function childrenDone(box: Sandbox): Promise<FixtureEvent[]> {
  const deadline = Date.now() + childDeadline;
  while (Date.now() < deadline) {
    const found = childEvents(box);
    const started = found.filter(({ event }) => event === 'start').length;
    const exited = found.filter(({ event }) => event === 'exit').length;
    if (started > 0 && started === exited) {
      return found;
    }
    await sleep(25);
  }
  throw new Error(
    `No refresh child finished in ${childDeadline} ms: ${JSON.stringify(events(box))}`,
  );
}

/** The lines a run wrote to stderr, each with any lane glyph and the space after it removed. */
function lines(stderr: string): string[] {
  return stderr
    .trim()
    .split('\n')
    .map((line) => line.replace(/^\P{ASCII} /u, ''));
}

/** The pinned line a refresh writes, matched with any `checked` between two times. */
function expectRefreshed(
  content: string | null | undefined,
  from: number,
  latest: string | null,
  tagPrefix?: string,
) {
  const parsed: unknown = JSON.parse(content ?? 'null');
  expect(parsed).toEqual({
    channel: 'stable',
    checked: expect.any(String),
    format: 1,
    latest,
    repository: 'acme/notes',
    ...(tagPrefix === undefined ? {} : { tagPrefix }),
  });
  const checked = Date.parse(JSON.parse(content ?? '{}').checked);
  const written = { checked: new Date(checked).toISOString(), latest };
  expect(content).toBe(cacheLine(tagPrefix === undefined ? written : { ...written, tagPrefix }));
  expect(checked).toBeGreaterThanOrEqual(from);
  expect(checked).toBeLessThanOrEqual(Date.now());
}

test('a fresh cache naming a newer release prints the notice after the Command line through lanes.info, and starts no child', async () => {
  const box = sandbox();
  const line = cacheLine();
  writeCache(box, line);
  const result = await run(box, ['add']);
  expect(result.status).toBe(0);
  expect(result.stdout).toBe('');
  expect(result.stderr).toBe(`✔ Added note 12.\nℹ ${noticeLines.join('\n')}\n`);

  const restyled = sandbox();
  writeCache(restyled, line);
  const styled = await run(restyled, ['add'], { restyle: true });
  // The override owns the lane, wrapping included, so its notice stays one line.
  expect(styled.stderr).toBe(`✔ Added note 12.\n[info] ${notice}\n`);

  await sleep(quiet);
  expect(childEvents(box)).toEqual([]);
  expect(readFileSync(box.file, 'utf8')).toBe(line);
});

test.each([
  {
    channel: 'stable',
    command: 'brew upgrade notes-cli',
    formula: 'notes-cli',
    latest: '1.5.1',
    method: 'brew',
    version: '1.5.0',
  },
  ...[
    { install: 'npm install -g', method: 'npm' },
    { install: 'pnpm add -g', method: 'pnpm' },
    { install: 'bun add -g', method: 'bun' },
    { install: 'yarn global add', method: 'yarn' },
  ].flatMap(({ install, method }) =>
    [
      { channel: 'stable', latest: '1.5.1', version: '1.5.0' },
      { channel: 'next', latest: '1.6.0-next.2', version: '1.6.0-next.1' },
    ].map(({ channel, latest, version }) => ({
      channel,
      command: `${install} @acme/notes@${latest}`,
      formula: undefined,
      latest,
      method,
      version,
    })),
  ),
])(
  'a $method install on $channel names $command in the notice',
  async ({ channel, command, formula, latest, method, version }) => {
    const box = sandbox();
    const line = cacheLine({ channel, latest });
    writeCache(box, line);
    const result = await run(box, ['add'], {
      releaseFacts: {
        build: 'distributed',
        installation: { ...(formula === undefined ? {} : { formula }), method, path: box.binary },
        release: { channel, npmPackage: '@acme/notes', repository: 'acme/notes', version },
      },
      restyle: true,
    });
    expect(result).toMatchObject({
      status: 0,
      stderr: `✔ Added note 12.\n[info] notes ${latest} is available on the ${channel} channel. Run ${command} to update from ${version}.\n`,
    });
    expect(childEvents(box)).toEqual([]);
    expect(readFileSync(box.file, 'utf8')).toBe(line);
  },
);

test.each([
  { label: 'a missing package name', method: 'npm' },
  { label: 'a package scope with a capital letter', method: 'npm', npmPackage: '@Acme/x' },
  { label: 'a package name with a space', method: 'npm', npmPackage: 'a b' },
  {
    label: 'a package name longer than 214 characters',
    method: 'npm',
    npmPackage: 'a'.repeat(215),
  },
  { formula: '-rf', label: 'a formula starting with a dash', method: 'brew' },
  { formula: 'notes\n', label: 'a formula with a newline', method: 'brew' },
])('$label skips a stale update check', async ({ npmPackage, formula, method }) => {
  const box = sandbox();
  const line = cacheLine({ checked: hoursAgo(25) });
  writeCache(box, line);
  const result = await run(box, ['-vv', 'add'], {
    releaseFacts: {
      build: 'distributed',
      installation: { ...(formula === undefined ? {} : { formula }), method, path: box.binary },
      release: {
        channel: 'stable',
        ...(npmPackage === undefined ? {} : { npmPackage }),
        repository: 'acme/notes',
        version: '1.5.0',
      },
    },
    verbose: true,
  });
  expect(result.status).toBe(0);
  expect(stripVTControlCharacters(result.stderr)).toBe(
    `✔ Added note 12.\n  ┆ Skipped the update check: notes was installed by ${method}, and its facts give no\n    upgrade command.\n`,
  );
  expect(childEvents(box)).toEqual([]);
  expect(readFileSync(box.file, 'utf8')).toBe(line);
});

test.each([
  {
    command: 'brew upgrade notes-cli',
    managed: 'Cellar/notes-cli/1.5.0/bin',
    npmPackage: undefined,
  },
  {
    command: 'npm install -g @acme/notes@1.5.1',
    managed: 'prefix/lib/node_modules/@acme/notes/bin',
    npmPackage: '@acme/notes',
  },
  {
    command: 'pnpm add -g @acme/notes@1.5.1',
    managed: 'pnpm/store/v11/links/@acme/notes/1.5.0/hash/node_modules/@acme/notes/bin',
    npmPackage: '@acme/notes',
  },
  {
    command: 'bun add -g @acme/notes@1.5.1',
    managed: '.bun/install/global/node_modules/@acme/notes/bin',
    npmPackage: '@acme/notes',
  },
  {
    command: 'yarn global add @acme/notes@1.5.1',
    managed: '.config/yarn/global/node_modules/@acme/notes/bin',
    npmPackage: '@acme/notes',
  },
])(
  'a matching script record whose path resolves into $managed names $command, as the refusal reads it',
  async ({ command, managed, npmPackage }) => {
    const box = sandbox();
    const executable = moveIntoManaged(box, managed);
    const line = cacheLine();
    writeCache(box, line);
    const result = await run(box, ['add'], {
      releaseFacts: managedScriptFacts(box, npmPackage),
      restyle: true,
    });
    expect(realpathSync(box.binary)).toBe(executable);
    expect(result).toMatchObject({
      status: 0,
      stderr: `✔ Added note 12.\n[info] notes 1.5.1 is available on the stable channel. Run ${command} to update from 1.5.0.\n`,
    });
    expect(childEvents(box)).toEqual([]);
  },
);

test("a matching script record that resolves into npm's global root with no baked package name skips the check", async () => {
  const box = sandbox();
  moveIntoManaged(box, 'prefix/lib/node_modules/@acme/notes/bin');
  const line = cacheLine({ checked: hoursAgo(25) });
  writeCache(box, line);
  const result = await run(box, ['-vv', 'add'], {
    releaseFacts: managedScriptFacts(box, undefined),
    verbose: true,
  });
  expect(result.status).toBe(0);
  expect(stripVTControlCharacters(result.stderr)).toBe(
    `✔ Added note 12.\n  ┆ Skipped the update check: notes was installed by npm, and its facts give no\n    upgrade command.\n`,
  );
  expect(childEvents(box)).toEqual([]);
  expect(readFileSync(box.file, 'utf8')).toBe(line);
});

test('an npm bundle refreshes an empty GitHub release source without announcing an update', async () => {
  const box = sandbox();
  const scenario: Scenario = {
    github: { latest: null },
    releaseFacts: {
      build: 'distributed',
      installation: { method: 'npm', path: box.binary },
      release: {
        channel: 'stable',
        npmPackage: '@acme/notes',
        repository: 'acme/notes',
        version: '1.5.0',
      },
    },
  };
  const first = await run(box, ['add'], scenario);
  expect(first).toMatchObject({ status: 0, stderr: '✔ Added note 12.\n' });
  await expect(childrenDone(box)).resolves.toContainEqual(
    expect.objectContaining({ code: 0, event: 'exit' }),
  );
  expect(JSON.parse(cacheIn(box.cache) ?? 'null')).toMatchObject({ latest: null });
  const second = await run(box, ['add'], scenario);
  expect(second).toMatchObject({ status: 0, stderr: '✔ Added note 12.\n' });
  expect(childEvents(box).filter(({ event }) => event === 'start')).toHaveLength(1);
});

test('a cache naming 1.10.0 prints the notice to a run of 1.9.0, by SemVer precedence', async () => {
  const box = sandbox();
  writeCache(box, cacheLine({ latest: '1.10.0' }));
  const result = await run(box, ['add'], { program: 'inert', version: '1.9.0' });
  expect(lines(result.stderr)).toEqual([
    'Added note 12.',
    'notes 1.10.0 is available on the stable channel. Run notes self-update to',
    '  update from 1.9.0.',
  ]);
});

test.each([
  ['the running version', cacheLine({ latest: '1.5.0' })],
  ['an older version', cacheLine({ latest: '1.4.2' })],
  ['null', cacheLine({ latest: null })],
  ['another channel', cacheLine({ channel: 'next', latest: '1.6.0-next.1' })],
  ['another repository', cacheLine({ repository: 'acme/other' })],
])('a cache naming %s prints no notice', async (_label, line) => {
  const box = sandbox();
  writeCache(box, line);
  const result = await run(box, ['add'], { program: 'inert' });
  expect(result.status).toBe(0);
  expect(lines(result.stderr)).toEqual(['Added note 12.']);
});

test('a fresh cache with an extra member and its members reordered reads the same', async () => {
  const box = sandbox();
  const line = `{"latest":"1.5.1","note":"kept","channel":"stable","repository":"acme/notes","checked":"${hoursAgo(1)}","format":1}\n`;
  writeCache(box, line);
  const result = await run(box, ['add']);
  expect(lines(result.stderr)).toEqual(['Added note 12.', ...noticeLines]);
  await sleep(quiet);
  expect(childEvents(box)).toEqual([]);
  expect(readFileSync(box.file, 'utf8')).toBe(line);
});

test('no refresh is recorded or started when the child could not use the refresh option', async () => {
  const box = sandbox();
  const result = await run(box, ['add'], { refreshName: false });
  expect(result.status).toBe(0);
  expect(childEvents(box)).toEqual([]);
  expect(existsSync(box.file)).toBe(false);
});

test('the refresh child starts with the name the application gave its option', async () => {
  const box = sandbox();
  const from = Date.now();
  const scenario = { refreshName: 'refresh-cache' };
  await run(box, ['add'], scenario);
  const children = await childrenDone(box);
  expect(children.at(-1)).toMatchObject({ code: 0, event: 'exit', stderr: '' });
  expectRefreshed(readFileSync(box.file, 'utf8'), from, '1.5.1');
  const old = await run(box, ['self-update', '--refresh-notice'], scenario);
  expect(old.status).toBe(2);
});

test.each([
  ['whose format is 2', cacheLine().replace('"format":1', '"format":2'), []],
  ['whose checked is not a time', cacheLine({ checked: 'yesterday' }), noticeLines],
])('a cache %s is stale and starts a child', async (_label, line, expected) => {
  const box = sandbox();
  writeCache(box, line);
  const from = Date.now();
  const result = await run(box, ['add']);
  expect(lines(result.stderr)).toEqual(['Added note 12.', ...expected]);
  const children = await childrenDone(box);
  expect(children.filter(({ event }) => event === 'start')).toHaveLength(1);
  expectRefreshed(readFileSync(box.file, 'utf8'), from, '1.5.1');
});

test('a cache that is a directory is stale, so it names no release', async () => {
  const box = sandbox();
  mkdirSync(box.file, { recursive: true });
  const result = await run(box, ['add'], { program: 'inert' });
  expect(result.status).toBe(0);
  expect(lines(result.stderr)).toEqual(['Added note 12.']);
});

test.each([
  ['missing', undefined],
  ['25 hours old', cacheLine({ checked: hoursAgo(25), latest: '1.5.0' })],
  ['an hour ahead', cacheLine({ checked: hoursAgo(-1), latest: '1.5.0' })],
  ['for another channel', cacheLine({ channel: 'next', latest: null })],
  ['holding {', '{'],
])(
  'a cache %s starts one child, which finds the run’s checked, waits for the run to exit, and writes the latest version',
  async (_label, line) => {
    const box = sandbox();
    if (line !== undefined) {
      writeCache(box, line);
    }
    const from = Date.now();
    const result = await run(box, ['add']);
    expect(result.status).toBe(0);
    expect(lines(result.stderr)).toEqual(['Added note 12.']);

    const children = await childrenDone(box);
    const all = events(box);
    const runExit = all.find(({ event, role }) => event === 'exit' && role === 'run');
    // The run wrote `checked` before it started the child.
    // It kept a latest only from a cache whose one fault is its `checked`.
    const kept = line?.includes('"latest":"1.5.0"') === true ? '1.5.0' : null;
    expectRefreshed(runExit?.cache, from, kept);
    const starts = children.filter(({ event }) => event === 'start');
    expect(starts).toEqual([
      { cache: runExit?.cache, cwd: box.cache, event: 'start', role: 'child' },
    ]);
    // The run exited before the child's first request was answered.
    const firstRequest = all.findIndex(
      ({ event, role }) => event === 'request' && role === 'child',
    );
    expect(runExit).toBeDefined();
    expect(firstRequest).toBeGreaterThan(all.findLastIndex(({ role }) => role === 'run'));
    expect(children.at(-1)).toMatchObject({ code: 0, event: 'exit' });
    expectRefreshed(readFileSync(box.file, 'utf8'), from, '1.5.1');
  },
);

test.each([
  ['25 hours old', hoursAgo(25)],
  ['an hour ahead', hoursAgo(-1)],
  ['not a time', 'not a time'],
])(
  'a cache naming 1.5.1 whose checked is %s prints the notice, starts a child, and keeps 1.5.1 as latest',
  async (_label, checked) => {
    const box = sandbox();
    writeCache(box, cacheLine({ checked }));
    const from = Date.now();
    const result = await run(box, ['add'], { github: { latest: 'v1.5.0' } });
    expect(lines(result.stderr)).toEqual(['Added note 12.', ...noticeLines]);
    await childrenDone(box);
    const runExit = events(box).find(({ event, role }) => event === 'exit' && role === 'run');
    expectRefreshed(runExit?.cache, from, '1.5.1');
    // The child then writes what GitHub answered.
    expectRefreshed(readFileSync(box.file, 'utf8'), from, '1.5.0');
  },
);

test('a cache directory whose parents are missing is created with them, by the run and by its child', async () => {
  const box = sandbox();
  const cacheHome = join(box.root, 'a', 'b');
  const cache = join(cacheHome, 'notes');
  const from = Date.now();
  const result = await run(box, ['add'], { env: { XDG_CACHE_HOME: cacheHome } });
  expect(result).toEqual({ status: 0, stderr: '✔ Added note 12.\n', stdout: '' });
  const children = await childrenDone(box);
  const start = children.find(({ event }) => event === 'start');
  expect(start?.cwd).toBe(cache);
  // The run wrote `checked` before it started the child.
  expectRefreshed(start?.cache, from, null);
  expect(children.at(-1)).toMatchObject({ code: 0, event: 'exit' });
  expectRefreshed(readFileSync(join(cache, 'update.json'), 'utf8'), from, '1.5.1');
});

// A process test: a session and a process group belong to real processes, which
// `detached` gives the refresh child, and no mock holds them.
test.skipIf(process.platform !== 'linux')(
  'the refresh child leads its own session and process group, apart from the run',
  async () => {
    const box = sandbox();
    runProcess(box, ['add'], { session: true });
    const children = await childrenDone(box);
    const sessions = events(box).filter(({ event }) => event === 'session');
    const runSession = sessions.find(({ role }) => role === 'run');
    const childSession = sessions.find(({ role }) => role === 'child');
    expect(runSession).toBeDefined();
    expect(childSession).toBeDefined();
    expect(childSession?.session).not.toBe(runSession?.session);
    expect(childSession?.group).not.toBe(runSession?.group);
    // A child that called setsid leads both: its session and its group are its own process.
    expect(childSession?.group).toBe(childSession?.session);
    expect(children.at(-1)).toMatchObject({ event: 'exit' });
  },
);

test('a 503 makes the child exit 1 and write nothing, so the run’s checked stays and a second run starts no child', async () => {
  const box = sandbox();
  const from = Date.now();
  const first = await run(box, ['add'], { rules: { 'releases/latest': 503 } });
  expect(first).toEqual({ status: 0, stderr: '✔ Added note 12.\n', stdout: '' });
  const children = await childrenDone(box);
  expect(children.at(-1)).toMatchObject({ code: 1, event: 'exit' });
  // The child answered its own failure sentence, which never reaches the run's streams.
  expect(children.at(-1)?.stderr).not.toBe('');
  expect(runStreams(box)).toEqual({ stderr: first.stderr, stdout: first.stdout });
  const runExit = events(box).find(({ event, role }) => event === 'exit' && role === 'run');
  expect(readFileSync(box.file, 'utf8')).toBe(runExit?.cache);
  expectRefreshed(runExit?.cache, from, null);

  rmSync(box.events);
  const second = await run(box, ['add']);
  expect(lines(second.stderr)).toEqual(['Added note 12.']);
  await sleep(quiet);
  expect(childEvents(box)).toEqual([]);
});

test('self-update --refresh-notice resolves stable through releases/latest, requests no asset, writes the pinned line, and prints nothing', async () => {
  const box = sandbox();
  const from = Date.now();
  const result = await run(box, ['self-update', '--refresh-notice'], {
    tty: { stderr: false, stdout: false },
  });
  expect(result).toEqual({ status: 0, stderr: '', stdout: '' });
  expect(readFileSync(box.requests, 'utf8')).toBe(
    'https://github.com/acme/notes/releases/latest\n',
  );
  expectRefreshed(readFileSync(box.file, 'utf8'), from, '1.5.1');
});

test('self-update --refresh-notice on next resolves through the feed past a tag whose SHA256SUMS answers 404', async () => {
  const box = sandbox();
  const result = await run(box, ['self-update', '--refresh-notice'], {
    channel: 'next',
    github: {
      feed: ['v1.7.0-next.1', 'v1.6.0-next.2', 'v1.5.1'],
      releases: Object.fromEntries([githubRelease('1.6.0-next.2'), githubRelease('1.5.1')]),
    },
    version: '1.6.0-next.1',
  });
  expect(result).toEqual({ status: 0, stderr: '', stdout: '' });
  const requested = readFileSync(box.requests, 'utf8').trim().split('\n');
  expect(requested.slice(0, 3)).toEqual([
    'https://github.com/acme/notes/releases.atom',
    'https://github.com/acme/notes/releases/download/v1.7.0-next.1/SHA256SUMS',
    'https://github.com/acme/notes/releases/download/v1.6.0-next.2/SHA256SUMS',
  ]);
  expect(requested.filter((url) => url.endsWith(asset))).toEqual([]);
  const written: unknown = JSON.parse(readFileSync(box.file, 'utf8'));
  expect(written).toMatchObject({ channel: 'next', latest: '1.6.0-next.2' });
});

test('self-update --refresh-notice writes null for a channel with no release', async () => {
  const box = sandbox();
  const from = Date.now();
  const result = await run(box, ['self-update', '--refresh-notice'], { github: { latest: null } });
  expect(result).toEqual({ status: 0, stderr: '', stdout: '' });
  expectRefreshed(readFileSync(box.file, 'utf8'), from, null);
});

test.each([[['1.4.0']], [['--channel', 'next']], [['--check']]])(
  'self-update --refresh-notice beside %j is a usage error',
  async (argv) => {
    const box = sandbox();
    const result = await run(box, ['self-update', '--refresh-notice', ...argv]);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain(
      'Option "--refresh-notice" cannot be given with other inputs. Leave out the other inputs.',
    );
    expect(existsSync(box.requests)).toBe(false);
    expect(existsSync(box.cache)).toBe(false);
  },
);

test('self-update --refresh-notice can refresh an assetless release', async () => {
  const box = sandbox();
  const from = Date.now();
  const result = await run(box, ['self-update', '--refresh-notice'], {
    releaseFacts: {
      build: 'distributed',
      release: { channel: 'stable', repository: 'acme/notes', version: '1.5.0' },
    },
  });
  expect(result).toMatchObject({ status: 0, stderr: '', stdout: '' });
  expectRefreshed(cacheIn(box.cache), from, '1.5.1');
});

test('self-update --refresh-notice refuses a run with no release group or no cache directory', async () => {
  const box = sandbox();
  const unbuilt = await run(box, ['self-update', '--refresh-notice'], {
    releaseFacts: { build: 'distributed' },
  });
  expect(unbuilt.status).toBe(1);
  expect(unbuilt.stderr).toBe(
    'notes has no release facts, so it cannot check for updates. Install a release build of notes, then try again.\n',
  );
  const homeless = await run(box, ['self-update', '--refresh-notice'], {
    env: { HOME: 'home', XDG_CACHE_HOME: '' },
  });
  expect(homeless.status).toBe(1);
  expect(homeless.stderr).toBe(
    'notes cannot find its cache directory because HOME is not an absolute path. Set HOME to an absolute path.\n',
  );
  expect(existsSync(box.requests)).toBe(false);
  expect(existsSync(box.cache)).toBe(false);
});

test.skipIf(process.getuid?.() === 0)(
  'self-update --refresh-notice exits 1 with the write sentence when its cache directory cannot be written',
  async () => {
    const box = sandbox();
    mkdirSync(box.cache);
    chmodSync(box.cache, 0o555);
    const result = await run(box, ['self-update', '--refresh-notice'], {
      tty: { stderr: false, stdout: false },
    });
    expect(result).toEqual({
      status: 1,
      stderr: `notes could not write its update cache to ${box.cache}. Free space there or check its permissions, then run self-update --refresh-notice again.\n`,
      stdout: '',
    });
    expect(readdirSync(box.cache)).toEqual([]);
  },
);

test('--refresh-notice is listed by no help page', async () => {
  const box = sandbox();
  const result = await run(box, ['self-update', '--help'], {
    help: 'before',
    tty: { stderr: false, stdout: false },
  });
  expect(result.status).toBe(0);
  expect(result.stdout).toContain('--check');
  expect(result.stdout).not.toContain('refresh');
});

test('--refresh-notice is offered by no completion', async () => {
  const graph = new Application('notes', { plugins: [selfUpdate()] }).inspect();
  const offered = answer(graph, locate(graph, ['self-update', '--']));
  expect(offered).toContain('--check');
  expect(offered).not.toContain('refresh');
});

/** A run left out: its label, its words, and the scenario that leaves it out. */
const leftOut: [string, string[], (box: Sandbox) => Scenario][] = [
  ['an action that fails', ['fail'], () => ({})],
  ['a run cancelled during its action', ['cancel'], () => ({})],
  ['--help under the help plugin', ['--help'], () => ({ help: 'before' })],
  ['--help under a help plugin installed after it', ['--help'], () => ({ help: 'after' })],
  ['self-update itself', ['self-update', '--check'], () => ({})],
  ['stderr that is not a terminal', ['add'], () => ({ tty: { stderr: false, stdout: true } })],
  ['stdout that is not a terminal', ['add'], () => ({ tty: { stderr: true, stdout: false } })],
  ['CI=1', ['add'], () => ({ env: { CI: '1' } })],
  ['NO_UPDATE_NOTIFIER=1', ['add'], () => ({ env: { NO_UPDATE_NOTIFIER: '1' } })],
  [
    'the author’s env set to 1',
    ['add'],
    () => ({ env: { NOTES_NO_UPDATE_NOTICE: '1' }, notices: { env: 'NOTES_NO_UPDATE_NOTICE' } }),
  ],
  ['notices: false', ['add'], () => ({ notices: false })],
  ['a source build', ['add'], () => ({ releaseFacts: { build: 'source' } })],
  [
    'a release with no asset',
    ['add'],
    () => ({
      releaseFacts: {
        build: 'distributed',
        release: { channel: 'stable', repository: 'acme/notes', version: '1.5.0' },
      },
    }),
  ],
  [
    'a script installation whose release names no asset',
    ['add'],
    (box) => {
      const { build, installation } = scriptFacts(box, '1.5.0', 'stable');
      const group = { channel: 'stable', repository: 'acme/notes', version: '1.5.0' };
      return {
        releaseFacts: {
          build,
          ...(installation === undefined ? {} : { installation }),
          release: group,
        },
      };
    },
  ],
  [
    'the method npm',
    ['add'],
    (box) => {
      const base = scriptFacts(box, '1.5.0', 'stable');
      return {
        releaseFacts: {
          ...base,
          installation: {
            digest: `sha256:${digestOf(binaryBytes)}`,
            method: 'npm',
            path: box.binary,
          },
        },
      };
    },
  ],
  [
    'no installation',
    ['add'],
    (box) => {
      const { build, release: group } = scriptFacts(box, '1.5.0', 'stable');
      return { releaseFacts: { build, ...(group === undefined ? {} : { release: group }) } };
    },
  ],
  [
    'a relative HOME with no XDG_CACHE_HOME',
    ['add'],
    () => ({ env: { HOME: 'home', XDG_CACHE_HOME: '' } }),
  ],
];

test('runs left out print no notice, write no cache, and start no child', async () => {
  // A stale cache naming 1.5.1 would print the notice and start a child, were the run not left out.
  const line = cacheLine({ checked: hoursAgo(25) });
  const boxes = new Map<string, Sandbox>();
  const observed: Record<string, { cache: string[][]; notice: boolean; children?: unknown }> = {};
  for (const [label, argv, scenario] of leftOut) {
    const box = sandbox();
    boxes.set(label, box);
    writeCache(box, line);
    const result = await run(box, argv, scenario(box));
    observed[label] = {
      cache: readdirSync(box.cache).map((name) => [
        name,
        readFileSync(join(box.cache, name), 'utf8'),
      ]),
      notice: `${result.stdout}${result.stderr}`.includes('is available'),
    };
  }
  await sleep(quiet);
  for (const [label, box] of boxes) {
    const found = observed[label];
    if (found !== undefined) {
      found.children = childEvents(box);
    }
  }
  const expected = { cache: [['update.json', line]], children: [], notice: false };
  expect(observed).toEqual(Object.fromEntries(leftOut.map(([label]) => [label, expected])));
});

test('a run whose action returns once it is cancelled exits 130, prints no notice, writes no cache, and starts no child', async () => {
  const box = sandbox();
  const line = cacheLine({ checked: hoursAgo(25) });
  writeCache(box, line);
  const result = await run(box, ['interrupt']);
  expect(result.status).toBe(130);
  expect(`${result.stdout}${result.stderr}`).not.toContain('is available');
  await sleep(quiet);
  expect(readdirSync(box.cache)).toEqual(['update.json']);
  expect(readFileSync(box.file, 'utf8')).toBe(line);
  expect(childEvents(box)).toEqual([]);
});

test('NO_UPDATE_NOTIFIER and the author’s env set to the empty string do not turn notices off', async () => {
  const box = sandbox();
  writeCache(box, cacheLine());
  const result = await run(box, ['add'], {
    env: { NOTES_NO_UPDATE_NOTICE: '', NO_UPDATE_NOTIFIER: '' },
    notices: { env: 'NOTES_NO_UPDATE_NOTICE' },
  });
  expect(lines(result.stderr)).toEqual(['Added note 12.', ...noticeLines]);
});

test('CI=false does not turn notices off, as ci-info reads it', async () => {
  const box = sandbox();
  writeCache(box, cacheLine());
  const result = await run(box, ['add'], { env: { CI: 'false' } });
  expect(lines(result.stderr)).toEqual(['Added note 12.', ...noticeLines]);
});

test.skipIf(process.getuid?.() === 0)(
  'a cache directory that cannot be written exits 0 with the Command line alone and starts no child',
  async () => {
    const box = sandbox();
    mkdirSync(box.cache);
    chmodSync(box.cache, 0o555);
    const result = await run(box, ['add']);
    expect(result).toEqual({ status: 0, stderr: '✔ Added note 12.\n', stdout: '' });
    await sleep(quiet);
    expect(childEvents(box)).toEqual([]);
  },
);

test('a program naming a missing file exits 0 with the Command line alone', async () => {
  const box = sandbox();
  const result = await run(box, ['add'], { program: [join(box.root, 'missing-runtime')] });
  expect(result).toEqual({ status: 0, stderr: '✔ Added note 12.\n', stdout: '' });
  // The run still wrote `checked`, so the next run waits a day before it looks again.
  expect(JSON.parse(readFileSync(box.file, 'utf8'))).toMatchObject({ latest: null });
});

test('the cache is fresh from its checked time until 24 hours later, and stale outside that span', async () => {
  const now = Date.parse('2026-10-14T12:00:00.000Z');
  const lookup = { channel: 'stable', repository: 'acme/notes', tagPrefix: '' };
  const at = (checked: string) => judgeCache(cacheLine({ checked }), lookup, now);
  expect(at('2026-10-14T12:00:00.000Z')).toMatchObject({ fresh: true, latest: '1.5.1' });
  expect(at('2026-10-13T12:00:00.001Z')).toMatchObject({ fresh: true, latest: '1.5.1' });
  expect(at('2026-10-13T12:00:00.000Z')).toMatchObject({ fresh: false, latest: '1.5.1' });
  expect(at('2026-10-14T12:00:00.001Z')).toMatchObject({ fresh: false, latest: '1.5.1' });
  // A time in another form is not a time the cache holds.
  expect(at('2026-10-14T11:00:00Z')).toMatchObject({ fresh: false, latest: '1.5.1' });
  expect(judgeCache(cacheLine({ latest: 'v1.5.1' }), lookup, now)).toEqual({
    fresh: false,
    latest: undefined,
  });
});

/*
 * Tag prefixes. `notes` is built with the tag prefix `notes/`, in a repository whose
 * feed also holds `sync/` releases; a cache records the prefix it was written for.
 */

const prefixedGitHub: Partial<GitHub> = {
  feed: ['sync%2Fv1.6.0', 'notes%2Fv1.5.1'],
  latest: 'notes/v1.5.1',
  releases: { 'notes/v1.5.1': githubRelease('1.5.1')[1] },
};

/** The script release facts of notes 1.5.0 on stable, built with the tag prefix `notes/`. */
function prefixedFacts(box: Sandbox): ReleaseFacts {
  const facts = scriptFacts(box, '1.5.0', 'stable');
  return {
    ...facts,
    release: {
      asset,
      channel: 'stable',
      repository: 'acme/notes',
      tagPrefix: 'notes/',
      version: '1.5.0',
    },
  };
}

test.each([
  ['no tagPrefix', cacheLine()],
  ['another tagPrefix', cacheLine({ tagPrefix: 'sync/' })],
])(
  'a fresh cache with %s is stale for an application with a prefix: no notice, null before the refresh, and the member last in each write',
  async (_label, line) => {
    const box = sandbox();
    writeCache(box, line);
    const from = Date.now();
    const result = await run(box, ['add'], {
      github: prefixedGitHub,
      releaseFacts: prefixedFacts(box),
    });
    expect(result).toEqual({ status: 0, stderr: '✔ Added note 12.\n', stdout: '' });
    const children = await childrenDone(box);
    expect(children.at(-1)).toMatchObject({ code: 0, event: 'exit' });
    const runExit = events(box).find(({ event, role }) => event === 'exit' && role === 'run');
    expectRefreshed(runExit?.cache, from, null, 'notes/');
    expectRefreshed(readFileSync(box.file, 'utf8'), from, '1.5.1', 'notes/');
  },
);

test('a fresh cache with the application’s own prefix names its notice, and the same cache is stale for an application with none', async () => {
  const prefixed = sandbox();
  writeCache(prefixed, cacheLine({ tagPrefix: 'notes/' }));
  const noticed = await run(prefixed, ['add'], {
    github: prefixedGitHub,
    releaseFacts: prefixedFacts(prefixed),
  });
  expect(lines(noticed.stderr)).toEqual(['Added note 12.', ...noticeLines]);
  await sleep(quiet);
  expect(childEvents(prefixed)).toEqual([]);

  const bare = sandbox();
  writeCache(bare, cacheLine({ tagPrefix: 'notes/' }));
  const from = Date.now();
  const result = await run(bare, ['add']);
  expect(lines(result.stderr)).toEqual(['Added note 12.']);
  await childrenDone(bare);
  const runExit = events(bare).find(({ event, role }) => event === 'exit' && role === 'run');
  expectRefreshed(runExit?.cache, from, null);
  expectRefreshed(readFileSync(bare.file, 'utf8'), from, '1.5.1');
});

test('with the refresh failing, a second run of a prefixed application within the day finds the first run’s cache fresh and starts no child', async () => {
  const box = sandbox();
  const from = Date.now();
  const scenario = { github: prefixedGitHub, releaseFacts: prefixedFacts(box) };
  const first = await run(box, ['add'], { ...scenario, rules: { 'releases/latest': 503 } });
  expect(first).toEqual({ status: 0, stderr: '✔ Added note 12.\n', stdout: '' });
  const children = await childrenDone(box);
  expect(children.at(-1)).toMatchObject({ code: 1, event: 'exit' });
  expectRefreshed(readFileSync(box.file, 'utf8'), from, null, 'notes/');

  rmSync(box.events);
  const second = await run(box, ['add'], scenario);
  expect(lines(second.stderr)).toEqual(['Added note 12.']);
  await sleep(quiet);
  expect(childEvents(box)).toEqual([]);
});

test('self-update --refresh-notice of a prefixed application reads the feed past the latest release of another package', async () => {
  const box = sandbox();
  const from = Date.now();
  const facts = prefixedFacts(box);
  const result = await run(box, ['self-update', '--refresh-notice'], {
    github: { ...prefixedGitHub, latest: 'sync/v1.6.0' },
    releaseFacts: facts,
    tty: { stderr: false, stdout: false },
  });
  expect(result).toEqual({ status: 0, stderr: '', stdout: '' });
  expect(readFileSync(box.requests, 'utf8').trim().split('\n')).toEqual([
    'https://github.com/acme/notes/releases/latest',
    'https://github.com/acme/notes/releases.atom',
    'https://github.com/acme/notes/releases/download/notes/v1.5.1/SHA256SUMS',
    'https://release-assets.example/notes/v1.5.1/SHA256SUMS',
  ]);
  expectRefreshed(readFileSync(box.file, 'utf8'), from, '1.5.1', 'notes/');
});
