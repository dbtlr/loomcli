/*
 * Acceptance plan for piped views (docs/decisions/0226-a-result-may-name-a-piped-view-that-renders-when-stdout-is-not-a-terminal.md,
 * docs/core/results.md#the-piped-view).
 *
 * A piped view is proven when fixture applications run in process on a mock process whose stdout
 * is, or is not, a terminal. Every application installs `help()`, `version()`, and `format()`, so
 * the piped name `json` is a view the formatter appends after the declaration. The cases:
 *
 * - The declaration. `views()` takes `piped` on a Command, an Application, and an `AttachedCommand`
 *   a plugin's hook returns. A later `views()` call that names none keeps it, and with none named
 *   it follows a later default.
 * - The order. A bare run renders the default on a terminal and the piped view off one. `--format`
 *   selects over both in either destination, `invoke()` with no `view` renders the piped view and
 *   with one renders it, and a middleware's `view` and `mediaType` read the piped view off a
 *   terminal.
 * - Only stdout. `CI` and `--plain` change neither choice.
 * - A failure. A piped run whose piped view is `json()` writes the text report, and `--format json`
 *   writes the JSON line. A rows result that stops early under the piped `jsonl` view leaves its
 *   lines and the incomplete-result line.
 * - A name no view answers. It renders the default on a terminal and fails off one.
 * - Published. `inspect()` and the manifest print `piped` after `default`.
 * - One line. The help page, the skills command reference, the man page, the completion
 *   description, and the manifest carry the same `--format` sentence, and a Command without a piped
 *   view keeps the old one.
 * - `--fields`. It applies under the piped json view off a terminal, and refuses on a terminal.
 *
 * The MCP plugin's choice is proven in mcp.test.ts.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Application, Command, FatalError, plugin } from '@loomcli/core';
import type { MiddlewareContext, View } from '@loomcli/core';
import { completion } from '@loomcli/plugins/completion';
import { format } from '@loomcli/plugins/format';
import { help } from '@loomcli/plugins/help';
import { manifest } from '@loomcli/plugins/manifest';
import { manpage } from '@loomcli/plugins/manpage';
import { plain } from '@loomcli/plugins/plain';
import { commandReferences } from '@loomcli/plugins/skills';
import { version } from '@loomcli/plugins/version';
import { mockProcess } from '@loomcli/testing';
import { expect, test } from 'vite-plus/test';

import { runOnMock } from './fixtures/in-process.ts';

/** A whole view that prints the value's label, so the text names the view that rendered. */
const records: View<{ label: string; value: number }> = {
  render: (data) => `records:${data.label}\n`,
};

/** The value every `count` run emits. */
const emitted = { label: 'a', value: 1 };

/** What the formatter's `json()` writes for the emitted value. */
const asJson = '{\n  "label": "a",\n  "value": 1\n}\n';

/** The mock's terminal on stdout alone, which the piped choice reads. */
const onTerminal = { terminal: { columns: 80, rows: 24, streams: ['stdout'] as const } };

class CountFailedError extends FatalError {
  static override readonly code = 'count-failed';

  constructor() {
    super('The count failed. Run it again.');
    this.name = 'CountFailedError';
  }
}

function base() {
  return new Command('count').result<{ label: string; value: number }>({ views: { records } });
}

/** The pack every application installs, in the order a first-party Application does. */
const pack = () => [help(), version(), format({ short: 'f' }), plain()];

/** An Application over one `count` whose action emits the value, or fails when `--fail` is set. */
function application(command: Command, more: readonly ReturnType<typeof plugin>[] = []) {
  return new Application('app', { plugins: [...more, ...pack()], version: '1.0.0' }).command(
    command,
  );
}

function piped(name = 'json') {
  return base()
    .views({ records }, { default: 'records', piped: name })
    .option('fail', { type: 'boolean' })
    .action(({ options, out }) => {
      if (options.fail) {
        throw new CountFailedError();
      }
      return out.results(emitted);
    });
}

async function runIt(
  app: Pick<Application, 'run'>,
  argv: readonly string[],
  fields: { terminal?: boolean; env?: Record<string, string> } = {},
) {
  return await runOnMock(app, {
    argv: [...argv],
    env: fields.env ?? {},
    ...(fields.terminal === true ? onTerminal : {}),
  });
}

/** What a run writes to stdout. */
async function printed(app: Pick<Application, 'run'>, argv: readonly string[]) {
  const { stdout } = await runIt(app, argv);
  return stdout;
}

const terminal = { terminal: true };

test('a bare run renders the default on a terminal and the piped view off one', async () => {
  const app = application(piped());
  await expect(runIt(app, ['count'], terminal)).resolves.toEqual({
    status: 0,
    stderr: '',
    stdout: 'records:a\n',
  });
  await expect(runIt(app, ['count'])).resolves.toEqual({ status: 0, stderr: '', stdout: asJson });
});

