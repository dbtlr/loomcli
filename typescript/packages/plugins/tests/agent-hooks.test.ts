/*
 * Acceptance plan for the agent hooks plugin (docs/plugins/agent-hooks.md).
 *
 * Every case runs `notes hooks <child>` in process on a mock process whose home is a temporary
 * folder, so the agents' files and the installation record are real files. The sentences are the
 * contract's, spelled here in full. `json-entries.test.ts` holds a killed process and a file saved
 * during a write.
 *
 * - The entry. One matcher group per event and matcher in first-seen order, one handler per hook,
 *   a repeated hook once, absent members left out, and each command word quoted for a shell.
 * - Install. Each state's change and row, the lines after, a skipped and a missing agent, the
 *   agents' variables, a build note, an entry this version does not write, and a moved directory.
 * - Uninstall. Removed, kept, and gone, the operator's hooks untouched, and nothing recorded.
 * - Status. Each state with its notes, an entry this version does not write, and nothing written.
 * - Checks. Each refusal in its order, with no file changed at either agent.
 * - Output. The JSON rows in the documented member order, and the change events.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';

import { Application } from '@loomcli/core';
import type { UndecodedText } from '@loomcli/core';
import { agentHooks } from '@loomcli/plugins/agent-hooks';
import type { AgentHook, AgentHookChange } from '@loomcli/plugins/agent-hooks';
import { format } from '@loomcli/plugins/format';
import { verbose } from '@loomcli/plugins/verbose';
import { mockProcess } from '@loomcli/testing';
import { afterEach, describe, expect, it } from 'vite-plus/test';

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { force: true, recursive: true });
  }
});

const program = '/home/me/.local/bin/notes';
const guide: AgentHook = { event: 'SessionStart', matcher: 'startup', run: ['guide', '--hook'] };
const stop: AgentHook = { event: 'Stop', run: ['save'] };

const reviewLine =
  'Codex runs a new or changed hook only after you review it. Start codex and open /hooks to review it.';
const removedLine =
  "Codex keeps an approval by a hook's place in its file, so a hook listed after the one removed may need your review again. Start codex and open /hooks to check.";
const sessionLine = 'Start a new agent session to use it.';
const reviewNote =
  'Codex runs a new or changed hook only after you review it. If this one has not run, start codex and open /hooks to review it.';

interface Options {
  readonly hooks?: readonly AgentHook[];
  readonly env?: Readonly<Record<string, string>>;
  readonly home?: string;
  readonly platform?: string;
  readonly program?: readonly string[];
  readonly build?: 'development' | 'distributed' | 'source';
  readonly undecoded?: UndecodedText;
}

/** A home with the named agents' directories, and the paths the plugin reads under it. */
function machine(agents: readonly ('claude' | 'codex')[] = ['claude', 'codex']) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'loom-agent-hooks-')));
  roots.push(home);
  for (const agent of agents) {
    mkdirSync(join(home, `.${agent}`));
  }
  const record = join(home, '.local', 'state', 'notes', 'installation');
  return {
    claude: join(home, '.claude', 'settings.json'),
    codex: join(home, '.codex', 'hooks.json'),
    home,
    record: (agent: string) => join(record, `agent-hooks.${agent}.json`),
  };
}

type Machine = ReturnType<typeof machine>;

const lines = (text: string): string[] =>
  stripVTControlCharacters(text)
    .split('\n')
    .filter((line) => line !== '');

/** A stderr line without the glyph of the lane that wrote it. */
const unmarked = (line: string): string => line.replace(/^[^\w/]+ /u, '');

/** Runs `notes hooks <argv>` and answers its exit code, its stdout, and its stderr lines. */
async function run(on: Machine, argv: readonly string[], options: Options = {}) {
  const mock = mockProcess({
    argv: ['hooks', ...argv],
    env: options.env ?? {},
    home: options.home ?? on.home,
    platform: options.platform ?? 'linux',
    program: options.program ?? [program],
    release: { build: options.build ?? 'distributed' },
    undecoded: options.undecoded,
  });
  const code = await new Application('notes', {
    plugins: [agentHooks({ hooks: options.hooks ?? [guide] }), format(), verbose()],
  }).run({ process: mock });
  return {
    code,
    said: lines(mock.stderr.text).map(unmarked),
    stdout: stripVTControlCharacters(mock.stdout.text),
  };
}

