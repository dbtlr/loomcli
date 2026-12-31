/*
 * Acceptance plan for the stock formatter under another option name
 * (docs/core/plugin-contract.md#editing-a-plugins-options and docs/plugins/format.md).
 *
 * `reel` already uses `--format` for film stock, so it installs the formatter with the option
 * renamed `output`. Every failure and every warning is compared with an untouched installation.
 *
 * - Together. The film filter and the output format work in one call, on argv and by name.
 * - Reach. The name holds on a second result Command, on a group, and on an unknown command.
 * - Failures. The JSON failure line follows `--output`, and never the film filter.
 * - `--fields`. Each sentence names the options by the names this application gave them.
 * - The same bytes. A renamed and an untouched formatter write one output, warning, and failure.
 * - Projections. Help, the graph, and the manifest list the option under its new name.
 */
import { Application, Command } from '@loomcli/core';
import { format } from '@loomcli/plugins/format';
import { help } from '@loomcli/plugins/help';
import { manifest } from '@loomcli/plugins/manifest';
import { mockProcess } from '@loomcli/testing';
import { expect, test } from 'vite-plus/test';

import { runOnMock } from './fixtures/in-process.ts';

interface Screening {
  film: string;
  screen: string;
  start: string;
}

const programme: readonly Screening[] = [
  { film: '35mm', screen: '02', start: '17:10' },
  { film: 'dcp', screen: '03', start: '18:00' },
  { film: '35mm', screen: '01', start: '19:20' },
];

const list = {
  render: (rows: readonly Screening[]) => `${rows.map((row) => row.start).join('\n')}\n`,
};

/** The formatter as `reel` installs it. */
const renamed = () => format().withOptions({ format: { name: 'output' } });

/** `reel`, whose `shows` filters by film format, with one formatter installed. */
function reel(formatter = renamed()) {
  const shows = new Command('shows')
    .option('format', { multiple: true, type: 'string' })
    .rows<Screening>({ views: { list } })
    .action(({ options, out }) =>
      out.results(
        programme.filter((row) => options.format.length === 0 || options.format.includes(row.film)),
      ),
    );
  const halls = new Command('halls')
    .result<{ halls: number }>({
      views: { text: { render: (value) => `${String(value.halls)}\n` } },
    })
    .action(({ out }) => out.results({ halls: 3 }));
  return new Application('reel', { plugins: [help(), manifest(), formatter] })
    .command(shows)
    .command(halls);
}

/** One Command with no `--format` of its own, so either formatter installs beside it. */
function plain(formatter: ReturnType<typeof format>, rows: readonly Screening[] = programme) {
  return new Application('reel', { plugins: [formatter] }).command(
    new Command('shows')
      .rows<Screening>({ views: { list } })
      .action(({ out }) => out.results(rows)),
  );
}

const machine = ['--output', 'jsonl', '--fields', 'start,screen'];

test('the film filter and the output format work in one call', async () => {
  await expect(
    runOnMock(reel(), { argv: ['shows', '--format', '35mm', ...machine] }),
  ).resolves.toEqual({
    status: 0,
    stderr: '',
    stdout: '{"start":"17:10","screen":"02"}\n{"start":"19:20","screen":"01"}\n',
  });
});

test('an invocation by name takes both keys', async () => {
  const path: readonly string[] = ['shows'];
  await expect(
    reel().invoke(
      path,
      { options: { fields: ['start'], format: ['dcp'], output: 'jsonl' } },
      { process: mockProcess() },
    ),
  ).resolves.toMatchObject({ messages: '', output: '{"start":"18:00"}\n', status: 'completed' });
});

test('the name holds on a second Command, a group, and an unknown command', async () => {
  await expect(runOnMock(reel(), { argv: ['halls', '--output', 'jsonl'] })).resolves.toMatchObject({
    status: 0,
    stdout: '{"halls":3}\n',
  });
  for (const argv of [
    ['--output', 'json'],
    ['--output', 'json', 'nope'],
    ['nope', '--output=jsonl'],
    ['shows', '--output', 'json', '--bogus'],
  ]) {
    const outcome = await runOnMock(reel(), { argv });
    expect(outcome.status).toBe(2);
    expect(JSON.parse(outcome.stderr)).toHaveProperty('error.exitCode', 2);
  }
});

test('the film filter never selects an encoding', async () => {
  const outcome = await runOnMock(reel(), { argv: ['shows', '--format', 'json', '--bogus'] });
  expect(outcome.stderr).toMatch(/^reel: Unknown option "--bogus"/u);
});

test('the refusal names each option as this application spells it', async () => {
  const both = format().withOptions({ fields: { name: 'select' }, format: { name: 'output' } });
  const refused = await runOnMock(reel(both), { argv: ['shows', '--select', 'start'] });
  expect(refused.status).toBe(2);
  expect(refused.stderr.split('\n')[0]).toBe(
    'reel: Option "--select" applies only to the json and jsonl output the formatter provides. Remove the option, or select json or jsonl with "--output".',
  );
  const path: readonly string[] = ['shows'];
  const named = await reel(both).invoke(
    path,
    { options: { select: ['start'] } },
    { failure: (failure) => failure, process: mockProcess(), view: 'list' },
  );
  expect(named).toMatchObject({
    failure: {
      message:
        'Option "select" applies only to the json and jsonl output the formatter provides. Remove the option, or select json or jsonl with "output".',
      problems: [{ input: { global: false, kind: 'option', name: 'select' }, spelling: 'select' }],
    },
    status: 'failed',
  });
});

test.each([
  ['a selection', ['jsonl', '--fields', 'start'], programme],
  ['a misspelled field', ['jsonl', '--fields', 'strat'], programme],
  ['no rows', ['json', '--fields', 'start'], []],
  ['a value outside the views', ['yaml'], programme],
  ['a held fault', ['json', '--bogus'], programme],
])('it writes what the untouched formatter writes for %s', async (_case, words, rows) => {
  const stock = await runOnMock(plain(format(), rows), { argv: ['shows', '--format', ...words] });
  const other = await runOnMock(plain(renamed(), rows), { argv: ['shows', '--output', ...words] });
  expect(other).toEqual({ ...stock, stderr: stock.stderr.replaceAll('--format', '--output') });
});

test('help, the graph, and the manifest list the new name beside the film filter', async () => {
  const page = await runOnMock(reel(), { argv: ['shows', '--help'] });
  expect(page.stdout).toContain('--output <output>');
  expect(page.stdout).toContain('--format <format>');
  const [shows] = reel().inspect().root.children;
  expect(shows?.options.map((option) => option.name)).toEqual(['format', 'output', 'fields']);
  const document = await runOnMock(reel(), { argv: ['--manifest'] });
  expect(document.stdout).toContain('"--output"');
});

test('the fields correction leaves out an encoding selector the operator cannot use', async () => {
  const app = plain(format().withOptions({ format: { cli: false, name: 'encoding' } }));
  await expect(runOnMock(app, { argv: ['shows', '--fields', 'start'] })).resolves.toEqual({
    status: 2,
    stderr:
      'reel: Option "--fields" applies only to the json and jsonl output the formatter provides. Remove the option.\n',
    stdout: '',
  });
});
