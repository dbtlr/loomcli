/*
 * Acceptance plan for a system service (docs/plugins/service.md#a-system-service).
 *
 * Every case runs an application on a mock process against a sandbox that stands in for the
 * system's folders, with a scripted user database, account checks, and managers
 * (`fixtures/service-system.ts`). No case needs root, reads the real system folders or the real
 * user database, or starts a program.
 *
 * - The options. `--system` and `--account` exist only when the author allows a system service, an
 *   install needs both, and the account's name follows its rule.
 * - Root. Every child but `status` refuses another user before it reads anything.
 * - The account. Each answer of the user database on both platforms.
 * - The author's decision. What the function receives, each path it can return, nothing, and a
 *   throw or a rejection.
 * - The checks. The program, the working directory, and the output, in that order, before a write.
 * - The files. The unit's text and mode, the record's place and modes, the output file's owner and
 *   mode, and the folders, each under a strict umask.
 * - The children. The managers' calls, the missing output file, and both results as text and JSON.
 * - The log. The folder `install` prepares, its group and its bits, what it leaves alone, the note
 *   about each log the account cannot keep as set, and the files both results name from the unit.
 * - The sentences. Every one that names a `service` Command in the form that works.
 * - Without `--system`. The hint for a system service, and root in another user's home.
 */
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';

import { Application, Command, FatalError, plugin } from '@loomcli/core';
import { mockProcess } from '@loomcli/testing';
import { afterEach, describe, expect, it } from 'vite-plus/test';

import type { LogPlaceContext } from '../src/logging/plugin.js';
import { lookUpAccount } from '../src/service/account.js';
import { systemPlaces } from '../src/service/places.js';
import type { ServiceSettings, SystemChoices, SystemContext } from '../src/service/types.js';
import { runOnMock } from './fixtures/in-process.ts';
import {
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
} from './fixtures/service-system.ts';
import type { Platform, SystemBox, SystemScenario } from './fixtures/service-system.ts';

const boxes: SystemBox[] = [];
const install = ['install', '--system', '--account', 'svc'];
const again = 'sudo notes service install --system --account svc';
const platforms: Platform[] = ['linux', 'darwin'];
/** The `PATH` every call of a system service receives. */
const systemPath = '/usr/bin:/bin:/usr/sbin:/sbin:/opt/tools';

function sandbox(platform: Platform = 'linux'): SystemBox {
  const box = systemBox(platform);
  boxes.push(box);
  return box;
}

afterEach(() => {
  for (const { root } of boxes.splice(0)) {
    rmSync(root, { force: true, recursive: true });
  }
});

/** The permission bits of a path, read without following a link. */
function modeOf(path: string): number {
  return lstatSync(path).mode & 0o777;
}

/** The lines a run wrote to stderr, each with any lane glyph removed. */
function lines(stderr: string): string[] {
  return stderr
    .trim()
    .split('\n')
    .map((line) => line.replace(/^\P{ASCII} /u, ''));
}

/** A failed run that wrote one sentence and nothing else. */
function failure(sentence: string) {
  return { status: 1, stderr: `${sentence}\n`, stdout: '' };
}

async function installed(box: SystemBox, scenario: SystemScenario = {}) {
  const result = await runSystem(box, install, scenario);
  expect(result.stderr).not.toContain('exited');
  expect(result.status).toBe(0);
  return result;
}

/** The call that asks whether the account can use a path. */
function asks(box: SystemBox, flag: '-r' | '-w' | '-x', path: string, account = 'svc'): string {
  return box.platform === 'linux'
    ? `runuser -u ${account} -- /usr/bin/test ${flag} ${path}`
    : `sudo -n -u ${account} -- /bin/test ${flag} ${path}`;
}

function nothingWritten(box: SystemBox): void {
  expect(existsSync(box.unit)).toBe(false);
  expect(existsSync(box.record)).toBe(false);
  expect(existsSync(dirname(box.log))).toBe(false);
}

function unitText(box: SystemBox, output?: string): string {
  return `[Unit]
Description=Keep notes in sync.
StartLimitIntervalSec=0

[Service]
ExecStart="${box.program}" "serve" "--port" "8080"
User=svc
WorkingDirectory=${box.accountHome}
Restart=always
RestartSec=10
SuccessExitStatus=130 143
${output === undefined ? '' : `StandardOutput=append:${output}\nStandardError=append:${output}\n`}
[Install]
WantedBy=multi-user.target
`;
}

function plistText(box: SystemBox, home = box.accountHome): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.acme.notes</string>
  <key>ProgramArguments</key>
  <array>
    <string>${box.program}</string>
    <string>serve</string>
    <string>--port</string>
    <string>8080</string>
  </array>
  <key>WorkingDirectory</key>
  <string>${box.accountHome}</string>
  <key>UserName</key>
  <string>svc</string>
  <key>InitGroups</key>
  <true/>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>10</integer>
  <key>EnvironmentVariables</key>
  <dict>
    <key>HOME</key>
    <string>${home}</string>
    <key>LOGNAME</key>
    <string>svc</string>
    <key>USER</key>
    <string>svc</string>
  </dict>