/** The rows of a run under `--format json`. */
async function rows(on: Machine, argv: readonly string[], options: Options = {}) {
  const { stdout } = await run(on, [...argv, '--format', 'json'], options);
  const parsed: unknown = JSON.parse(stdout);
  if (!Array.isArray(parsed)) {
    throw new TypeError('The Command reports rows.');
  }
  return parsed;
}

type Outcome = ReturnType<typeof run>;

/** One part of a run's outcome, for a case that reads no other. */
async function saidOf(outcome: Outcome) {
  const { said } = await outcome;
  return said;
}

async function lastSaid(outcome: Outcome) {
  const said = await saidOf(outcome);
  return said.at(-1);
}

async function stdoutOf(outcome: Outcome) {
  const { stdout } = await outcome;
  return stdout;
}

async function codeOf(outcome: Outcome) {
  const { code } = await outcome;
  return code;
}

/** Each row of a run reduced to what the case compares. */
async function mapped<Value>(
  reported: ReturnType<typeof rows>,
  map: (row: AgentHookChange) => Value,
) {
  const all = await reported;
  return all.map((row) => map(row));
}

const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'));

function write(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    typeof value === 'string' ? value : `${JSON.stringify(value, undefined, 2)}\n`,
  );
}

const handler = (command: string) => ({ command, type: 'command' });
const guideCommand = `${program} guide --hook`;
const guideEntry = { hooks: [handler(guideCommand)], matcher: 'startup' };
const mine = { hooks: [handler('echo mine')], matcher: 'startup' };

