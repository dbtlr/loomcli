import { Application, Command, InputError, plugin } from '@loomcli/core';
import { format } from '@loomcli/plugins/format';
import { expect, test } from 'vite-plus/test';

import { runOnMock } from './fixtures/in-process.ts';

function app() {
  const aliases = plugin('aliases', {
    middleware: {
      activate: 'always',
      load: async () => ({
        async default(context) {
          if (context.unknownCommand?.word === 'loop') {
            throw new InputError('Circular alias.', []);
          }
          if (context.unknownCommand?.word === 'missing') {
            throw new InputError('Alias needs an argument.', []);
          }
          await context.next();
        },
      }),
    },
  });
  return new Application('app', { plugins: [format({ short: 'f' }), aliases] }).command(
    new Command('find').action(() => undefined),
  );
}

const unknown = String.raw`Unknown command \"nope\". Use one of: find.`;

test.each([
  [['--format', 'json', 'nope'], 'unknown-command', unknown],
  [['nope', '--format', 'jsonl'], 'unknown-command', unknown],
  [['--format=jsonl', 'nope'], 'unknown-command', unknown],
  [['nope', '--format=json'], 'unknown-command', unknown],
  [['nope', '-fjson'], 'unknown-command', unknown],
  [['loop', '--format=jsonl'], 'invalid-input', 'Circular alias.'],
  [['--format', 'json', 'missing'], 'invalid-input', 'Alias needs an argument.'],
])('writes one encoded error for %j', async (argv, code, message) => {
  await expect(runOnMock(app(), { argv })).resolves.toEqual({
    status: 2,
    stderr: `{"error":{"code":"${code}","exitCode":2,"message":"${message}","hints":[]}}\n`,
    stdout: '',
  });
});

test.each([
  ['nope', '--format=yaml'],
  ['nope', '--format'],
  ['--format', 'yaml', 'nope'],
  ['nope', '--', '--format=json'],
  ['--format=json', 'nope', '--format'],
])('keeps the original error for %j', async (...argv) => {
  await expect(runOnMock(app(), { argv })).resolves.toEqual({
    status: 2,
    stderr: 'app: Unknown command "nope". Use one of: find.\n',
    stdout: '',
  });
});

test('a parent with a result still exposes the assigned media type to an alias on a failed route', async () => {
  const media: (string | undefined)[] = [];
  const aliases = plugin('takeover', {
    middleware: {
      activate: 'always',
      load: async () => ({
        default(context) {
          media.push(context.mediaType);
          context.exitCode = 3;
        },
      }),
    },
  });
  const parent = new Command('notes')
    .result({ views: { text: { render: () => 'notes' } } })
    .command(new Command('list').action(() => undefined))
    .action(({ out }) => out.results('notes'));
  const application = new Application('app', { plugins: [format(), aliases] }).command(parent);
  await expect(
    runOnMock(application, { argv: ['--format=json', 'notes', 'alias', '--foreign'] }),
  ).resolves.toEqual({ status: 3, stderr: '', stdout: '' });
  expect(media).toEqual(['application/json']);
});

test('an invalid format leaves an alias failure in text', async () => {
  await expect(runOnMock(app(), { argv: ['loop', '--format=unsupported'] })).resolves.toEqual({
    status: 2,
    stderr: 'app: Circular alias.\n',
    stdout: '',
  });
});

test('a --format before the Command names the Commands with a result, not the groups that carry it', async () => {
  const views = { text: { render: () => 'listed' } };
  const list = () => new Command('list').result({ views }).action(({ out }) => out.results('x'));
  const application = new Application('app', { plugins: [format()] })
    .command(new Command('user').command(list()))
    .command(new Command('team').command(list()))
    .command(new Command('cache').command(new Command('clear').action(() => undefined)))
    .action(() => undefined);
  await expect(runOnMock(application, { argv: ['--format', 'json'] })).resolves.toEqual({
    status: 2,
    stderr:
      'app: Option "--format" belongs to commands user list, team list. Supply it after the command name.\n',
    stdout: '',
  });
});