</dict>
</plist>
`;
}

/** Rewrites the installed unit as an editor or a formatter can, without changing a value. */
function reformat({ platform, unit }: SystemBox): void {
  const text = readFileSync(unit, 'utf8');
  writeFileSync(
    unit,
    platform === 'linux'
      ? text.replaceAll(/^(?<name>\w+)=(?<value>.*)$/gmu, '  $<name> = $<value> ')
      : text.replaceAll(/^ +/gmu, (indent) => '\t'.repeat(indent.length / 2)),
  );
}

/** What the lookup reads from one answer of the user database. */
async function lookedUp(platform: keyof typeof systemPlaces, stdout: string) {
  let read: Awaited<ReturnType<typeof lookUpAccount>> | undefined = undefined;
  const probe = new Command('probe').action(
    async ({ host: { spawn }, log, onShutdown, signal }) => {
      const manager = { env: {}, log, name: 'notes', onShutdown, signal, spawn };
      read = await lookUpAccount(manager, platform, { name: 'svc', option: '--account' });
    },
  );
  const answer = () => ({ stdout });
  await runOnMock(new Application('notes').command(probe), {
    argv: ['probe'],
    programs: { dscl: answer, getent: answer },
  });
  return read;
}

/** An install whose `system` function records what it received and returns `choices`. */
async function decided(
  box: SystemBox,
  choices: SystemChoices | undefined,
  scenario: SystemScenario = {},
) {
  const received: SystemContext[] = [];
  const result = await runSystem(box, install, {
    ...scenario,
    settings: {
      ...scenario.settings,
      system: async (context) => {
        received.push(context);
        await Promise.resolve();
        return choices;
      },
    },
  });
  return { received, result };
}

/** What the `system` function reads as `program.changeable` for a program. */
async function changeableOf(box: SystemBox, program: readonly string[], owner = uid) {
  let read: string | undefined = undefined;
  const result = await runSystem(box, install, {
    owner,
    program,
    settings: {
      system: ({ program: { changeable } }) => {
        read = changeable;
      },
    },
  });
  expect(result.status).toBe(0);
  return read;
}

/** The user database's entry for an account with the user ID given. */
function entryOf(box: SystemBox, name: string, id: number) {
  return {
    [`getent passwd ${name}`]: { stdout: `${name}:x:${id}:0::${box.accountHome}:/bin/sh\n` },
  };
}

/** The long options each child declares, by child. */
function declared(allowed: boolean) {
  const { root } = systemApplication(sandbox(), { allowed }).inspect();
  const group = root.children.find(({ name }) => name === 'service');
  return Object.fromEntries(
    (group?.children ?? []).map(({ name, options }) => [
      name,
      options
        // The formatter declares its own on a child that sends a result.
        .filter((option) => option.name !== 'format' && option.name !== 'fields')
        .map((option) => [option.name, option.description]),
    ]),
  );
}

describe('the options', () => {
  const children = ['install', 'uninstall', 'start', 'stop', 'restart', 'status'];

  const system = [
    'system',
    'Act on the system service, which starts at boot and runs as a named account.',
  ];
  const check = ['check', 'Exit with 1 unless the service stays running for three seconds.'];

  it('exist only when the author allows a system service', () => {
    expect(declared(false)).toEqual({
      ...Object.fromEntries(children.map((child) => [child, []])),
      status: [check],
    });
    expect(declared(true)).toEqual({
      ...Object.fromEntries(children.map((child) => [child, [system]])),
      install: [system, ['account', 'The account the system service runs as.']],
      status: [check, system],
    });
  });

  it.each([[['--system']], [['--account', 'svc']]])(
    'install needs both, so %j alone is an input error',
    async (words) => {
      const box = sandbox();
      const result = await runSystem(box, ['install', ...words]);
      expect(result.status).toBe(2);
      expect(result.stderr).toContain('--account');
      expect(result.stderr).toContain('--system');
      expect(callsOf(box)).toEqual([]);
    },
  );

  it.each(['', '-svc', 'a/b', 'a b', 'a\tb', 'a\u0007b'])(
    'the account name %j is an input error',
    async (name) => {
      const box = sandbox();
      const result = await runSystem(box, ['install', '--system', `--account=${name}`]);
      expect(result.status).toBe(2);
      expect(result.stderr).toContain(
        'Option "--account": Expected an account name with no "/" or space that does not start with "-".',
      );
      expect(callsOf(box)).toEqual([]);
    },
  );
});

describe('root', () => {
  it.each(['install', 'uninstall', 'start', 'stop', 'restart'])(
    '%s refuses another user before it reads anything',
    async (child) => {
      const box = sandbox();
      const words = child === 'install' ? install : [child, '--system'];
      // A source build shows that the refusal comes before the build check.
      const result = await runSystem(box, words, { release: { build: 'source' }, uid: 501 });
      expect(result).toEqual(
        failure(
          `notes cannot ${child} a system service without root. Run the command again with sudo.`,
        ),
      );
      expect(callsOf(box)).toEqual([]);
    },
  );

  it('status needs none, and the platform check comes first', async () => {
    const box = sandbox();
    const status = await runSystem(box, ['status', '--system'], { uid: 501 });
    expect(status.status).toBe(0);
    await expect(runSystem(box, install, { platform: 'win32', uid: 501 })).resolves.toEqual(
      failure(
        'notes cannot run a service on win32. Run it on Linux with systemd or macOS with launchd.',
      ),
    );
  });

  it('a home that is not absolute is no failure, because no path comes from it', async () => {
    const result = await runSystem({ ...sandbox(), home: 'home' }, install);
    expect(result.status).toBe(0);
  });
});

describe('the account', () => {
  const missing =
    'There is no account svc that can run a service on this computer. Create the account, or name another one with --account.';
  const lookup = {
    darwin: 'dscl . -read /Users/svc RecordName UniqueID PrimaryGroupID NFSHomeDirectory',
    linux: 'getent passwd svc',
  };

  it.each([
    ['linux', 'an unknown name', { code: 2 }],
    ['linux', 'a relative home', { stdout: 'svc:x:999:986::home:/bin/sh\n' }],
    ['linux', 'no home', { stdout: 'svc:x:999:986:::/bin/sh\n' }],
    ['darwin', 'an unknown name', { code: 56 }],
    ['darwin', 'no home', { stdout: 'PrimaryGroupID: 20\nRecordName: svc\nUniqueID: 501\n' }],
  ] satisfies [Platform, string, { code?: number; stdout?: string }][])(
    'on %s, %s fails',
    async (platform, _case, answer) => {
      const box = sandbox(platform);
      const result = await runSystem(box, install, { answers: { [lookup[platform]]: answer } });
      expect(result).toEqual(failure(missing));
      expect(callsOf(box)).toEqual([lookup[platform]]);
      nothingWritten(box);
    },
  );

  it.each(platforms)('on %s, another exit code names the call', async (platform) => {
    const box = sandbox(platform);
    const result = await runSystem(box, install, { answers: { [lookup[platform]]: { code: 3 } } });
    expect(result).toEqual(
      failure(`${lookup[platform]} exited with 3. Run it as root to see why.`),
    );
  });

  it.each([
    ['linux', 'getent'],
    ['linux', 'runuser'],
    ['darwin', 'dscl'],
    ['darwin', 'sudo'],
  ] satisfies [Platform, string][])(
    'on %s, a missing %s says what to check',
    async (platform, program) => {
      const box = sandbox(platform);
      await expect(runSystem(box, install, { missing: [program] })).resolves.toEqual(
        failure(
          `notes cannot start ${program}. Check that it is installed and that root can run it, then run the command again.`,
        ),
      );
      nothingWritten(box);
    },
  );

  it('is named as the database names it, with its ids and home', async () => {
    await expect(
      lookedUp('systemd', 'svc:x:999:986:Notes:/var/lib/svc:/bin/sh\n'),
    ).resolves.toEqual({
      gid: 986,
      home: '/var/lib/svc',
      name: 'svc',
      uid: 999,
    });
    await expect(
      lookedUp(
        'launchd',
        'NFSHomeDirectory:\n /Users/Notes Service\nPrimaryGroupID: 20\nRecordName: notes.svc svc\nUniqueID: 501\n',
      ),
    ).resolves.toEqual({ gid: 20, home: '/Users/Notes Service', name: 'notes.svc', uid: 501 });
  });

  it('reads root and nobody as macOS stores them', async () => {
    await expect(
      lookedUp(
        'launchd',
        'NFSHomeDirectory: /var/root /private/var/root\nPrimaryGroupID: 0\nRecordName:\n root\n BUILTIN\\Local System\nUniqueID: 0\n',
      ),
    ).resolves.toEqual({ gid: 0, home: '/var/root', name: 'root', uid: 0 });
    await expect(
      lookedUp(
        'launchd',
        'NFSHomeDirectory: /var/empty\nPrimaryGroupID: -2\nRecordName: nobody\nUniqueID: -2\n',
      ),
    ).resolves.toEqual({
      gid: 4_294_967_294,
      home: '/var/empty',
      name: 'nobody',
      uid: 4_294_967_294,
    });
  });
});

describe("the author's decision", () => {
  it('receives the host, the account, the options, the program, and the paths Loom chose', async () => {
    const box = sandbox();
    const global = plugin('@fixture/data', {
      onCommandAttach: (command) =>
        command.path.join(' ') === 'service install'
          ? command.option('data', { type: 'string' })
          : command,
    });
    const received: SystemContext[] = [];
    const environment: unknown[] = [];
    const result = await runSystem(box, [...install, '--data', '/srv/data'], {
      plugins: [global],
      settings: {
        environment: (_host, context) => {
          environment.push(context);
          return {};
        },
        output: 'logs/notes.log',
        system: (context) => {
          received.push(context);
        },
      },
    });
    expect(result.status).toBe(0);
    const options = { account: 'svc', data: '/srv/data', system: true };
    const account = { home: box.accountHome, name: 'svc' };
    expect(received).toEqual([
      {
        account,
        host: expect.objectContaining({ platform: 'linux', uid: 0 }),
        options: expect.objectContaining(options),
        output: box.log,
        program: { path: box.program },
        workingDirectory: box.accountHome,
      },
    ]);
    expect(environment).toEqual([{ account, options: expect.objectContaining(options) }]);
  });

  it('is not asked for a user service or by another child, and a user environment has no account', async () => {
    const box = sandbox();
    let asked = 0;
    const environment: unknown[] = [];
    const settings: SystemScenario['settings'] = {
      environment: (_host, context) => {
        environment.push(context);
        return {};
      },
      system: () => {
        asked += 1;
      },
    };
    const answers = {
      [`systemctl --user show ${label}.service --property=ActiveState,SubState,MainPID,NRestarts,Result,ExecMainCode,ExecMainStatus`]:
        running.linux,
    };
    const user = await runSystem(box, ['install'], { answers, settings, uid });
    expect(user.status).toBe(0);
    expect(environment).toEqual([{ options: expect.objectContaining({ system: false }) }]);
    await installed(box, { settings });
    expect(asked).toBe(1);
    for (const child of ['start', 'stop', 'restart', 'status', 'uninstall']) {
      await runSystem(box, [child, '--system'], { settings });
    }
    expect(asked).toBe(1);
  });

  it('replaces the output, the working directory, and every word of the program', async () => {
    const box = sandbox();
    const chosen = {
      output: join(folder(join(box.root, 'srv')), 'notes/out.log'),
      program: executable(join(box.root, 'opt/notes')),
      workingDirectory: folder(join(box.root, 'srv/work')),
    };
    const { result } = await decided(box, chosen, {
      program: [box.program, '/opt/main.js'],
      settings: { output: 'notes.log' },
    });
    expect(result.status).toBe(0);
    expect(readFileSync(box.unit, 'utf8')).toBe(
      unitText(
        { ...box, accountHome: chosen.workingDirectory, program: chosen.program },
        chosen.output,
      ),
    );
    expect(statSync(chosen.output).isFile()).toBe(true);
    // The home answers Loom's own choice, then the returned paths are checked.
    expect(callsOf(box).slice(1, 4)).toEqual([
      asks(box, '-x', box.accountHome),
      asks(box, '-x', chosen.program),
      asks(box, '-x', chosen.workingDirectory),
    ]);
  });

  it.each([undefined, {}])('keeps every choice when it returns %j', async (choices) => {
    const box = sandbox();
    const { result } = await decided(box, choices);
    expect(result.status).toBe(0);
    expect(readFileSync(box.unit, 'utf8')).toBe(unitText(box));
  });

  it('stops the install with its own sentence, thrown or rejected, and nothing written', async () => {
    const sentence = 'notes runs as root only from /usr/local/bin.';
    const refusals: NonNullable<ServiceSettings['system']>[] = [
      () => {
        throw new FatalError(sentence);
      },
      () => Promise.reject(new FatalError(sentence)),
    ];
    for (const system of refusals) {
      const box = sandbox();
      await expect(
        runSystem(box, install, { settings: { output: 'notes.log', system } }),
      ).resolves.toEqual(failure(sentence));
      nothingWritten(box);
    }
  });
});

describe('who can change a path', () => {
  it('names the first folder or file its group or others can write', async () => {
    const box = sandbox();
    await expect(changeableOf(box, [box.program])).resolves.toBeUndefined();
    chmodSync(box.program, 0o775);
    await expect(changeableOf(box, [box.program])).resolves.toBe(box.program);
    chmodSync(join(box.root, 'usr/local'), 0o757);
    await expect(changeableOf(box, [box.program])).resolves.toBe(join(box.root, 'usr/local'));
  });

  it('names the first folder another account owns', async () => {
    const box = sandbox();
    await expect(changeableOf(box, [box.program], uid + 1)).resolves.toBe(box.root);
  });

  it('counts the folders a link leads through, and not the link', async () => {
    const box = sandbox();
    const target = executable(join(box.root, 'home/me/app/notes'));
    const link = join(box.root, 'usr/local/bin/linked');
    symlinkSync('../../../home/me/app/notes', link);
    await expect(changeableOf(box, [link])).resolves.toBeUndefined();
    chmodSync(box.home, 0o777);
    await expect(changeableOf(box, [link])).resolves.toBe(box.home);
    const absolute = join(box.root, 'usr/local/bin/absolute');
    symlinkSync(target, absolute);
    await expect(changeableOf(box, [absolute])).resolves.toBe(box.home);
  });

  it('reads a later word that is an absolute path', async () => {
    const box = sandbox();
    const script = executable(join(box.root, 'opt/app/main.js'));
    chmodSync(dirname(script), 0o777);
    await expect(changeableOf(box, [box.program, '--flag', script])).resolves.toBe(dirname(script));
  });
});

describe('the program', () => {
  it.each(platforms)('on %s, one the account cannot run fails', async (platform) => {
    const box = sandbox(platform);
    const result = await runSystem(box, install, {
      answers: { [asks(box, '-x', box.program)]: { code: 1 } },
      settings: { output: 'notes.log' },
    });
    expect(result).toEqual(
      failure(
        `svc cannot run ${box.program}. Install notes in a folder every account can open, such as /usr/local/bin, then run the command again.`,
      ),
    );
    nothingWritten(box);
  });

  it('a script a runtime runs is read, and a word that is no path is not asked about', async () => {
    const box = sandbox();
    const script = join(box.root, 'opt/main.js');
    const result = await runSystem(box, install, {
      answers: { [asks(box, '-r', script)]: { code: 1 } },
      program: [box.program, '--flag', script],
    });
    expect(result).toEqual(
      failure(
        `svc cannot run ${script}. Install notes in a folder every account can open, such as /usr/local/bin, then run the command again.`,
      ),
    );
    expect(callsOf(box).slice(1)).toEqual([
      asks(box, '-x', box.accountHome),
      asks(box, '-x', box.program),
      asks(box, '-r', script),
    ]);
  });

  it.each(platforms)('on %s, a check receives PATH alone', async (platform) => {
    const box = sandbox(platform);
    await installed(box, { env: { DEPLOY_TOKEN: 's3cret' } });
    const checks = box.calls.filter(({ words }) => /^(?:runuser|sudo) /u.test(words));
    expect(checks.map(({ env }) => env)).toEqual([{ PATH: systemPath }, { PATH: systemPath }]);
  });

  it('another exit code of a check names the whole call', async () => {
    const box = sandbox();
    const call = asks(box, '-x', box.program);
    await expect(runSystem(box, install, { answers: { [call]: { code: 126 } } })).resolves.toEqual(
      failure(`${call} exited with 126. Run it as root to see why.`),
    );
  });

  const rootInstall = ['install', '--system', '--account', 'root'];

  it('a root service whose program others can change installs with a note', async () => {
    const box = sandbox();
    chmodSync(join(box.root, 'usr/local'), 0o775);
    const result = await runSystem(box, rootInstall, { answers: entryOf(box, 'root', 0) });
    const note = `An account other than root can change ${join(box.root, 'usr/local')}, so it can run a program of its own as root through com.acme.notes. Install notes in a folder that root alone can change, such as /usr/local/bin, then run sudo notes service install --system --account root again.`;
    expect(result.stdout).toBe(
      `Installed com.acme.notes and started it (pid 4120).
  unit     ${box.unit} (written)
  account  root
  note     ${note}
  next     Run notes service status --system to check on it.