/** Every file under a home with its text, to show that a run changed none. */
function snapshot(on: Machine): Record<string, string> {
  return Object.fromEntries(
    readdirSync(on.home, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .map((path) => [path, readFileSync(path, 'utf8')]),
  );
}

/** The change events a verbose run prints. */
const eventsOf = async (outcome: Outcome) => {
  const said = await saidOf(outcome);
  return said.filter((line) => /File (?:written|removed)\./u.test(line));
};

/** An entry as it is written into the array of a one-line file. */
const item = (entry: unknown) => JSON.stringify(entry, undefined, 2).replaceAll('\n', '\n      ');

describe('the entry', () => {
  it('holds one group per event and matcher, one handler per hook, and only declared members', async () => {
    const on = machine(['claude']);
    await run(on, ['install'], {
      hooks: [
        guide,
        stop,
        {
          event: 'SessionStart',
          matcher: 'startup',
          run: ['sync'],
          statusMessage: 'Syncing',
          timeoutSeconds: 5,
        },
        guide,
        { event: 'SessionStart', run: ['any'] },
      ],
    });
    expect(readFileSync(on.claude, 'utf8')).toBe(
      `${JSON.stringify(
        JSON.parse(`{"hooks":{
          "SessionStart":[
            {"matcher":"startup","hooks":[
              {"type":"command","command":"${program} guide --hook"},
              {"type":"command","command":"${program} sync","timeout":5,"statusMessage":"Syncing"}]},
            {"hooks":[{"type":"command","command":"${program} any"}]}],
          "Stop":[{"hooks":[{"type":"command","command":"${program} save"}]}]}}`),
        undefined,
        2,
      )}\n`,
    );
    expect(statSync(on.claude).mode % 0o1000).toBe(0o600);
  });

  it('quotes each word a shell would read otherwise', async () => {
    const on = machine(['claude']);
    await run(on, ['install'], {
      hooks: [{ event: 'Stop', run: ['say', "it's", '', '$HOME'] }],
      program: ['/home/me/my tools/notes'],
    });
    expect(read(on.claude).hooks.Stop[0].hooks[0].command).toBe(
      String.raw`'/home/me/my tools/notes' say 'it'\''s' '' '$HOME'`,
    );
  });
});

describe('install', () => {
  it('adds the entry to each agent found, records it, and says what to do next', async () => {
    const on = machine();
    await expect(run(on, ['install'])).resolves.toEqual({
      code: 0,
      said: [reviewLine, sessionLine],
      stdout: `Added the SessionStart (startup) hook to ${on.claude} for claude.\nAdded the SessionStart (startup) hook to ${on.codex} for codex.\n`,
    });
    expect(read(on.codex)).toEqual({ hooks: { SessionStart: [guideEntry] } });
    expect(read(on.record('codex'))).toEqual({
      directories: [],
      entries: [{ path: on.codex, pointer: ['hooks', 'SessionStart'], value: guideEntry }],
      files: [],
      format: 1,
      state: 'committed',
    });
  });

  it('leaves every other byte and the operator’s hooks, and a second install changes nothing', async () => {
    const on = machine(['claude']);
    const before = `{\n\t"model": "opus",\n\t"hooks": {\n\t\t"SessionStart": [\n\t\t\t{"matcher": "startup",  "hooks": []}\n\t\t]\n\t}\n}`;
    write(on.claude, before);
    await run(on, ['install']);
    const after = readFileSync(on.claude, 'utf8');
    expect(after.startsWith(before.slice(0, before.indexOf('\n\t\t]')))).toBe(true);
    await expect(run(on, ['install'])).resolves.toMatchObject({
      code: 0,
      said: [`Skipped codex, because ${join(on.home, '.codex')} does not exist.`],
      stdout: `The SessionStart (startup) hook in ${on.claude} is unchanged.\n`,
    });
    expect(readFileSync(on.claude, 'utf8')).toBe(after);
    await run(on, ['uninstall']);
    expect(readFileSync(on.claude, 'utf8')).toBe(before);
  });

  it('indents every entry of a one-line file by two spaces', async () => {
    const on = machine(['claude']);
    write(on.claude, '{"hooks":{"SessionStart":[1],"Stop":[2]}}');
    await run(on, ['install'], { hooks: [guide, stop] });
    expect(readFileSync(on.claude, 'utf8')).toBe(
      `{"hooks":{"SessionStart":[1,\n      ${item({ matcher: 'startup', hooks: [{ type: 'command', command: guideCommand }] })}],"Stop":[2,\n      ${item({ hooks: [{ type: 'command', command: `${program} save` }] })}]}}`,
    );
  });

  it('replaces a stale entry where it stands', async () => {
    const on = machine(['codex']);
    await run(on, ['install']);
    write(on.codex, { hooks: { SessionStart: [mine, guideEntry, mine] } });
    const outcome = await run(on, ['install'], { program: ['/opt/notes'] });
    expect(outcome.stdout).toBe(
      `Updated the SessionStart (startup) hook in ${on.codex} for codex.\n`,
    );
    expect(outcome.said.slice(1)).toEqual([reviewLine, sessionLine]);
    expect(read(on.codex).hooks.SessionStart).toEqual([
      mine,
      { hooks: [handler('/opt/notes guide --hook')], matcher: 'startup' },
      mine,
    ]);
  });

  it('removes the outdated entry where the operator already added the new one, which stays theirs', async () => {
    const on = machine(['codex']);
    const old = { hooks: [handler(`${program} old`)] };
    const theirs = { hooks: [handler(`${program} new`)] };
    const next: Options = { hooks: [{ event: 'Stop', run: ['new'] }] };
    await run(on, ['install'], { hooks: [{ event: 'Stop', run: ['old'] }] });
    write(on.codex, { hooks: { Stop: [theirs, old] } });
    await expect(run(on, ['status', '--agent', 'codex'], next)).resolves.toMatchObject({
      said: [
        `notes hooks install added a Stop hook to ${on.codex} that this version does not write. Run notes hooks install --agent codex to remove it.`,
      ],
      stdout: expect.stringContaining(
        'notes hooks install did not add it, so notes hooks uninstall will leave it in place.',
      ),
    });
    await expect(run(on, ['install', '--agent', 'codex'], next)).resolves.toEqual({
      code: 0,
      said: [removedLine],
      stdout: `${on.codex} already holds the Stop hook, which notes hooks install did not add, so it is left as it is.\nRemoved the Stop hook from ${on.codex}.\n`,
    });
    expect(read(on.codex)).toEqual({ hooks: { Stop: [theirs] } });
    await run(on, ['uninstall'], next);
    expect(read(on.codex)).toEqual({ hooks: { Stop: [theirs] } });
  });

  it('leaves an entry the operator added and records nothing', async () => {
    const on = machine(['claude']);
    write(on.claude, { hooks: { SessionStart: [guideEntry] } });
    await expect(stdoutOf(run(on, ['install']))).resolves.toBe(
      `${on.claude} already holds the SessionStart (startup) hook, which notes hooks install did not add, so it is left as it is.\n`,
    );
    expect(existsSync(on.record('claude'))).toBe(false);
  });

  it.each([
    ['a time limit', { ...guideEntry, hooks: [{ ...handler(guideCommand), timeout: 9 }] }],
    ['words before the command', { ...guideEntry, hooks: [handler(`env A=1 ${guideCommand}`)] }],
    ['a word after the program', { ...guideEntry, hooks: [handler(`${program} other`)] }],
    [
      'another spelling of the path',
      { ...guideEntry, hooks: [handler('"$HOME/.local/bin/notes" x')] },
    ],
    ['the program’s name alone', { ...guideEntry, hooks: [handler('notes x')] }],
    ['a second handler', { ...guideEntry, hooks: [handler(guideCommand), handler('echo')] }],
  ])('keeps an entry the operator changed by %s, and keeps it recorded', async (_case, changed) => {
    const on = machine(['claude']);
    await run(on, ['install']);
    write(on.claude, { hooks: { SessionStart: [changed] } });
    const before = readFileSync(on.claude, 'utf8');
    await expect(stdoutOf(run(on, ['install']))).resolves.toBe(
      `The SessionStart (startup) hook in ${on.claude} changed since notes hooks install added it, so it is left as it is. Remove it from the file, then run notes hooks install again to add this version's.\n`,
    );
    expect(readFileSync(on.claude, 'utf8')).toBe(before);
    expect(read(on.record('claude')).entries).toHaveLength(1);
  });

  it.each([
    ['deleted', []],
    ['given another matcher', [{ ...guideEntry, matcher: 'resume' }]],
    ['pointed at another program', [{ ...guideEntry, hooks: [handler('/bin/notes2 guide')] }]],
  ])('adds the entry again once the operator’s copy is %s', async (_case, items) => {
    const on = machine(['claude']);
    await run(on, ['install']);
    write(on.claude, { hooks: { SessionStart: items } });
    await expect(mapped(rows(on, ['install']), ({ change }) => change)).resolves.toEqual(['added']);
    expect(read(on.claude).hooks.SessionStart).toEqual([...items, guideEntry]);
  });

  it('drops each recorded entry this version does not write, removed, kept, or gone', async () => {
    const on = machine(['codex']);
    const end: AgentHook = { event: 'SessionEnd', run: ['end'] };
    const compact: AgentHook = { event: 'PreCompact', run: ['compact'] };
    await run(on, ['install'], { hooks: [guide, stop, end, compact] });
    const file = read(on.codex);
    file.hooks.SessionEnd[0].hooks[0].timeout = 3;
    file.hooks.PreCompact = [];
    write(on.codex, file);
    const outcome = await run(on, ['install']);
    expect(outcome.stdout).toBe(
      [
        `The SessionStart (startup) hook in ${on.codex} is unchanged.`,
        `Removed the Stop hook from ${on.codex}.`,
        `The SessionEnd hook in ${on.codex} changed since notes hooks install added it, so it was left in place. Remove it from the file yourself.`,
        `${on.codex} no longer holds the PreCompact hook.\n`,
      ].join('\n'),
    );
    expect(outcome.said.slice(1)).toEqual([removedLine]);
    expect(read(on.record('codex')).entries).toHaveLength(1);
    expect(read(on.codex).hooks).toMatchObject({
      PreCompact: [],
      SessionStart: [guideEntry],
      Stop: [],
    });
  });

  it('moves the entry when the agent’s directory variable changed', async () => {
    const on = machine(['claude']);
    await run(on, ['install']);
    const other = join(on.home, 'other');
    mkdirSync(other);
    const moved = join(other, 'settings.json');
    await expect(
      stdoutOf(run(on, ['install', '--agent', 'claude'], { env: { CLAUDE_CONFIG_DIR: other } })),
    ).resolves.toBe(
      `Added the SessionStart (startup) hook to ${moved} for claude.\nRemoved the SessionStart (startup) hook from ${on.claude}.\n`,
    );
    expect(read(on.claude)).toEqual({ hooks: { SessionStart: [] } });
    expect(read(on.record('claude')).entries).toMatchObject([{ path: moved }]);
  });

  it('reads one file for two spellings of a linked directory', async () => {
    const on = machine(['claude']);
    await run(on, ['install']);
    const link = join(on.home, 'link');
    symlinkSync(join(on.home, '.claude'), link);
    const env = { CLAUDE_CONFIG_DIR: link };
    await expect(mapped(rows(on, ['install'], { env }), ({ change }) => change)).resolves.toEqual([
      'unchanged',
    ]);
    await expect(
      mapped(rows(on, ['install'], { env, hooks: [stop] }), ({ change, event }) => [event, change]),
    ).resolves.toEqual([
      ['Stop', 'added'],
      ['SessionStart', 'removed'],
    ]);
    expect(read(on.claude).hooks).toMatchObject({ SessionStart: [] });
  });

  it('writes through a linked file and keeps the link and its mode', async () => {
    const on = machine(['claude']);
    const real = join(on.home, 'dotfiles.json');
    writeFileSync(real, '{}', { mode: 0o640 });
    symlinkSync(real, on.claude);
    await run(on, ['install']);
    expect(realpathSync(on.claude)).toBe(real);
    expect(read(real)).toEqual({ hooks: { SessionStart: [guideEntry] } });
    expect(statSync(real).mode % 0o1000).toBe(0o640);
  });

  it.each([
    ['development', 'development'],
    ['source', 'source'],
  ] as const)('says what a %s build’s hooks run', async (build, word) => {
    const on = machine(['claude']);
    await expect(lastSaid(run(on, ['install'], { build }))).resolves.toBe(
      `notes is a ${word} build, so the hooks run it from this checkout. Run hooks install from an installed notes to add that one instead.`,
    );
  });

  it('fails for a named agent that is not there, and when none is found', async () => {
    const on = machine([]);
    await expect(run(on, ['install', '--agent', 'codex'])).resolves.toMatchObject({
      code: 1,
      said: [
        `notes hooks install cannot add its hooks for codex, because ${join(on.home, '.codex')} does not exist. Install codex and start it once, or leave out --agent.`,
      ],
    });
    await expect(run(on, ['install'])).resolves.toMatchObject({
      code: 1,
      said: [
        `notes hooks install found no agent to add its hooks to, because neither ${join(on.home, '.claude')} nor ${join(on.home, '.codex')} exists. Install claude or codex and start it once, then run notes hooks install again.`,
      ],
    });
    expect(snapshot(on)).toEqual({});
  });
});

describe('uninstall', () => {
  it('removes the entry from each agent, leaves the operator’s, and deletes the record', async () => {
    const on = machine();
    write(on.codex, { hooks: { SessionStart: [mine] } });
    await run(on, ['install']);
    await expect(run(on, ['uninstall'])).resolves.toEqual({
      code: 0,
      said: [removedLine],
      stdout: `Removed the SessionStart (startup) hook from ${on.claude}.\nRemoved the SessionStart (startup) hook from ${on.codex}.\n`,
    });
    expect(read(on.codex)).toEqual({ hooks: { SessionStart: [mine] } });
    expect(read(on.claude)).toEqual({ hooks: { SessionStart: [] } });
    expect(existsSync(on.record('claude')) || existsSync(on.record('codex'))).toBe(false);
  });

  it('leaves a changed copy in place and forgets it, and reports a file that is gone', async () => {
    const on = machine();
    await run(on, ['install']);
    write(on.claude, { hooks: { SessionStart: [{ ...guideEntry, hooks: [handler('notes x')] }] } });
    rmSync(on.codex);
    await expect(stdoutOf(run(on, ['uninstall']))).resolves.toBe(
      `The SessionStart (startup) hook in ${on.claude} changed since notes hooks install added it, so it was left in place. Remove it from the file yourself.\n${on.codex} no longer holds the SessionStart (startup) hook.\n`,
    );
    expect(read(on.claude).hooks.SessionStart).toHaveLength(1);
    expect(existsSync(on.record('claude'))).toBe(false);
    expect(existsSync(on.codex)).toBe(false);
  });

  it('leaves an entry the operator brought up to date by hand, and says it is still there', async () => {
    const on = machine(['claude']);
    await run(on, ['install']);
    const newer: AgentHook = { event: 'SessionStart', matcher: 'startup', run: ['guide', '-s'] };
    const entry = { ...guideEntry, hooks: [handler(`${program} guide -s`)] };
    write(on.claude, { hooks: { SessionStart: [entry] } });
    await expect(stdoutOf(run(on, ['uninstall'], { hooks: [newer] }))).resolves.toBe(
      `The SessionStart (startup) hook in ${on.claude} changed since notes hooks install added it, so it was left in place. Remove it from the file yourself.\n`,
    );
    expect(read(on.claude).hooks.SessionStart).toEqual([entry]);
  });

  it('reads a linked file whose target is gone as gone', async () => {
    const on = machine(['claude']);
    const real = join(on.home, 'dotfiles.json');
    write(real, {});
    symlinkSync(real, on.claude);
    await run(on, ['install']);
    rmSync(real);
    await expect(run(on, ['uninstall'])).resolves.toEqual({
      code: 0,
      said: [],
      stdout: `${on.claude} no longer holds the SessionStart (startup) hook.\n`,
    });
    expect(existsSync(on.record('claude'))).toBe(false);
  });

  it('acts on the named agent alone, and says when nothing was added', async () => {
    const on = machine();
    await run(on, ['install', '--agent', 'claude']);
    await expect(run(on, ['uninstall', '--agent', 'codex'])).resolves.toEqual({
      code: 0,
      said: ['notes hooks install added no hook to codex, so there is nothing to remove.'],
      stdout: '',
    });
    await run(on, ['uninstall', '--agent', 'claude']);
    await expect(saidOf(run(on, ['uninstall']))).resolves.toEqual([
      'notes hooks install added no hook to any agent, so there is nothing to remove.',
    ]);
  });

  it('removes from the recorded file whatever the agent’s variable and file are now', async () => {
    const on = machine(['claude']);
    await run(on, ['install']);
    const other = join(on.home, 'other');
    write(join(other, 'settings.json'), 'not JSON');
    await expect(
      run(on, ['uninstall'], { env: { CLAUDE_CONFIG_DIR: other } }),
    ).resolves.toMatchObject({
      code: 0,
      stdout: `Removed the SessionStart (startup) hook from ${on.claude}.\n`,
    });
  });
});

describe('status', () => {
  it('reports each state with its notes and writes nothing', async () => {
    const on = machine();
    await run(on, ['install', '--agent', 'codex']);
    const before = snapshot(on);
    const status = await run(on, ['status']);
    expect(status).toEqual({
      code: 0,
      said: [],
      stdout: [
        'SessionStart (startup) for claude: missing',
        `  file     ${on.claude}`,
        `  command  ${guideCommand}`,
        '  note     Run notes hooks install --agent claude to add it.',
        '',
        'SessionStart (startup) for codex: current',
        `  file     ${on.codex}`,
        `  command  ${guideCommand}`,
        `  note     ${reviewNote}`,
        '',
      ].join('\n'),
    });
    expect(snapshot(on)).toEqual(before);
  });

  it('names a stale, a changed, and an unrecorded entry', async () => {
    const on = machine(['codex']);
    const state = async (options: Options = {}) => {
      const [row] = await rows(on, ['status', '--agent', 'codex'], options);
      return [row.state, row.notes];
    };
    await run(on, ['install']);
    await expect(state({ program: ['/opt/notes'] })).resolves.toEqual([
      'stale',
      ['Run notes hooks install --agent codex to bring it up to date.', reviewNote],
    ]);
    write(on.codex, { hooks: { SessionStart: [{ ...guideEntry, hooks: [handler('notes x')] }] } });
    await expect(state()).resolves.toEqual([
      'modified',
      [
        "It changed since notes hooks install added it, so notes hooks install will leave it as it is. Remove it from the file, then run notes hooks install --agent codex to add this version's.",
        reviewNote,
      ],
    ]);
    rmSync(on.record('codex'));
    write(on.codex, { hooks: { SessionStart: [guideEntry] } });
    await expect(state()).resolves.toEqual([
      'current',
      [
        'notes hooks install did not add it, so notes hooks uninstall will leave it in place.',
        reviewNote,
      ],
    ]);
  });

  it('says which recorded entries this version does not write its file still holds', async () => {
    const on = machine(['claude']);
    const end: AgentHook = { event: 'SessionEnd', run: ['end'] };
    await run(on, ['install'], { hooks: [end, stop] });
    const file = read(on.claude);
    file.hooks.Stop[0].hooks[0].timeout = 3;
    write(on.claude, file);
    await expect(saidOf(run(on, ['status', '--agent', 'claude'], { hooks: [] }))).resolves.toEqual([
      `notes hooks install added a SessionEnd hook to ${on.claude} that this version does not write. Run notes hooks install --agent claude to remove it.`,
      `notes hooks install added a Stop hook to ${on.claude} that this version does not write, and it changed since, so notes hooks install will leave it in place. Remove it from the file yourself.`,
    ]);
  });

  it('skips an agent that is neither found nor recorded, and reports a recorded one that is gone', async () => {
    const on = machine(['claude']);
    await run(on, ['install']);
    rmSync(dirname(on.claude), { recursive: true });
    const status = await run(on, ['status']);
    expect(status.said).toEqual([
      `Skipped codex, because ${join(on.home, '.codex')} does not exist.`,
    ]);
    expect(status.stdout).toContain('SessionStart (startup) for claude: missing');
  });
});

describe('the checks', () => {
  it('refuse Windows, an unknown home, and an unknown record directory, in that order', async () => {
    const on = machine();
    const relative = { env: { XDG_STATE_HOME: 'state' }, home: 'relative' };
    await expect(run(on, ['install'], { ...relative, platform: 'win32' })).resolves.toMatchObject({
      code: 1,
      said: [
        "notes hooks install works with claude and codex on Linux and macOS. Add the hook to your agent's settings yourself.",
      ],
    });
    await expect(saidOf(run(on, ['status'], relative))).resolves.toEqual([
      'notes cannot find your home folder because HOME is not an absolute path. Set HOME to an absolute path, then run the command again.',
    ]);
    await expect(codeOf(run(on, ['status'], { ...relative, home: on.home }))).resolves.toBe(0);
    const env = { CODEX_HOME: join(on.home, '.codex') };
    await expect(
      saidOf(run(on, ['install', '--agent', 'codex'], { env, home: 'relative' })),
    ).resolves.toEqual([
      'notes cannot find its installation record because HOME is not an absolute path. Set HOME to an absolute path, then run the command again.',
    ]);
  });

  it('refuse a damaged record, naming the child’s own step', async () => {
    const on = machine();
    write(on.record('codex'), 'damaged');
    const before = snapshot(on);
    for (const child of ['install', 'uninstall']) {
      await expect(run(on, [child])).resolves.toMatchObject({
        code: 1,
        said: [
          `${on.record('codex')} cannot be read, so notes will not change the entries it lists. Remove it, then run notes hooks ${child} again.`,
        ],
      });
    }
    await expect(saidOf(run(on, ['status']))).resolves.toEqual([
      `${on.record('codex')} cannot be read, so notes cannot tell which entries it added. Remove it, then run notes hooks install again.`,
    ]);
    expect(snapshot(on)).toEqual(before);
  });

  it.each([
    [
      'is not UTF-8',
      Buffer.from([0x7b, 0xff]),
      'is not UTF-8, so notes cannot change its agent hooks. Save it as UTF-8, then run notes hooks install again.',
    ],
    [
      'holds a comment',
      '{\n  // mine\n}',
      'is not valid JSON at line 2, column 3, so notes cannot change its agent hooks. Correct its syntax, then run notes hooks install again.',
    ],
    [
      'is empty',
      '',
      'is not valid JSON at line 1, column 1, so notes cannot change its agent hooks. Correct its syntax, then run notes hooks install again.',
    ],
    [
      'holds an array',
      '[]',
      'does not hold a JSON object, so notes cannot change its agent hooks. Write its settings as one JSON object, then run notes hooks install again.',
    ],
  ])(
    'refuse an agent’s file that %s, with neither agent changed',
    async (_case, content, sentence) => {
      const on = machine();
      writeFileSync(on.codex, content);
      const before = snapshot(on);
      await expect(run(on, ['install'])).resolves.toMatchObject({
        code: 1,
        said: [`${on.codex} ${sentence}`],
        stdout: '',
      });
      expect(snapshot(on)).toEqual(before);
    },
  );

  it.each([
    [{ hooks: [] }, 'The hooks member of', 'is not a JSON object'],
    [{ hooks: { SessionStart: {} } }, 'The hooks.SessionStart member of', 'is not an array'],
  ])('refuse a hooks member %j, for status in its own words', async (content, before, fault) => {
    const on = machine();
    write(on.codex, content);
    await expect(saidOf(run(on, ['status']))).resolves.toEqual([
      `${before} ${on.codex} ${fault}, so notes cannot report on its agent hooks. Correct it, then run notes hooks status again.`,
    ]);
  });

  it('refuse a directory at the file’s path, and judge no event or item the child does not read', async () => {
    const on = machine();
    write(on.claude, { hooks: { SessionStart: ['odd', 1, { hooks: 2 }], Stop: 'odd' } });
    await expect(codeOf(run(on, ['install', '--agent', 'claude']))).resolves.toBe(0);
    mkdirSync(on.codex);
    await expect(saidOf(run(on, ['install']))).resolves.toEqual([
      `${on.codex} is not a file, so notes cannot change its agent hooks. Remove it, then run notes hooks install again.`,
    ]);
  });

  it('leave a bad --agent to the usage error', async () => {
    await expect(codeOf(run(machine(), ['install', '--agent', 'vim']))).resolves.toBe(2);
  });
});

describe('the output', () => {
  it('keeps the documented member order and leaves out an absent matcher', async () => {
    const on = machine(['codex']);
    const [change] = await rows(on, ['install'], { hooks: [stop] });
    expect(Object.keys(change)).toEqual(['agent', 'event', 'commands', 'file', 'change']);
    const [status] = await rows(on, ['status', '--agent', 'codex']);
    expect(Object.keys(status)).toEqual([
      'agent',
      'event',
      'matcher',
      'commands',
      'state',
      'file',
      'notes',
    ]);
    await expect(rows(on, ['status', '--agent', 'codex'], { hooks: [] })).resolves.toEqual([]);
  });

  it('repeats the recorded commands for an entry it kept or removed', async () => {
    const on = machine(['claude']);
    await run(on, ['install']);
    await expect(rows(on, ['uninstall'], { program: ['/opt/notes'] })).resolves.toEqual([
      {
        agent: 'claude',
        change: 'removed',
        commands: [guideCommand],
        event: 'SessionStart',
        file: on.claude,
        matcher: 'startup',
      },
    ]);
  });

  it('records each file it writes and removes once', async () => {
    const on = machine(['claude']);
    const installed = await eventsOf(run(on, ['install', '-v'], { hooks: [guide, stop] }));
    expect(
      installed.map((line) => [
        line.includes('settings.json'),
        line.includes('agent-hooks.claude.json'),
      ]),
    ).toEqual([
      [false, true],
      [true, false],
      [false, true],
    ]);
    const removed = await eventsOf(run(on, ['uninstall', '-v']));
    expect(removed.map((line) => line.includes('File removed.'))).toEqual([false, true]);
  });
});

describe('a program path outside UTF-8', () => {
  it('reads an entry that names the text of the path as stale', async () => {
    const on = machine(['claude']);
    const spelled = { program: ['/opt/bin-\u{fffd}/notes'] };
    await run(on, ['install'], spelled);
    const state = async (options: Options): Promise<unknown> => {
      const { stdout } = await run(
        on,
        ['status', '--agent', 'claude', '--format', 'json'],
        options,
      );
      return JSON.parse(stdout);
    };
    await expect(state(spelled)).resolves.toMatchObject([{ state: 'current' }]);
    const undecoded = { program: String.raw`/opt/bin-\xFD/notes`, variables: [] };
    await expect(state({ ...spelled, undecoded })).resolves.toMatchObject([{ state: 'stale' }]);
  });
});
