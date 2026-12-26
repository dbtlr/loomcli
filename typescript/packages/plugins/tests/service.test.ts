/*
 * Acceptance plan for the service plugin (docs/plugins/service.md#the-children).
 *
 * The plugin is proven when isolated runs under Node and Bun produce these results. Each fixture
 * sets `HOME`, `XDG_CONFIG_HOME`, and `XDG_STATE_HOME` to temporary directories and runs an
 * application that installs `service()` on a mock process whose `systemctl`, `loginctl`, and
 * `launchctl` programs answer from the scenario and record each call (`fixtures/service-programs.ts`),
 * with the platform the case names, so both backends run on either CI platform. The state races and
 * deadlines use a controlled clock. The process-signal and umask cases run through `processHandle`
 * with the same answers served by fake managers first on `PATH` (`fixtures/service-manager.mjs`).
 *
 * - Installing. A distributed run on `linux` writes the pinned unit, records it in `service.json`,
 *   and calls `daemon-reload`, `enable`, and `restart` in that order; a second install calls no
 *   `daemon-reload` and prints the unchanged line. On `darwin` it writes the pinned plist and calls
 *   the session check, `enable`, and `bootstrap`; a second install with the agent loaded unloads it, polls until
 *   `print` exits 113, and calls `bootstrap`, and an install after an earlier one failed between
 *   its write and `bootstrap` prints the unchanged line and loads the plist on disk, and one whose
 *   text changed writes the plist, calls `enable`, unloads the agent, polls until `print` exits
 *   113, then calls `bootstrap`. A `program` of an interpreter and a script, a `run` word holding a
 *   space, `"`, `$`, and `%`, and a description holding `&` and `<` each render with the pinned
 *   quoting. An install after the label changed stops and disables the earlier unit and removes its
 *   file. An application with no description renders its name as the description. Every child but
 *   `install` and `status`, which send their results there, leaves stdout empty. Under umask `002`, the unit and the plist are written with mode
 *   `600`, and an install that finds a unit with mode `644` unchanged leaves it with mode `600`.
 * - Refusing. A source build and a development build each exit 1 with the pinned sentence and call
 *   nothing. An unrecorded file, a recorded file changed since, a symbolic link, and a directory at
 *   the unit's path each exit 1, write nothing, and call nothing after the refusal. `win32` exits 1
 *   from every child, and a relative `HOME` exits 1 from every child. A file with the rendered text
 *   that `service.json` does not list refuses as unrecorded, and on `darwin` every refusal calls no
 *   `launchctl`. A `program` word holding a newline exits 1 with nothing written. A damaged and an
 *   unknown-format `service.json` each fail `install` and `uninstall` with the pinned sentence and
 *   call nothing.
 * - Children. `start`, `stop`, and `restart` call the pinned commands on each backend, and exit 1
 *   with the not-installed sentence when no file is at the path. On launchd, `stop` leaves the
 *   plist. `uninstall` disables, removes, and reloads on systemd, unloads and removes on launchd,
 *   keeps a changed unit with the kept line, refuses an unrecorded unit, and prints the
 *   nothing-to-remove line and exits 0 when nothing is installed. A recorded unit whose file is
 *   gone calls `stop` on systemd and `bootout` on launchd, prints the already-gone line, and clears
 *   the record. After the label changed with no reinstall, `uninstall` stops the earlier unit,
 *   removes its file, and clears the record.
 * - Managers. A fake `systemctl` that exits 1 fails `restart` with the pinned sentence and prints
 *   none of its output. A `PATH` with no `systemctl` fails with the cannot-find sentence. On
 *   launchd, a `bootout` that exits 3, 36, or 113 is no failure. On `linux`, an environment with no
 *   `XDG_RUNTIME_DIR` passes `/run/user/<uid>` to every call.
 * - Status. Each `ActiveState` of `active`, `inactive`, `failed`, and `activating`, and each
 *   launchd `print` of a running agent, a loaded agent with no process, and an agent that is not
 *   loaded, gives the pinned text and JSON. A unit with no file and no loaded job reads
 *   `not installed` and exits 0, and one with no file whose job the manager reports running reads
 *   that state and its pid. A `show` that exits 1 gives `unknown` with its note and exits 0.
 *   `Linger=no` and a `print gui/<uid>` that exits 113 add their notes. A state read that never
 *   exits, and one that ignores SIGTERM, each end at 5 seconds and give `unknown` with a note naming
 *   the call and the limit, and exit 0; a session read that never exits adds no note. The `status`
 *   callback receives Loom's result and an `invoke` that runs the application's own Command; its
 *   members follow Loom's, scalars print as rows under the notes, a reserved key is dropped, and
 *   one that throws exits 1 with no report. It is not called for a unit that is not installed. An
 *   application's override of `serviceStatus` replaces the text and leaves the JSON.
 * - Stability. Both managers distinguish the `activating` state from a pending restart and expose the last
 *   exit and restart count. A start or `status --check` compares after the fixed window. A change
 *   of pid or restart count fails, and status gives one final report before the failure. Bootstrap
 *   can wait for launchd's first process. Each bounded read has its own limit.
 * - No login session. On `darwin`, a `print gui/<uid>` that exits 112, 113, or 125 makes `install`
 *   write and record the plist, call nothing more, and send the at-login result in text and JSON; a
 *   second install finds it unchanged and still starts nothing; any other code and a read that
 *   runs out fail install. `start` and `restart` fail with the plain sentence, `stop` and
 *   `uninstall` succeed on 112 and 125, and status reads 112 and 125 as not loaded, waiting for the
 *   next login, with `--check` naming the missing session.
 * - Under sudo on macOS. As user ID 0 in a home another user owns, reached through a link or not,
 *   each child but `install` calls launchctl on the domain of the home's owner, and `install` exits 1
 *   with its sentence, writes nothing, and calls nothing, after the build check, unless the author
 *   sets `allowRootInstall`. On `linux` the calls
 *   keep the run's own user ID.
 * - The install result. With a session, install reads the domain first and then makes the calls and
 *   the start window it always has, sending the started result with its pid; on `linux` it reads
 *   `State` and `Linger` after the window. A failed window sends no result. The `installed`
 *   callback receives Loom's result, its members follow Loom's in their own order, scalars print as
 *   rows, a reserved key is dropped, and one that throws fails with the unit installed. An
 *   application's override of `serviceInstall` replaces the text and leaves the JSON.
 * - Waiting. A run aborted while launchd's unload is polled, one aborted during a manager call, and
 *   one aborted during a status read exit 130 and leave the record as the module left it.
 * - Settings and the graph. Each settings fault throws its pinned diagnostic at the call. `run`
 *   words naming an unknown Command, a group, an unknown option, a misplaced option, an unexpected
 *   argument, and an option with no value each fail the build with `run-unrouted`, and `check()`
 *   reports it. `run` words that end in passthrough words after `--` pass.
 * - Packaging. `pnpm check:packed` resolves `@loomcli/plugins/service` from the packed tarball
 *   under Node and Bun.
 */

import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { DeclarationError } from '@loomcli/core';
import type { ProcessTerminal, ReleaseFacts } from '@loomcli/core';
import { service } from '@loomcli/plugins/service';
import type { ServiceSettings } from '@loomcli/plugins/service';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';

import { invoke } from '../../../scripts/test-process.js';
import { ruleParts } from '../../../scripts/test-rules.js';
import { runOnMock } from './fixtures/in-process.ts';
import {
  checked,
  inspected,
  mixedRootApplication,
  serviceGraphApplication,
} from './fixtures/service-graph.ts';
import { servicePrograms } from './fixtures/service-programs.js';
import { run as fixtureRun } from './fixtures/service-run-app.js';

const fixture = new URL('fixtures/service-run.mjs', import.meta.url);
const managerFixture = fileURLToPath(new URL('fixtures/service-manager.mjs', import.meta.url));

/** The user id the plugin reads from the process, which the fixture shares with the test. */
const uid = process.getuid?.() ?? 0;
const domain = `gui/${uid}`;
const agent = `${domain}/com.acme.notes`;
const systemdShow = showCall('com.acme.notes');
const launchdPrint = `launchctl print ${agent}`;

/** How long one read that status makes may run, in milliseconds (docs/plugins/service.md#status). */
const readLimit = 5000;

const program = ['/opt/notes/bin/notes'];
const runWords = ['serve', '--port', '8080'];

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { force: true, recursive: true });
  }
});

/** A sandbox: a home, a config and a state directory, and a directory of fake managers. */
function sandbox() {
  const root = mkdtempSync(join(tmpdir(), 'loom-service-'));
  roots.push(root);
  const box = {
    bin: join(root, 'bin'),
    calls: join(root, 'calls.jsonl'),
    config: join(root, 'config'),
    home: join(root, 'home'),
    marker: join(root, 'abort'),
    callbackLog: join(root, 'callback.json'),
    root,
    state: join(root, 'state'),
  };
  for (const directory of [box.bin, box.config, box.home, box.state]) {
    mkdirSync(directory, { recursive: true });
  }
  for (const name of ['systemctl', 'loginctl', 'launchctl']) {
    fakeManager(box, name);
  }
  return box;
}

type Box = ReturnType<typeof sandbox>;

/** Writes one fake manager program on the sandbox's `PATH`, which runs the shared fake. */
function fakeManager(box: Box, name: string): void {
  const path = join(box.bin, name);
  const scenario = join(box.root, 'scenario.json');
  writeFileSync(
    path,
    `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(managerFixture)} ${JSON.stringify(scenario)} ${name} "$@"\n`,
  );
  chmodSync(path, 0o755);
}

/** One rule of a fake manager: its exact words and the answers it gives in turn. */
interface Answer {
  readonly exit?: number;
  readonly stdout?: string;
  readonly abort?: boolean;
  readonly hang?: boolean;
  readonly deaf?: boolean;
  readonly delay?: number;
}
type Answers = Record<string, Answer | readonly Answer[]>;

interface Scenario {
  readonly environment?: Readonly<Record<string, string>>;
  readonly output?: string;
  readonly stopTimeout?: number;
  readonly logging?: 'files' | 'console';
  readonly logFiles?: readonly string[];
  /** Makes the mock end each wait after its time, which the fake clock then advances. */
  readonly waits?: 'real';
  /** Receives the milliseconds of each wait the run made. */
  readonly waited?: number[];
  readonly platform?: string;
  readonly program?: readonly string[];
  readonly release?: ReleaseFacts;
  readonly label?: string;
  readonly run?: readonly string[];
  readonly description?: string | null;
  readonly status?: 'extras' | 'reserved' | 'throw';
  readonly overrideStatus?: boolean;
  readonly overrideNotes?: boolean;
  readonly installed?: 'extras' | 'reserved' | 'throw';
  readonly overrideInstall?: boolean;
  readonly answers?: Answers;
  readonly env?: Record<string, string | undefined>;
  readonly umask?: number;
  readonly terminal?: ProcessTerminal;
  readonly german?: boolean;
  readonly signal?: AbortSignal;
  /** The run's user ID, the test's own when unnamed. */
  readonly uid?: number;
  readonly allowRootInstall?: true;
}

function showCall(label: string): string {
  const name = `${label}.service`;
  return `systemctl --user show ${name} --property=ActiveState,SubState,MainPID,NRestarts,Result,ExecMainCode,ExecMainStatus`;
}

/** Runs `notes service ...argv` in the sandbox against its fake managers. */
async function run(box: Box, argv: string[], scenario: Scenario = {}) {
  const [verb] = argv;
  const starting = verb === 'install' || verb === 'start' || verb === 'restart';
  const defaults =
    starting && scenario.platform !== 'darwin'
      ? {
          [showCall(scenario.label ?? 'com.acme.notes')]: {
            stdout: 'ActiveState=active\nMainPID=4120\n',
          },
        }
      : {};
  const answers = Object.entries({ ...defaults, ...scenario.answers }).map(([call, results]) => ({
    call,
    results: Array.isArray(results) ? results : [results],
  }));
  const facts = {
    abortMarker: box.marker,
    cwd: box.root,
    uid: scenario.uid ?? uid,
    answers,
    calls: box.calls,
    description: scenario.description,
    env: {
      HOME: box.home,
      PATH: box.bin,
      XDG_CONFIG_HOME: box.config,
      XDG_RUNTIME_DIR: '/run/user/given',
      XDG_STATE_HOME: box.state,
      ...scenario.env,
    },
    environment: scenario.environment,
    output: scenario.output,
    stopTimeout: scenario.stopTimeout,
    allowRootInstall: scenario.allowRootInstall,
    logging: scenario.logging,
    logFiles: scenario.logFiles,
    label: scenario.label,
    platform: scenario.platform ?? 'linux',
    status: scenario.status,
    overrideStatus: scenario.overrideStatus,
    overrideNotes: scenario.overrideNotes,
    installed: scenario.installed,
    overrideInstall: scenario.overrideInstall,
    callbackLog: box.callbackLog,
    program: scenario.program ?? program,
    release: scenario.release ?? { build: 'distributed' },
    run: scenario.run ?? runWords,
    terminal: scenario.terminal,
    umask: scenario.umask,
    german: scenario.german,
  };
  rmSync(`${box.calls}.counts`, { force: true });
  writeFileSync(join(box.root, 'scenario.json'), JSON.stringify(facts));
  const given = Object.values(scenario.answers ?? {}).flat();
  // A real process owns the umask and, when requested by a case, the manager termination signals.
  if (scenario.umask !== undefined || given.some((answer) => answer.deaf !== undefined)) {
    // A call that hangs and no abort ends runs until status's read limit ends it.
    const waits = given.some((answer) => answer.hang && answer.abort !== true);
    return invoke(fixture, [join(box.root, 'scenario.json'), 'service', ...argv], {
      wait: waits ? readLimit : 0,
    });
  }
  const controller = new AbortController();
  const signal =
    scenario.signal === undefined
      ? controller.signal
      : AbortSignal.any([controller.signal, scenario.signal]);
  // Only a call that delays or hangs needs the clock, to reach the read limit; the plugin's own
  // Waits end at once on the mock.
  const ownsClock =
    !vi.isFakeTimers() &&
    (scenario.waits === 'real' ||
      given.some((answer) => answer.hang === true || answer.delay !== undefined));
  if (ownsClock) {
    vi.useFakeTimers({ fakeNodeBuiltins: true, toFake: ['setTimeout', 'clearTimeout'] });
    // Keep advancing even when the first run schedules its timer after an asynchronous load.
    vi.setTimerTickMode('nextTimerAsync');
  }
  try {
    return await fixtureRun(
      ['service', ...argv],
      {
        ...facts,
        ...(scenario.waits === undefined ? {} : { waits: scenario.waits }),
        ...(scenario.waited === undefined ? {} : { waited: scenario.waited }),
        programs: servicePrograms({
          bin: box.bin,
          calls: box.calls,
          abort: () => controller.abort(),
          answers,
        }),
      },
      signal,
    );
  } finally {
    if (ownsClock) {
      vi.useRealTimers();
    }
  }
}