`,
    );
    expect(result.status).toBe(0);
  });

  it('an account with user ID 0 under another name gets the note', async () => {
    const box = sandbox();
    chmodSync(join(box.root, 'usr/local'), 0o775);
    const words = ['install', '--system', '--account', 'toor'];
    const result = await runSystem(box, words, { answers: entryOf(box, 'toor', 0) });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(
      `  note     An account other than root can change ${join(box.root, 'usr/local')}, `,
    );
  });

  it('the note judges the program the author returned, and another account gets none', async () => {
    const box = sandbox();
    chmodSync(join(box.root, 'usr/local'), 0o775);
    const program = executable(join(box.root, 'opt/notes'));
    const returned = await runSystem(box, rootInstall, {
      answers: entryOf(box, 'root', 0),
      settings: { system: () => ({ program }) },
    });
    expect(returned.status).toBe(0);
    expect(returned.stdout).not.toContain('  note ');
    const other = await runSystem(box, install, { answers: entryOf(box, 'svc', 999) });
    expect(other.status).toBe(0);
    expect(other.stdout).not.toContain('  note ');
  });
});

describe('the working directory', () => {
  it('is / when the account cannot open its home', async () => {
    const box = sandbox();
    await installed(box, { answers: { [asks(box, '-x', box.accountHome)]: { code: 1 } } });
    expect(readFileSync(box.unit, 'utf8')).toBe(unitText({ ...box, accountHome: '/' }));
  });

  it('that the author returned and the account cannot open fails', async () => {
    const box = sandbox();
    const result = await runSystem(box, install, {
      answers: { [asks(box, '-x', '/srv/notes')]: { code: 1 } },
      settings: { output: 'notes.log', system: () => ({ workingDirectory: '/srv/notes' }) },
    });
    expect(result).toEqual(
      failure(
        'svc cannot open /srv/notes, which com.acme.notes runs from. Give svc access to that folder, then run the command again.',
      ),
    );
    nothingWritten(box);
  });
});

describe('the output', () => {
  const settings = { output: 'logs/notes.log' };

  it.each(platforms)(
    'on %s, keeps its file name in the log folder, for the account alone, whatever the umask',
    async (platform) => {
      const box = sandbox(platform);
      const previous = process.umask(0o077);
      try {
        await installed(box, { settings });
      } finally {
        process.umask(previous);
      }
      const { gid: group, uid: owner } = statSync(box.log);
      expect({ group, mode: modeOf(box.log), owner }).toEqual({
        group: gid,
        mode: 0o600,
        owner: uid,
      });
      expect(modeOf(dirname(box.log))).toBe(0o755);
      expect(modeOf(box.unit)).toBe(0o644);
      expect(modeOf(box.record)).toBe(0o600);
      let above = dirname(box.record);
      while (above !== box.root) {
        expect(modeOf(above)).toBe(0o755);
        above = dirname(above);
      }
    },
  );

  it('is created again when the unit is unchanged, and an existing file keeps its text', async () => {
    const box = sandbox();
    await installed(box, { settings });
    writeFileSync(box.log, 'kept\n');
    const second = await installed(box, { settings });
    expect(lines(second.stderr)).toEqual([`${box.unit} is unchanged.`]);
    expect(readFileSync(box.log, 'utf8')).toBe('kept\n');
    rmSync(box.log);
    await installed(box, { settings });
    expect(readFileSync(box.log, 'utf8')).toBe('');
    expect(modeOf(box.log)).toBe(0o600);
  });

  /** Puts something at the output's path or above it, and the sentence that refuses it. */
  const refusals: [string, (box: SystemBox) => void, (box: SystemBox) => string][] = [
    [
      'a folder others can write',
      ({ log }) => chmodSync(folder(dirname(log)), 0o777),
      ({ log }) =>
        `notes cannot keep its service output in ${dirname(log)}, because an account other than root can change that folder. Give the folder to root and let only root write to it, then run the command again.`,
    ],
    [
      'a link at the file',
      (box) => {
        writeFileSync(join(box.root, 'elsewhere'), '');
        folder(dirname(box.log));
        symlinkSync(join(box.root, 'elsewhere'), box.log);
      },
      ({ log }) => `${log} is not a file that svc owns. Remove it, then run the command again.`,
    ],
    [
      'a directory at the file',
      ({ log }) => {
        folder(log);
      },
      ({ log }) => `${log} is not a file that svc owns. Remove it, then run the command again.`,
    ],
    [
      'a folder that is a link to nothing',
      ({ log, root }) => symlinkSync(join(root, 'gone'), dirname(log)),
      ({ log }) =>
        `Cannot reach ${log} because one of its folders is a link to a folder that does not exist. Create that folder or remove the link, then run the command again.`,
    ],
    [
      'a file where the folder is needed',
      ({ log }) => {
        writeFileSync(dirname(log), '');
        chmodSync(dirname(log), 0o644);
      },
      ({ log }) =>
        `Cannot create the service output folder ${dirname(log)} because a file sits where a folder is needed. Remove or rename the file, then run ${again} again.`,
    ],
  ];

  it.each(refusals)('%s fails before the unit is written', async (_case, occupy, sentence) => {
    const box = sandbox();
    occupy(box);
    await expect(runSystem(box, install, { settings })).resolves.toEqual(failure(sentence(box)));
    expect(existsSync(box.unit)).toBe(false);
    expect(existsSync(box.record)).toBe(false);
  });

  it.skipIf(uid === 0)('a folder it cannot create names the step', async () => {
    const box = sandbox();
    chmodSync(box.places.logs, 0o555);
    await expect(runSystem(box, install, { settings })).resolves.toEqual(
      failure(
        `Cannot create the service output folder ${dirname(box.log)} because you do not have permission to write or search there. Make the location writable and searchable, then run ${again} again.`,
      ),
    );
    chmodSync(box.places.logs, 0o755);
    expect(existsSync(box.unit)).toBe(false);
  });

  it("another account's file fails", async () => {
    const box = sandbox();
    folder(dirname(box.log));
    writeFileSync(box.log, '');
    const answers = {
      'getent passwd svc': { stdout: `svc:x:${uid + 1}:${gid}::${box.accountHome}:/bin/sh\n` },
    };
    await expect(runSystem(box, install, { answers, settings })).resolves.toEqual(
      failure(`${box.log} is not a file that svc owns. Remove it, then run the command again.`),
    );
  });

  it('a file it cannot give to the account is removed again', async () => {
    const box = sandbox();
    // Only root gives a file away, so a test user's own failure stands in for one of root's.
    const answers = {
      'getent passwd svc': { stdout: `svc:x:${uid + 1}:${gid}::${box.accountHome}:/bin/sh\n` },
    };
    const result = await runSystem(box, install, { answers, settings });
    expect(result.status).toBe(uid === 0 ? 0 : 1);
    expect(existsSync(box.log)).toBe(uid === 0);
    expect(existsSync(box.unit)).toBe(uid === 0);
  });

  it('the log folder passes above the folder of the file, and not as that folder', async () => {
    const box = sandbox();
    chmodSync(box.places.logs, 0o775);
    await installed(box, { settings });
    const direct = join(box.places.logs, 'notes.log');
    await expect(runSystem(box, install, { settings: { output: direct } })).resolves.toEqual(
      failure(
        `notes cannot keep its service output in ${box.places.logs}, because an account other than root can change that folder. Give the folder to root and let only root write to it, then run the command again.`,
      ),
    );
  });

  it('a folder above that a link leads to is judged where it leads', async () => {
    const box = sandbox();
    const target = folder(join(box.root, 'data/open'));
    chmodSync(target, 0o777);
    symlinkSync(target, join(box.root, 'linked'));
    await expect(
      runSystem(box, install, { settings: { output: join(box.root, 'linked/deep/notes.log') } }),
    ).resolves.toEqual(
      failure(
        `notes cannot keep its service output in ${target}, because an account other than root can change that folder. Give the folder to root and let only root write to it, then run the command again.`,
      ),
    );
    expect(existsSync(join(target, 'deep'))).toBe(false);
  });
});

describe('the unit', () => {
  it('on linux names the account and the boot target, and is reloaded, enabled, and restarted', async () => {
    const box = sandbox();
    const result = await installed(box, { settings: { output: 'notes.log' } });
    expect(readFileSync(box.unit, 'utf8')).toBe(unitText(box, box.log));
    expect(modeOf(box.unit)).toBe(0o644);
    expect(callsOf(box)).toEqual([
      'getent passwd svc',
      asks(box, '-x', box.accountHome),
      asks(box, '-x', box.program),
      'systemctl daemon-reload',
      'systemctl enable com.acme.notes.service',
      'systemctl restart com.acme.notes.service',
      box.show,
      box.show,
    ]);
    expect(box.calls.map(({ env }) => env.PATH)).toEqual(box.calls.map(() => systemPath));
    expect(result).toEqual({
      status: 0,
      stderr: expect.stringContaining(`Wrote ${box.unit}.\n`),
      stdout: `Installed com.acme.notes and started it (pid 4120).
  unit     ${box.unit} (written)
  account  svc
  output   ${box.log}
  next     Run notes service status --system to check on it.
