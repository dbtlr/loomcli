import { readFile } from 'node:fs/promises';

import { expect, test } from '@playwright/test';

import { application as after } from '../examples/formatter/after.ts';
import { application as before } from '../examples/formatter/before.ts';
import { application as piped } from '../examples/formatter/piped.ts';
import { libraryVersion } from '../src/loom-release.ts';
import { runItems } from './formatter.ts';

const table = { status: 0, stderr: '', stdout: 'id  status\nA3  open\nB8  ready\n' };
const items = [
  { id: 'A3', status: 'open' },
  { id: 'B8', status: 'ready' },
];

test('the examples use the released packages the pages name', async () => {
  for (const name of ['core', 'plugins', 'testing']) {
    const manifest = new URL(`../node_modules/@loomcli/${name}/package.json`, import.meta.url);
    expect(JSON.parse(await readFile(manifest, 'utf8'))).toMatchObject({ version: libraryVersion });
  }
});

for (const destination of ['terminal', 'redirected'] as const) {
  test(`adding Formatter leaves ${destination} output, errors and exit status alone`, async () => {
    expect(await runItems(before, [], destination)).toEqual(table);
    expect(await runItems(after, [], destination)).toEqual(table);

    const mistake = await runItems(before, ['--unknown'], destination);
    expect(mistake).toMatchObject({ status: 2, stdout: '' });
    expect(mistake.stderr).toContain('--unknown');
    expect(await runItems(after, ['--unknown'], destination)).toEqual(mistake);
  });

  test(`--format json changes one ${destination} call and keeps the data`, async () => {
    const { stdout, ...rest } = await runItems(after, ['--format', 'json'], destination);
    expect(rest).toEqual({ status: 0, stderr: '' });
    expect(JSON.parse(stdout)).toEqual(items);
    expect(await runItems(after, [], destination)).toEqual(table);
  });
}

test('a JSON view for pipes changes redirected output until the caller asks for the table', async () => {
  expect(await runItems(piped, [], 'terminal')).toEqual(table);
  const redirected = await runItems(piped);
  expect(redirected).toMatchObject({ status: 0, stderr: '' });
  expect(JSON.parse(redirected.stdout)).toEqual(items);
  expect(await runItems(piped, ['--format', 'table'])).toEqual(table);
});

test('field selection keeps only the requested keys and warns on an unknown field', async () => {
  const fields = ['--format', 'jsonl', '--fields'];
  expect(await runItems(after, [...fields, 'id'])).toEqual({
    status: 0,
    stderr: '',
    stdout: '{"id":"A3"}\n{"id":"B8"}\n',
  });
  expect(await runItems(after, [...fields, 'typo'])).toEqual({
    status: 0,
    stderr: expect.stringContaining('typo'),
    stdout: '{}\n{}\n',
  });
});

test('JSON Lines reaches the caller before the second read and survives a source failure', async () => {
  const { stream } = await import('../examples/formatter/stream.ts');
  const { mockProcess } = await import('@loomcli/testing');
  const { FatalError } = await import('@loomcli/core');
  for (const encoding of ['jsonl', 'json']) {
    const process = mockProcess({ argv: ['--format', encoding] });
    let between: string | undefined;
    async function* interrupted() {
      yield { id: 'A3', status: 'open' };
      between = process.stdout.text;
      throw new FatalError('The feed stopped. Retry the export.');
    }
    const status = await stream(interrupted).run({ process });
    const expected = encoding === 'jsonl' ? '{"id":"A3","status":"open"}\n' : '';
    expect(between).toBe(expected);
    expect(process.stdout.text).toBe(expected);
    expect(status).toBe(1);
    expect(JSON.parse(process.stderr.text)).toEqual({
      error: {
        code: 'fatal',
        exitCode: 1,
        message: 'The feed stopped. Retry the export.',
        hints: [],
      },
    });
  }
  expect(await runItems(stream(), ['--format', 'jsonl'])).toEqual({
    status: 0,
    stderr: '',
    stdout: '{"id":"A3","status":"open"}\n{"id":"B8","status":"ready"}\n',
  });
});