/** Every call the fake managers received, as their words. */
function calls(box: Box): string[] {
  return records(box).map((call) => call.words);
}

/** Let the application reach the first state read without advancing the clock under test. */
async function waitForStateRead(box: Box, status: string, priorReads = 0) {
  await vi.waitUntil(() => calls(box).filter((call) => call === status).length > priorReads, {
    interval: 0,
  });
}

function records(box: Box): { words: string; runtime: string | null }[] {
  return existsSync(box.calls)
    ? readFileSync(box.calls, 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line))
    : [];
}

/** Forgets the calls so far and every rule's count. */
function clearCalls(box: Box): void {
  rmSync(box.calls, { force: true });
  rmSync(`${box.calls}.counts`, { force: true });
}

/** The lines a run wrote to stderr, each with any lane glyph and the space after it removed. */
function lines(stderr: string): string[] {
  return stderr
    .trim()
    .split('\n')
    .map((line) => line.replace(/^\P{ASCII} /u, ''));
}

function digestOf(text: string) {
  return `sha256:${createHash('sha256').update(text).digest('hex')}`;
}

function systemdPath(box: Box, label = 'com.acme.notes'): string {
  return join(box.config, 'systemd', 'user', `${label}.service`);
}

function launchdPath(box: Box, label = 'com.acme.notes'): string {
  return join(box.home, 'Library', 'LaunchAgents', `${label}.plist`);
}

function linuxRecord(box: Box): string {
  return join(box.state, 'notes', 'installation', 'service.json');
}

function darwinRecord(box: Box): string {
  return join(box.home, 'Library', 'Application Support', 'notes', 'installation', 'service.json');
}

/** The pinned systemd unit for the default settings in the sandbox. */
function pinnedUnit(box: Box): string {
  return `[Unit]
Description=Keep notes in sync.
StartLimitIntervalSec=0

[Service]
ExecStart="/opt/notes/bin/notes" "serve" "--port" "8080"
WorkingDirectory=${box.home}
Restart=always
RestartSec=10
SuccessExitStatus=130 143

[Install]
WantedBy=default.target
`;
}

/** The pinned launchd plist for the default settings in the sandbox. */
function pinnedPlist(box: Box): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.acme.notes</string>
  <key>ProgramArguments</key>
  <array>
    <string>/opt/notes/bin/notes</string>
    <string>serve</string>
    <string>--port</string>
    <string>8080</string>
  </array>
  <key>WorkingDirectory</key>
  <string>${box.home}</string>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>10</integer>
</dict>
</plist>
`;
}

/** The plugin's file as the installed-files module writes it once a unit is committed. */
function committedRecord(directories: readonly string[], path: string, text: string): string {
  const files = [{ path, digest: digestOf(text) }];
  return `${JSON.stringify({ format: 1, state: 'committed', directories, files })}\n`;
}

/** The install view of a unit the start window saw running, with no notes and no output. */
function startedText(unit: string, written: boolean, pid?: number): string {
  const headline =
    pid === undefined
      ? 'Installed com.acme.notes and started it.'
      : `Installed com.acme.notes and started it (pid ${String(pid)}).`;
  return `${headline}\n  unit  ${unit} (${written ? 'written' : 'unchanged'})\n  next  Run notes service status to check on it.\n`;
}

/** The session read install makes on systemd once the start window passed. */
const lingerRead = `loginctl show-user ${uid} --property=State --property=Linger`;

/** The session check install, start, and restart make on launchd before they start the agent. */
const domainRead = `launchctl print ${domain}`;

/** The answers that report a launchd agent is not loaded. */
const notLoaded: Answers = { [`launchctl print ${agent}`]: { exit: 113 } };

/** The answers that report a loaded launchd agent. */
const runningAgent: Answer = { stdout: '\tstate = running\n' };
const loaded: Answers = { [`launchctl print ${agent}`]: runningAgent };

/** After an optional wait to unload, the fake agent runs once bootstrap is accepted. */
function bootstrapping(before: readonly Answer[] = [], target = agent): Answers {
  return { [`launchctl print ${target}`]: [...before, { exit: 113 }, runningAgent] };
}

describe('installing', () => {
  it.each([
    ['linux', 'name', { 'LESS\u001b': 'plain' }],
    ['linux', 'value', { LESS_TERMCAP_md: '\u001b[1m' }],
    ['darwin', 'name', { 'LESS\u001b': 'plain' }],
    ['darwin', 'value', { LESS_TERMCAP_md: '\u001b[1m' }],
  ])(
    'on %s refuses a control character in an environment %s before writing',
    async (platform, _field, environment) => {
      const box = sandbox();
      const result = await run(box, ['install'], {
        answers: notLoaded,
        environment,
        output: 'logs/notes.log',
        platform,
      });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('notes cannot write its service unit');
      expect(result.stderr).toContain('control character');
      expect(existsSync(platform === 'linux' ? systemdPath(box) : launchdPath(box))).toBe(false);
      expect(existsSync(join(box.home, 'logs'))).toBe(false);
      expect(calls(box)).toEqual([]);
    },
  );

  it('renders the Linux settings with literal environment values and an absolute output path', async () => {
    const box = sandbox();
    const output = join(box.home, 'logs', 'nested', 'notes "%$.log');
    const scenario = {
      environment: { ZED: `${String.raw`space "quote" & < > % $HOME \tail`}\nnext`, EMPTY: '' },
      output: 'logs/nested/notes "%$.log',
      stopTimeout: 180_001,
    };
    const first = await run(box, ['install'], scenario);
    expect(first.status).toBe(0);
    expect(statSync(dirname(output)).isDirectory()).toBe(true);
    expect(existsSync(output)).toBe(false);
    const directives = [
      'Environment="EMPTY="',
      `Environment="PATH=${box.bin}"`,
      String.raw`Environment="ZED=space \"quote\" & < > %% $HOME \\tail\nnext"`,
      `StandardOutput=append:${box.home}/logs/nested/notes "%%$.log`,
      `StandardError=append:${box.home}/logs/nested/notes "%%$.log`,
      'TimeoutStopSec=180001ms',
    ];
    expect(readFileSync(systemdPath(box), 'utf8')).toBe(
      pinnedUnit(box).replace('\n\n[Install]', `\n${directives.join('\n')}\n\n[Install]`),
    );
    writeFileSync(output, 'service output\n');
    const again = await run(box, ['install'], {
      ...scenario,
      environment: { EMPTY: '', ZED: scenario.environment.ZED },
    });
    expect(again.stderr).toContain('is unchanged.');
    const uninstalled = await run(box, ['uninstall'], scenario);
    expect(uninstalled.status).toBe(0);
    expect(readFileSync(output, 'utf8')).toBe('service output\n');
  });

  it('renders the macOS settings with XML entities and rounds the stop timeout up', async () => {
    const box = sandbox();
    const output = join(box.home, 'logs', 'notes & < > " \' %$.log');
    const first = await run(box, ['install'], {
      answers: bootstrapping(),
      environment: { ZED: `${String.raw`space "quote" & < > % $HOME \tail`}\nnext`, EMPTY: '' },
      output,
      platform: 'darwin',
      stopTimeout: 180_001,
    });
    expect(first.status).toBe(0);
    expect(statSync(dirname(output)).isDirectory()).toBe(true);
    const directives = [
      '  <key>EnvironmentVariables</key>',
      '  <dict>',
      '    <key>EMPTY</key>',
      '    <string></string>',
      '    <key>PATH</key>',
      `    <string>${box.bin}</string>`,
      '    <key>ZED</key>',
      `${String.raw`    <string>space &quot;quote&quot; &amp; &lt; &gt; % $HOME \tail`}\nnext</string>`,
      '  </dict>',
      '  <key>StandardOutPath</key>',
      `  <string>${box.home}/logs/notes &amp; &lt; &gt; &quot; &apos; %$.log</string>`,
      '  <key>StandardErrorPath</key>',
      `  <string>${box.home}/logs/notes &amp; &lt; &gt; &quot; &apos; %$.log</string>`,
      '  <key>ExitTimeOut</key>',
      '  <integer>181</integer>',
    ];
    expect(readFileSync(launchdPath(box), 'utf8')).toBe(
      pinnedPlist(box).replace('\n</dict>', `\n${directives.join('\n')}\n</dict>`),
    );
  });

  it('a distributed install on linux writes the pinned unit, records it, and reloads, enables, and restarts; a second is unchanged', async () => {
    const box = sandbox();
    const result = await run(box, ['install']);
    expect(result.status).toBe(0);
    const unit = systemdPath(box);
    expect(result.stdout).toBe(startedText(unit, true, 4120));
    expect(lines(result.stderr)).toEqual([`Wrote ${unit}.`]);
    expect(readFileSync(unit, 'utf8')).toBe(pinnedUnit(box));
    expect(readFileSync(linuxRecord(box), 'utf8')).toBe(
      committedRecord(
        [join(box.config, 'systemd'), join(box.config, 'systemd', 'user')],
        unit,
        pinnedUnit(box),
      ),
    );
    expect(calls(box)).toEqual([
      'systemctl --user daemon-reload',
      'systemctl --user enable com.acme.notes.service',
      'systemctl --user restart com.acme.notes.service',
      systemdShow,
      systemdShow,
      lingerRead,
    ]);
    clearCalls(box);
    const second = await run(box, ['install']);
    expect(second.status).toBe(0);
    expect(second.stdout).toBe(startedText(unit, false, 4120));
    expect(lines(second.stderr)).toEqual([`${unit} is unchanged.`]);
    expect(calls(box)).toEqual([
      'systemctl --user enable com.acme.notes.service',
      'systemctl --user restart com.acme.notes.service',
      systemdShow,
      systemdShow,
      lingerRead,
    ]);
  });

  it('a distributed install on darwin writes the pinned plist, enables, and bootstraps; a second install unloads a loaded agent, waits, and bootstraps, changed or not', async () => {
    const box = sandbox();
    const plist = launchdPath(box);
    const result = await run(box, ['install'], { answers: bootstrapping(), platform: 'darwin' });
    expect(result.status).toBe(0);
    expect(result.stdout).toBe(startedText(plist, true));
    expect(lines(result.stderr)).toEqual([`Wrote ${plist}.`]);
    expect(readFileSync(plist, 'utf8')).toBe(pinnedPlist(box));
    expect(JSON.parse(readFileSync(darwinRecord(box), 'utf8')).files).toEqual([
      { digest: digestOf(pinnedPlist(box)), path: plist },
    ]);
    expect(calls(box)).toEqual([
      domainRead,
      `launchctl enable ${agent}`,
      `launchctl bootout ${agent}`,
      `launchctl print ${agent}`,
      `launchctl bootstrap ${domain} ${plist}`,
      launchdPrint,
      launchdPrint,
    ]);

    clearCalls(box);
    const again = await run(box, ['install'], {
      answers: bootstrapping([{ delay: 6000, exit: 0 }]),
      platform: 'darwin',
    });
    expect(again.status).toBe(0);
    expect(again.stdout).toBe(startedText(plist, false));
    expect(lines(again.stderr)).toEqual([`${plist} is unchanged.`]);
    expect(calls(box)).toEqual([
      domainRead,
      `launchctl enable ${agent}`,
      `launchctl bootout ${agent}`,
      `launchctl print ${agent}`,
      `launchctl print ${agent}`,
      `launchctl bootstrap ${domain} ${plist}`,
      launchdPrint,
      launchdPrint,
    ]);

    clearCalls(box);
    const changed = await run(box, ['install'], {
      answers: bootstrapping([{ exit: 0 }, { exit: 0 }]),
      platform: 'darwin',
      run: ['serve'],
    });
    expect(changed.status).toBe(0);
    expect(changed.stdout).toBe(startedText(plist, true));
    expect(calls(box)).toEqual([
      domainRead,
      `launchctl enable ${agent}`,
      `launchctl bootout ${agent}`,
      `launchctl print ${agent}`,
      `launchctl print ${agent}`,
      `launchctl print ${agent}`,
      `launchctl bootstrap ${domain} ${plist}`,
      launchdPrint,
      launchdPrint,
    ]);
    expect(readFileSync(plist, 'utf8')).toContain(
      '<string>/opt/notes/bin/notes</string>\n    <string>serve</string>\n  </array>',
    );
  });

  it('an interpreter and a script, a run word with a space, ", $, and %, and a description with & and < render with the pinned quoting', async () => {
    const scenario: Scenario = {
      description: 'Notes & <more> at 100%',
      program: ['/usr/bin/node', '/srv/my notes/main.js'],
      run: ['serve', '--port', 'a b"c$d%e'],
    };
    const linux = sandbox();
    const fixtureResult1 = await run(linux, ['install'], scenario);
    expect(fixtureResult1.status).toBe(0);
    expect(readFileSync(systemdPath(linux), 'utf8')).toBe(`[Unit]
Description=Notes & <more> at 100%%
StartLimitIntervalSec=0

[Service]
ExecStart="/usr/bin/node" "/srv/my notes/main.js" "serve" "--port" "a b\\"c$$d%%e"
WorkingDirectory=${linux.home}
Restart=always
RestartSec=10
SuccessExitStatus=130 143

[Install]
WantedBy=default.target
`);
    const darwin = sandbox();
    const fixtureResult2 = await run(darwin, ['install'], {
      ...scenario,
      answers: bootstrapping(),
      platform: 'darwin',
    });
    expect(fixtureResult2.status).toBe(0);
    expect(readFileSync(launchdPath(darwin), 'utf8')).toContain(`  <array>
    <string>/usr/bin/node</string>
    <string>/srv/my notes/main.js</string>
    <string>serve</string>
    <string>--port</string>
    <string>a b&quot;c$d%e</string>
  </array>`);
  });

  it('an install after the label changed stops and disables the earlier unit and removes its file', async () => {
    const box = sandbox();
    const fixtureResult3 = await run(box, ['install'], { label: 'com.acme.old' });
    expect(fixtureResult3.status).toBe(0);
    clearCalls(box);
    const result = await run(box, ['install']);
    expect(result.status).toBe(0);
    expect(result.stdout).toBe(startedText(systemdPath(box), true, 4120));
    const old = systemdPath(box, 'com.acme.old');
    expect(lines(result.stderr)).toEqual([`Wrote ${systemdPath(box)}.`, `Removed ${old}.`]);
    expect(existsSync(old)).toBe(false);
    expect(calls(box)).toEqual([
      'systemctl --user stop com.acme.old.service',
      'systemctl --user disable com.acme.old.service',
      'systemctl --user daemon-reload',
      'systemctl --user enable com.acme.notes.service',
      'systemctl --user restart com.acme.notes.service',
      systemdShow,
      systemdShow,
      lingerRead,
    ]);
    expect(JSON.parse(readFileSync(linuxRecord(box), 'utf8')).files).toEqual([
      { digest: digestOf(pinnedUnit(box)), path: systemdPath(box) },
    ]);
  });

  it('an install after an earlier one failed between its write and bootstrap prints the unchanged line and loads the plist on disk', async () => {
    const box = sandbox();
    const plist = launchdPath(box);
    const fixtureResult4 = await run(box, ['install'], {
      answers: bootstrapping(),
      platform: 'darwin',
    });
    expect(fixtureResult4.status).toBe(0);
    clearCalls(box);
    const failed = await run(box, ['install'], {
      answers: { ...loaded, [`launchctl enable ${agent}`]: { exit: 1 } },
      platform: 'darwin',
      run: ['serve'],
    });
    expect(failed.status).toBe(1);
    expect(lines(failed.stderr)[0]).toBe(`Wrote ${plist}.`);
    expect(calls(box)).toEqual([domainRead, `launchctl enable ${agent}`]);
    clearCalls(box);
    const rerun = await run(box, ['install'], {
      answers: bootstrapping([{ exit: 0 }]),
      platform: 'darwin',
      run: ['serve'],
    });
    expect(rerun.status).toBe(0);
    expect(rerun.stdout).toBe(startedText(plist, false));
    expect(lines(rerun.stderr)).toEqual([`${plist} is unchanged.`]);
    expect(calls(box)).toEqual([
      domainRead,
      `launchctl enable ${agent}`,
      `launchctl bootout ${agent}`,
      `launchctl print ${agent}`,
      `launchctl print ${agent}`,
      `launchctl bootstrap ${domain} ${plist}`,
      launchdPrint,
      launchdPrint,
    ]);
    expect(calls(box).some((words) => words.includes('kickstart'))).toBe(false);
  });

  it('an install on darwin after the label changed unloads the earlier agent and removes its plist', async () => {
    const box = sandbox();
    const old = `${domain}/com.acme.old`;
    const answers = { ...bootstrapping(), [`launchctl print ${old}`]: { exit: 113 } };
    const fixtureResult5 = await run(box, ['install'], {
      answers: bootstrapping([], old),
      label: 'com.acme.old',
      platform: 'darwin',
    });
    expect(fixtureResult5.status).toBe(0);
    clearCalls(box);
    const result = await run(box, ['install'], { answers, platform: 'darwin' });
    expect(result.status).toBe(0);
    expect(existsSync(launchdPath(box, 'com.acme.old'))).toBe(false);
    expect(calls(box).slice(0, 2)).toEqual([`launchctl bootout ${old}`, `launchctl print ${old}`]);
  });

  it('under umask 002 the unit and the plist are written with mode 600', async () => {
    const linux = sandbox();
    const fixtureResult6 = await run(linux, ['install'], { umask: 0o002 });
    expect(fixtureResult6.status).toBe(0);
    expect(statSync(systemdPath(linux)).mode & 0o777).toBe(0o600);
    const darwin = sandbox();
    const fixtureResult7 = await run(darwin, ['install'], {
      answers: bootstrapping(),
      platform: 'darwin',
      umask: 0o002,
    });
    expect(fixtureResult7.status).toBe(0);
    expect(statSync(launchdPath(darwin)).mode & 0o777).toBe(0o600);
  });

  it('an install that finds a unit with mode 644 unchanged leaves it with mode 600', async () => {
    const linux = sandbox();
    const linuxFirst = await run(linux, ['install']);
    expect(linuxFirst.status).toBe(0);
    chmodSync(systemdPath(linux), 0o644);
    const linuxAgain = await run(linux, ['install']);
    expect(linuxAgain.status).toBe(0);
    expect(linuxAgain.stderr).toContain('is unchanged.');
    expect(statSync(systemdPath(linux)).mode & 0o777).toBe(0o600);
    const darwin = sandbox();
    const darwinFirst = await run(darwin, ['install'], {
      answers: bootstrapping(),
      platform: 'darwin',
    });
    expect(darwinFirst.status).toBe(0);
    chmodSync(launchdPath(darwin), 0o644);
    const darwinAgain = await run(darwin, ['install'], {
      answers: bootstrapping(),
      platform: 'darwin',
    });
    expect(darwinAgain.status).toBe(0);
    expect(darwinAgain.stderr).toContain('is unchanged.');
    expect(statSync(launchdPath(darwin)).mode & 0o777).toBe(0o600);
  });

  it('an application with no description renders its name as the description', async () => {
    const box = sandbox();
    const fixtureResult8 = await run(box, ['install'], { description: null });
    expect(fixtureResult8.status).toBe(0);
    expect(readFileSync(systemdPath(box), 'utf8')).toContain('\nDescription=notes\n');
  });

  it.each(['\n', '\r\n'])(
    'a description with the line break %j installs with a space in its place',
    async (lineBreak) => {
      const box = sandbox();
      const fixtureResult9 = await run(box, ['install'], {
        description: `Keep notes${lineBreak}in sync.`,
      });
      expect(fixtureResult9.status).toBe(0);
      expect(readFileSync(systemdPath(box), 'utf8')).toContain(
        '\nDescription=Keep notes in sync.\n',
      );
    },
  );
});