test('--format selects over the default and the piped view in either destination', async () => {
  const app = application(piped());
  for (const fields of [terminal, {}]) {
    await expect(runIt(app, ['count', '--format', 'records'], fields)).resolves.toEqual({
      status: 0,
      stderr: '',
      stdout: 'records:a\n',
    });
    await expect(runIt(app, ['count', '--format', 'json'], fields)).resolves.toEqual({
      status: 0,
      stderr: '',
      stdout: asJson,
    });
  }
});

test('CI and --plain change neither choice, on a terminal or off it', async () => {
  const app = application(piped());
  for (const env of [{}, { CI: 'true' }]) {
    for (const argv of [['count'], ['count', '--plain']]) {
      const onTty = await runIt(app, argv, { env, ...terminal });
      expect(onTty.stdout, `${argv.join(' ')} ${JSON.stringify(env)}`).toBe('records:a\n');
      const off = await runIt(app, argv, { env });
      expect(off.stdout, `${argv.join(' ')} ${JSON.stringify(env)}`).toBe(asJson);
    }
  }
});

test('invoke() with no view renders the piped view, and a view it names renders', async () => {
  const app = application(piped());
  const bare = await app.invoke(['count'], {}, { process: mockProcess() });
  expect(bare).toMatchObject({ output: asJson });
  const named = await app.invoke(['count'], {}, { process: mockProcess(), view: 'records' });
  expect(named).toMatchObject({ output: 'records:a\n' });
});

test("a middleware's view and mediaType read the piped view off a terminal", async () => {
  const seen: string[] = [];
  const reader = plugin('@fixture/reader', {
    middleware: {
      activate: 'always',
      load: () =>
        Promise.resolve({
          default: async (context: MiddlewareContext) => {
            seen.push(`${context.view}|${context.mediaType}`);
            await context.next();
          },
        }),
    },
  });
  const app = application(piped(), [reader]);
  await runIt(app, ['count']);
  await runIt(app, ['count'], terminal);
  expect(seen).toEqual(['json|application/json', 'records|undefined']);
});

test('a failure keeps the declared default, and --format json writes the JSON line', async () => {
  const app = application(piped());
  await expect(runIt(app, ['count', '--fail'])).resolves.toEqual({
    status: 1,
    stderr: 'The count failed. Run it again.\n',
    stdout: '',
  });
  const selected = await runIt(app, ['count', '--fail', '--format', 'json']);
  expect(selected).toEqual({
    status: 1,
    stderr:
      '{"error":{"code":"count-failed","exitCode":1,"message":"The count failed. Run it again.","hints":[]}}\n',
    stdout: '',
  });
});

/** One row, then a failure. */
function* stopping() {
  yield { index: 1 };
  throw new CountFailedError();
}

test('a rows result that stops early under a piped jsonl view leaves its lines and the incomplete line', async () => {
  const stopped = new Command('count')
    .rows<{ index: number }>({ views: { list: { row: (row) => `${row.index}\n` } } })
    .views({}, { piped: 'jsonl' })
    .action(({ out }) => out.results(stopping()));
  await expect(runIt(application(stopped), ['count'])).resolves.toEqual({
    status: 1,
    stderr:
      'Output is incomplete: Command "count" stopped after 1 rows, 1 written.\nThe count failed. Run it again.\n',
    stdout: '{"index":1}\n',
  });
});

test('a piped name no view answers renders the default on a terminal and fails off one', async () => {
  const app = application(piped('missing'));
  await expect(runIt(app, ['count'], terminal)).resolves.toEqual({
    status: 0,
    stderr: '',
    stdout: 'records:a\n',
  });
  const off = await runIt(app, ['count']);
  expect(off).toMatchObject({ status: 1, stdout: '' });
  // The ordinary render failure is a defect whose Developer Diagnostic names the view.
  expect(off.stderr).toContain('The view "missing" is not declared.');
  await expect(runIt(app, ['count', '--format', 'records'])).resolves.toMatchObject({
    status: 0,
    stdout: 'records:a\n',
  });
});

/** Each child's name with the piped view the graph publishes for it. */
const published = (app: Application) =>
  app.inspect().root.children.map((child) => [child.name, child.result?.piped]);

