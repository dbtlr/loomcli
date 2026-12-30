/*
 * Acceptance plan for naming options by their installed spellings
 * (docs/plugins/help.md#help-variants, docs/plugins/help-page.md rule 11,
 * docs/plugins/suggestions.md#helps-failure-hint, and
 * docs/plugins/README.md "Name an option as the application installed it").
 *
 * - Moved. Help is renamed `usage` with `-u`, and `-h` goes to the application's own option. `-u`
 *   asks for the compact page, `--usage` for the extended one, and `-h` is the other option.
 * - Hints. The usage error, the held input failure, and a group's page hints spell the new names,
 *   and a near miss of the new name suggests it.
 * - No short spelling. Every hint spells the long one.
 * - No help. No hint prints, from a failure or from a page something else renders.
 * - Replacement. A help plugin that marks its option has the page spell it, and so does one whose
 *   unmarked Boolean option is named `help`, whether or not it is a control option.
 * - References. The man page and the skill's command reference list the new names.
 * - Recovery. Every example and every suggested command runs on the same application.
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Application, Command, plugin } from '@loomcli/core';
import type { Plugin } from '@loomcli/core';
import { help } from '@loomcli/plugins/help';
import { helpCommand, helpInput } from '@loomcli/plugins/help/extension';
import { helpPage } from '@loomcli/plugins/help/views';
import { manpage } from '@loomcli/plugins/manpage';
import { commandReferences } from '@loomcli/plugins/skills';
import { suggestions } from '@loomcli/plugins/suggestions';
import { expect, onTestFinished, test } from 'vite-plus/test';
import { z } from 'zod';

import { runOnMock } from './fixtures/in-process.ts';

const examples = [{ command: 'stock list' }, { command: 'stock list -h attic' }];

const moved = () => help().withOptions({ help: { name: 'usage', short: 'u' } });

/** An inventory whose `-h` names a host, with a group of Commands below the root. */
function shop(installed: Plugin = moved()) {
  const list = new Command('list', {
    description: 'List the stock.',
    extensions: [helpCommand({ details: 'Every shelf.', examples })],
  })
    .option('host', { description: 'Name the host.', short: 'h', type: 'string' })
    .option('limit', { type: 'string', validate: z.coerce.number().int() })
    .action(({ options, out }) => out.print(`host=${options.host ?? ''}`));
  const stock = new Command('stock', { description: 'Work with stock.' }).command(list);
  return new Application('shop', { plugins: [installed, suggestions()] }).command(stock);
}

const run = (argv: string[], app: ReturnType<typeof shop> = shop()) => runOnMock(app, { argv });

test('the short spelling asks for the compact page and the long one for the extended page', async () => {
  const compact = await run(['stock', 'list', '-u']);
  expect(compact.stdout).not.toContain('Every shelf.');
  expect(compact.stdout).toContain('Run shop stock list --usage for details and examples.\n');
  const extended = await run(['stock', 'list', '--usage']);
  expect(extended.stdout).toContain('Every shelf.');
});

test("the old letter is the other option's", async () => {
  const outcome = await run(['stock', 'list', '-h', 'attic']);
  expect(outcome).toEqual({ status: 0, stderr: '', stdout: 'host=attic\n' });
});

test("a group's page hints spell the installed option", async () => {
  const compact = await run(['stock', '-u']);
  expect(compact.stdout).toContain('Run shop stock <command> -u for command details.\n');
  const extended = await run(['stock', '--usage']);
  expect(extended.stdout).toContain('Run shop stock <command> --usage for command details.\n');
});

test.each([
  ['a usage error', ['stock', 'list', '--nope']],
  ['a held input failure', ['stock', 'list', '--limit', 'many']],
])('%s points at the installed option', async (_label, argv) => {
  const outcome = await run(argv);
  expect(outcome.status).toBe(2);
  expect(outcome.stderr).toContain('Run "shop stock list --usage" to see the usage.\n');
  expect(outcome.stderr).not.toContain('--help');
});

test('a near miss of the new name suggests it', async () => {
  const outcome = await run(['stock', 'list', '--usag']);
  expect(outcome.stderr).toContain('--usage');
  expect(outcome.stderr).not.toContain('--help');
});

