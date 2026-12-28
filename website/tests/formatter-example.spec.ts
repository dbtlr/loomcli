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