test('piped is declared on a Command, an Application, and an AttachedCommand, and persists', async () => {
  // A Command's later views() call that names no piped view keeps it.
  const kept = base()
    .views({}, { piped: 'json' })
    .views({ table: records }, { default: 'table' })
    .action(({ out }) => out.results(emitted));
  expect(published(application(kept))).toEqual([['count', 'json']]);

  // With none named, the piped view follows the default.
  const following = base()
    .views({ table: records }, { default: 'table' })
    .action(({ out }) => out.results(emitted));
  expect(published(application(following))).toEqual([['count', 'table']]);

  // An Application that declares a result holds the same call.
  const root = new Application('root', { plugins: pack() })
    .result<{ label: string; value: number }>({ views: { records } })
    .views({}, { piped: 'json' })
    .action(({ out }) => out.results(emitted));
  expect(root.inspect().root.result?.piped).toBe('json');
  await expect(runIt(root, [])).resolves.toMatchObject({ stdout: asJson });
  await expect(runIt(root, [], terminal)).resolves.toMatchObject({ stdout: 'records:a\n' });

  // A hook's AttachedCommand names it, ahead of the formatter that appends the view.
  const naming = plugin('@fixture/naming', {
    onCommandAttach: (command) =>
      command.result === null ? command : command.views({}, { piped: 'json' }),
  });
  const named = base()
    .action(({ out }) => out.results(emitted))
    .views({ records }, { default: 'records' });
  const app = application(named, [naming]);
  expect(published(app)).toEqual([['count', 'json']]);
  await expect(runIt(app, ['count'])).resolves.toMatchObject({ stdout: asJson });
});

test('the manifest prints piped after default', async () => {
  const app = new Application('app', {
    plugins: [...pack(), manifest(), completion(), manpage()],
    version: '1.0.0',
  }).command(piped());
  const run = await runIt(app, ['count', '--manifest']);
  const document: { command: { result: unknown } } = JSON.parse(run.stdout);
  expect(Object.keys(Object(document.command.result))).toEqual([
    'kind',
    'views',
    'default',
    'piped',
    'mediaTypes',
  ]);
  expect(document.command.result).toMatchObject({ default: 'records', piped: 'json' });
});

const split = 'Select the output format, records on a terminal and json otherwise.';
const one = 'Select the output format, records by default.';

test('the --format line names both views, and a Command without a piped view keeps the old one', async () => {
  const kept = new Command('plain')
    .result<{ label: string; value: number }>({ views: { records } })
    .action(({ out }) => out.results(emitted));
  const app = new Application('app', {
    plugins: [...pack(), manifest(), completion(), manpage()],
    version: '1.0.0',
  })
    .command(piped())
    .command(kept);
  // The help page.
  const page = await runIt(app, ['count', '--help']);
  expect(page.stdout).toContain(`${split} One of: records, json, jsonl.`);
  await expect(printed(app, ['plain', '--help'])).resolves.toContain(
    `${one} One of: records, json, jsonl.`,
  );
  // The manifest.
  await expect(printed(app, ['count', '--manifest'])).resolves.toContain(
    `"description": "${split}"`,
  );
  await expect(printed(app, ['plain', '--manifest'])).resolves.toContain(`"description": "${one}"`);
  // The completion description.
  const completing = await runIt(app, ['completion', '__complete', '--', 'count', '--fo']);
  expect(completing.stdout).toContain(`--format\t${split}`);
  // The man page.
  const folder = mkdtempSync(join(tmpdir(), 'loom-piped-views-'));
  try {
    await runIt(app, ['manpage', 'generate', '--out', folder]);
    expect(readFileSync(join(folder, 'app-count.1'), 'utf8')).toContain(split);
    expect(readFileSync(join(folder, 'app-plain.1'), 'utf8')).toContain(one);
  } finally {
    rmSync(folder, { force: true, recursive: true });
  }
  // The command reference.
  const files = commandReferences(app.inspect(), { commands: [[]], guidance: false });
  const reference = (name: string) =>
    files.find((file) => file.name.endsWith(`-${name}.md`))?.content ?? '';
  expect(reference('count')).toContain(`\`--format <format>\`: ${split}`);
  expect(reference('plain')).toContain(`\`--format <format>\`: ${one}`);
});

test('the command reference marks the default and the piped view, and keeps one mark when they are one', () => {
  const app = application(piped());
  const files = commandReferences(app.inspect(), { commands: [[]], guidance: false });
  const text = files.map((file) => file.content).join('\n');
  expect(text).toContain(
    'Views: `records` (default on a terminal), `json` (default otherwise), `jsonl`.',
  );
  const same = application(
    base()
      .action(({ out }) => out.results(emitted))
      .views({ records }, { default: 'records' }),
  );
  const unsplit = commandReferences(same.inspect(), { commands: [[]], guidance: false })
    .map((file) => file.content)
    .join('\n');
  expect(unsplit).toContain('Views: `records` (default), `json`, `jsonl`.');
});

test('--fields applies under the piped json view off a terminal, and refuses on a terminal', async () => {
  const app = application(piped());
  await expect(runIt(app, ['count', '--fields', 'label'])).resolves.toEqual({
    status: 0,
    stderr: '',
    stdout: '{\n  "label": "a"\n}\n',
  });
  const refused = await runIt(app, ['count', '--fields', 'label'], terminal);
  expect(refused.status).toBe(2);
  expect(refused.stderr).toContain('Option "--fields" applies only to the json and jsonl output');
});
