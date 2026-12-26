import { mockProcess } from '@loomcli/testing';
import { expect, test } from 'vite-plus/test';

import { Application, Command, InputError, locate, plugin } from '../src/index.js';

function search() {
  const filters = plugin('filters', {
    onUnknownOption({ path, spelling, value }) {
      if (path[0] !== 'find' || spelling === '--fields') {
        return undefined;
      }
      return { remap: [`--eq=${spelling.slice(2)}:${value}`], takesValue: true };
    },
  });
  return new Application('app', { plugins: [filters] })
    .command(
      new Command('find')
        .option('eq', { multiple: true, type: 'string' })
        .option('limit', { type: 'string' })
        .action(({ options, out }) => out.print(JSON.stringify([options.eq, options.limit]))),
    )
    .command(new Command('list').action(() => {}));
}

async function run(app: { run: Application['run'] }, argv: string[]) {
  const process = mockProcess({ argv });
  const code = await app.run({ process });
  return { code, stderr: process.stderr.text, stdout: process.stdout.text };
}

test('an application remaps repeated filters in place without losing literal text or declared options', async () => {
  await expect(
    run(search(), [
      'find',
      '--type',
      'note',
      '--limit',
      '5',
      '--eq=x:y',
      '--type=note',
      '--Tag=a=b',
      '--empty=',
    ]),
  ).resolves.toEqual({
    code: 0,
    stderr: '',
    stdout: '[["type:note","x:y","type:note","Tag:a=b","empty:"],"5"]\n',
  });
});

test('remaps cannot change a setting the run already settled or borrow another word', async () => {
  const hook = plugin('compat', {
    onUnknownOption: ({ spelling }) => ({
      remap: [spelling === '--debug' ? '-v' : '--limit'],
      takesValue: false,
    }),
  });
  const app = new Application('app', { plugins: [hook] })
    .globalOption('verbose', { short: 'v', type: 'count', verbose: true })
    .option('limit', { type: 'string' })
    .action(({ out }) => out.print('ran'));
  await expect(run(app, ['--debug'])).resolves.toMatchObject({
    code: 2,
    stderr: expect.stringContaining('Unknown option "--debug"'),
  });
  await expect(run(app, ['--cap', 'argument'])).resolves.toMatchObject({
    code: 2,
    stderr: expect.stringContaining('Option "--limit" requires a value'),
  });
});

test.each([
  [['find', '--fields', 'name'], 'Unknown option "--fields"'],
  [['list', '--type=note'], 'Unknown option "--type"'],
  [['find', '--type'], 'Option "--type" requires a value. Supply a value after "--type".'],
  [['find', '--type', '--limit', '2'], 'Option "--type" requires a value.'],
  [['find', '--type', '--', 'word'], 'Option "--type" requires a value.'],
  [['find', '-z'], 'Unknown option "-z"'],
  [['find', '--=note'], 'Unknown option "--"'],
])('holds the normal fault for %j', async (argv, message) => {
  await expect(run(search(), argv)).resolves.toMatchObject({
    code: 2,
    stderr: expect.stringContaining(message),
    stdout: '',
  });
});

test('only a real local parse calls hooks and the first claim ends the calls', async () => {
  const seen: string[] = [];
  const first = plugin('first', {
    onUnknownOption({ spelling }) {
      seen.push(spelling);
      return spelling === '--direct' ? { takesValue: false } : undefined;
    },
  });
  const second = plugin('second', {
    onUnknownOption({ spelling }) {
      seen.push(`second:${spelling}`);
      return { remap: ['--limit=5'], takesValue: true };
    },
  });
  const app = new Application('app', { plugins: [first, second] })
    .globalOption('verbose', { aliases: ['details'], short: 'v', type: 'count', verbose: true })
    .option('root', { type: 'boolean' })
    .command(
      new Command('find')
        .option('limit', { type: 'string' })
        .option('all', { aliases: ['every'], type: 'boolean' })
        .argument('words', { variadic: true })
        .action(({ args, options, out }) =>
          out.print(JSON.stringify([options.limit, options.all, args.words])),
        ),
    );
  expect(locate(app.inspect(), ['find', '--direct', ''])).toEqual({ kind: 'none' });
  await expect(
    run(app, [
      'find',
      '--direct',
      'literal',
      '--every',
      '--details',
      '--other',
      '-5',
      '-v',
      '--',
      '--x',
    ]),
  ).resolves.toEqual({
    code: 0,
    stderr: '',
    stdout: '["5",true,["literal","--x"]]\n',
  });
  expect(seen).toEqual(['--direct', '--other', 'second:--other']);
  seen.length = 0;
  await expect(run(app, ['--root', 'find'])).resolves.toMatchObject({ code: 2 });
  await expect(run(app, ['--limit', '2', 'find'])).resolves.toMatchObject({ code: 2 });
  expect(seen).toEqual([]);
});

test('no hook hears an option only a group below declares, though the error names no Command', async () => {
  const hook = plugin('compat', { onUnknownOption: () => ({ takesValue: true }) });
  const app = new Application('app', { plugins: [hook] })
    .command(
      new Command('vault')
        .option('store', { type: 'string' })
        .command(new Command('list').action(() => {})),
    )
    .action(({ out }) => out.print('ran'));
  await expect(run(app, ['--store', 'x'])).resolves.toEqual({
    code: 2,
    stderr:
      'app: Unknown option "--store". Supply a declared option; prefix a hyphenated path with "./".\n',
    stdout: '',
  });
});

test('a hook hears an option only a group above declares when it follows the Command', async () => {
  const hook = plugin('compat', {
    onUnknownOption: ({ path }) =>
      path[1] === 'find' ? { remap: ['--limit=5'], takesValue: true } : undefined,
  });
  const app = new Application('app', { plugins: [hook] }).command(
    new Command('vault')
      .option('vault', { type: 'string' })
      .command(
        new Command('find')
          .option('limit', { type: 'string' })
          .action(({ options, out }) => out.print(options.limit ?? 'none')),
      )
      .command(new Command('list').action(() => {}))
      .command(new Command('status').option('vault', { type: 'string' }).action(() => {})),
  );
  await expect(run(app, ['vault', 'find', '--vault', 'x'])).resolves.toEqual({
    code: 0,
    stderr: '',
    stdout: '5\n',
  });
  await expect(run(app, ['vault', 'list', '--vault', 'x'])).resolves.toEqual({
    code: 2,
    stderr:
      'app: Command "vault list" does not take "--vault". Commands that take it: vault status.\n',
    stdout: '',
  });
  // Routing already read the group's own option, so no hook hears it.
  await expect(run(app, ['vault', '--vault', 'x', 'find'])).resolves.toEqual({
    code: 2,
    stderr:
      'app: Command "vault find" does not take "--vault". Commands that take it: vault status.\n',
    stdout: '',
  });
});

test('a hook can hold an application failure or reject a value on a flag', async () => {
  const app = new Application('app', {
    plugins: [
      plugin('legacy', {
        onUnknownOption({ spelling }) {
          if (spelling === '--retired') {
            return new InputError('This filter has retired. Use --eq.', []);
          }
          return { takesValue: false };
        },
      }),
    ],
  }).action(({ out }) => out.print('ran'));
  await expect(run(app, ['--retired'])).resolves.toEqual({
    code: 2,
    stderr: 'app: This filter has retired. Use --eq.\n',
    stdout: '',
  });
  await expect(run(app, ['--flag=bad'])).resolves.toMatchObject({
    code: 2,
    stderr: expect.stringContaining('Boolean option "--flag"'),
    stdout: '',
  });
});
