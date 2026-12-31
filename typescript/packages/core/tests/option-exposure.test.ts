/**
 * Acceptance plan for options without CLI input (docs/core/options.md).
 * Exercise the public graph, parser, source precedence and named calls on the same application.
 */
import type { MiddlewareContext, StandardSchemaV1 } from '@loomcli/core';
import {
  Application,
  extension,
  missingInputError,
  optionSet,
  plugin,
  reportedSpelling,
} from '@loomcli/core';
import { mockProcess } from '@loomcli/testing';
import { expect, test } from 'vite-plus/test';

test('keeps a named option and its binding without accepting any command-line spelling', async () => {
  const application = new Application('kit')
    .option('cache', {
      aliases: ['store'],
      cli: false,
      env: 'KIT_CACHE',
      polarity: 'both',
      short: 'c',
      type: 'boolean',
      visibleAliases: ['save'],
    })
    .action(({ options, out }) => out.print(String(options.cache)));
  const [node] = application.inspect().root.options;
  expect(node).toMatchObject({
    aliases: [],
    cli: false,
    env: ['KIT_CACHE'],
    long: null,
    name: 'cache',
    negative: null,
    short: null,
    visibleAliases: [],
  });
  expect(node && reportedSpelling(node)).toBe('cache');
  for (const word of [
    '--cache',
    '--no-cache',
    '-c',
    '--store',
    '--no-store',
    '--save',
    '--no-save',
  ]) {
    const process = mockProcess({ argv: [word] });
    await expect(application.run({ process })).resolves.toBe(2);
    expect(process.stdout.text).toBe('');
  }
  const process = mockProcess({ env: { KIT_CACHE: 'yes' } });
  await expect(application.run({ process })).resolves.toBe(0);
  expect(process.stdout.text).toBe('true\n');
  await expect(
    application.invoke([], { options: { cache: false } }, { process }),
  ).resolves.toMatchObject({
    output: 'false\n',
    status: 'completed',
  });
});

test('retains configured spellings through edits and rechecks them only when restored', () => {
  const source = optionSet({
    active: { aliases: ['live'], polarity: 'both', short: 'a', type: 'boolean' },
    other: { type: 'string' },
  });
  const restricted = source
    .withOptions({ active: { cli: false } })
    .withOptions({ active: { name: 'on' } });
  const read = (set: typeof restricted) =>
    new Application('kit')
      .options(set)
      .action(() => undefined)
      .inspect().root.options[0];
  expect(read(restricted)).toMatchObject({ cli: false, name: 'on', short: null });
  const restored = read(restricted.withOptions({ active: { cli: true } }));
  expect(restored).toMatchObject({
    aliases: ['live'],
    long: '--on',
    negative: '--no-on',
    short: '-a',
  });
  expect(restored).not.toHaveProperty('cli');
  const reused = restricted.withOptions({ other: { aliases: ['no-live'], short: 'a' } });
  expect(() => reused.withOptions({ active: { cli: true } })).toThrow(/spelling-taken/u);
});

test('reserves stdin without appending it or accepting a bound stdin marker', async () => {
  const app = new Application('kit')
    .option('files', {
      cli: false,
      env: 'FILES',
      envDelimiter: ',',
      multiple: true,
      stdin: true,
      type: 'content',
    })
    .action(({ options, out }) => out.print(String(options.files.length)));
  const pipe = mockProcess({ stdin: 'data' });
  await expect(app.run({ process: pipe })).resolves.toBe(0);
  expect(pipe.stdout.text).toBe('0\n');
  const marker = mockProcess({ env: { FILES: '-' }, stdin: 'data' });
  await expect(app.run({ process: marker })).resolves.toBe(2);
  expect(marker.stdout.text).toBe('');
});

const enabled: StandardSchemaV1<true> = {
  '~standard': { validate: () => ({ value: true }), vendor: 'test', version: 1 },
};
const key = extension('@acme/source/key', { schema: enabled, target: 'option' });
const source = plugin('@acme/source', {
  extensions: [key],
  source: {
    binding: key,
    load: () => Promise.resolve({ default: () => Promise.resolve({}) }),
  },
});

test('identifies real sources in a missing-value problem, including a named call and a linked question', async () => {
  const app = new Application('kit', { plugins: [source] })
    .option('connection', {
      cli: false,
      env: 'KIT_CONNECTION',
      extensions: [key(true)],
      required: true,
      type: 'string',
    })
    .option('user', { cli: false, extensions: [key(true)], type: 'string' })
    .action((context) => {
      throw missingInputError(context, 'user');
    });
  const message =
    'Option "connection" is required. Set "KIT_CONNECTION" in the environment or set the option in the configuration.';
  const process = mockProcess();
  await expect(app.run({ process })).resolves.toBe(2);
  expect(process.stderr.text).toContain(message);
  const absent = await app.invoke([], {}, { process: mockProcess() });
  expect(absent.status === 'failed' && absent.messages).toContain(message);
  const missing = await app.invoke(
    [],
    { options: { connection: 'work' } },
    { process: mockProcess() },
  );
  expect(missing.status === 'failed' && missing.messages).toContain(
    'Option "user" is required. Set it in the configuration.',
  );
});