`,
    });
    expect(JSON.parse(readFileSync(box.record, 'utf8')).files[0].path).toBe(box.unit);
    expect(existsSync(join(box.accountHome, '.local'))).toBe(false);
    expect(existsSync(join(box.home, '.local'))).toBe(false);
  });

  it('on darwin names the account and its groups, and is enabled, unloaded, and bootstrapped', async () => {
    const box = sandbox('darwin');
    await installed(box);
    expect(readFileSync(box.unit, 'utf8')).toBe(plistText(box));
    expect(modeOf(box.unit)).toBe(0o644);
    expect(callsOf(box)).toEqual([
      'dscl . -read /Users/svc RecordName UniqueID PrimaryGroupID NFSHomeDirectory',
      asks(box, '-x', box.accountHome),
      asks(box, '-x', box.program),
      'launchctl enable system/com.acme.notes',
      'launchctl bootout system/com.acme.notes',
      box.show,
      `launchctl bootstrap system ${box.unit}`,
      box.show,
      box.show,
    ]);
  });

  it('on darwin a login variable the author returns wins', async () => {
    const box = sandbox('darwin');
    await installed(box, { settings: { environment: () => ({ HOME: '/srv/home' }) } });
    expect(readFileSync(box.unit, 'utf8')).toBe(plistText(box, '/srv/home'));
  });

  it('an unchanged install sets the mode again', async () => {
    const box = sandbox();
    await installed(box);
    chmodSync(box.unit, 0o600);
    const result = await installed(box);
    expect(lines(result.stderr)).toEqual([`${box.unit} is unchanged.`]);
    expect(modeOf(box.unit)).toBe(0o644);
  });

  it('an install after the label changed stops the earlier unit once the checks pass', async () => {
    const box = sandbox();
    await installed(box);
    const renamed = { settings: { label: 'com.acme.renamed' } };
    const refused = await runSystem(box, install, {
      ...renamed,
      answers: { [asks(box, '-x', box.program)]: { code: 1 } },
    });
    expect(refused.status).toBe(1);
    expect(callsOf(box).filter((call) => call.startsWith('systemctl'))).toEqual([]);
    const show = box.show.replace(label, 'com.acme.renamed');
    await installed(box, { ...renamed, answers: { [show]: running.linux } });
    expect(callsOf(box)).toContain('systemctl stop com.acme.notes.service');
    expect(callsOf(box)).toContain('systemctl disable com.acme.notes.service');
    expect(existsSync(box.unit)).toBe(false);
  });

  it('the JSON result places the account after the unit', async () => {
    const box = sandbox();
    const { stdout } = await runSystem(box, [...install, '--format', 'json']);
    const result = JSON.parse(stdout);
    expect(result).toEqual({
      account: 'svc',
      label,
      manager: 'systemd',
      notes: [],
      pid: 4120,
      running: true,
      start: 'now',
      statusCommand: 'notes service status --system',
      unit: box.unit,
      written: true,
    });
    expect(Object.keys(result).slice(0, 4)).toEqual(['label', 'unit', 'account', 'manager']);
  });

  it('names each read and check at -v, and records the output file', async () => {
    const box = sandbox();
    const result = await runSystem(box, [...install, '-v'], { settings: { output: 'notes.log' } });
    expect(result.stderr).toContain('Ran getent passwd svc.');
    expect(result.stderr).toContain(`Ran ${asks(box, '-x', box.program)}.`);
    expect(result.stderr).toContain('Program run.');
    expect(result.stderr.match(new RegExp(`File written\\.[^\\n]*${box.log}`, 'gu'))).toHaveLength(
      1,
    );
    expect(result.stderr).not.toContain('loginctl');
  });
});

describe('the children', () => {
  it('on linux call the system manager', async () => {
    const box = sandbox();
    await installed(box);
    for (const [child, line] of [
      ['start', 'Started com.acme.notes (pid 4120).'],
      ['restart', 'Restarted com.acme.notes (pid 4120).'],
    ] as const) {
      const result = await runSystem(box, [child, '--system']);
      expect(lines(result.stderr)).toEqual([line]);
      expect(callsOf(box)).toEqual([
        `systemctl ${child} com.acme.notes.service`,
        box.show,
        box.show,
      ]);
    }
    await runSystem(box, ['stop', '--system']);
    expect(callsOf(box)).toEqual(['systemctl stop com.acme.notes.service']);
    const removed = await runSystem(box, ['uninstall', '--system']);
    expect(lines(removed.stderr)).toEqual([`Removed ${box.unit}.`]);
    expect(callsOf(box)).toEqual([
      'systemctl stop com.acme.notes.service',
      'systemctl disable com.acme.notes.service',
      'systemctl daemon-reload',
    ]);
    expect(existsSync(box.unit)).toBe(false);
    expect(existsSync(box.record)).toBe(false);
  });

  it('on darwin enable a stopped service before they load it, and only kick a loaded one', async () => {
    const box = sandbox('darwin');
    await installed(box);
    for (const child of ['start', 'restart']) {
      const stopped = { [box.show]: [{ code: 113 }, running.darwin] };
      await expect(
        runSystem(box, [child, '--system'], { answers: stopped }),
      ).resolves.toMatchObject({ status: 0 });
      expect(callsOf(box).slice(0, 3)).toEqual([
        box.show,
        'launchctl enable system/com.acme.notes',
        `launchctl bootstrap system ${box.unit}`,
      ]);
    }
    await runSystem(box, ['restart', '--system']);
    expect(callsOf(box).slice(0, 2)).toEqual([
      box.show,
      'launchctl kickstart -k system/com.acme.notes',
    ]);
    const gone = { answers: { [box.show]: { code: 113 } } };
    await runSystem(box, ['stop', '--system'], gone);
    expect(callsOf(box)).toEqual(['launchctl bootout system/com.acme.notes', box.show]);
    const removed = await runSystem(box, ['uninstall', '--system'], gone);
    expect(lines(removed.stderr)).toEqual([`Removed ${box.unit}.`]);
  });

  it.each(platforms)(
    'on %s, start and restart fail before the manager when the output file is gone',
    async (platform) => {
      const box = sandbox(platform);
      await installed(box, { settings: { output: 'notes.log' } });
      rmSync(box.log);
      for (const child of ['start', 'restart']) {
        // The setting has changed since, and the unit file still says where the output goes.
        await expect(runSystem(box, [child, '--system'])).resolves.toEqual(
          failure(`${box.log} is missing, and only install creates it. Run ${again}.`),
        );
        expect(callsOf(box)).toEqual([]);
      }
    },
  );
});

describe('status', () => {
  it.each(platforms)('on %s, reads the account and the output from the unit', async (platform) => {
    const box = sandbox(platform);
    await installed(box, { settings: { output: `100% & "notes".log` } });
    const log = join(dirname(box.log), '100% & "notes".log');
    // Neither the settings nor the options of this run name the account or the output.
    const text = await runSystem(box, ['status', '--system'], { uid: 501 });
    expect(text).toEqual({
      status: 0,
      stderr: '',
      stdout: `com.acme.notes: running (pid 4120)
  unit     ${box.unit}
  account  svc
  output   ${log}
