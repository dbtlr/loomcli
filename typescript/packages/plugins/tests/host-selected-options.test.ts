/*
 * Acceptance plan for values the host selects for a run that opens through providers
 * (docs/core/options.md#options-supplied-by-the-host and docs/core/providers.md).
 *
 * One Application holds a restricted required option of its own, and a plugin's restricted global
 * option and Command, beside the formatter.
 *
 * - One Application value reads its bindings again on each run, and no run keeps an earlier choice.
 * - A command line that spells a restricted option, or a run whose host sets no value for the
 *   required option, opens nothing.
 * - The application's option and the plugin's global each read their own variable.
 */
import { Application, Command, InputError, plugin, provider } from '@loomcli/core';
import type { OwnOptionValues, Provider } from '@loomcli/core';
import { format } from '@loomcli/plugins/format';
import { expect, test } from 'vite-plus/test';

import { runOnMock } from './fixtures/in-process.js';

const regionOptions = { region: { env: 'ACME_REGION', type: 'string' } } as const;

/** An application and the record of every connection its two providers opened. */
function kit() {
  const opened: string[] = [];
  const directory: Provider<'directory', (account: string) => string> = provider('directory', {
    load: () =>
      Promise.resolve({
        default: () => (account: string) => {
          opened.push(`account ${account}`);
          return account;
        },
      }),
  });
  const zone: Provider<'zone', string, OwnOptionValues<typeof regionOptions>> = provider('zone', {
    load: () =>
      Promise.resolve({
        default: ({ options }) => {
          if (options.region === undefined) {
            throw new InputError('The host selects no region.', []);
          }
          opened.push(`region ${options.region}`);
          return options.region;
        },
      }),
    plugin: '@acme/region',
  });
  const regions = plugin('@acme/region', {
    commands: [
      new Command('ping', { uses: [zone] }).action(({ out, provided }) => out.print(provided.zone)),
    ],
    options: regionOptions,
  });
  const app = new Application('kit', {
    plugins: [format(), regions.withOptions({ region: { cli: false } })],
  }).command(
    new Command('list', { uses: [directory] })
      .option('account', { cli: false, env: 'ACME_ACCOUNT', required: true, type: 'string' })
      .rows<{ account: string }>({
        views: { text: { render: (rows) => rows.map(({ account }) => `${account}\n`).join('') } },
      })
      .action(({ options, out, provided }) =>
        out.results([{ account: provided.directory(options.account) }]),
      ),
  );
  return { app, opened };
}

test('one application value follows the host from run to run', async () => {
  const { app, opened } = kit();
  const env = { ACME_ACCOUNT: 'first', ACME_REGION: 'north' };
  await expect(runOnMock(app, { argv: ['list'], env })).resolves.toMatchObject({
    status: 0,
    stdout: 'first\n',
  });
  await expect(
    runOnMock(app, { argv: ['list'], env: { ...env, ACME_ACCOUNT: 'second' } }),
  ).resolves.toMatchObject({ status: 0, stdout: 'second\n' });
  await expect(runOnMock(app, { argv: ['list'] })).resolves.toMatchObject({ status: 2 });
  expect(opened).toEqual(['account first', 'account second']);
});

test.each([
  ['the application option', ['list', '--account', 'other'], 'Unknown option "--account"'],
  ['the plugin global', ['ping', '--region', 'other'], 'Unknown option "--region"'],
])(
  'a command line that spells %s opens nothing, beside a host value',
  async (_name, argv, message) => {
    const { app, opened } = kit();
    const outcome = await runOnMock(app, {
      argv,
      env: { ACME_ACCOUNT: 'first', ACME_REGION: 'north' },
    });
    expect(outcome).toMatchObject({ status: 2, stdout: '' });
    expect(outcome.stderr).toContain(message);
    expect(opened).toEqual([]);
  },
);

test('a missing required binding names the variable and opens nothing', async () => {
  const { app, opened } = kit();
  const outcome = await runOnMock(app, { argv: ['list'], env: { ACME_REGION: 'north' } });
  expect(outcome).toMatchObject({
    status: 2,
    stderr: 'kit: Option "account" is required. Set "ACME_ACCOUNT" in the environment.\n',
    stdout: '',
  });
  expect(opened).toEqual([]);
});

test('the application option and the plugin global each read their own variable', async () => {
  const { app, opened } = kit();
  const env = { ACME_ACCOUNT: 'first', ACME_REGION: 'north' };
  await expect(runOnMock(app, { argv: ['ping'], env })).resolves.toMatchObject({
    status: 0,
    stdout: 'north\n',
  });
  await expect(runOnMock(app, { argv: ['list', '--format', 'json'], env })).resolves.toMatchObject({
    status: 0,
    stdout: `${JSON.stringify([{ account: 'first' }], null, 2)}\n`,
  });
  expect(opened).toEqual(['region north', 'account first']);
});