test('activates a renamed plugin option on a supplied value and never on its default', async () => {
  const seen: unknown[] = [];
  const audit = plugin('@acme/log', {
    middleware: {
      activate: ['level'],
      load: () =>
        Promise.resolve({
          default: async (context: MiddlewareContext) => {
            seen.push([context.ownOptions.level, context.spellings.level]);
            await context.next();
          },
        }),
    },
    options: { level: { default: 'info', env: 'KIT_LEVEL', type: 'string' } },
  })
    .withOptions({ level: { cli: false } })
    .withOptions({ level: { name: 'detail' } });
  const app = new Application('kit', { plugins: [audit] })
    .globalOption('level', { hidden: true, type: 'string' })
    .action(({ options, out }) => out.print(`${options.detail} ${options.level ?? 'none'}`));
  const fallback = mockProcess({ argv: ['--level', 'local'] });
  await expect(app.run({ process: fallback })).resolves.toBe(0);
  expect(fallback.stdout.text).toBe('info local\n');
  expect(seen).toEqual([]);
  for (const level of ['debug', 'trace']) {
    const process = mockProcess({ env: { KIT_LEVEL: level } });
    await expect(app.run({ process })).resolves.toBe(0);
    expect(process.stdout.text).toBe(`${level} none\n`);
  }
  const called = await app.invoke(
    [],
    { options: { detail: 'direct' } },
    { process: mockProcess() },
  );
  expect(called).toMatchObject({ output: 'direct none\n', status: 'completed' });
  expect(seen).toEqual([
    ['debug', undefined],
    ['trace', undefined],
    ['direct', undefined],
  ]);
});

test('rejects a required option or group when no CLI or installed source can satisfy it', () => {
  const unavailable = { cli: false, extensions: [key(true)], type: 'string' } as const;
  const required = new Application('kit')
    .option('profile', { ...unavailable, required: true })
    .action(() => undefined);
  expect(() => required.inspect()).toThrow(/option-without-source/u);
  const pair = new Application('kit').option('user', unavailable).option('token', unavailable);
  expect(() =>
    pair
      .oneRequired('user', 'token')
      .action(() => undefined)
      .inspect(),
  ).toThrow(/option-without-source/u);
  const mixed = new Application('kit')
    .option('user', unavailable)
    .option('token', { type: 'string' });
  expect(() =>
    mixed
      .requiredTogether('user', 'token')
      .action(() => undefined)
      .inspect(),
  ).toThrow(/option-without-source/u);
  expect(() =>
    mixed
      .requires('token', 'user')
      .action(() => undefined)
      .inspect(),
  ).toThrow(/option-without-source/u);
  expect(
    mixed
      .requires('user', 'token')
      .action(() => undefined)
      .check(),
  ).toEqual([]);
  expect(
    mixed
      .oneRequired('user', 'token')
      .action(() => undefined)
      .check(),
  ).toEqual([]);
});

test('validates a configuration fill under the public name, with the environment and a direct value ahead of it', async () => {
  const setting = plugin('@acme/source', {
    extensions: [key],
    source: {
      binding: key,
      load: () =>
        Promise.resolve({
          default: () => Promise.resolve({ profile: { label: 'settings', value: 'configured' } }),
        }),
    },
  });
  const uppercase: StandardSchemaV1<string> = {
    '~standard': {
      validate: (value) => ({ value: String(value).toUpperCase() }),
      vendor: 'test',
      version: 1,
    },
  };
  const app = new Application('kit', { plugins: [setting] })
    .options(
      optionSet({
        connection: {
          env: 'KIT_PROFILE',
          extensions: [key(true)],
          type: 'string',
          validate: uppercase,
        },
      }).withOptions({ connection: { cli: false, name: 'profile' } }),
    )
    .action(({ options, out }) => out.print(options.profile ?? 'none'));
  const file = mockProcess();
  await expect(app.run({ process: file })).resolves.toBe(0);
  expect(file.stdout.text).toBe('CONFIGURED\n');
  const env = { KIT_PROFILE: 'local' };
  const local = mockProcess({ env });
  await expect(app.run({ process: local })).resolves.toBe(0);
  expect(local.stdout.text).toBe('LOCAL\n');
  const called = await app.invoke(
    [],
    { options: { profile: 'named' } },
    { process: mockProcess({ env }) },
  );
  expect(called).toMatchObject({ output: 'NAMED\n', status: 'completed' });
});