`,
    });
    expect(callsOf(box)).toEqual([box.show]);
    const json = await runSystem(box, ['status', '--system', '--format', 'json'], { uid: 501 });
    expect(Object.keys(JSON.parse(json.stdout)).slice(0, 3)).toEqual(['label', 'unit', 'account']);
    expect(JSON.parse(json.stdout)).toMatchObject({
      account: 'svc',
      notes: [],
      output: { exists: true, path: log },
    });
  });

  it.each(platforms)(
    'on %s, reads a unit an editor formatted, and so does start',
    async (platform) => {
      const box = sandbox(platform);
      // Variables that share a name with a key of the plist, which holds them before its output.
      await installed(box, {
        settings: {
          environment: () => ({ StandardOutPath: '/srv/other.log', UserName: 'other' }),
          output: 'notes.log',
        },
      });
      reformat(box);
      const status = await runSystem(box, ['status', '--system'], { logging: 'console' });
      expect(status.stdout).toBe(`com.acme.notes: running (pid 4120)
  unit     ${box.unit}
  account  svc
  output   ${box.log}
`);
      rmSync(box.log);
      await expect(runSystem(box, ['start', '--system'])).resolves.toEqual(
        failure(`${box.log} is missing, and only install creates it. Run ${again}.`),
      );
      expect(callsOf(box)).toEqual([]);
    },
  );

  it('reads the last assignment of a directive, as systemd does', async () => {
    const box = sandbox();
    writeFileSync(
      box.unit,
      '[Service]\nUser=svc\nUser=other\nStandardOutput=append:/a.log\nStandardOutput=journal\n',
    );
    const result = await runSystem(box, ['status', '--system']);
    expect(result.stdout).toBe(
      `com.acme.notes: running (pid 4120)\n  unit     ${box.unit}\n  account  other\n`,
    );
    writeFileSync(box.unit, '[Service]\nUser=svc\nUser=\n');
    await expect(runSystem(box, ['status', '--system'])).resolves.toMatchObject({
      stdout: `com.acme.notes: running (pid 4120)\n  unit  ${box.unit}\n`,
    });
  });

  it('reads the directives of the service sections alone, as systemd does', async () => {
    const box = sandbox();
    const service = '[Service]\nUser=svc\nStandardOutput=append:/a.log\n';
    const appended = ' [Install] \nUser=root\nStandardOutput=append:/b.log\n';
    writeFileSync(box.unit, `${service}${appended}`);
    const status = ['status', '--system', '--format', 'json'];
    const first = await runSystem(box, status);
    expect(JSON.parse(first.stdout)).toMatchObject({ account: 'svc', output: { path: '/a.log' } });
    writeFileSync(box.unit, `${service}${appended}[Service]\nUser=other\n`);
    const second = await runSystem(box, status);
    expect(JSON.parse(second.stdout)).toMatchObject({
      account: 'other',
      output: { path: '/a.log' },
    });
  });

  it.skipIf(uid === 0)('says nothing of a unit it cannot read', async () => {
    const box = sandbox();
    await installed(box);
    chmodSync(box.unit, 0o000);
    const status = await runSystem(box, ['status', '--system'], { logging: 'console' });
    expect(status.stdout).toBe(`com.acme.notes: running (pid 4120)\n  unit  ${box.unit}\n`);
  });

  it('leaves out what a unit does not name', async () => {
    const box = sandbox();
    writeFileSync(box.unit, '[Service]\nExecStart=/bin/true\n');
    const result = await runSystem(box, ['status', '--system'], {
      settings: { output: 'notes.log' },
    });
    expect(result.stdout).toBe(`com.acme.notes: running (pid 4120)\n  unit  ${box.unit}\n`);
  });

  it('reports console capture only for a unit that names no output', async () => {
    const box = sandbox();
    const capture = 'Service console output goes to journald.';
    const console = await installed(box, { logging: 'console' });
    expect(console.stdout).toContain(capture);
    const status = async (settings = {}) => {
      const { stdout } = await runSystem(box, ['status', '--system'], {
        logging: 'console',
        settings,
      });
      return stdout;
    };
    // The setting names an output the installed unit does not.
    await expect(status({ output: 'notes.log' })).resolves.toContain(capture);
    await installed(box, { settings: { output: 'notes.log' } });
    await expect(status()).resolves.not.toContain(capture);
    await runSystem(box, ['uninstall', '--system']);
    await expect(status()).resolves.not.toContain(capture);
  });
});

/** The variable the unit sets for the sandbox's account. */
function serviceVariable(box: SystemBox): string {
  return JSON.stringify({ account: 'svc', home: box.accountHome, uid });
}

/** The permission bits of a folder, the set-group-ID bit included. */
function folderBits(path: string): number {
  return lstatSync(path).mode & 0o7777;
}

/** A file destination that names `file` in the system service alone, so the install logs elsewhere. */
function inService(file: string): {
  readonly place: (context: LogPlaceContext) => { file: string } | undefined;
} {
  return { place: ({ system }) => (system ? { file } : undefined) };
}

describe("the system service's log", () => {
  const spareGroup = process.getgroups?.().find((group) => group !== gid);

  it.each(platforms)(
    'on %s, install prepares the account folder, and install and status name the file',
    async (platform) => {
      const box = sandbox(platform);
      const folderPath = join(box.places.logs, 'notes/svc');
      const file = join(folderPath, 'notes.jsonl');
      const result = await installed(box, { logging: {}, settings: { output: 'notes.log' } });
      expect(result.stdout).toContain(`
  output   ${box.log}
  log      ${file} (no records yet)
  next `);
      expect(folderBits(folderPath)).toBe(0o711);
      expect(folderBits(dirname(folderPath))).toBe(0o755);
      expect(readdirSync(folderPath)).toEqual([]);
      expect(callsOf(box)).toContain(asks(box, '-w', folderPath));
      writeFileSync(file, '');
      const status = await runSystem(box, ['status', '--system', '--format', 'json'], {
        logging: {},
        uid: 501,
      });
      expect(JSON.parse(status.stdout)).toMatchObject({
        logs: { files: [{ exists: true, path: file }], kind: 'files' },
      });
    },
  );

  it.each(platforms)(
    'on %s, the unit names the account, and status reads it from a formatted unit',
    async (platform) => {
      const box = sandbox(platform);
      const odd = 'a "b" \\ %h $x é\t\n&<>';
      const file = join(box.places.logs, 'notes/svc/moved.jsonl');
      const environment = () => ({
        NOTES_LOG_FILE: 'moved.jsonl',
        NOTES_SYSTEM_SERVICE: 'mine',
        ODD: odd,
      });
      await installed(box, { logging: {}, settings: { environment } });
      expect(readFileSync(box.unit, 'utf8')).toContain(
        platform === 'linux'
          ? `Environment="NOTES_SYSTEM_SERVICE=${serviceVariable(box).replaceAll('"', String.raw`\"`)}"\n`
          : `<string>${serviceVariable(box).replaceAll('"', '&quot;')}</string>\n`,
      );
      reformat(box);
      const received: LogPlaceContext[] = [];
      const status = await runSystem(box, ['status', '--system'], {
        logging: { place: (context) => void received.push(context) },
      });
      expect(status.stdout).toContain(`  log      ${file} (no records yet)\n`);
      expect(received.find(({ system }) => system)).toMatchObject({
        env: { ODD: odd },
        home: box.accountHome,
        path: join(box.places.logs, 'notes/svc/notes.jsonl'),
        uid,
      });
    },
  );

  it('sets no variable and prepares no folder without a file destination', async () => {
    const box = sandbox();
    await installed(box, { logging: 'console' });
    expect(readFileSync(box.unit, 'utf8')).not.toContain('Environment');
    expect(readdirSync(box.places.logs)).toEqual([]);
  });

  it("the folder takes the group and the bits of its files, and a new release's at the next install", async () => {
    const box = sandbox();
    const folderPath = join(box.places.logs, 'notes/svc');
    await installed(box, { logging: { mode: 0o644 } });
    expect(folderBits(folderPath)).toBe(0o755);
    const destinations = [{}, { file: 'sub/audit.jsonl', group: spareGroup ?? gid }];
    const result = await installed(box, { logging: { destinations } });
    expect(result.stderr).toContain('is unchanged');
    expect(folderBits(folderPath)).toBe(0o2751);
    expect(lstatSync(folderPath).gid).toBe(spareGroup ?? gid);
    // The account creates what is below its own folder.
    expect(readdirSync(folderPath)).toEqual([]);
  });

  it("a file the install logs to as well is the account's, with the bits of the service's log", async () => {
    const box = sandbox();
    const file = join(box.root, 'srv/notes/notes.jsonl');
    const result = await installed(box, { logging: { file }, settings: { output: 'notes.log' } });
    expect(result.stdout).toContain(`  log      ${file}\n`);
    expect(result.stdout).not.toContain('  note ');
    expect(readFileSync(file, 'utf8')).toContain('File written.');
    expect(folderBits(dirname(file))).toBe(0o711);
    expect(modeOf(file)).toBe(0o600);
  });

  it('leaves the folder of the output to root, and says the two need different ones', async () => {
    const box = sandbox();
    const file = join(box.places.logs, 'notes/notes.jsonl');
    const scenario = {
      answers: {
        ...accountAnswer('linux', 'svc', box.accountHome),
        [asks(box, '-w', dirname(file))]: { code: 1 },
      },
      logging: inService(file),
      settings: { output: 'notes.log' },
    };
    // The first install finds no folder, and the second finds the one the output is in.
    for (const { stdout } of [await installed(box, scenario), await installed(box, scenario)]) {
      expect(stdout).toContain(
        `  note     com.acme.notes keeps no log at ${file}, because only root can change ${dirname(file)}, which holds its output, ${box.log}. Give the log a folder that does not hold the output.\n`,
      );
      expect(folderBits(dirname(file))).toBe(0o755);
    }
  });

  it('a file in the place of a folder the author chose is a note', async () => {
    const box = sandbox();
    const srv = folder(join(box.root, 'srv'));
    const blocked = [join(srv, 'notes'), join(srv, 'audit')];
    for (const path of blocked) {
      writeFileSync(path, 'mine');
    }
    const destinations = [
      inService(join(srv, 'notes/notes.jsonl')),
      inService(join(srv, 'audit/below/audit.jsonl')),
    ];
    const { stdout } = await installed(box, { logging: { destinations } });
    expect(stdout.match(/ {2}note {5}svc cannot write to /gu)).toHaveLength(2);
    expect(blocked.map((path) => readFileSync(path, 'utf8'))).toEqual(['mine', 'mine']);
  });

  it.skipIf(uid === 0)('leaves nothing it could not give to the account', async () => {
    const box = sandbox();
    const present = folder(join(box.root, 'srv/present'));
    const destinations = [
      inService(join(present, 'notes.jsonl')),
      inService(join(box.root, 'srv/missing/notes.jsonl')),
    ];
    await installed(box, { answers: entryOf(box, 'svc', uid + 1), logging: { destinations } });
    expect(readdirSync(present)).toEqual([]);
    expect(readdirSync(dirname(present))).toEqual(['present']);
  });

  it('says a log above the output keeps none, before the folder is there', async () => {
    const box = sandbox();
    const file = join(box.places.logs, 'notes/notes.jsonl');
    const output = join(box.places.logs, 'notes/out/notes.log');
    const { stdout } = await installed(box, { logging: inService(file), settings: { output } });
    expect(stdout.includes(`which holds its output, ${output}. Give the log`)).toBe(uid !== 0);
  });

  it('creates a file that is missing from a folder that is there, for the account alone', async () => {
    const box = sandbox();
    const file = join(box.root, 'srv/notes/notes.jsonl');
    const audit = join(box.root, 'srv/notes/audit.jsonl');
    const settings = { output: 'notes.log', run: ['serve'] };
    await installed(box, { logging: { file } });
    rmSync(file);
    await installed(box, { logging: { destinations: [{ file }, { file: audit }] }, settings });
    for (const path of [file, audit]) {
      expect(readFileSync(path, 'utf8')).toContain('.');
      expect({ mode: modeOf(path), path }).toEqual({ mode: 0o600, path });
    }
  });

  it.skipIf(uid === 0).each([
    ['the outer folder first', ['srv/n/notes.jsonl', 'srv/n/audit/audit.jsonl']],
    ['the inner folder first', ['srv/n/audit/audit.jsonl', 'srv/n/notes.jsonl']],
  ])(
    "leaves a folder that holds another log's folder to root, declared with %s",
    async (_case, words) => {
      const box = sandbox();
      const outer = join(box.root, 'srv/n');
      const files = words.map((word) => join(box.root, word));
      const { stdout } = await installed(box, {
        answers: { [asks(box, '-w', outer)]: { code: 1 } },
        logging: { destinations: files.map(inService) },
      });
      const inner = join(outer, 'audit/audit.jsonl');
      expect(stdout).toContain(
        `  note     com.acme.notes keeps no log at ${outer}/notes.jsonl, because only root can change ${outer}, which holds the folder of another log, ${inner}. Give each log a folder that does not hold another's.\n`,
      );
      // The sandbox's one user stands in for both, so the mode tells whose folder each is.
      expect(folderBits(outer)).toBe(0o755);
      expect(readdirSync(outer)).toEqual(['audit']);
      expect(folderBits(dirname(inner))).toBe(0o711);
      expect(modeOf(inner)).toBe(0o600);
    },
  );

  it.skipIf(uid === 0)('sees a folder through a link that spells it another way', async () => {
    const box = sandbox();
    const real = folder(join(box.root, 'srv/real'));
    const alias = join(box.root, 'srv/alias');
    symlinkSync(real, alias);
    const refused = { answers: { [asks(box, '-w', join(real, 'n'))]: { code: 1 } } };
    const outer = inService(join(real, 'n/notes.jsonl'));
    const nested = await installed(box, {
      ...refused,
      logging: { destinations: [outer, inService(join(alias, 'n/audit/audit.jsonl'))] },
    });
    expect(nested.stdout).toContain(
      `holds the folder of another log, ${alias}/n/audit/audit.jsonl.`,
    );
    expect(folderBits(join(real, 'n'))).toBe(0o755);
    const beside = await installed(box, {
      ...refused,
      logging: outer,
      settings: { output: join(alias, 'n/notes.log') },
    });
    expect(beside.stdout).toContain(`which holds its output, ${alias}/n/notes.log.`);
    expect(folderBits(join(real, 'n'))).toBe(0o755);
  });

  it('keeps two logs in one folder spelled two ways', async () => {
    const box = sandbox();
    const real = folder(join(box.root, 'srv/real'));
    const alias = join(box.root, 'srv/alias');
    symlinkSync(real, alias);
    const files = [join(real, 'n/notes.jsonl'), join(alias, 'n/audit.jsonl')];
    const { stdout } = await installed(box, { logging: { destinations: files.map(inService) } });
    expect(stdout).not.toContain('  note ');
    expect(files.map(modeOf)).toEqual([0o600, 0o600]);
  });

  it("creates nothing in the account's home under another spelling", async () => {
    const box = sandbox();
    const alias = join(box.root, 'alias');
    symlinkSync(box.accountHome, alias);
    const destinations = [
      inService('~/logs/notes.jsonl'),
      inService(join(alias, 'notes.jsonl')),
      inService(join(alias, 'below/notes.jsonl')),
    ];
    await installed(box, {
      answers: accountAnswer('linux', 'svc', `${box.accountHome}/`),
      logging: { destinations },
    });
    expect(readdirSync(box.accountHome)).toEqual([]);
  });

  it('prepares a folder for an account whose home is the root folder', async () => {
    const box = sandbox();
    const file = join(box.root, 'srv/new/notes.jsonl');
    await installed(box, {
      answers: accountAnswer('linux', 'svc', '/'),
      logging: inService(file),
    });
    expect(folderBits(dirname(file))).toBe(0o711);
  });

  it('a folder the account can write to and not open is a note', async () => {
    const box = sandbox();
    const srv = folder(join(box.root, 'srv'));
    const { stdout } = await installed(box, {
      answers: { [asks(box, '-x', srv)]: { code: 1 } },
      logging: inService(join(srv, 'notes.jsonl')),
    });
    expect(stdout).toContain(`  note     svc cannot write to ${srv}/notes.jsonl, so`);
    expect(readdirSync(srv)).toEqual([]);
  });

  it('creates a folder the author chose, and leaves one that exists as it is', async () => {
    const box = sandbox();
    const created = join(box.root, 'srv/new/notes.jsonl');
    const kept = join(folder(join(box.root, 'srv/kept'), 0o750), 'notes.jsonl');
    const result = await installed(box, {
      logging: { destinations: [{ ...inService(created), group: gid }, inService(kept)] },
    });
    expect(folderBits(dirname(created))).toBe(0o2751);
    expect(modeOf(created)).toBe(0o640);
    expect(folderBits(dirname(kept))).toBe(0o750);
    expect(result.stdout).not.toContain('  note ');
  });

  it("creates nothing in the account's home or on a path another account can change", async () => {
    const box = sandbox();
    folder(join(box.root, 'shared'), 0o777);
    await installed(box, {
      logging: {
        destinations: [
          inService('~/logs/notes.jsonl'),
          inService(join(box.root, 'shared/app/notes.jsonl')),
        ],
      },
    });
    expect(readdirSync(box.accountHome)).toEqual([]);
    expect(readdirSync(join(box.root, 'shared'))).toEqual([]);
    expect(callsOf(box)).toContain(asks(box, '-w', box.accountHome));
    expect(callsOf(box)).toContain(asks(box, '-w', join(box.root, 'shared')));
  });

  it('a log the account cannot write is a note, and the install goes ahead', async () => {
    const box = sandbox();
    const missing = join(box.accountHome, 'notes.jsonl');
    const present = join(folder(join(box.root, 'srv')), 'notes.jsonl');
    writeFileSync(present, '');
    const refused = Object.fromEntries(
      [box.accountHome, present].map((path) => [asks(box, '-w', path), { code: 1 }]),
    );
    const { stdout } = await installed(box, {
      answers: refused,
      logging: { destinations: [inService(missing), inService(present)] },
    });
    expect(stdout).toContain(
      `  note     svc cannot write to ${missing}, so com.acme.notes keeps no log there. Create the folder ${box.accountHome} if it is missing, give svc write access to it, and move away any file already at that path.\n`,
    );
    expect(stdout).toContain(
      `  note     svc cannot write to ${present}, so com.acme.notes keeps no log there. Create the folder ${dirname(present)} if it is missing, give svc write access to it, and move away any file already at that path.\n`,
    );
  });

  it('a file or a link in the place of its folder is a note, and nothing else changes', async () => {
    const box = sandbox();
    const own = join(folder(join(box.places.logs, 'notes')), 'svc');
    writeFileSync(own, 'mine');
    const { stdout } = await installed(box, { logging: {} });
    expect(stdout).toContain(`  note     svc cannot write to ${join(own, 'notes.jsonl')}, so`);
    expect(readFileSync(own, 'utf8')).toBe('mine');
    rmSync(own);
    const elsewhere = folder(join(box.root, 'elsewhere'), 0o700);
    symlinkSync(elsewhere, own);
    await installed(box, { logging: {} });
    expect(folderBits(elsewhere)).toBe(0o700);
  });

  // Root gives each file its group itself, so the case needs an account that is not root.
  it.skipIf(uid === 0).each(platforms)(
    'on %s, a folder that gives new files another group is a note',
    async (platform) => {
      const box = sandbox(platform);
      const srv = folder(join(box.root, 'my notes'));
      const file = join(srv, 'notes.jsonl');
      const { stdout } = await installed(box, {
        logging: { ...inService(file), group: gid + 1 },
      });
      const change = `Run sudo chgrp ${gid + 1} '${srv}'`;
      const bit = platform === 'linux' ? `, then sudo chmod g+s '${srv}'` : '';
      const steps = `${change}${bit}, then move away any file at ${file}.`;
      expect(stdout).toContain(
        `  note     The group ${gid + 1} cannot read the log at ${file}, because new files in ${srv} do not take that group. ${steps}\n`,
      );
    },
  );

  it('a place that throws stops the install with nothing written', async () => {
    const box = sandbox();
    const result = await runSystem(box, install, {
      logging: {
        failureHint: false,
        place: ({ system }) => {
          if (system) {
            throw new FatalError('notes keeps no log on this computer.');
          }
        },
      },
    });
    expect(result).toEqual(failure('notes keeps no log on this computer.'));
    nothingWritten(box);
  });
});