describe('refusing', () => {
  it('a regular file at the output folder fails install before writing the unit', async () => {
    const box = sandbox();
    const folder = join(box.home, 'logs');
    writeFileSync(folder, '');

    const result = await run(box, ['install'], { output: 'logs/console.log' });

    expect(result).toEqual({
      status: 1,
      stderr: `Cannot create the service output folder ${folder} because a file sits where a folder is needed. Remove or rename the file, then run notes service install again.\n`,
      stdout: '',
    });
    expect(existsSync(systemdPath(box))).toBe(false);
    expect(existsSync(linuxRecord(box))).toBe(false);
    expect(calls(box)).toEqual([]);
  });

  it.skipIf(uid === 0)(
    'an output folder under one the user can write but not search asks for both permissions',
    async () => {
      const box = sandbox();
      const parent = join(box.home, 'logs');
      mkdirSync(parent);
      chmodSync(parent, 0o600);
      try {
        const result = await run(box, ['install'], { output: 'logs/notes/console.log' });
        expect(result).toEqual({
          status: 1,
          stderr: `Cannot create the service output folder ${join(parent, 'notes')} because you do not have permission to write or search there. Make the location writable and searchable, then run notes service install again.\n`,
          stdout: '',
        });
      } finally {
        chmodSync(parent, 0o755);
      }
      expect(existsSync(systemdPath(box))).toBe(false);
      expect(calls(box)).toEqual([]);
    },
  );

  it.each([
    ['source', 'a source build'],
    ['development', 'a development build'],
  ] satisfies [ReleaseFacts['build'], string][])(
    'a %s build exits 1 with the pinned sentence and calls nothing',
    async (build, phrase) => {
      const box = sandbox();
      const result = await run(box, ['install'], { release: { build } });
      expect(result).toEqual({
        status: 1,
        stderr: `notes is ${phrase}, so it cannot install a service that would outlive it. Build it with loom build, then run the built notes service install.\n`,
        stdout: '',
      });
      expect(calls(box)).toEqual([]);
      expect(existsSync(systemdPath(box))).toBe(false);
    },
  );

  /** Puts something at the unit's path that the plugin's file does not list as it is. */
  const occupants: [string, (box: Box, path: string) => void, (path: string) => string][] = [
    [
      'an unrecorded file',
      (_box, path) => writeFileSync(path, 'hand written\n'),
      (path) =>
        `${path} was not written by notes service install, so install leaves it alone. Remove it, or uninstall it with whatever installed it, then run notes service install again.`,
    ],
    [
      'a symbolic link',
      (box, path) => symlinkSync(join(box.root, 'elsewhere'), path),
      (path) =>
        `${path} is not a regular file, so install leaves it alone. Remove it, then run notes service install again.`,
    ],
    [
      'a directory',
      (_box, path) => mkdirSync(path),
      (path) =>
        `${path} is not a regular file, so install leaves it alone. Remove it, then run notes service install again.`,
    ],
  ];

  describe.each([
    ['linux', systemdPath],
    ['darwin', launchdPath],
  ])('on %s', (platform, pathOf) => {
    it.each(occupants)(
      '%s at the unit path exits 1, writes nothing, and calls nothing',
      async (_name, occupy, sentence) => {
        const box = sandbox();
        const path = pathOf(box);
        mkdirSync(join(path, '..'), { recursive: true });
        occupy(box, path);
        const result = await run(box, ['install'], { answers: bootstrapping(), platform });
        expect(result).toEqual({ status: 1, stderr: `${sentence(path)}\n`, stdout: '' });
        expect(calls(box)).toEqual([]);
        expect(existsSync(platform === 'linux' ? linuxRecord(box) : darwinRecord(box))).toBe(false);
      },
    );

    it('a recorded file changed since exits 1, keeps the change, and calls nothing', async () => {
      const box = sandbox();
      const fixtureResult10 = await run(box, ['install'], { answers: bootstrapping(), platform });
      expect(fixtureResult10.status).toBe(0);
      const path = pathOf(box);
      writeFileSync(path, 'changed by hand\n');
      clearCalls(box);
      const result = await run(box, ['install'], { answers: bootstrapping(), platform });
      expect(result).toEqual({
        status: 1,
        stderr: `${path} changed since notes service install wrote it, so install leaves it alone. Remove it, then run notes service install again.\n`,
        stdout: '',
      });
      expect(readFileSync(path, 'utf8')).toBe('changed by hand\n');
      expect(calls(box)).toEqual([]);
    });

    it('a file with the rendered text that service.json does not list refuses as unrecorded', async () => {
      const box = sandbox();
      const path = pathOf(box);
      mkdirSync(join(path, '..'), { recursive: true });
      writeFileSync(path, platform === 'linux' ? pinnedUnit(box) : pinnedPlist(box));
      const result = await run(box, ['install'], { answers: bootstrapping(), platform });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(`${path} was not written by notes service install`);
      expect(calls(box)).toEqual([]);
    });
  });

  it('win32 and a relative HOME exit 1 from every child', async () => {
    const box = sandbox();
    for (const child of ['install', 'uninstall', 'start', 'stop', 'restart', 'status']) {
      await expect(run(box, [child], { platform: 'win32' })).resolves.toEqual({
        status: 1,
        stderr:
          'notes cannot run a service on win32. Run it on Linux with systemd or macOS with launchd.\n',
        stdout: '',
      });
      for (const platform of ['linux', 'darwin']) {
        await expect(run(box, [child], { env: { HOME: 'home' }, platform })).resolves.toEqual({
          status: 1,
          stderr:
            'notes cannot find its service unit because HOME is not an absolute path. Set HOME to an absolute path, then run the command again.\n',
          stdout: '',
        });
      }
    }
    expect(calls(box)).toEqual([]);
  });

  it('a program word holding a newline exits 1 with nothing written', async () => {
    const box = sandbox();
    const result = await run(box, ['install'], { program: ['/opt/notes\n/bin/notes'] });
    expect(result).toEqual({
      status: 1,
      stderr:
        'notes cannot write its service unit because a path, the description, or an environment variable holds a control character the unit cannot store. Remove the character, then run notes service install again.\n',
      stdout: '',
    });
    expect(existsSync(systemdPath(box))).toBe(false);
    expect(existsSync(linuxRecord(box))).toBe(false);
    expect(calls(box)).toEqual([]);
  });

  it.each([
    ['damaged', 'not json'],
    ['unknown-format', '{"format":3,"state":"committed","directories":[],"files":[]}\n'],
  ])(
    'a %s service.json fails install and uninstall with the pinned sentence and calls nothing',
    async (_reason, text) => {
      const box = sandbox();
      const record = linuxRecord(box);
      mkdirSync(join(record, '..'), { recursive: true });
      writeFileSync(record, text);
      for (const child of ['install', 'uninstall']) {
        await expect(run(box, [child])).resolves.toEqual({
          status: 1,
          stderr: `${record} cannot be read, so notes will not change the files it lists. Remove it and the files it lists, then run notes service ${child} again.\n`,
          stdout: '',
        });
      }
      expect(calls(box)).toEqual([]);
      expect(readFileSync(record, 'utf8')).toBe(text);
    },
  );
});