test('applies the restriction at attachment without taking the released letter from another option', async () => {
  const connection = plugin('@acme/connection', {
    onCommandAttach: (command) =>
      command.option('profile', {
        env: 'PROFILE',
        required: true,
        short: 'p',
        type: 'string',
      }),
  }).withOptions({ profile: { cli: false } });
  const app = new Application('kit', { plugins: [connection] })
    .option('page', { short: 'p', type: 'string' })
    .action(({ options, out }) => out.print(JSON.stringify(options)));
  const process = mockProcess({ argv: ['-p', '2'], env: { PROFILE: 'reader' } });
  await expect(app.run({ process })).resolves.toBe(0);
  expect(JSON.parse(process.stdout.text)).toEqual({ page: '2', profile: 'reader' });
  expect(app.inspect().root.options).toContainEqual(
    expect.objectContaining({ cli: false, name: 'profile' }),
  );
});

test('checks a group against the environment and a named value without suggesting disabled flags', async () => {
  const app = new Application('kit')
    .option('tenant', { cli: false, env: 'TENANT', type: 'string' })
    .option('local', { type: 'boolean' })
    .oneRequired('tenant', 'local')
    .action(({ options, out }) => out.print(options.tenant ?? 'local'));
  const missing = mockProcess();
  await expect(app.run({ process: missing })).resolves.toBe(2);
  expect(missing.stderr.text).toBe(
    'kit: One of options "tenant" and "--local" is required. Supply at least one of them.\n' +
      'kit: The host can supply "tenant" through the "TENANT" environment variable.\n',
  );
  const present = mockProcess({ env: { TENANT: 'abc' } });
  await expect(app.run({ process: present })).resolves.toBe(0);
  expect(present.stdout.text).toBe('abc\n');
  await expect(
    app.invoke([], { options: { tenant: 'xyz' } }, { process: mockProcess() }),
  ).resolves.toMatchObject({ output: 'xyz\n', status: 'completed' });
});

test('group errors name the available sources of missing members alone, in group order', async () => {
  const app = new Application('kit', { plugins: [source] })
    .option('user', { type: 'string' })
    .option('profile', { cli: false, extensions: [key(true)], type: 'string' })
    .option('token', {
      cli: false,
      env: ['TOKEN', 'OTHER'],
      extensions: [key(true)],
      type: 'string',
    })
    .requires('user', 'token', 'profile')
    .action(() => undefined);
  const hint =
    'kit: The host can supply "token" through the "TOKEN" environment variable or the configuration.\n' +
    'kit: The host can supply "profile" through the configuration.\n';
  const process = mockProcess({ argv: ['--user', 'alice'] });
  await expect(app.run({ process })).resolves.toBe(2);
  expect(process.stderr.text).toContain(hint);
  const result = await app.invoke([], { options: { user: 'alice' } }, { process: mockProcess() });
  expect(result.status === 'failed' && result.messages).toContain(hint);
  const together = new Application('kit')
    .option('user', { cli: false, env: 'USER_NAME', type: 'string' })
    .option('token', { cli: false, env: 'TOKEN', type: 'string' })
    .requiredTogether('user', 'token')
    .action(() => undefined);
  const missing = mockProcess({ env: { USER_NAME: 'alice' } });
  await expect(together.run({ process: missing })).resolves.toBe(2);
  expect(missing.stderr.text).toContain(
    'The host can supply "token" through the "TOKEN" environment variable.',
  );
  expect(missing.stderr.text).not.toContain('The host can supply "user"');
  expect(missing.stderr.text).toContain('Have the host supply "token", or omit the whole group.');
});

test('a group only asks callers to supply options they can pass', async () => {
  const host = { cli: false, env: 'REGION', type: 'string' } as const;
  const app = new Application('kit')
    .option('remote', { type: 'boolean' })
    .option('region', host)
    .option('port', { type: 'string' })
    .requires('remote', 'region', 'port')
    .action(() => undefined);
  const process = mockProcess({ argv: ['--remote'] });
  await expect(app.run({ process })).resolves.toBe(2);
  expect(process.stderr.text).toContain(
    'Supply "--port" and have the host supply "region", or remove "--remote".',
  );
  const named = await app.invoke(
    [],
    { options: { port: '42', remote: true } },
    { process: mockProcess() },
  );
  expect(named.status === 'failed' && named.messages).toContain(
    'Remove "remote", or have the host supply "region".',
  );
  const one = new Application('kit')
    .option('region', host)
    .option('zone', { cli: false, env: 'ZONE', type: 'string' })
    .oneRequired('zone', 'region')
    .action(() => undefined);
  const empty = mockProcess();
  await expect(one.run({ process: empty })).resolves.toBe(2);
  expect(empty.stderr.text).toContain('Have the host supply at least one of them.');
});
