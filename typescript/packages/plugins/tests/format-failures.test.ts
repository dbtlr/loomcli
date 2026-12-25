// Acceptance plan: see packages/core/tests/failure-encoders.test.ts.

import { Application, Command } from '@loomcli/core';
import { format } from '@loomcli/plugins/format';
import { expect, test } from 'vite-plus/test';

import { run as fixtureRun } from './fixtures/format-failures.js';
import { runOnMock } from './fixtures/in-process.ts';

async function run(scenario: string, argv: string[]) {
  return await fixtureRun([scenario, ...argv]);
}

/** Help's hint for `app count`, which every usage failure carries. */
const usage = String.raw`"hints":["Run \"app count --help\" to see the usage."]`;

test('a held fault under --format json writes one JSON line to stderr, and --format jsonl the same bytes', async () => {
  const line = `{"error":{"code":"invalid-input","exitCode":2,"message":"Option \\"--depth\\": Use decimal digits.",${usage}}}\n`;
  for (const selected of ['json', 'jsonl']) {
    await expect(run('plain', ['count', '--format', selected, '--depth', 'x'])).resolves.toEqual({
      status: 2,
      stderr: line,
      stdout: '',
    });
  }
});

test("a held structural fault still selects the formatter's view, because core validates --format under it", async () => {
  await expect(run('plain', ['count', '--format', 'json', '--bogus'])).resolves.toEqual({
    status: 2,
    stderr: `{"error":{"code":"unknown-option","exitCode":2,"message":"Unknown option \\"--bogus\\". Supply a declared option; prefix a hyphenated path with \\"./\\".",${usage}}}\n`,
    stdout: '',
  });
});

test('an action failure under --format json writes the fatal line, with C1 controls escaped', async () => {
  await expect(run('plain', ['count', '--format', 'json', '--fail', 'yes'])).resolves.toEqual({
    status: 1,
    stderr: '{"error":{"code":"fatal","exitCode":1,"message":"The count failed.","hints":[]}}\n',
    stdout: '',
  });
  const fixtureResult1 = await run('preserve', ['count', '--format', 'json', '--fail', 'controls']);
  expect(fixtureResult1.stderr).toBe(
    '{"error":{"code":"fatal","exitCode":1,"message":"A \\u009b control and a \\"quote\\".","hints":[]}}\n',
  );
});

test('a rejected or omitted --format writes the text diagnostic, because the default view declares no media type', async () => {
  await expect(run('plain', ['count', '--format', 'yaml'])).resolves.toEqual({
    status: 2,
    stderr:
      'app: Option "--format": Supply one of table, json, jsonl.\nRun "app count --help" to see the usage.\n',
    stdout: '',
  });
  const fixtureResult2 = await run('plain', ['count', '--depth', 'x']);
  expect(fixtureResult2.stderr).toBe(
    'app: Option "--depth": Use decimal digits.\nRun "app count --help" to see the usage.\n',
  );
});

test('a default view that is json() writes the JSON line with no --format', async () => {
  await expect(run('json-default', ['count'])).resolves.toEqual({
    status: 1,
    stderr: '{"error":{"code":"fatal","exitCode":1,"message":"The count failed.","hints":[]}}\n',
    stdout: '',
  });
});

test('a failure after rows under the jsonl row view keeps the rows written and writes the fatal line alone, with no incomplete-result line', async () => {
  await expect(run('rows', ['walk', '--format', 'jsonl'])).resolves.toEqual({
    status: 1,
    stderr:
      '{"error":{"code":"fatal","exitCode":1,"message":"The key \\"b\\" is refused.","hints":[]}}\n',
    stdout: '{"key":"a"}\n',
  });
});

test('a failure after rows under the row view writes the rows, then the incomplete-result line ahead of the text', async () => {
  await expect(run('rows', ['walk', '--format', 'table'])).resolves.toEqual({
    status: 1,
    stderr:
      'Output is incomplete: Command "walk" stopped after 1 rows, 1 written.\nThe key "b" is refused.\n',
    stdout: 'a\n',
  });
});

/** A Command that declares no result. */
const clear = () => new Command('clear').action(() => {});

test('--format on a Command with no result names the Commands of its own group, and none of another group', async () => {
  const list = new Command('list')
    .result<unknown>({ views: { text: { render: () => 'text\n' } } })
    .action(({ out }) => out.results({ id: 1 }));
  const app = new Application('notes', { plugins: [format()] })
    .command(new Command('note').command(list).command(clear()))
    .command(new Command('cache').command(clear()));
  const named = await runOnMock(app, { argv: ['note', 'clear', '--format', 'json'] });
  expect(named.stderr).toBe(
    'notes: Command "note clear" does not take "--format". Commands that take it: note list.\n',
  );
  const unnamed = await runOnMock(app, { argv: ['cache', 'clear', '--format', 'json'] });
  expect(unnamed.stderr).toBe(
    'notes: Unknown option "--format". Supply a declared option; prefix a hyphenated path with "./".\n',
  );
});