describe('children', () => {
  it('start, stop, and restart call the pinned systemd commands', async () => {
    const box = sandbox();
    const fixtureResult11 = await run(box, ['install']);
    expect(fixtureResult11.status).toBe(0);
    for (const [child, line] of [
      ['start', 'Started'],
      ['stop', 'Stopped'],
      ['restart', 'Restarted'],
    ]) {
      clearCalls(box);
      const result = await run(box, [child ?? '']);
      expect(result).toEqual({ status: 0, stderr: expect.any(String), stdout: '' });
      const reads = child === 'stop' ? [] : [systemdShow, systemdShow];
      const pid = child === 'stop' ? '' : ' (pid 4120)';
      expect(lines(result.stderr)).toEqual([`${line} com.acme.notes${pid}.`]);
      expect(calls(box)).toEqual([`systemctl --user ${child} com.acme.notes.service`, ...reads]);
    }
  });

  it('start, stop, and restart call the pinned launchd commands, and stop leaves the plist', async () => {
    const box = sandbox();
    const fixtureResult12 = await run(box, ['install'], {
      answers: bootstrapping(),
      platform: 'darwin',
    });
    expect(fixtureResult12.status).toBe(0);
    const cases: [string, Answers, string[]][] = [
      ['start', loaded, [`launchctl print ${agent}`, `launchctl kickstart ${agent}`]],
      [
        'start',
        bootstrapping(),
        [`launchctl print ${agent}`, `launchctl bootstrap ${domain} ${launchdPath(box)}`],
      ],
      [
        'stop',
        { [`launchctl print ${agent}`]: [{ exit: 0 }, { exit: 113 }] },
        [`launchctl bootout ${agent}`, `launchctl print ${agent}`, `launchctl print ${agent}`],
      ],
      ['restart', loaded, [`launchctl print ${agent}`, `launchctl kickstart -k ${agent}`]],
      [
        'restart',
        bootstrapping(),
        [`launchctl print ${agent}`, `launchctl bootstrap ${domain} ${launchdPath(box)}`],
      ],
    ];
    for (const [child, answers, expected] of cases) {
      clearCalls(box);
      const result = await run(box, [child], { answers, platform: 'darwin' });
      expect(result.status).toBe(0);
      expect(result.stdout).toBe('');
      expect(calls(box)).toEqual(
        child === 'stop' ? expected : [domainRead, ...expected, launchdPrint, launchdPrint],
      );
    }
    expect(readFileSync(launchdPath(box), 'utf8')).toBe(pinnedPlist(box));
  });

  it.each(['linux', 'darwin'])(
    'start, stop, and restart on %s exit 1 with the not-installed sentence when no file is at the path',
    async (platform) => {
      const box = sandbox();
      for (const child of ['start', 'stop', 'restart']) {
        await expect(run(box, [child], { platform })).resolves.toEqual({
          status: 1,
          stderr: 'com.acme.notes is not installed. Run notes service install first.\n',
          stdout: '',
        });
      }
      expect(calls(box)).toEqual([]);
    },
  );

  it('uninstall on systemd stops, disables, removes, reloads, and clears the record', async () => {
    const box = sandbox();
    const fixtureResult13 = await run(box, ['install']);
    expect(fixtureResult13.status).toBe(0);
    clearCalls(box);
    const result = await run(box, ['uninstall']);
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('');
    expect(lines(result.stderr)).toEqual([`Removed ${systemdPath(box)}.`]);
    expect(calls(box)).toEqual([
      'systemctl --user stop com.acme.notes.service',
      'systemctl --user disable com.acme.notes.service',
      'systemctl --user daemon-reload',
    ]);
    expect(existsSync(systemdPath(box))).toBe(false);
    expect(existsSync(linuxRecord(box))).toBe(false);
  });

  it.skipIf(uid === 0)(
    'uninstall names a record folder it cannot list before it stops or disables the unit',
    async () => {
      const box = sandbox();
      const installed = await run(box, ['install']);
      expect(installed.status).toBe(0);
      clearCalls(box);
      const folder = dirname(linuxRecord(box));
      const unit = readFileSync(systemdPath(box), 'utf8');
      const record = readFileSync(linuxRecord(box), 'utf8');
      // The record reads by name, and the folder that holds it cannot be listed.
      chmodSync(folder, 0o300);
      try {
        const result = await run(box, ['uninstall']);
        expect(result.status).toBe(1);
        expect(result.stdout).toBe('');
        expect(lines(result.stderr)).toEqual([
          `Cannot read ${folder} because you do not have permission to reach or read it. Make it readable, then run the command again.`,
        ]);
        expect(calls(box)).toEqual([]);
      } finally {
        chmodSync(folder, 0o755);
      }
      expect(readFileSync(systemdPath(box), 'utf8')).toBe(unit);
      expect(readFileSync(linuxRecord(box), 'utf8')).toBe(record);
    },
  );

  it('uninstall on launchd unloads the agent and removes the plist', async () => {
    const box = sandbox();
    const fixtureResult14 = await run(box, ['install'], {
      answers: bootstrapping(),
      platform: 'darwin',
    });
    expect(fixtureResult14.status).toBe(0);
    clearCalls(box);
    const result = await run(box, ['uninstall'], { answers: notLoaded, platform: 'darwin' });
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('');
    expect(lines(result.stderr)).toEqual([`Removed ${launchdPath(box)}.`]);
    expect(calls(box)).toEqual([`launchctl bootout ${agent}`, `launchctl print ${agent}`]);
    expect(existsSync(launchdPath(box))).toBe(false);
    expect(existsSync(darwinRecord(box))).toBe(false);
  });

  it('uninstall keeps a changed unit with the kept line', async () => {
    const box = sandbox();
    const fixtureResult15 = await run(box, ['install']);
    expect(fixtureResult15.status).toBe(0);
    writeFileSync(systemdPath(box), 'changed by hand\n');
    const result = await run(box, ['uninstall']);
    expect(result.status).toBe(0);
    expect(lines(result.stderr)).toEqual([
      `Kept ${systemdPath(box)} because it changed since notes service install wrote it. Remove it yourself when it is no longer needed.`,
    ]);
    expect(readFileSync(systemdPath(box), 'utf8')).toBe('changed by hand\n');
  });

  it('uninstall refuses an unrecorded unit and runs nothing', async () => {
    const box = sandbox();
    mkdirSync(join(systemdPath(box), '..'), { recursive: true });
    writeFileSync(systemdPath(box), 'hand written\n');
    await expect(run(box, ['uninstall'])).resolves.toEqual({
      status: 1,
      stderr: `${systemdPath(box)} was not written by notes service install, so uninstall leaves it alone. Remove it with whatever installed it.\n`,
      stdout: '',
    });
    expect(calls(box)).toEqual([]);
    expect(readFileSync(systemdPath(box), 'utf8')).toBe('hand written\n');
  });

  it('uninstall with nothing installed prints the nothing-to-remove line and exits 0', async () => {
    const box = sandbox();
    const result = await run(box, ['uninstall']);
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('');
    expect(lines(result.stderr)).toEqual([
      'com.acme.notes is not installed, so there is nothing to remove.',
    ]);
    expect(calls(box)).toEqual([]);
  });

  it('a recorded unit whose file is gone is stopped, reads as already gone, and the record clears', async () => {
    const linux = sandbox();
    const fixtureResult16 = await run(linux, ['install']);
    expect(fixtureResult16.status).toBe(0);
    rmSync(systemdPath(linux));
    clearCalls(linux);
    const systemd = await run(linux, ['uninstall']);
    expect(systemd.status).toBe(0);
    expect(lines(systemd.stderr)).toEqual([`${systemdPath(linux)} was already gone.`]);
    expect(calls(linux)).toEqual([
      'systemctl --user stop com.acme.notes.service',
      'systemctl --user daemon-reload',
    ]);
    expect(existsSync(linuxRecord(linux))).toBe(false);

    const darwin = sandbox();
    const fixtureResult17 = await run(darwin, ['install'], {
      answers: bootstrapping(),
      platform: 'darwin',
    });
    expect(fixtureResult17.status).toBe(0);
    rmSync(launchdPath(darwin));
    clearCalls(darwin);
    const launchd = await run(darwin, ['uninstall'], { answers: notLoaded, platform: 'darwin' });
    expect(launchd.status).toBe(0);
    expect(lines(launchd.stderr)).toEqual([`${launchdPath(darwin)} was already gone.`]);
    expect(calls(darwin)[0]).toBe(`launchctl bootout ${agent}`);
    expect(existsSync(darwinRecord(darwin))).toBe(false);
  });

  it('after the label changed with no reinstall, uninstall stops the earlier unit, removes its file, and clears the record', async () => {
    const box = sandbox();
    const fixtureResult18 = await run(box, ['install'], { label: 'com.acme.old' });
    expect(fixtureResult18.status).toBe(0);
    clearCalls(box);
    const result = await run(box, ['uninstall']);
    expect(result.status).toBe(0);
    const old = systemdPath(box, 'com.acme.old');
    expect(lines(result.stderr)).toEqual([`Removed ${old}.`]);
    expect(calls(box)).toEqual([
      'systemctl --user stop com.acme.old.service',
      'systemctl --user disable com.acme.old.service',
      'systemctl --user daemon-reload',
    ]);
    expect(existsSync(old)).toBe(false);
    expect(existsSync(linuxRecord(box))).toBe(false);
  });
});

describe('managers', () => {
  it('a systemctl that exits 1 fails restart with the pinned sentence and prints none of its output', async () => {
    const box = sandbox();
    const fixtureResult19 = await run(box, ['install']);
    expect(fixtureResult19.status).toBe(0);
    const result = await run(box, ['restart'], {
      answers: {
        'systemctl --user restart com.acme.notes.service': {
          exit: 1,
          stdout: 'secret output\n',
        },
      },
    });
    expect(result).toEqual({
      status: 1,
      stderr:
        'systemctl --user restart com.acme.notes.service exited with 1. Run systemctl --user status com.acme.notes.service to see why.\n',
      stdout: '',
    });
  });

  it('a launchctl call that exits with an unnamed code names the call and points at print', async () => {
    const box = sandbox();
    const result = await run(box, ['install'], {
      answers: { ...notLoaded, [`launchctl bootstrap ${domain} ${launchdPath(box)}`]: { exit: 5 } },
      platform: 'darwin',
    });
    expect(result.status).toBe(1);
    expect(lines(result.stderr).at(-1)).toBe(
      `launchctl bootstrap ${domain} ${launchdPath(box)} exited with 5. Run launchctl print ${agent} to see why.`,
    );
  });

  // Unescaped, U+E003 and the code after it read as the escape of U+E002, so the path loses characters.
  it('a launchctl call whose path holds a style delimiter prints the path as it is', async () => {
    const base = sandbox();
    const box = { ...base, home: join(base.root, 'my\uE002\uE003E002home') };
    mkdirSync(box.home);
    const result = await run(box, ['install'], {
      answers: { ...notLoaded, [`launchctl bootstrap ${domain} ${launchdPath(box)}`]: { exit: 5 } },
      platform: 'darwin',
    });
    expect(result.status).toBe(1);
    expect(lines(result.stderr).at(-1)).toBe(
      `launchctl bootstrap ${domain} ${launchdPath(box)} exited with 5. Run launchctl print ${agent} to see why.`,
    );
  });

  it('a PATH with no systemctl fails with the cannot-find sentence', async () => {
    const box = sandbox();
    const fixtureResult20 = await run(box, ['install']);
    expect(fixtureResult20.status).toBe(0);
    rmSync(join(box.bin, 'systemctl'));
    await expect(run(box, ['stop'])).resolves.toEqual({
      status: 1,
      stderr:
        'notes cannot find systemctl. Install systemd, or run the command where it is available.\n',
      stdout: '',
    });
  });

  it.each([3, 36, 113])('a launchd bootout that exits %i is no failure', async (code) => {
    const box = sandbox();
    const fixtureResult21 = await run(box, ['install'], {
      answers: bootstrapping(),
      platform: 'darwin',
    });
    expect(fixtureResult21.status).toBe(0);
    const result = await run(box, ['stop'], {
      answers: { ...notLoaded, [`launchctl bootout ${agent}`]: { exit: code } },
      platform: 'darwin',
    });
    expect(result.status).toBe(0);
    expect(lines(result.stderr)).toEqual(['Stopped com.acme.notes.']);
  });

  it('on linux, an environment with no XDG_RUNTIME_DIR passes /run/user/<uid> to every call, and a given one passes as it is', async () => {
    const box = sandbox();
    const fixtureResult22 = await run(box, ['install'], { env: { XDG_RUNTIME_DIR: undefined } });
    expect(fixtureResult22.status).toBe(0);
    const fixtureResult23 = await run(box, ['status'], { env: { XDG_RUNTIME_DIR: undefined } });
    expect(fixtureResult23.status).toBe(0);
    const absent = records(box);
    expect(absent.length).toBeGreaterThan(4);
    expect(absent.every((call) => call.runtime === `/run/user/${uid}`)).toBe(true);
    clearCalls(box);
    const fixtureResult24 = await run(box, ['restart']);
    expect(fixtureResult24.status).toBe(0);
    expect(records(box)).toEqual([
      { runtime: '/run/user/given', words: 'systemctl --user restart com.acme.notes.service' },
      { runtime: '/run/user/given', words: systemdShow },
      { runtime: '/run/user/given', words: systemdShow },
    ]);
  });
});

/** The members of a status that differ between cases. */
interface StatusMembers {
  readonly pid?: number;
  readonly running: boolean;
  readonly state: string;
  readonly restarts?: number;
  readonly lastExitCode?: number;
  readonly session?: { readonly loggedIn: boolean; readonly lingering?: boolean };
}

/** The status JSON of an installed unit, its members in the type's order. */
function statusJson(
  unit: string,
  { pid, running, state, restarts, lastExitCode, session }: StatusMembers,
  installed = true,
): string {
  const document = {
    label: 'com.acme.notes',
    unit,
    installed,
    running,
    state,
    ...(pid === undefined ? {} : { pid }),
    ...(restarts === undefined ? {} : { restarts }),
    ...(lastExitCode === undefined ? {} : { lastExitCode }),
    ...(session === undefined ? {} : { session }),
    notes: [],
  };
  return `${JSON.stringify(document, undefined, 2)}\n`;
}

/** The answers of one systemd show and a lingering user. */
function shown(active: string, pid: number): Answers {
  return {
    [systemdShow]: {
      stdout: `ActiveState=${active}\nMainPID=${pid}\n`,
    },
    [`loginctl show-user ${uid} --property=State --property=Linger`]: { stdout: 'Linger=yes\n' },
  };
}