test('with no short spelling, every hint spells the long one', async () => {
  const app = shop(help().withOptions({ help: { short: false } }));
  const group = await run(['stock', '--help'], app);
  expect(group.stdout).toContain('Run shop stock <command> --help for command details.\n');
  const list = await run(['stock', 'list', '--help'], app);
  expect(list.stdout).not.toContain('-h, --help');
  const failure = await run(['stock', 'list', '--nope'], app);
  expect(failure.stderr).toContain('Run "shop stock list --help" to see the usage.\n');
});

test('with no help plugin, no failure and no rendered page suggests a help command', async () => {
  const show = new Command('show').action(({ graph, out }) =>
    out.render({ command: graph.root, graph, variant: 'compact' as const }, helpPage),
  );
  const app = () => new Application('shop').command(show);
  const page = await runOnMock(app(), { argv: ['show'] });
  expect(page.stdout).toContain('COMMANDS');
  expect(page.stdout).not.toContain('Run ');
  const failure = await runOnMock(app(), { argv: ['show', '--nope'] });
  expect(failure.stderr).not.toContain('Run ');
});

test('a replacement help plugin marks its option and the page spells it', async () => {
  const replacement = plugin('@acme/manual', {
    options: {
      manual: {
        control: true,
        extensions: [helpInput({ opensHelp: true })],
        short: 'm',
        type: 'boolean',
      },
    },
  });
  const show = new Command('show').action(({ graph, out }) =>
    out.render({ command: graph.root, graph, variant: 'compact' as const }, helpPage),
  );
  const app = new Application('shop', { plugins: [replacement] }).command(show);
  const page = await runOnMock(app, { argv: ['show'] });
  expect(page.stdout).toContain('Run shop <command> -m for command details.\n');
});

test.each([true, false])(
  'an unmarked Boolean option named help is the fallback, control %s',
  async (control) => {
    const replacement = plugin('@acme/help', {
      options: { help: { short: 'h', type: 'boolean', ...(control ? { control } : {}) } },
    });
    const show = new Command('show').action(({ graph, out }) =>
      out.render({ command: graph.root, graph, variant: 'compact' as const }, helpPage),
    );
    const app = new Application('shop', { plugins: [replacement] }).command(show);
    const page = await runOnMock(app, { argv: ['show'] });
    expect(page.stdout).toContain('Run shop <command> -h for command details.\n');
  },
);

test('the man page and the skill reference list the installed names', async () => {
  const show = new Command('show', { description: 'Show it.' }).action(() => undefined);
  const app = new Application('shop', { plugins: [moved(), manpage()] }).command(show);
  const root = mkdtempSync(join(tmpdir(), 'loom-spellings-'));
  onTestFinished(() => rmSync(root, { force: true, recursive: true }));
  await runOnMock(app, { argv: ['manpage', 'generate', '--out', root], cwd: root, home: root });
  const pages = readdirSync(root).map((file) => readFileSync(join(root, file), 'utf8'));
  const references = commandReferences(app.inspect(), { commands: [[]], guidance: false });
  // A man page escapes each hyphen of a spelling as `\-`.
  const texts = [...pages, ...references.map(({ content }) => content)].map((text) =>
    text.replaceAll(String.raw`\-`, '-'),
  );
  expect(texts.filter((text) => text.includes('--help'))).toEqual([]);
  expect(pages.join('').replaceAll(String.raw`\-`, '-')).toContain('--usage');
  expect(references.map(({ content }) => content).join('')).toContain('--usage');
});

/** The arguments of the command a hint or a page line tells the operator to run. */
function suggested(text: string): string[][] {
  return [...text.matchAll(/^.*?Run "?shop (?<words>.*?)"? (?:for|to see)/gmu)].map((found) =>
    (found.groups?.words ?? '').replace('<command>', 'list').split(' '),
  );
}

test('every example and every suggested command runs on the same application', async () => {
  const pages = await Promise.all([run(['stock', '-u']), run(['stock', 'list', '-u'])]);
  const failure = await run(['stock', 'list', '--nope']);
  const commands = [
    ...examples.map(({ command }) => command.split(' ')),
    ...suggested([...pages.map(({ stdout }) => stdout), failure.stderr].join('\n')),
  ];
  expect(commands.length).toBeGreaterThan(examples.length + 2);
  for (const argv of commands) {
    const outcome = await run(argv);
    expect({ argv, status: outcome.status }).toEqual({ argv, status: 0 });
  }
});
