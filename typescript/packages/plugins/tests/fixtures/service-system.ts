/*
 * A sandbox for a system service: the folders a system service lives in, rebuilt under a temporary
 * root that the test's own user owns, a user database and managers that answer from a script, and an
 * application whose service plugin reads that sandbox in place of the real system.
 */
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { Application, Command } from '@loomcli/core';
import type { Plugin, ReleaseFacts } from '@loomcli/core';
import type { MockFields, Program } from '@loomcli/testing';

import { format } from '../../src/format/plugin.js';
import { logging } from '../../src/logging/plugin.js';
import type { LoggingSettings } from '../../src/logging/plugin.js';
import { servicePlugin } from '../../src/service/commands.js';
import type { SystemPlaces } from '../../src/service/places.js';
import type { ServiceSettings } from '../../src/service/types.js';
import { verbose } from '../../src/verbose/plugin.js';
import { runOnMock } from './in-process.ts';

type Platform = 'darwin' | 'linux';

/** The user every file of the sandbox belongs to, who stands in for root and for the account. */
const uid = process.getuid?.() ?? 0;
const gid = process.getgid?.() ?? 0;

const label = 'com.acme.notes';
const folderMode = 0o755;
const programMode = 0o755;

/** Creates a folder and each missing one above it, with one mode whatever the umask. */
function folder(path: string, mode = folderMode): string {
  if (!existsSync(path)) {
    folder(dirname(path));
    mkdirSync(path);
    chmodSync(path, mode);
  }
  return path;
}

/** Writes an executable file and each missing folder above it. */
function executable(path: string): string {
  folder(dirname(path));
  writeFileSync(path, '#!/bin/sh\n');
  chmodSync(path, programMode);
  return path;
}

/** Where a system service lives on each platform, under the sandbox's root. */
function placesIn(root: string, owner = uid): Record<'launchd' | 'systemd', SystemPlaces> {
  return {
    launchd: {
      logs: join(root, 'Library/Logs'),
      owner,
      records: join(root, 'Library/Application Support/loomcli'),
      start: root,
      units: join(root, 'Library/LaunchDaemons'),
    },
    systemd: {
      logs: join(root, 'var/log'),
      owner,
      records: join(root, 'var/lib/loomcli'),
      start: root,
      units: join(root, 'etc/systemd/system'),
    },
  };
}

/** A sandbox for one platform, with the folders a system ships and an installed `notes`. */
function systemBox(platform: Platform) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'loom-system-')));
  const linux = platform === 'linux';
  const places = placesIn(root)[linux ? 'systemd' : 'launchd'];
  folder(places.units);
  folder(places.logs);
  return {
    accountHome: folder(join(root, 'home/svc')),
    calls: [] as { env: Readonly<Record<string, string | undefined>>; words: string }[],
    home: folder(join(root, 'home/me')),
    log: join(places.logs, 'notes/notes.log'),
    places,
    platform,
    program: executable(join(root, 'usr/local/bin/notes')),
    record: join(places.records, 'notes/installation/service.json'),
    root,
    show: linux
      ? `systemctl show ${label}.service --property=ActiveState,SubState,MainPID,NRestarts,Result,ExecMainCode,ExecMainStatus`
      : `launchctl print system/${label}`,
    unit: join(places.units, linux ? `${label}.service` : `${label}.plist`),
    userUnit: linux
      ? join(root, `home/me/.config/systemd/user/${label}.service`)
      : join(root, `home/me/Library/LaunchAgents/${label}.plist`),
  };
}

type SystemBox = ReturnType<typeof systemBox>;

interface Answer {
  readonly code?: number;
  readonly stdout?: string;
}

/** What each call answers, in turn, the last answer repeating; `missing` programs never start. */
type Answers = Readonly<Record<string, Answer | readonly Answer[]>>;

interface SystemScenario {
  /** Whether the author allows a system service, as a case does unless it says otherwise. */
  readonly allowed?: boolean;
  readonly hostSystem?: boolean;
  readonly answers?: Answers;
  readonly missing?: readonly string[];
  readonly settings?: Partial<ServiceSettings>;
  readonly env?: Record<string, string | undefined>;
  readonly uid?: number;
  readonly platform?: string;
  readonly release?: ReleaseFacts;
  readonly program?: readonly string[];
  readonly logging?: 'console' | LoggingSettings;
  /** The owner the sandbox trusts, when a case needs another than the test's user. */
  readonly owner?: number;
  readonly plugins?: readonly Plugin[];
  readonly undecoded?: MockFields['undecoded'];
}