describe('status', () => {
  it('reports the service state when a regular file blocks the output folder', async () => {
    const box = sandbox();
    const installed = await run(box, ['install']);
    expect(installed.status).toBe(0);
    writeFileSync(join(box.home, 'logs'), '');
    const result = await run(box, ['status', '--format', 'json'], {
      answers: shown('active', 4120),
      output: 'logs/console.log',
    });
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({
      output: { exists: false, path: join(box.home, 'logs', 'console.log') },
      running: true,
      state: 'active',
    });
  });

  it.each(['linux', 'darwin'])('reports output separately from logging on %s', async (platform) => {
    const box = sandbox();
    const output = 'console.log';
    const path = join(box.home, output);
    const scenario = {
      answers: platform === 'linux' ? shown('inactive', 0) : notLoaded,
      logging: 'console',
      output,
      platform,
    } satisfies Scenario;
    const text = await run(box, ['status'], scenario);
    expect(text.status).toBe(0);
    expect(text.stdout).toContain(`  output  ${path} (file missing)\n`);
    expect(text.stdout).not.toContain('  log ');
    const missing = await run(box, ['status', '--format', 'json'], scenario);
    expect(JSON.parse(missing.stdout)).toHaveProperty('output', { exists: false, path });
    expect(JSON.parse(missing.stdout)).not.toHaveProperty('logs');
    mkdirSync(path);
    const directory = await run(box, ['status', '--format', 'json'], scenario);
    expect(JSON.parse(directory.stdout)).toHaveProperty('output', { exists: false, path });
    rmSync(path, { recursive: true });
    writeFileSync(path, '');
    const logPath = join(box.home, 'records.log');
    const present = await run(box, ['status', '--format', 'json'], {
      ...scenario,
      logFiles: [logPath],
      logging: 'files',
    });
    expect(JSON.parse(present.stdout)).toHaveProperty('output', { exists: true, path });
    expect(JSON.parse(present.stdout)).toHaveProperty('logs', {
      files: [{ exists: false, path: logPath }],
      kind: 'files',
    });
  });

  it.each(['linux', 'darwin'])('names each log file and its absence on %s', async (platform) => {
    const box = sandbox();
    const first = join(box.root, 'first.jsonl');
    const second = join(box.root, 'second.jsonl');
    writeFileSync(first, 'a record\n');
    const installed = await run(box, ['install'], { platform, answers: bootstrapping() });
    expect(installed.status).toBe(0);
    const scenario = {
      platform,
      logging: 'files',
      logFiles: [first, second],
      answers: platform === 'linux' ? shown('active', 4120) : loaded,
    } satisfies Scenario;
    const text = await run(box, ['status'], scenario);
    expect(text.status).toBe(0);
    expect(text.stdout).toContain(`  log   ${first}\n  log   ${second} (no records yet)\n`);
    const json = await run(box, ['status', '--format', 'json'], scenario);
    expect(json.status).toBe(0);
    expect(JSON.parse(json.stdout).logs).toEqual({
      kind: 'files',
      files: [
        { path: first, exists: true },
        { path: second, exists: false },
      ],
    });
    expect(existsSync(second)).toBe(false);
  });

  it.each(['linux', 'darwin'])('names console capture on %s', async (platform) => {
    const box = sandbox();
    const installed = await run(box, ['install'], { platform, answers: bootstrapping() });
    expect(installed.status).toBe(0);
    const scenario = {
      platform,
      logging: 'console',
      answers: platform === 'linux' ? shown('active', 4120) : loaded,
    } satisfies Scenario;
    const text = await run(box, ['status'], scenario);
    expect(text.status).toBe(0);
    expect(text.stdout).toContain(
      platform === 'linux'
        ? '  log   Service console output goes to journald.\n'
        : '  log   Service console output goes nowhere: launchd discards it.\n',
    );
    const json = await run(box, ['status', '--format', 'json'], scenario);
    expect(json.status).toBe(0);
    expect(JSON.parse(json.stdout).logs).toEqual({
      kind: 'manager',
      capture: platform === 'linux' ? 'journald' : 'none',
    });
  });

  it.each(['linux', 'darwin'])(
    'reads whether a file exists before its own debug records reach it on %s',
    async (platform) => {
      const box = sandbox();
      const file = join(box.root, 'logs', 'debug.jsonl');
      const scenario = {
        platform,
        logging: 'files',
        logFiles: [file],
        env: { NOTES_LOG_LEVEL: 'debug' },
        answers: platform === 'linux' ? shown('active', 4120) : loaded,
      } satisfies Scenario;
      const json = await run(box, ['status', '--format', 'json'], scenario);
      expect(json.status).toBe(0);
      expect(JSON.parse(json.stdout).logs).toEqual({
        kind: 'files',
        files: [{ path: file, exists: false }],
      });
    },
  );

  it.each(['linux', 'darwin'])(
    'resolves the first file using the status environment on %s',
    async (platform) => {
      const box = sandbox();
      const override = join(box.root, 'operator.jsonl');
      const scenario = {
        platform,
        logging: 'files',
        logFiles: ['declared.jsonl', '~/other.jsonl'],
        env: { NOTES_LOG_FILE: override },
        answers: platform === 'linux' ? shown('active', 4120) : loaded,
      } satisfies Scenario;
      const text = await run(box, ['status'], scenario);
      expect(text.status).toBe(0);
      expect(text.stdout).toContain(
        `  log   ${override} (no records yet)\n  log   ${box.home}/other.jsonl (no records yet)\n`,
      );
      const json = await run(box, ['status', '--format', 'json'], scenario);
      expect(JSON.parse(json.stdout).logs).toEqual({
        kind: 'files',
        files: [
          { path: override, exists: false },
          { path: join(box.home, 'other.jsonl'), exists: false },
        ],
      });
      expect(existsSync(override)).toBe(false);
    },
  );

  it('escapes control characters in log paths in text and preserves them in JSON', async () => {
    const box = sandbox();
    const path = join(box.root, 'a\nb.jsonl');
    const scenario = {
      logging: 'files',
      logFiles: [path],
      answers: shown('active', 4120),
    } satisfies Scenario;
    const text = await run(box, ['status'], scenario);
    expect(text.stdout).toContain(`  log   ${box.root}/a\\u000ab.jsonl (no records yet)\n`);
    const json = await run(box, ['status', '--format', 'json'], scenario);
    expect(JSON.parse(json.stdout).logs.files).toEqual([{ path, exists: false }]);
  });

  it('prints the same bytes on a narrow terminal as on a pipe, its unit path whole', async () => {
    const box = sandbox();
    const fixtureResult25 = await run(box, ['install']);
    expect(fixtureResult25.status).toBe(0);
    const narrow = { columns: 20, isTTY: true, rows: 24 };
    const terminal = { stderr: narrow, stdin: { isTTY: false }, stdout: narrow };
    const text = await run(box, ['status'], { answers: shown('active', 4120), terminal });
    expect(text).toEqual({
      status: 0,
      stderr: '',
      stdout: `com.acme.notes: running (pid 4120)\n  unit  ${systemdPath(box)}\n`,
    });
  });

  it.each<[string, number, string, StatusMembers]>([
    ['active', 4120, 'running (pid 4120)', { pid: 4120, running: true, state: 'active' }],
    ['inactive', 0, 'inactive', { running: false, state: 'inactive' }],
    ['failed', 0, 'failed', { running: false, state: 'failed' }],
    ['activating', 77, 'activating', { pid: 77, running: false, state: 'activating' }],
  ])('ActiveState %s gives the pinned text and JSON', async (active, pid, summary, members) => {
    const box = sandbox();
    const fixtureResult26 = await run(box, ['install']);
    expect(fixtureResult26.status).toBe(0);
    const text = await run(box, ['status'], { answers: shown(active, pid) });
    expect(text).toEqual({
      status: 0,
      stderr: '',
      stdout: `com.acme.notes: ${summary}\n  unit  ${systemdPath(box)}\n`,
    });
    const json = await run(box, ['status', '--format', 'json'], { answers: shown(active, pid) });
    expect(json.status).toBe(0);
    expect(json.stdout).toBe(statusJson(systemdPath(box), members));
  });

  it.each<[string, Answer, string, StatusMembers]>([
    [
      'a running agent',
      {
        exit: 0,
        stdout: `${agent} = {\n\tstate = running\n\tpid = 4120\n\tendpoints = {\n\t\tstate = other\n\t}\n}\n`,
      },
      'running (pid 4120)',
      { pid: 4120, running: true, session: { loggedIn: true }, state: 'running' },
    ],
    [
      'a loaded agent with no process',
      { exit: 0, stdout: `${agent} = {\n\tstate = not running\n\t\tpid = 9\n}\n` },
      'not running',
      { running: false, session: { loggedIn: true }, state: 'not running' },
    ],
    [
      'an agent that is not loaded',
      { exit: 113 },
      'not loaded',
      { running: false, session: { loggedIn: true }, state: 'not loaded' },
    ],
  ])(
    'a launchd print of %s gives the pinned text and JSON',
    async (_name, answer, summary, members) => {
      const box = sandbox();
      const fixtureResult27 = await run(box, ['install'], {
        answers: bootstrapping(),
        platform: 'darwin',
      });
      expect(fixtureResult27.status).toBe(0);
      const answers = {
        [`launchctl print ${agent}`]: answer,
        [`launchctl print ${domain}`]: { exit: 0 },
      };
      const text = await run(box, ['status'], { answers, platform: 'darwin' });
      expect(text).toEqual({
        status: 0,
        stderr: '',
        stdout: `com.acme.notes: ${summary}\n  unit  ${launchdPath(box)}\n`,
      });
      const json = await run(box, ['status', '--format', 'json'], { answers, platform: 'darwin' });
      expect(json.stdout).toBe(statusJson(launchdPath(box), members));
    },
  );

  it('a unit with no file and no loaded job reads not installed and exits 0, and one whose job runs reads its state and pid', async () => {
    const box = sandbox();
    const missing = await run(box, ['status', '--format', 'json'], {
      answers: shown('inactive', 0),
    });
    expect(missing.status).toBe(0);
    expect(JSON.parse(missing.stdout)).toEqual({
      installed: false,
      label: 'com.acme.notes',
      notes: [],
      running: false,
      state: 'not installed',
      unit: systemdPath(box),
    });
    const darwin = await run(box, ['status'], { answers: notLoaded, platform: 'darwin' });
    expect(darwin).toEqual({
      status: 0,
      stderr: '',
      stdout: `com.acme.notes: not installed\n  unit  ${launchdPath(box)}\n`,
    });
    const orphan = await run(box, ['status'], { answers: shown('active', 31) });
    expect(orphan.stdout).toBe(`com.acme.notes: running (pid 31)\n  unit  ${systemdPath(box)}\n`);
    // Status asks no session question of a unit that is not installed.
    expect(calls(box).filter((words) => words.startsWith('loginctl'))).toEqual([]);
  });

  it('a show that exits 1 gives unknown with its note and exits 0', async () => {
    const box = sandbox();
    const fixtureResult28 = await run(box, ['install']);
    expect(fixtureResult28.status).toBe(0);
    const result = await run(box, ['status'], {
      answers: {
        ...shown('active', 1),
        [systemdShow]: { exit: 1 },
      },
    });
    expect(result).toEqual({
      status: 0,
      stderr: '',
      stdout: `com.acme.notes: unknown\n  unit  ${systemdPath(box)}\n  note  systemctl --user could not report com.acme.notes.service (exit 1). Run systemctl --user status com.acme.notes.service to see why.\n`,
    });
    const darwin = await run(box, ['status'], {
      answers: { [`launchctl print ${agent}`]: { exit: 5 } },
      platform: 'darwin',
    });
    expect(darwin.status).toBe(0);
    expect(darwin.stdout).toContain(
      `  note  launchctl could not report ${agent} (exit 5). Run launchctl print ${agent} to see why.\n`,
    );
    rmSync(join(box.bin, 'systemctl'));
    const missing = await run(box, ['status']);
    expect(missing.status).toBe(0);
    expect(missing.stdout).toContain(
      '  note  notes cannot find systemctl. Install systemd, or run the command where it is available.\n',
    );
  });

  it('Linger=no and a print of the domain that exits 113 add their notes', async () => {
    const box = sandbox();
    const fixtureResult29 = await run(box, ['install']);
    expect(fixtureResult29.status).toBe(0);
    const linger = await run(box, ['status'], {
      answers: {
        ...shown('active', 4120),
        [`loginctl show-user ${uid} --property=State --property=Linger`]: { stdout: 'Linger=no\n' },
      },
    });
    expect(linger.stdout).toBe(
      `com.acme.notes: running (pid 4120)\n  unit  ${systemdPath(box)}\n  note  Lingering is off, so com.acme.notes stops when you log out. Run loginctl enable-linger to keep it running.\n`,
    );
    const darwin = sandbox();
    const fixtureResult30 = await run(darwin, ['install'], {
      answers: bootstrapping(),
      platform: 'darwin',
    });
    expect(fixtureResult30.status).toBe(0);
    const session = await run(darwin, ['status'], {
      answers: { ...notLoaded, [`launchctl print ${domain}`]: { exit: 113 } },
      platform: 'darwin',
    });
    expect(session.stdout).toBe(
      `com.acme.notes: not loaded, starts at next login\n  unit  ${launchdPath(darwin)}\n  note  There is no login session, so com.acme.notes starts when you log in.\n`,
    );
  });

  it('a note prints in the run language while the JSON view keeps its English text', async () => {
    const box = sandbox();
    const installed = await run(box, ['install']);
    expect(installed.status).toBe(0);
    const scenario = {
      answers: {
        ...shown('active', 4120),
        [`loginctl show-user ${uid} --property=State --property=Linger`]: { stdout: 'Linger=no\n' },
      },
      env: { LANG: 'de_DE.UTF-8' },
      german: true,
    } satisfies Scenario;
    const text = await run(box, ['status'], scenario);
    expect(text).toEqual({
      status: 0,
      stderr: '',
      stdout: `com.acme.notes: running (pid 4120)\n  Einheit  ${systemdPath(box)}\n  Hinweis  Lingering ist aus, also hält com.acme.notes beim Abmelden an.\n`,
    });
    const json = await run(box, ['status', '--format', 'json'], scenario);
    expect(JSON.parse(json.stdout).notes).toEqual([
      'Lingering is off, so com.acme.notes stops when you log out. Run loginctl enable-linger to keep it running.',
    ]);
  });

  it.each([
    { child: 'install', scenario: { installed: 'extras' } },
    { child: 'status', scenario: { status: 'extras' } },
  ] as const)(
    "a view that replaces the $child text prints the merged result's notes in the run language",
    async ({ child, scenario }) => {
      const box = sandbox();
      const first = await run(box, ['install']);
      expect(first.status).toBe(0);
      const localized = {
        ...scenario,
        answers: {
          ...shown('active', 4120),
          [`loginctl show-user ${uid} --property=State --property=Linger`]: {
            stdout: 'Linger=no\n',
          },
        },
        env: { LANG: 'de_DE.UTF-8' },
        german: true,
        overrideNotes: true,
      } satisfies Scenario;
      const text = await run(box, [child], localized);
      expect(text.stdout).toBe(
        '127.0.0.1:8080\nLingering ist aus, also hält com.acme.notes beim Abmelden an.\n',
      );
      const json = await run(box, [child, '--format', 'json'], localized);
      expect(JSON.parse(json.stdout)).toMatchObject({
        listen: '127.0.0.1:8080',
        notes: [
          'Lingering is off, so com.acme.notes stops when you log out. Run loginctl enable-linger to keep it running.',
        ],
      });
    },
  );

  it("the author's members follow Loom's in status, scalars print as rows under the notes, and the callback receives Loom's result", async () => {
    const box = sandbox();
    const fixtureResult31 = await run(box, ['install']);
    expect(fixtureResult31.status).toBe(0);
    const note =
      'Lingering is off, so com.acme.notes stops when you log out. Run loginctl enable-linger to keep it running.';
    const output = join(box.home, 'logs/notes.log');
    const scenario = {
      answers: {
        ...shown('active', 4120),
        [`loginctl show-user ${uid} --property=State --property=Linger`]: {
          stdout: 'State=active\nLinger=no\n',
        },
      },
      output: 'logs/notes.log',
      status: 'extras',
    } satisfies Scenario;
    const text = await run(box, ['status'], scenario);
    expect(text).toEqual({
      status: 0,
      stderr: '',
      stdout: `com.acme.notes: running (pid 4120)\n  unit    ${systemdPath(box)}\n  output  ${output} (file missing)\n  note    ${note}\n  health  ok, v1.5.0\n  listen  127.0.0.1:8080\n  port    8080\n  secure  false\n`,
    });
    expect(JSON.parse(readFileSync(box.callbackLog, 'utf8'))).toEqual({
      aborted: false,
      log: 'function',
      platform: 'linux',
      result: {
        label: 'com.acme.notes',
        unit: systemdPath(box),
        installed: true,
        running: true,
        state: 'active',
        pid: 4120,
        session: { loggedIn: true, lingering: false },
        notes: [note],
        output: { path: output, exists: false },
      },
    });
    const json = await run(box, ['status', '--format', 'json'], scenario);
    const parsed = JSON.parse(json.stdout);
    expect(Object.keys(parsed)).toEqual([
      'label',
      'unit',
      'installed',
      'running',
      'state',
      'pid',
      'session',
      'notes',
      'output',
      'health',
      'listen',
      'nothing',
      'port',
      'routes',
      'secure',
      'tls',
    ]);
    expect(parsed).toMatchObject({
      nothing: null,
      routes: ['/', '/notes'],
      tls: { enabled: false },
    });
  });

  it("a reserved key the status callback returns is dropped and Loom's value stands, even where Loom omits it", async () => {
    const box = sandbox();
    const fixtureResult32 = await run(box, ['install']);
    expect(fixtureResult32.status).toBe(0);
    const result = await run(box, ['status', '--format', 'json'], {
      answers: shown('failed', 0),
      status: 'reserved',
    });
    expect(result.status).toBe(0);
    const parsed = JSON.parse(result.stdout);
    expect(parsed.label).toBe('com.acme.notes');
    expect('pid' in parsed).toBe(false);
    expect(parsed.listen).toBe('127.0.0.1:8080');
  });

  it('the status callback is not called for a unit that is not installed, and one that throws exits 1 with no report', async () => {
    const box = sandbox();
    const missing = await run(box, ['status'], { answers: shown('inactive', 0), status: 'throw' });
    expect(missing.status).toBe(0);
    expect(existsSync(box.callbackLog)).toBe(false);
    const fixtureResult33 = await run(box, ['install']);
    expect(fixtureResult33.status).toBe(0);
    const thrown = await run(box, ['status'], { answers: shown('active', 1), status: 'throw' });
    expect(thrown.status).toBe(1);
    expect(thrown.stdout).toBe('');
    expect(existsSync(box.callbackLog)).toBe(true);
  });

  it("an application's override of serviceStatus receives the merged result and leaves the JSON", async () => {
    const box = sandbox();
    const fixtureResult34 = await run(box, ['install']);
    expect(fixtureResult34.status).toBe(0);
    const scenario = {
      answers: shown('active', 4120),
      overrideStatus: true,
      status: 'extras',
    } satisfies Scenario;
    const text = await run(box, ['status'], scenario);
    expect(text.stdout).toBe('com.acme.notes is active on 127.0.0.1:8080.\n');
    const json = await run(box, ['status', '--format', 'json'], scenario);
    expect(JSON.parse(json.stdout)).toMatchObject({ listen: '127.0.0.1:8080', state: 'active' });
  });
});