describe('commands in sentences', () => {
  /** Installs, changes something, and answers the sentence the next run fails with. */
  async function refusal(
    change: ((box: SystemBox) => void) | undefined,
    words: readonly string[] = install,
    scenario: SystemScenario = {},
  ) {
    const box = sandbox();
    await installed(box);
    change?.(box);
    const { status, stderr } = await runSystem(box, words, scenario);
    expect(status).toBe(1);
    return { box, sentence: lines(stderr).at(-1) };
  }

  it('a build', async () => {
    const { sentence } = await refusal(undefined, install, { release: { build: 'source' } });
    expect(sentence).toBe(
      'notes is a source build, so it cannot install a service that would outlive it. Build it with loom build, then run the built notes service install --system --account svc with sudo.',
    );
  });

  it('a changed, an unrecorded, and an irregular unit', async () => {
    const changed = await refusal((box) => writeFileSync(box.unit, 'changed\n'));
    expect(changed.sentence).toBe(
      `${changed.box.unit} changed since notes service install wrote it, so install leaves it alone. Remove it, then run ${again} again.`,
    );
    const unrecorded = await refusal((box) => rmSync(box.record));
    expect(unrecorded.sentence).toBe(
      `${unrecorded.box.unit} was not written by notes service install, so install leaves it alone. Remove it, or uninstall it with whatever installed it, then run ${again} again.`,
    );
    const irregular = await refusal((box) => {
      rmSync(box.unit);
      mkdirSync(box.unit);
    });
    expect(irregular.sentence).toBe(
      `${irregular.box.unit} is not a regular file, so install leaves it alone. Remove it, then run ${again} again.`,
    );
  });

  it('a value the unit cannot hold', async () => {
    const control = await refusal(undefined, install, {
      settings: { environment: () => ({ NAME: 'a\u0007b' }) },
    });
    expect(control.sentence).toBe(
      `notes cannot write its service unit because a path, the description, or an environment variable holds a control character the unit cannot store. Remove the character, then run ${again} again.`,
    );
    const undecoded = await refusal(undefined, install, {
      env: { DATA: 'a\uFFFD' },
      settings: { environment: ({ env }) => ({ DATA: env.DATA ?? '' }) },
      undecoded: { variables: ['DATA'] },
    });
    expect(undecoded.sentence).toBe(
      `notes cannot write the value of DATA into its service unit, because the value is not UTF-8. Set DATA to a UTF-8 value, then run ${again} again.`,
    );
  });

  it.each([
    [install, again],
    [['uninstall', '--system'], 'sudo notes service uninstall --system'],
  ])('a damaged record, for %j', async (words, command) => {
    const { box, sentence } = await refusal(({ record }) => writeFileSync(record, 'no'), words);
    expect(sentence).toBe(
      `${box.record} cannot be read, so notes will not change the files it lists. Remove it and the files it lists, then run ${command} again.`,
    );
  });

  it.each([['start'], ['stop'], ['restart'], ['status', '--check']])(
    'a service that is not installed, for %s',
    async (...words) => {
      const { sentence } = await refusal(({ unit }) => rmSync(unit), [...words, '--system'], {
        answers: {
          [sandbox().show]: { stdout: 'ActiveState=inactive\n' },
        },
      });
      expect(sentence).toBe(
        'com.acme.notes is not installed as a system service. Run sudo notes service install --system --account <account> first.',
      );
    },
  );

  it('a stopped and a restarting service', async () => {
    const { show } = sandbox();
    const stopped = await refusal(undefined, ['status', '--check', '--system'], {
      answers: { [show]: { stdout: 'ActiveState=inactive\n' } },
    });
    expect(stopped.sentence).toBe(
      'com.acme.notes is inactive. Run sudo notes service start --system to start it.',
    );
    const restarting = await refusal(undefined, ['start', '--system'], {
      answers: {
        [show]: {
          stdout:
            'ActiveState=activating\nSubState=auto-restart\nExecMainCode=1\nExecMainStatus=1\n',
        },
      },
    });
    expect(restarting.sentence).toBe(
      'com.acme.notes started, then exited with 1, and systemd keeps restarting it. Run systemctl status com.acme.notes.service to see why, or sudo notes service stop --system to stop it.',
    );
  });

  it("the managers' own reports name no user manager", async () => {
    const { sentence } = await refusal(undefined, ['stop', '--system'], {
      answers: { 'systemctl stop com.acme.notes.service': { code: 1 } },
    });
    expect(sentence).toBe(
      'systemctl stop com.acme.notes.service exited with 1. Run systemctl status com.acme.notes.service to see why.',
    );
  });
});