const running: Record<Platform, Answer> = {
  darwin: { stdout: '\tstate = running\n\tpid = 4120\n\truns = 1\n' },
  linux: { stdout: 'ActiveState=active\nSubState=running\nMainPID=4120\nNRestarts=0\n' },
};
const notLoaded: Answer = { code: 113 };

/** The user database's line or record for one account, owned by the test's own user. */
function accountAnswer(platform: Platform, name: string, home: string): Answers {
  return platform === 'linux'
    ? {
        [`getent passwd ${name}`]: {
          stdout: `${name}:x:${uid}:${gid}:Notes,,,:${home}:/usr/sbin/nologin\n`,
        },
      }
    : {
        [`dscl . -read /Users/${name} RecordName UniqueID PrimaryGroupID NFSHomeDirectory`]: {
          stdout: `NFSHomeDirectory: ${home}\nPrimaryGroupID: ${gid}\nRecordName: ${name}\nUniqueID: ${uid}\n`,
        },
      };
}

/** The answers of a system whose service starts and stays running. */
function defaults(box: SystemBox, argv: readonly string[]): Answers {
  const installs = box.platform === 'darwin' && argv[0] === 'install';
  return {
    ...accountAnswer(box.platform, 'svc', box.accountHome),
    ...accountAnswer(box.platform, 'root', box.accountHome),
    [box.show]: installs ? [notLoaded, running.darwin] : running[box.platform],
  };
}

const programNames = ['systemctl', 'loginctl', 'launchctl', 'getent', 'dscl', 'runuser', 'sudo'];

/** The scripted programs, which record each call; one a case leaves unscripted exits 0. */
function programsOf(box: SystemBox, answers: Answers, missing: readonly string[]) {
  const used = new Map<string, number>();
  const answer =
    (name: string): Program =>
    (call) => {
      if (missing.includes(name)) {
        throw new Error(`No ${name} here.`);
      }
      const words = [name, ...call.args].join(' ');
      box.calls.push({ env: call.env, words });
      const rule = answers[words] ?? {};
      const results = Array.isArray(rule) ? rule : [rule];
      const turn = used.get(words) ?? 0;
      used.set(words, turn + 1);
      const { code = 0, stdout = '' } = results[Math.min(turn, results.length - 1)] ?? {};
      return { code, stdout };
    };
  return Object.fromEntries(programNames.map((name) => [name, answer(name)]));
}

/** The application under test, whose service plugin reads the sandbox's system folders. */
function systemApplication(box: SystemBox, scenario: SystemScenario = {}) {
  const settings: ServiceSettings = {
    label,
    run: ['serve', '--port', '8080'],
    ...(scenario.allowed === false ? {} : { system: true }),
    ...scenario.settings,
  };
  const service = servicePlugin(settings, placesIn(box.root, scenario.owner));
  return new Application('notes', {
    description: 'Keep notes in sync.',
    plugins: [
      format(),
      verbose(),
      ...(scenario.logging === undefined
        ? []
        : [logging(scenario.logging === 'console' ? { to: 'console' } : scenario.logging)]),
      ...(scenario.plugins ?? []),
      scenario.hostSystem === true
        ? service.withOptions({ account: { cli: false }, system: { cli: false } })
        : service,
    ],
  }).command(
    new Command('serve')
      .option('port', { type: 'string' })
      .action(({ out }) => out.print('serving')),
  );
}

function systemFields(
  box: SystemBox,
  argv: readonly string[],
  scenario: SystemScenario = {},
): MockFields {
  box.calls.length = 0;
  const answers = { ...defaults(box, argv), ...scenario.answers };
  return {
    argv: ['service', ...argv],
    cwd: box.root,
    env: { PATH: '/opt/tools', ...scenario.env },
    home: box.home,
    platform: scenario.platform ?? box.platform,
    program: scenario.program ?? [box.program],
    programs: programsOf(box, answers, scenario.missing ?? []),
    release: scenario.release ?? { build: 'distributed' },
    uid: scenario.uid ?? 0,
    ...(scenario.undecoded === undefined ? {} : { undecoded: scenario.undecoded }),
  };
}

/** Runs `notes service <argv>` as root in the sandbox, and records its calls in the sandbox. */
async function runSystem(box: SystemBox, argv: readonly string[], scenario: SystemScenario = {}) {
  return await runOnMock(systemApplication(box, scenario), systemFields(box, argv, scenario));
}

/** The words of each call the last run made. */
function callsOf(box: SystemBox): string[] {
  return box.calls.map(({ words }) => words);
}

export {
  accountAnswer,
  callsOf,
  executable,
  folder,
  gid,
  label,
  running,
  runSystem,
  systemApplication,
  systemBox,
  systemFields,
  uid,
};
export type { Platform, SystemBox, SystemScenario };