function observedService(box: Box, platform: string) {
  const linux = platform === 'linux';
  const status = linux ? systemdShow : launchdPrint;
  const session = linux
    ? `loginctl show-user ${uid} --property=State --property=Linger`
    : `launchctl print ${domain}`;
  return {
    linux,
    path: linux ? systemdPath(box) : launchdPath(box),
    record: linux ? linuxRecord(box) : darwinRecord(box),
    report: linux ? 'systemctl --user status com.acme.notes.service' : launchdPrint,
    session,
    status,
    running: (pid: number, restarts: number): Answer => ({
      stdout: linux
        ? `ActiveState=active\nMainPID=${pid}\nNRestarts=${restarts}\nResult=exit-code\nExecMainCode=exited\nExecMainStatus=78\n`
        : `\tstate = running\n\tpid = ${pid}\n\truns = ${restarts + 1}\n\tlast exit code = 78: EX_CONFIG\n`,
    }),
  };
}

describe('service stability', () => {
  it.each([
    ['linux', 'install'],
    ['linux', 'start'],
    ['linux', 'restart'],
    ['darwin', 'install'],
    ['darwin', 'start'],
    ['darwin', 'restart'],
  ])(
    'a %s %s of a running unit records one 3000 ms start window on the mock and needs no fake clock',
    async (platform, verb) => {
      const box = sandbox();
      const { running, status } = observedService(box, platform);
      const first = await run(box, ['install'], { answers: bootstrapping(), platform });
      expect(first.status).toBe(0);
      clearCalls(box);
      const waited: number[] = [];
      // A darwin install reads the agent as not loaded before it bootstraps, so it unloads nothing.
      const reads = platform === 'darwin' && verb === 'install' ? [{ exit: 113 }] : [];
      const answers = { [status]: [...reads, running(4120, 3)] };
      const result = await run(box, [verb], { answers, platform, waited });
      expect(result.status).toBe(0);
      expect(waited.filter((milliseconds) => milliseconds === 3000)).toEqual([3000]);
      expect(vi.isFakeTimers()).toBe(false);
    },
  );

  it.each(['linux', 'darwin'])(
    'an accepted install on %s fails when the manager is already waiting to restart the service',
    async (platform) => {
      const box = sandbox();
      const linux = platform === 'linux';
      const result = await run(box, ['install'], {
        answers: {
          [systemdShow]: {
            stdout:
              'ActiveState=activating\nSubState=auto-restart\nNRestarts=0\nExecMainCode=1\nExecMainStatus=78\n',
          },
          [launchdPrint]: [
            { exit: 113 },
            { stdout: '\tstate = spawn scheduled\n\truns = 1\n\tlast exit code = 78: EX_CONFIG\n' },
          ],
        },
        platform,
      });
      const path = linux ? systemdPath(box) : launchdPath(box);
      const manager = linux ? 'systemd' : 'launchd';
      const report = linux ? 'systemctl --user status com.acme.notes.service' : launchdPrint;
      expect(result.status).toBe(1);
      expect(result.stdout).toBe('');
      expect(lines(result.stderr)).toEqual([
        `Wrote ${path}.`,
        `com.acme.notes started, then exited with 78, and ${manager} keeps restarting it. Run ${report} to see why, or notes service stop to stop it.`,
      ]);
      expect(existsSync(path)).toBe(true);
      expect(existsSync(linux ? linuxRecord(box) : darwinRecord(box))).toBe(true);
    },
  );

  it.each(['linux', 'darwin'])(
    'ordinary status on %s reports pending restarts and exits 0',
    async (platform) => {
      const box = sandbox();
      const systemdAnswer = {
        stdout:
          'ActiveState=activating\nSubState=auto-restart\nNRestarts=3\nResult=success\nExecMainCode=1\nExecMainStatus=0\n',
      };
      const answers = {
        [systemdShow]: systemdAnswer,
        [launchdPrint]: { stdout: '\tstate = spawn scheduled\n\truns = 4\n\tlast exit code = 0\n' },
      };
      const result = await run(box, ['status'], { answers, platform });
      const path = platform === 'linux' ? systemdPath(box) : launchdPath(box);
      expect(result).toEqual({
        status: 0,
        stderr: '',
        stdout: `com.acme.notes: restarting (exit 0, restarts 3)\n  unit  ${path}\n`,
      });
      const json = await run(box, ['status', '--format', 'json'], { answers, platform });
      expect(json).toEqual({
        status: 0,
        stderr: '',
        stdout: statusJson(
          path,
          { lastExitCode: 0, restarts: 3, running: false, state: 'restarting' },
          false,
        ),
      });
    },
  );

  it.each(['linux', 'darwin'])(
    'checks the same running process on %s three seconds after the first read, even with a previous exit',
    async (platform) => {
      const box = sandbox();
      const { path, running, session, status } = observedService(box, platform);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, '');
      vi.useFakeTimers({ fakeNodeBuiltins: true, toFake: ['setTimeout', 'clearTimeout'] });
      try {
        const pending = run(box, ['status', '--check'], {
          answers: { [status]: [{ ...running(4120, 3), delay: 1250 }, running(4120, 3)] },
          platform,
          status: 'extras',
          waits: 'real',
        });
        await waitForStateRead(box, status);
        await vi.advanceTimersByTimeAsync(4249);
        expect(calls(box)).toEqual([status]);
        expect(existsSync(box.callbackLog)).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        await expect(pending).resolves.toEqual({
          status: 0,
          stderr: '',
          stdout: `com.acme.notes: running (pid 4120)\n  unit    ${path}\n  health  ok, v1.5.0\n  listen  127.0.0.1:8080\n  port    8080\n  secure  false\n`,
        });
        expect(calls(box)).toEqual([status, status, session]);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it.each([
    ['linux', 4121, 3],
    ['linux', 4120, 4],
    ['darwin', 4121, 3],
    ['darwin', 4120, 4],
  ])(
    'reports one final JSON status on %s before failing for a replacement',
    async (platform, pid, restarts) => {
      const box = sandbox();
      const { linux, path, report, running, session, status } = observedService(box, platform);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, '');
      const readings = [running(4120, 3), running(pid, restarts)];
      const answers = { [status]: readings };
      const failure = `com.acme.notes exited with 78 and restarted during the check. Run ${report} to see why.`;
      const result = await run(box, ['status', '--check', '--format', 'json'], {
        answers,
        platform,
      });
      expect(result).toEqual({
        status: 1,
        stderr: `${JSON.stringify({ error: { code: 'fatal', exitCode: 1, message: failure, hints: [] } })}\n`,
        stdout: statusJson(path, {
          lastExitCode: 78,
          pid,
          restarts,
          running: true,
          ...(linux ? {} : { session: { loggedIn: true } }),
          state: linux ? 'active' : 'running',
        }),
      });
      expect(calls(box)).toEqual([status, status, session]);

      clearCalls(box);
      const restarted = await run(box, ['restart'], {
        answers: linux ? answers : { [status]: [running(4120, 3), ...readings] },
        platform,
        status: 'throw',
      });
      expect(restarted).toEqual({ status: 1, stderr: `${failure}\n`, stdout: '' });
      // On launchd the session check precedes the restart; the start window itself reads no session.
      expect(calls(box).filter((call) => call === session)).toEqual(linux ? [] : [session]);
      expect(calls(box)[0]).toBe(
        linux ? 'systemctl --user restart com.acme.notes.service' : session,
      );
      expect(existsSync(box.callbackLog)).toBe(false);
    },
  );

  it.each(['linux', 'darwin'])(
    'status --check on %s reports a missing or stopped service without waiting for a second state',
    async (platform) => {
      const box = sandbox();
      const { linux, path, session, status } = observedService(box, platform);
      const stopped = linux ? 'inactive' : 'not loaded';
      const answers = {
        [status]: linux ? { stdout: 'ActiveState=inactive\nNRestarts=3\n' } : { exit: 113 },
      };
      const missing = await run(box, ['status', '--check'], { answers, platform });
      expect(missing).toEqual({
        status: 1,
        stderr: 'com.acme.notes is not installed. Run notes service install first.\n',
        stdout: `com.acme.notes: not installed\n  unit  ${path}\n`,
      });
      expect(calls(box)).toEqual([status]);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, '');
      clearCalls(box);
      const result = await run(box, ['status', '--check'], { answers, platform });
      expect(result).toEqual({
        status: 1,
        stderr: `com.acme.notes is ${stopped}. Run notes service start to start it.\n`,
        stdout: `com.acme.notes: ${stopped}\n  unit  ${path}\n`,
      });
      expect(calls(box)).toEqual([status, session]);
    },
  );

  it('allows the first launch only after bootstrap and rejects a restart during that wait', async () => {
    const box = sandbox();
    const pendingFirst = { stdout: '\tstate = spawn scheduled\n\truns = 0\n\tpid = 17\n' };
    const runningFirst = { stdout: '\tstate = running\n\tpid = 4120\n\truns = 1\n' };
    const report = await run(box, ['status'], {
      answers: { [launchdPrint]: pendingFirst },
      platform: 'darwin',
    });
    expect(report).toEqual({
      status: 0,
      stderr: '',
      stdout: `com.acme.notes: activating\n  unit  ${launchdPath(box)}\n`,
    });
    const started = await run(box, ['install'], {
      answers: { [launchdPrint]: [{ exit: 113 }, pendingFirst, runningFirst] },
      platform: 'darwin',
    });
    expect(started.status).toBe(0);
    expect(started.stdout).toBe(startedText(launchdPath(box), true, 4120));

    const refused = await run(box, ['start'], {
      answers: { [launchdPrint]: [runningFirst, pendingFirst, runningFirst] },
      platform: 'darwin',
    });
    expect(refused).toEqual({
      status: 1,
      stderr: `com.acme.notes is activating. Run ${launchdPrint} to see why.\n`,
      stdout: '',
    });

    const restarted = await run(box, ['restart'], {
      answers: {
        [launchdPrint]: [
          { exit: 113 },
          pendingFirst,
          { stdout: '\tstate = running\n\tpid = 4120\n\truns = 2\n' },
        ],
      },
      platform: 'darwin',
    });
    expect(restarted).toEqual({
      status: 1,
      stderr: `com.acme.notes restarted during the check. Run ${launchdPrint} to see why.\n`,
      stdout: '',
    });
  });

  it.each([
    {
      platform: 'linux',
      answer:
        'ActiveState=activating\nSubState=start\nMainPID=17\nNRestarts=0\nResult=exit-code\nExecMainCode=0\nExecMainStatus=78\n',
      members: { pid: 17, restarts: 0, running: false, state: 'activating' },
      summary: 'activating',
    },
    {
      platform: 'linux',
      answer:
        'ActiveState=activating\nSubState=auto-restart-queued\nResult=signal\nExecMainCode=dumped\nExecMainStatus=9\n',
      members: { lastExitCode: 137, running: false, state: 'restarting' },
      summary: 'restarting (exit 137)',
    },
    {
      platform: 'linux',
      answer:
        'ActiveState=activating\nSubState=auto-restart\nNRestarts=2\nResult=exit-code\nExecMainStatus=1\n',
      members: { restarts: 2, running: false, state: 'restarting' },
      summary: 'restarting (restarts 2)',
    },
    {
      platform: 'darwin',
      answer:
        '\tstate = spawn scheduled\n\tpid = 17\n\tlast terminating signal = Killed: 9\n\t\truns = 12\n',
      members: { lastExitCode: 137, pid: 17, running: false, state: 'restarting' },
      summary: 'restarting (exit 137)',
    },
  ])(
    'reports $summary on $platform and fails a check of that state without comparing',
    async ({ platform, answer, members, summary }) => {
      const box = sandbox();
      const { path, report, status } = observedService(box, platform);
      const answers = { [status]: { stdout: answer } };
      const result = await run(box, ['status', '--check'], { answers, platform });
      expect(result).toEqual({
        status: 1,
        stderr: `The state of com.acme.notes is ${members.state}. Run ${report} to see why.\n`,
        stdout: `com.acme.notes: ${summary}\n  unit  ${path}\n`,
      });
      expect(calls(box)).toEqual([status]);
      const json = await run(box, ['status', '--format', 'json'], { answers, platform });
      expect(json).toEqual({ status: 0, stderr: '', stdout: statusJson(path, members, false) });
    },
  );

  it.each(['linux', 'darwin'])(
    'names the missing manager on %s after reporting an unknown state',
    async (platform) => {
      const box = sandbox();
      const { linux, path } = observedService(box, platform);
      const [missingProgram, managerName] = linux
        ? ['systemctl', 'systemd']
        : ['launchctl', 'launchd'];
      rmSync(join(box.bin, missingProgram));
      const failure = `notes cannot find ${missingProgram}. Install ${managerName}, or run the command where it is available.`;
      await expect(run(box, ['status', '--check'], { platform })).resolves.toEqual({
        status: 1,
        stderr: `${failure}\n`,
        stdout: `com.acme.notes: unknown\n  unit  ${path}\n  note  ${failure}\n`,
      });
    },
  );

  it.each(['linux', 'darwin'])(
    'bounds each start-window read on %s from the moment it starts',
    async (platform) => {
      const box = sandbox();
      const { linux, path, record, report, running, status } = observedService(box, platform);
      const started = [{ ...running(4120, 3), delay: 4500 }, { hang: true }];
      const answers = { [status]: linux ? started : [{ exit: 113 }, ...started] };
      const target = linux ? 'com.acme.notes.service' : agent;
      const command = linux ? 'systemctl --user' : 'launchctl';
      vi.useFakeTimers({ fakeNodeBuiltins: true, toFake: ['setTimeout', 'clearTimeout'] });
      try {
        const pending = run(box, ['install'], { answers, platform, waits: 'real' });
        const preStartReads = linux ? [] : [status];
        await waitForStateRead(box, status, preStartReads.length);
        await vi.advanceTimersByTimeAsync(7499);
        expect(calls(box).filter((call) => call === status)).toEqual([...preStartReads, status]);
        await vi.advanceTimersByTimeAsync(1);
        expect(calls(box).filter((call) => call === status)).toEqual([
          ...preStartReads,
          status,
          status,
        ]);
        await vi.advanceTimersByTimeAsync(5000);
        const result = await pending;
        expect(result.status).toBe(1);
        expect(result.stdout).toBe('');
        expect(lines(result.stderr)).toEqual([
          `Wrote ${path}.`,
          `${command} did not report ${target} within 5 seconds, so install ended the call. Run ${report} to see why.`,
        ]);
        expect(existsSync(path)).toBe(true);
        expect(existsSync(record)).toBe(true);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it.each([
    ['linux', false],
    ['linux', true],
    ['darwin', false],
    ['darwin', true],
  ])(
    'cancels a start on %s during the window or its second read (second read: %s)',
    async (platform, inSecondRead) => {
      const box = sandbox();
      const { linux, path, record, running, status } = observedService(box, platform);
      const readings = [running(4120, 3), { hang: true }];
      const answers = { [status]: linux ? readings : [{ exit: 113 }, ...readings] };
      const controller = new AbortController();
      vi.useFakeTimers({ fakeNodeBuiltins: true, toFake: ['setTimeout', 'clearTimeout'] });
      try {
        const pending = run(box, ['install'], {
          answers,
          platform,
          signal: controller.signal,
          waits: 'real',
        });
        await waitForStateRead(box, status, linux ? 0 : 1);
        await vi.advanceTimersByTimeAsync(inSecondRead ? 3100 : 100);
        expect(calls(box).filter((call) => call === status)).toHaveLength(
          (linux ? 1 : 2) + Number(inSecondRead),
        );
        controller.abort();
        await vi.advanceTimersByTimeAsync(0);
        const result = await pending;
        expect(result.status).toBe(130);
        expect(result.stdout).toBe('');
        expect(lines(result.stderr)).toEqual([`Wrote ${path}.`]);
        expect(existsSync(record)).toBe(true);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it.each(['linux', 'darwin'])(
    'still waits for an unbounded manager call on %s before reading the start',
    async (platform) => {
      const box = sandbox();
      const { linux, path, running, status } = observedService(box, platform);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, '');
      const change = linux
        ? 'systemctl --user start com.acme.notes.service'
        : `launchctl kickstart ${agent}`;
      const answer = running(4120, 3);
      const answers = linux
        ? { [change]: { delay: 6000 }, [status]: answer }
        : { [status]: [{ ...answer, delay: 6000 }, answer] };
      const result = await run(box, ['start'], { answers, platform });
      expect(result.status).toBe(0);
      expect(lines(result.stderr)).toEqual(['Started com.acme.notes (pid 4120).']);
      expect(calls(box)).toEqual(
        linux ? [change, status, status] : [domainRead, status, change, status, status],
      );
    },
  );

  it.each(['linux', 'darwin'])(
    'reports an unknown final state when the second check read on %s times out',
    async (platform) => {
      const box = sandbox();
      const { linux, path, report, running, session, status } = observedService(box, platform);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, '');
      const target = linux ? 'com.acme.notes.service' : agent;
      const manager = linux ? 'systemctl --user' : 'launchctl';
      const note = `${manager} did not report ${target} within 5 seconds, so status ended the call. Run ${report} to see why.`;
      const answers = { [status]: [running(4120, 3), { hang: true }] };
      const result = await run(box, ['status', '--check'], { answers, platform });
      expect(result).toEqual({
        status: 1,
        stderr: `The state of com.acme.notes is unknown. Run ${report} to see why.\n`,
        stdout: `com.acme.notes: unknown\n  unit  ${path}\n  note  ${note}\n`,
      });
      expect(calls(box)).toEqual([status, status, session]);
    },
  );
});

describe('waiting', () => {
  it('a run aborted while the launchd unload is polled exits 130 and leaves the record', async () => {
    const box = sandbox();
    const fixtureResult33 = await run(box, ['install'], {
      answers: bootstrapping(),
      platform: 'darwin',
    });
    expect(fixtureResult33.status).toBe(0);
    const before = readFileSync(darwinRecord(box), 'utf8');
    const result = await run(box, ['stop'], {
      answers: { [`launchctl print ${agent}`]: [{ exit: 0 }, { abort: true, exit: 0 }] },
      platform: 'darwin',
    });
    expect(result.status).toBe(130);
    expect(result.stdout).toBe('');
    expect(lines(result.stderr).join('\n')).not.toContain('Stopped');
    expect(readFileSync(darwinRecord(box), 'utf8')).toBe(before);
    expect(readFileSync(launchdPath(box), 'utf8')).toBe(pinnedPlist(box));
  });

  it('a run aborted during a manager call ends the call and exits 130 with the record the module left', async () => {
    const box = sandbox();
    const result = await run(box, ['install'], {
      answers: {
        'systemctl --user restart com.acme.notes.service': { abort: true, deaf: false, hang: true },
      },
    });
    expect(result.status).toBe(130);
    expect(result.stdout).toBe('');
    expect(readFileSync(linuxRecord(box), 'utf8')).toBe(
      committedRecord(
        [join(box.config, 'systemd'), join(box.config, 'systemd', 'user')],
        systemdPath(box),
        pinnedUnit(box),
      ),
    );
  });

  describe('a read that runs out', () => {
    const stateRead = systemdShow;
    const stateNote =
      'systemctl --user did not report com.acme.notes.service within 5 seconds, so status ended the call. Run systemctl --user status com.acme.notes.service to see why.';

    it('ends a state read that never exits, reads unknown with the note, and exits 0', async () => {
      const box = sandbox();
      const fixtureResult34 = await run(box, ['install']);
      expect(fixtureResult34.status).toBe(0);
      const result = await run(box, ['status'], {
        answers: { ...shown('active', 1), [stateRead]: { deaf: true, hang: true } },
      });
      expect(result).toEqual({
        status: 0,
        stderr: '',
        stdout: `com.acme.notes: unknown\n  unit  ${systemdPath(box)}\n  note  ${stateNote}\n`,
      });
    }, 30_000);

    it('exits 130 with no note when the run is cancelled during the read', async () => {
      const box = sandbox();
      const fixtureResult38 = await run(box, ['install']);
      expect(fixtureResult38.status).toBe(0);
      const result = await run(box, ['status'], {
        answers: { ...shown('active', 1), [stateRead]: { abort: true, deaf: false, hang: true } },
      });
      expect(result.status).toBe(130);
      expect(result.stdout).toBe('');
      expect(result.stderr).not.toContain('did not report');
    });
  });
});

/** The run-unrouted fault's line for the words as the sentence joins them. */
function unrouted(words: string): string {
  return `@loomcli/plugins/service/run-unrouted: Plugin "@loomcli/plugins/service" setting "run" does not route to a Command with an action: ${words}. Name the words of a Command that has an action, as the application's command line takes them.\n`;
}

/** Runs `notes serve` with the service run on these words, in a build of the kind named. */
async function runGraph(words: readonly string[], build: 'distributed' | 'development') {
  return await runOnMock(serviceGraphApplication(words), { argv: ['serve'], release: { build } });
}

/** The answers for a `gui/<uid>` domain with no login session, by the code launchctl gives. */
function noSession(code: number): Answers {
  return {
    [`launchctl print ${domain}`]: { exit: code },
    [`launchctl print ${agent}`]: { exit: code },
    [`launchctl bootout ${agent}`]: { exit: code },
  };
}

const noSessionNote = 'There is no login session, so com.acme.notes starts when you log in.';

/** The facts of a run under `sudo` on macOS. */
const underSudo = { platform: 'darwin', uid: 0 } as const;
const running: Answers = {
  [launchdPrint]: { stdout: `${agent} = {\n\tstate = running\n\tpid = 4120\n}\n` },
};
const stopping: Answers = { [launchdPrint]: { exit: 113 } };

/** A sandbox whose user has installed the agent on darwin, with its calls cleared. */
async function installedAgent(): Promise<Box> {
  const box = sandbox();
  const made = await run(box, ['install'], { answers: noSession(125), platform: 'darwin' });
  expect(made.status).toBe(0);
  clearCalls(box);
  return box;
}

describe.skipIf(uid === 0)("as root in another user's home", () => {
  it.each([
    ['stop', stopping, [`launchctl bootout ${agent}`, launchdPrint]],
    ['uninstall', stopping, [`launchctl bootout ${agent}`, launchdPrint]],
  ] as const)("%s acts on the domain of the home's owner", async (child, answers, expected) => {
    const box = await installedAgent();
    const result = await run(box, [child], { ...underSudo, answers });
    expect(result.status).toBe(0);
    expect(calls(box)).toEqual(expected);
  });

  it.each(['start', 'restart', 'status'])(
    "%s reads and starts the agent in the domain of the home's owner alone",
    async (child) => {
      const box = await installedAgent();
      const result = await run(box, [child], { ...underSudo, answers: running });
      expect(result.status).toBe(0);
      expect(calls(box).length).toBeGreaterThan(1);
      expect(calls(box).filter((call) => !call.includes(domain))).toEqual([]);
    },
  );

  it('a home that is a link gives the owner of the folder it leads to', async () => {
    const box = await installedAgent();
    const link = join(box.root, 'link');
    symlinkSync(box.home, link);
    const env = { HOME: link };
    const result = await run(box, ['stop'], { ...underSudo, answers: stopping, env });
    expect(result.status).toBe(0);
    expect(calls(box)).toEqual([`launchctl bootout ${agent}`, launchdPrint]);
  });

  it.each(['darwin', 'linux'])(
    'install on %s exits 1, writes nothing, and calls nothing',
    async (platform) => {
      const box = sandbox();
      const result = await run(box, ['install'], { platform, uid: 0 });
      expect(result).toEqual({
        status: 1,
        stderr: `notes cannot install a user service as root in ${box.home}. Run the command again without sudo.\n`,
        stdout: '',
      });
      expect(calls(box)).toEqual([]);
      expect(existsSync(launchdPath(box))).toBe(false);
      expect(readdirSync(box.state)).toEqual([]);
      expect(readdirSync(box.config)).toEqual([]);
    },
  );

  it.each(['darwin', 'linux'])(
    'install on %s goes ahead when the author allows it',
    async (platform) => {
      const box = sandbox();
      const answers = platform === 'darwin' ? noSession(125) : {};
      const result = await run(box, ['install'], {
        allowRootInstall: true,
        answers,
        platform,
        uid: 0,
      });
      expect(result.status).toBe(0);
      expect(result.stdout).toContain('Installed com.acme.notes');
      expect(calls(box).length).toBeGreaterThan(0);
    },
  );

  it('install of a source build names the build first', async () => {
    const result = await run(sandbox(), ['install'], {
      ...underSudo,
      release: { build: 'source' },
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('is a source build');
  });
});

describe('no login session', () => {
  it.each([112, 113, 125])(
    'an install on darwin whose domain read exits %i writes and records the agent, starts nothing, and reports at-login',
    async (code) => {
      const box = sandbox();
      const plist = launchdPath(box);
      const result = await run(box, ['install'], { answers: noSession(code), platform: 'darwin' });
      expect(result).toEqual({
        status: 0,
        stderr: expect.any(String),
        stdout: `Installed com.acme.notes. It starts at the next login.\n  unit  ${plist} (written)\n  note  ${noSessionNote}\n  next  Run notes service status after logging in to check on it.\n`,
      });
      expect(lines(result.stderr)).toEqual([`Wrote ${plist}.`]);
      expect(readFileSync(plist, 'utf8')).toBe(pinnedPlist(box));
      expect(JSON.parse(readFileSync(darwinRecord(box), 'utf8')).state).toBe('committed');
      expect(calls(box)).toEqual([`launchctl print ${domain}`]);
    },
  );

  it('the JSON view reports the at-login start, the session, and the note', async () => {
    const box = sandbox();
    const result = await run(box, ['install', '--format', 'json'], {
      answers: noSession(125),
      platform: 'darwin',
    });
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      label: 'com.acme.notes',
      unit: launchdPath(box),
      manager: 'launchd',
      written: true,
      start: 'at-login',
      running: false,
      session: { loggedIn: false },
      notes: [noSessionNote],
      statusCommand: 'notes service status',
    });
    expect(Object.keys(JSON.parse(result.stdout))).toEqual([
      'label',
      'unit',
      'manager',
      'written',
      'start',
      'running',
      'session',
      'notes',
      'statusCommand',
    ]);
  });

  it('a second install with no session finds the agent unchanged and still starts nothing', async () => {
    const box = sandbox();
    const first = await run(box, ['install'], { answers: noSession(125), platform: 'darwin' });
    expect(first.status).toBe(0);
    clearCalls(box);
    const again = await run(box, ['install'], { answers: noSession(125), platform: 'darwin' });
    expect(again.status).toBe(0);
    expect(lines(again.stderr)).toEqual([`${launchdPath(box)} is unchanged.`]);
    expect(again.stdout).toContain(`  unit  ${launchdPath(box)} (unchanged)\n`);
    expect(calls(box)).toEqual([`launchctl print ${domain}`]);
  });

  it('an install whose domain read exits with another code fails naming the read', async () => {
    const box = sandbox();
    const result = await run(box, ['install'], {
      answers: { [`launchctl print ${domain}`]: { exit: 5 } },
      platform: 'darwin',
    });
    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain(
      `launchctl print ${domain} exited with 5. Run launchctl print ${domain} to see why.`,
    );
    expect(calls(box)).toEqual([`launchctl print ${domain}`]);
  });

  it('an install whose domain read never answers fails at the read limit', async () => {
    const box = sandbox();
    const result = await run(box, ['install'], {
      answers: { [`launchctl print ${domain}`]: { hang: true } },
      platform: 'darwin',
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(
      `launchctl did not report ${domain} within 5 seconds, so install ended the call. Run launchctl print ${domain} to see why.`,
    );
    expect(calls(box)).toEqual([`launchctl print ${domain}`]);
  });

  it.each([
    ['start', 'start'],
    ['restart', 'restart'],
  ])(
    '%s with no session fails with the plain sentence and runs nothing more',
    async (verb, word) => {
      const box = sandbox();
      await expect(
        run(box, ['install'], { answers: noSession(112), platform: 'darwin' }),
      ).resolves.toMatchObject({ status: 0 });
      clearCalls(box);
      const result = await run(box, [verb], { answers: noSession(112), platform: 'darwin' });
      expect(result.status).toBe(1);
      expect(result.stdout).toBe('');
      expect(lines(result.stderr)).toEqual([
        `com.acme.notes cannot ${word} because there is no login session. Log in to start it.`,
      ]);
      expect(calls(box)).toEqual([`launchctl print ${domain}`]);
    },
  );

  it.each([112, 125])('stop and uninstall succeed when launchctl answers %i', async (code) => {
    const box = sandbox();
    await expect(
      run(box, ['install'], { answers: noSession(code), platform: 'darwin' }),
    ).resolves.toMatchObject({ status: 0 });
    clearCalls(box);
    const stopped = await run(box, ['stop'], { answers: noSession(code), platform: 'darwin' });
    expect(stopped.status).toBe(0);
    expect(lines(stopped.stderr)).toEqual(['Stopped com.acme.notes.']);
    expect(calls(box)).toEqual([`launchctl bootout ${agent}`, `launchctl print ${agent}`]);
    clearCalls(box);
    const removed = await run(box, ['uninstall'], { answers: noSession(code), platform: 'darwin' });
    expect(removed.status).toBe(0);
    expect(lines(removed.stderr)).toEqual([`Removed ${launchdPath(box)}.`]);
    expect(existsSync(launchdPath(box))).toBe(false);
  });

  it.each([112, 125])(
    'status reads an agent that launchctl answers %i for as not loaded, waiting for the next login',
    async (code) => {
      const box = sandbox();
      await expect(
        run(box, ['install'], { answers: noSession(code), platform: 'darwin' }),
      ).resolves.toMatchObject({ status: 0 });
      const text = await run(box, ['status'], { answers: noSession(code), platform: 'darwin' });
      expect(text).toEqual({
        status: 0,
        stderr: '',
        stdout: `com.acme.notes: not loaded, starts at next login\n  unit  ${launchdPath(box)}\n  note  ${noSessionNote}\n`,
      });
      const json = await run(box, ['status', '--format', 'json'], {
        answers: noSession(code),
        platform: 'darwin',
      });
      expect(JSON.parse(json.stdout)).toMatchObject({
        running: false,
        session: { loggedIn: false },
        state: 'not loaded',
      });
      const check = await run(box, ['status', '--check'], {
        answers: noSession(code),
        platform: 'darwin',
      });
      expect(check.status).toBe(1);
      expect(check.stderr).toContain(
        'com.acme.notes is not loaded because there is no login session. Log in to start it.',
      );
    },
  );

  it('a status with a session reports it as logged in', async () => {
    const box = sandbox();
    await expect(
      run(box, ['install'], { answers: bootstrapping(), platform: 'darwin' }),
    ).resolves.toMatchObject({ status: 0 });
    const json = await run(box, ['status', '--format', 'json'], {
      answers: loaded,
      platform: 'darwin',
    });
    expect(JSON.parse(json.stdout).session).toEqual({ loggedIn: true });
  });
});

describe('the install result', () => {
  it('an install on darwin with a session reads the domain, then makes the calls and the start window it always has', async () => {
    const box = sandbox();
    const plist = launchdPath(box);
    const result = await run(box, ['install'], {
      answers: {
        [`launchctl print ${agent}`]: [
          { exit: 113 },
          { stdout: '\tstate = running\n\tpid = 4120\n' },
        ],
      },
      platform: 'darwin',
    });
    expect(result).toEqual({
      status: 0,
      stderr: expect.any(String),
      stdout: `Installed com.acme.notes and started it (pid 4120).\n  unit  ${plist} (written)\n  next  Run notes service status to check on it.\n`,
    });
    expect(lines(result.stderr)).toEqual([`Wrote ${plist}.`]);
    expect(calls(box)).toEqual([
      `launchctl print ${domain}`,
      `launchctl enable ${agent}`,
      `launchctl bootout ${agent}`,
      `launchctl print ${agent}`,
      `launchctl bootstrap ${domain} ${plist}`,
      launchdPrint,
      launchdPrint,
    ]);
  });

  it('an install on linux reads the session after the start window and reports lingering', async () => {
    const box = sandbox();
    const result = await run(box, ['install', '--format', 'json'], {
      answers: {
        ...shown('active', 4120),
        [`loginctl show-user ${uid} --property=State --property=Linger`]: {
          stdout: 'State=active\nLinger=no\n',
        },
      },
      output: 'logs/notes.log',
    });
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      label: 'com.acme.notes',
      unit: systemdPath(box),
      manager: 'systemd',
      written: true,
      start: 'now',
      running: true,
      pid: 4120,
      session: { loggedIn: true, lingering: false },
      notes: [
        'Lingering is off, so com.acme.notes stops when you log out. Run loginctl enable-linger to keep it running.',
      ],
      output: { path: join(box.home, 'logs', 'notes.log'), exists: false },
      statusCommand: 'notes service status',
    });
    expect(calls(box).at(-1)).toBe(`loginctl show-user ${uid} --property=State --property=Linger`);
    const text = await run(box, ['install'], {
      answers: {
        ...shown('active', 4120),
        [`loginctl show-user ${uid} --property=State --property=Linger`]: {
          stdout: 'State=active\nLinger=no\n',
        },
      },
      output: 'logs/notes.log',
    });
    expect(text.stdout).toBe(
      `Installed com.acme.notes and started it (pid 4120).\n  unit    ${systemdPath(box)} (unchanged)\n  output  ${join(box.home, 'logs', 'notes.log')} (file missing)\n  note    Lingering is off, so com.acme.notes stops when you log out. Run loginctl enable-linger to keep it running.\n  next    Run notes service status to check on it.\n`,
    );
  });

  it('a start that fails its window sends no result', async () => {
    const box = sandbox();
    const result = await run(box, ['install'], {
      answers: {
        [systemdShow]: { stdout: 'ActiveState=failed\nExecMainCode=1\nExecMainStatus=1\n' },
      },
    });
    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
  });

  it("the author's members follow Loom's, scalars print as rows, and the callback receives Loom's result", async () => {
    const box = sandbox();
    const scenario = {
      answers: { ...shown('active', 4120) },
      installed: 'extras',
    } satisfies Scenario;
    const text = await run(box, ['install'], scenario);
    expect(text.status).toBe(0);
    expect(text.stdout).toBe(
      `Installed com.acme.notes and started it (pid 4120).\n  unit    ${systemdPath(box)} (written)\n  health  ok, v1.5.0\n  listen  127.0.0.1:8080\n  port    8080\n  secure  false\n  next    Run notes service status to check on it.\n`,
    );
    const received = JSON.parse(readFileSync(box.callbackLog, 'utf8'));
    expect(received).toEqual({
      aborted: false,
      log: 'function',
      platform: 'linux',
      result: {
        label: 'com.acme.notes',
        unit: systemdPath(box),
        manager: 'systemd',
        written: true,
        start: 'now',
        running: true,
        pid: 4120,
        notes: [],
        statusCommand: 'notes service status',
      },
    });
    const json = await run(box, ['install', '--format', 'json'], scenario);
    const parsed = JSON.parse(json.stdout);
    expect(Object.keys(parsed)).toEqual([
      'label',
      'unit',
      'manager',
      'written',
      'start',
      'running',
      'pid',
      'notes',
      'statusCommand',
      'health',
      'listen',
      'nothing',
      'port',
      'routes',
      'secure',
      'tls',
    ]);
    expect(parsed).toMatchObject({
      routes: ['/', '/notes'],
      tls: { enabled: false },
      nothing: null,
    });
  });

  it("a reserved key the author returns is dropped and Loom's value stands, even where Loom omits it", async () => {
    const box = sandbox();
    const result = await run(box, ['install', '--format', 'json'], {
      answers: noSession(125),
      installed: 'reserved',
      platform: 'darwin',
    });
    expect(result.status).toBe(0);
    const parsed = JSON.parse(result.stdout);
    expect(parsed.label).toBe('com.acme.notes');
    expect('pid' in parsed).toBe(false);
    expect(parsed.listen).toBe('127.0.0.1:8080');
  });

  it('a callback that throws fails the run, sends no result, and leaves the unit installed', async () => {
    const box = sandbox();
    const result = await run(box, ['install'], {
      answers: { ...shown('active', 4120) },
      installed: 'throw',
    });
    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(lines(result.stderr)[0]).toBe(`Wrote ${systemdPath(box)}.`);
    expect(readFileSync(systemdPath(box), 'utf8')).toBe(pinnedUnit(box));
  });

  it("an application's override of serviceInstall replaces the text and leaves the JSON", async () => {
    const box = sandbox();
    const scenario = {
      answers: noSession(125),
      installed: 'extras',
      overrideInstall: true,
      platform: 'darwin',
    } satisfies Scenario;
    const text = await run(box, ['install'], scenario);
    expect(text.stdout).toBe('com.acme.notes is waiting for a login on 127.0.0.1:8080.\n');
    const json = await run(box, ['install', '--format', 'json'], scenario);
    expect(JSON.parse(json.stdout)).toMatchObject({
      start: 'at-login',
      listen: '127.0.0.1:8080',
    });
  });
});

describe('settings and the graph', () => {
  it('the types reject a leftover probe and a key either callback reserves', () => {
    const base = { label: 'com.acme.notes', run: ['serve'] };
    const settings: ServiceSettings[] = [
      // @ts-expect-error The status callback replaced probe.
      { ...base, probe: () => [{ name: 'health', value: 'ok' }] },
      // @ts-expect-error Loom's status result declares pid.
      { ...base, status: () => ({ pid: 1 }) },
      // @ts-expect-error Loom's install result declares label.
      { ...base, installed: () => ({ label: 'com.evil.notes' }) },
      { ...base, status: () => ({ details: [{ name: 'health', value: 'ok' }] }) },
    ];
    // The rejections are the compiler's alone: at run time a leftover probe is ignored.
    expect(() => settings.map((each) => service(each))).not.toThrow();
  });

  it.each<[Partial<ServiceSettings>, string]>([
    [{ output: '' }, 'output'],
    ...[0, -1, 1.5, NaN, Infinity].map((stopTimeout): [Partial<ServiceSettings>, string] => [
      { stopTimeout },
      'stopTimeout',
    ]),
  ])('marks the rejected settings in %j at service()', (invalid, field) => {
    expect(() => service({ label: 'com.acme.notes', run: ['serve'], ...invalid })).toThrow(
      expect.objectContaining({
        constructor: DeclarationError,
        findings: [expect.objectContaining({ mark: `0.${field}` })],
        rule: expect.objectContaining({ identity: '@loomcli/plugins/service/settings' }),
      }),
    );
  });

  it.each([
    ['an unknown Command', ['bogus']],
    ['a group', ['cache']],
    ['an unknown option', ['serve', '--bogus']],
    ['a misplaced option', ['--port', '8080', 'serve']],
    ['an unexpected argument', ['serve', 'extra']],
    ['an option with no value', ['serve', '--port']],
  ])(
    'run words naming %s fail the build with run-unrouted, and check() reports it',
    async (_name, words) => {
      expect(checked(words)).toBe(unrouted(words.join(' ')));
      expect(inspected(words)).toBe(`thrown:${unrouted(words.join(' '))}`);
      await expect(runGraph(words, 'distributed')).resolves.toEqual({
        status: 1,
        stderr: 'notes: Something went wrong.\n',
        stdout: '',
      });
    },
  );

  it('a development build renders the run-unrouted Developer Diagnostic', async () => {
    const result = await runGraph(['bogus'], 'development');
    expect(result).toMatchObject({ status: 1, stdout: '' });
    expect(ruleParts(result.stderr)).toEqual({
      correction:
        "Name the words of a Command that has an action, as the application's command line takes them.",
      identity: '@loomcli/plugins/service/run-unrouted',
      sentence:
        'Plugin "@loomcli/plugins/service" setting "run" does not route to a Command with an action: bogus.',
    });
  });

  it.each([
    ['a word that names no child fills the root argument', ['notes.txt'], 'clean\n'],
    ['a word after -- fills it even when it names a child', ['--', 'cache'], 'clean\n'],
    ['a word that names a child routes into it', ['cache', 'clear'], 'clean\n'],
    ['a group the root routes into runs nothing', ['cache'], undefined],
  ])('a root that declares arguments: %s', (_name, words, expected) => {
    const faults = mixedRootApplication(words).check();
    expect(faults.length === 0).toBe(expected === 'clean\n');
  });

  it.each([
    [['serve', '--', 'a', 'b']],
    [['serve', '--']],
    [['serve', '--port', '8080']],
    [['serve', '--verbose', '--port=1']],
    [['cache', 'clear']],
  ])('run words %j route and pass', async (words) => {
    expect(checked(words)).toBe('clean\n');
    const result = await runGraph(words, 'distributed');
    expect(result.status).toBe(0);
  });
});