describe('system service options supplied only by direct calls', () => {
  it.each(platforms)(
    'gives the native status command on %s and no CLI step for a different service',
    async (platform) => {
      const box = sandbox(platform);
      const scenario = { hostSystem: true };
      const path: readonly string[] = ['service', 'install'];
      const outcome = await systemApplication(box, scenario).invoke(
        path,
        { options: { account: 'svc', system: true } },
        { process: mockProcess(systemFields(box, ['install'])), view: 'json' },
      );
      expect(outcome.status).toBe('completed');
      expect(JSON.parse(outcome.status === 'completed' ? outcome.output : 'null')).toHaveProperty(
        'statusCommand',
        platform === 'linux'
          ? `systemctl status ${label}.service`
          : `launchctl print system/${label}`,
      );
      await expect(runSystem(box, ['start'], { ...scenario, uid })).resolves.toEqual(
        failure(
          `${label} is installed as a system service. Use the system service manager to control it.`,
        ),
      );
    },
  );
});

describe('without --system', () => {
  const userShow = `systemctl --user show ${label}.service --property=ActiveState,SubState,MainPID,NRestarts,Result,ExecMainCode,ExecMainStatus`;
  const absent = { answers: { [userShow]: { stdout: 'ActiveState=inactive\n' } }, uid };
  const note =
    'com.acme.notes is installed as a system service. Run notes service status --system to check on it.';

  it.each(['start', 'stop', 'restart', 'uninstall'])(
    '%s names the system service that is installed, and runs nothing',
    async (child) => {
      const box = sandbox();
      await installed(box);
      await expect(runSystem(box, [child], absent)).resolves.toEqual(
        failure(
          `com.acme.notes is installed as a system service. Run sudo notes service ${child} --system.`,
        ),
      );
      expect(callsOf(box)).toEqual([]);
    },
  );

  it('status notes the system service, and --check fails with the note', async () => {
    const box = sandbox();
    await installed(box);
    const report = `com.acme.notes: not installed\n  unit  ${box.userUnit}\n  note  ${note}\n`;
    await expect(runSystem(box, ['status'], absent)).resolves.toEqual({
      status: 0,
      stderr: '',
      stdout: report,
    });
    await expect(runSystem(box, ['status', '--check'], absent)).resolves.toEqual({
      status: 1,
      stderr: `${note}\n`,
      stdout: report,
    });
    // A process an earlier user service left, and a user manager that cannot answer.
    for (const answer of [running.linux, { code: 1 }]) {
      const answers = { [userShow]: answer };
      const checked = await runSystem(box, ['status', '--check'], { answers, uid });
      expect(checked).toMatchObject({ status: 1, stderr: `${note}\n` });
    }
  });

  it('a user service of its own, or no system service, keeps every sentence', async () => {
    const box = sandbox();
    await expect(runSystem(box, ['stop'], absent)).resolves.toEqual(
      failure('com.acme.notes is not installed. Run notes service install first.'),
    );
    const own = await runSystem(box, ['install'], { answers: { [userShow]: running.linux }, uid });
    expect(own.status).toBe(0);
    await installed(box);
    const removed = await runSystem(box, ['uninstall'], absent);
    expect(lines(removed.stderr)).toEqual([`Removed ${box.userUnit}.`]);
    expect(existsSync(box.unit)).toBe(true);
  });

  it.skipIf(uid === 0)('root installs no user service in another home', async () => {
    const box = sandbox();
    await expect(runSystem(box, ['install'])).resolves.toEqual(
      failure(
        `notes cannot install a user service as root in ${box.home}. Run the command again without sudo, or run sudo notes service install --system --account <account> for a system service.`,
      ),
    );
    expect(callsOf(box)).toEqual([]);
    expect(existsSync(box.userUnit)).toBe(false);
  });
});

describe('the system itself', () => {
  it('has the places the reference names, all owned by root', () => {
    expect(systemPlaces).toEqual({
      launchd: {
        logs: '/Library/Logs',
        owner: 0,
        records: '/Library/Application Support/loomcli',
        start: '/',
        units: '/Library/LaunchDaemons',
      },
      systemd: {
        logs: '/var/log',
        owner: 0,
        records: '/var/lib/loomcli',
        start: '/',
        units: '/etc/systemd/system',
      },
    });
  });

  it('names an account by the first name the database holds', async () => {
    const box = sandbox('darwin');
    const [[call, answer] = ['', {}]] = Object.entries(
      accountAnswer('darwin', 'svc', box.accountHome),
    );
    expect(answer).toBeDefined();
    const stdout = `NFSHomeDirectory: ${box.accountHome}\nPrimaryGroupID: ${gid}\nRecordName: notes-svc svc\nUniqueID: ${uid}\n`;
    const result = await installed(box, { answers: { [call]: { stdout } } });
    expect(result.stdout).toContain('  account  notes-svc\n');
    expect(callsOf(box)[1]).toBe(asks(box, '-x', box.accountHome, 'notes-svc'));
  });
});
