/**
 * Acceptance plan for who can supply a missing value (docs/core/invocation.md).
 *
 * A call by name states in `callerInput` what its own caller can supply. Every sentence about a
 * missing option or a broken group follows it, whatever reports it: validation, a group, or an
 * action's `missingInputError()`. It changes sentences alone, and it ends with the call.
 */
import type { InvocationValues, StandardSchemaV1 } from '@loomcli/core';
import {
  Application,
  Command,
  extension,
  missingInputError,
  optionSet,
  plugin,
} from '@loomcli/core';
import { mockProcess } from '@loomcli/testing';
import { expect, test } from 'vite-plus/test';

const enabled: StandardSchemaV1<true, true> = {
  '~standard': { validate: () => ({ value: true }), vendor: 'test', version: 1 },
};
const key = extension('@acme/source/key', { schema: enabled, target: 'option' });
/** A configuration source that supplies nothing, so an option bound to it stays missing. */
const source = plugin('@acme/source', {
  extensions: [key],
  source: {
    binding: key,
    load: () => Promise.resolve({ default: () => Promise.resolve({}) }),
  },
});

/** What one failed call reports, with the call's own account of who can supply what. */
async function report(
  app: Pick<Application, 'invoke'>,
  callerInput: Readonly<Record<string, boolean>>,
  options: InvocationValues['options'] = {},
): Promise<string> {
  const outcome = await app.invoke([], { options }, { callerInput, process: mockProcess() });
  expect(outcome.status).toBe('failed');
  return outcome.status === 'failed' ? outcome.messages : '';
}

test('points a missing option the caller cannot supply to each source the host has', async () => {
  const required = { required: true, type: 'string' } as const;
  const app = new Application('kit', { plugins: [source] })
    .option('variable', { ...required, env: ['KIT_VARIABLE', 'OTHER'] })
    .option('keyed', { ...required, extensions: [key(true)] })
    .option('both', { ...required, env: 'KIT_BOTH', extensions: [key(true)] })
    .option('bare', required)
    .option('file', { env: 'KIT_FILE', required: true, type: 'content' })
    .action(() => undefined);
  await expect(
    report(app, { bare: false, both: false, file: false, keyed: false, variable: false }),
  ).resolves.toBe(
    [
      'kit: Option "variable" is required. Set "KIT_VARIABLE" in the environment.',
      'kit: Option "keyed" is required. Set it in the configuration.',
      'kit: Option "both" is required. Set "KIT_BOTH" in the environment or set the option in the configuration.',
      'kit: Option "bare" is required. Supply it through the application.',
      'kit: Option "file" is required. Set "KIT_FILE" in the environment.',
      '',
    ].join('\n'),
  );
  // Without the setting, each option with CLI input asks the caller, a bound one included.
  await expect(report(app, {})).resolves.toContain('Option "keyed" is required. Supply a value.');
});

test('asks the caller for an option it can supply although the option has no CLI input', async () => {
  const app = new Application('kit')
    .option('workspace', { cli: false, env: 'KIT_WORKSPACE', required: true, type: 'string' })
    .action(({ options, out }) => out.print(options.workspace));
  await expect(report(app, { workspace: true })).resolves.toBe(
    'kit: Option "workspace" is required. Supply a value.\n',
  );
  await expect(report(app, {})).resolves.toBe(
    'kit: Option "workspace" is required. Set "KIT_WORKSPACE" in the environment.\n',
  );
});

test('words a broken group by who can supply its missing members', async () => {
  const pair = optionSet({
    limit: { cli: false, env: 'KIT_LIMIT', type: 'string' },
    user: { env: 'KIT_USER', type: 'string' },
  });
  const one = new Application('kit')
    .options(pair.oneRequired('user', 'limit'))
    .action(() => undefined);
  await expect(report(one, { limit: false, user: false })).resolves.toBe(
    [
      'kit: One of options "user" and "limit" is required. Have the host supply at least one of them.',
      'kit: The host can supply "user" through the "KIT_USER" environment variable.',
      'kit: The host can supply "limit" through the "KIT_LIMIT" environment variable.',
      '',
    ].join('\n'),
  );
  await expect(report(one, { limit: true, user: true })).resolves.toBe(
    'kit: One of options "user" and "limit" is required. Supply at least one of them.\n',
  );
  const several = new Application('kit')
    .options(
      optionSet({
        file: { type: 'string' },
        limit: { cli: false, env: 'KIT_LIMIT', type: 'string' },
        user: { type: 'string' },
      }).oneRequired('file', 'user', 'limit'),
    )
    .action(() => undefined);
  await expect(report(several, {})).resolves.toBe(
    'kit: One of options "file", "user", and "limit" is required. Supply at least one of "file" and "user".\n' +
      'kit: The host can supply "limit" through the "KIT_LIMIT" environment variable.\n',
  );
  const needs = new Application('kit')
    .options(pair.requires('limit', 'user'))
    .action(() => undefined);
  await expect(report(needs, { limit: true, user: false }, { limit: '1' })).resolves.toBe(
    'kit: Option "limit" requires option "user". Remove "limit", or have the host supply "user".\n' +
      'kit: The host can supply "user" through the "KIT_USER" environment variable.\n',
  );
  const sole = new Application('kit')
    .options(pair.oneRequired('user', 'limit').withOptions({ limit: false }))
    .action(() => undefined);
  await expect(report(sole, { user: false })).resolves.toBe(
    'kit: Option "user" is required. Set "KIT_USER" in the environment.\n',
  );
});

test("an action's missing-input failure reads the call's own account, by public name", async () => {
  const set = optionSet({ connection: { env: 'KIT_CONNECTION', type: 'string' } });
  const app = new Application('kit')
    .options(set.withOptions({ connection: { name: 'account' } }))
    .action((context) => {
      throw missingInputError(context, 'account');
    });
  await expect(report(app, { account: false })).resolves.toBe(
    'kit: Option "account" is required. Set "KIT_CONNECTION" in the environment.\n',
  );
  // The released name is no option of the run, so it changes nothing.
  await expect(report(app, { connection: false })).resolves.toContain('Supply a value.');
});

test('changes no value: the caller still supplies an option it closed', async () => {
  const app = new Application('kit')
    .option('connection', { env: 'KIT_CONNECTION', required: true, type: 'string' })
    .action(({ options, out }) => out.print(options.connection));
  await expect(
    app.invoke(
      [],
      { options: { connection: 'named' } },
      {
        callerInput: { connection: false },
        process: mockProcess({ env: { KIT_CONNECTION: 'host' } }),
      },
    ),
  ).resolves.toMatchObject({ output: 'named\n', status: 'completed' });
});

test('lasts for the one call, so a call its action makes reads the options as declared', async () => {
  const inner = new Command('inner')
    .option('connection', { env: 'KIT_CONNECTION', required: true, type: 'string' })
    .action(() => undefined);
  const app = new Application('kit').command(inner).action(async ({ invoke, out }) => {
    const outcome = await invoke(['inner'], {});
    await out.print(outcome.status === 'failed' ? outcome.messages.trim() : outcome.status);
  });
  const outcome = await app.invoke(
    [],
    {},
    { callerInput: { connection: false }, process: mockProcess() },
  );
  expect(outcome).toMatchObject({
    output: 'kit: Option "connection" is required. Supply a value.\n',
    status: 'completed',
  });
});
