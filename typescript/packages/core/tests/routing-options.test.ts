import { mockProcess } from '@loomcli/testing';
import { expect, test } from 'vite-plus/test';

import type { StandardSchemaV1 } from '../src/index.js';
import { Application, Command, plugin } from '../src/index.js';

test('middleware shares the first validation of a supplied global without consuming the alias tail', async () => {
  const calls: unknown[] = [];
  const seen: unknown[] = [];
  const aliases = plugin('aliases', {
    middleware: {
      activate: 'always',
      load: async () => ({
        async default(context) {
          seen.push(context.unknownCommand, context.request, context.options);
          seen.push(
            ...(await Promise.all([
              context.routingOption('scope'),
              context.routingOption('scope'),
            ])),
          );
        },
      }),
    },
  });
  const app = new Application('app', { plugins: [aliases] })
    .globalOption('scope', {
      aliases: ['where'],
      type: 'string',
      validate: {
        '~standard': {
          validate(value: unknown) {
            calls.push(value);
            return { value: String(value).toUpperCase() };
          },
          vendor: 'test',
          version: 1,
        },
      },
    })
    .command(new Command('find').action(() => undefined));
  const process = mockProcess({ argv: ['notes', '--where=work', '--', '--scope', 'other'] });
  await expect(app.run({ process })).resolves.toBe(0);
  expect(seen).toEqual([
    { rest: ['--where=work', '--', '--scope', 'other'], word: 'notes' },
    null,
    null,
    'WORK',
    'WORK',
  ]);
  expect(calls).toEqual(['work']);
  expect(process.stderr.text).toBe('');
});

test('only requested options validate, including failures shared across plugins and private attached options', async () => {
  const calls: unknown[] = [];
  const reads: unknown[] = [];
  const validate: StandardSchemaV1<string, string> = {
    '~standard': {
      validate(value: unknown) {
        calls.push(value);
        return value === 'bad'
          ? { issues: [{ message: 'Use a valid scope.' }] }
          : { value: String(value) };
      },
      vendor: 'test',
      version: 1,
    },
  };
  const settings = plugin('settings', {
    middleware: {
      activate: 'always',
      load: async () => ({
        async default(context) {
          const own: string | undefined = await context.routingOption('scope');
          reads.push(own, await context.routingOption('private'));
          await context.next();
        },
      }),
    },
    onCommandAttach: (command) => command.option('private', { type: 'string', validate }),
    options: { scope: { type: 'string', validate }, untouched: { type: 'string', validate } },
  });
  const aliases = plugin('aliases', {
    middleware: {
      activate: 'always',
      load: async () => ({
        async default(context) {
          reads.push(await context.routingOption('scope'), await context.routingOption('private'));
        },
      }),
    },
  });
  const app = new Application('app', { plugins: [settings, aliases] }).command(
    new Command('find').action(() => undefined),
  );
  for (const scope of ['bad', 'ok']) {
    const process = mockProcess({
      argv: ['--scope', scope, 'notes', '--private=local', '--untouched=skip'],
    });
    await expect(app.run({ process })).resolves.toBe(0);
  }
  expect(reads).toEqual([undefined, 'local', undefined, undefined, 'ok', 'local', 'ok', undefined]);
  expect(calls).toEqual(['bad', 'local', 'ok', 'local']);
});

test('the unknown tail never activates option middleware or the unknown-option hook', async () => {
  const calls: string[] = [];
  const controls = plugin('controls', {
    middleware: {
      activate: ['help'],
      load: async () => ({
        default: () => {
          calls.push('help');
        },
      }),
    },
    onUnknownOption({ spelling }) {
      calls.push(spelling);
      return undefined;
    },
    options: { help: { type: 'boolean' } },
  });
  const app = new Application('app', { plugins: [controls] }).command(
    new Command('find').action(() => undefined),
  );
  const process = mockProcess({ argv: ['missing', '--help', '--anything'] });
  await expect(app.run({ process })).resolves.toBe(2);
  expect(calls).toEqual([]);
});

test('a validator that throws on first read stays absent and cannot replace the held failure', async () => {
  const calls: unknown[] = [];
  const seen: unknown[] = [];
  const aliases = plugin('aliases', {
    middleware: {
      activate: 'always',
      load: async () => ({
        async default(context) {
          seen.push(await context.routingOption('scope'), await context.routingOption('scope'));
          await context.next();
        },
      }),
    },
  });
  const app = new Application('app', { plugins: [aliases] })
    .globalOption('scope', {
      type: 'string',
      validate: {
        '~standard': {
          validate(value: unknown): never {
            calls.push(value);
            throw new Error('unavailable');
          },
          vendor: 'test',
          version: 1,
        },
      },
    })
    .command(new Command('list').action(() => undefined));
  const process = mockProcess({ argv: ['--scope=work', 'missing'] });
  await expect(app.run({ process })).resolves.toBe(2);
  expect(process.stderr.text).toBe('app: Unknown command "missing". Use one of: list.\n');
  expect(seen).toEqual([undefined, undefined]);
  expect(calls).toEqual(['work']);
});
