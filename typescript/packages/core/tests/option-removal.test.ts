/*
 * Acceptance plan for removing an option and adding extension values through an option edit
 * (docs/core/options.md#removing-an-option and docs/core/plugin-contract.md#a-removed-option).
 *
 * Every case runs an Application in process on a mock process, or reads the fault a call throws.
 *
 * - What a removal releases. Another owner takes the name, each spelling, the variable, the
 *   configuration key, the stdin claim, and the mark, and the graph keeps no trace.
 * - What the plugin reads. Each kind of option reads as omitted to middleware, a Command's action,
 *   a configuration source, a validator, a provider, a hook, and a linked input.
 * - A new owner of the name. The plugin never reads its value on a good run, under a held fault, on
 *   an unknown command, or in a nested call.
 * - Activation. A removed trigger activates nothing, and every other trigger still does.
 * - Groups. Each kind reduces for a set, a plugin's Command, and a hook's group, and a removal that
 *   leaves a rule nobody can satisfy is a fault.
 * - Finality. Only another removal may follow one, and the receiver keeps its option.
 * - Extension values. Each call adds a layer, in order, and each value is judged at the call.
 */
import {
  Application,
  Command,
  extension,
  InputError,
  missingInputError,
  optionSet,
  plugin,
  provider,
  readExtension,
  validateLinkedValue,
  validationContext,
} from '@loomcli/core';
import type {
  CommandNode,
  MiddlewareContext,
  OptionNode,
  OptionSet,
  OwnOptionValues,
  Plugin,
  PluginOptionValues,
  Provider,
  SourceContext,
  StandardSchemaV1,
} from '@loomcli/core';
import { format } from '@loomcli/plugins/format';
import { help } from '@loomcli/plugins/help';
import { mockProcess } from '@loomcli/testing';
import { describe, expect, it } from 'vite-plus/test';

interface Runnable {
  run: (options: { process: ReturnType<typeof mockProcess> }) => Promise<number>;
}

/** One run on a mock process: its status and what it wrote. */
async function run(
  application: Runnable,
  argv: string[],
  facts: { env?: Record<string, string>; stdin?: string } = {},
) {
  const mock = mockProcess({ argv, ...facts });
  const status = await application.run({ process: mock });
  return { status, stderr: mock.stderr.text, stdout: mock.stdout.text };
}

/** The Developer Diagnostic a call throws, or a note that it threw nothing. */
function thrown(declare: () => unknown): string {
  try {
    declare();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return 'nothing thrown';
}

/** The build faults of an application. */
const faultsOf = (application: Pick<Application, 'check'>) =>
  application.check().map((fault) => fault.message);

/** The child of a graph's root under one name. */
function childOf(application: Pick<Application, 'inspect'>, name: string): CommandNode {
  const child = application.inspect().root.children.find((entry) => entry.name === name);
  if (child === undefined) {
    throw new Error(`No Command ${name}.`);
  }
  return child;
}

const namesOf = (options: readonly OptionNode[]) => options.map((option) => option.name);
const nothing = () => undefined;

/** Records what each validator call reads, and answers with its value in upper case, or `NONE`. */
function recorded<Input = string>(calls: unknown[], name: string): StandardSchemaV1<Input, string> {
  return {
    '~standard': {
      validate: (value, options) => {
        const context = validationContext(options);
        calls.push({
          name: context?.input.name,
          of: name,
          phase: context?.phase,
          supplied: context?.phase === 'default' ? undefined : { ...context?.supplied.options },
          value,
        });
        return { value: typeof value === 'string' ? value.toUpperCase() : 'NONE' };
      },
      vendor: 'test',
      version: 1,
    },
  };
}

const ownOptions = {
  cache: { polarity: 'negative', type: 'boolean' },
  color: { polarity: 'both', type: 'boolean' },
  limit: { env: 'STAMP_LIMIT', type: 'string' },
  mode: { default: 'plain', env: 'STAMP_MODE', short: 'm', type: 'string' },
  sign: { type: 'boolean' },
  tags: { multiple: true, type: 'string' },
  trace: { short: 't', type: 'count' },
} as const;

/** What the plugin reads of options no invocation supplies. */
const omitted = {
  cache: true,
  color: false,
  limit: undefined,
  mode: 'plain',
  sign: false,
  tags: [],
  trace: 0,
};
const all = {
  cache: false,
  color: false,
  limit: false,
  mode: false,
  sign: false,
  tags: false,
  trace: false,
} as const;

interface Seen {
  middleware: unknown[];
  action: unknown[];
}

/** A plugin that records what its middleware and its Command's action read of every option. */
function stamps(seen: Seen) {
  return plugin('@acme/stamps', {
    commands: [
      new Command('stamps')
        .option('pair', { arity: 2, type: 'string' })
        .option('pairs', { arity: 2, multiple: true, type: 'string' })
        .option('input', { stdin: true, type: 'content' })
        .option('inputs', { multiple: true, type: 'content' })
        .action(({ options, ownOption, supplied }) => {
          seen.action.push({
            nodes: ['pair', 'mode'].map((name) => ownOption(name)),
            options,
            supplied: supplied.options,
          });
        }),
    ],
    middleware: {
      activate: 'always',
      load: () =>
        Promise.resolve({
          default: async (context: MiddlewareContext<typeof ownOptions>) => {
            seen.middleware.push({
              node: context.ownOption('mode'),
              options: context.options,
              own: context.ownOptions,
              routing: await context.routingOption('mode'),
              spellings: context.spellings,
            });
            await context.next();
          },
        }),
    },
    options: ownOptions,
  });
}

const fresh = (): Seen => ({ action: [], middleware: [] });
const localNames = { input: false, inputs: false, pair: false, pairs: false } as const;

describe('what a removal releases', () => {
  it('an application takes the name, the letter, the variable, and the mark', async () => {
    const marked = plugin('@acme/marked', {
      options: {
        hush: { quiet: true, short: 'q', type: 'count' },
        level: { env: 'KIT_LEVEL', short: 'l', type: 'count' },
        theme: { aliases: ['skin'], polarity: 'both', type: 'boolean' },
      },
    }).withOptions({ hush: false, level: false, theme: false });
    const app = new Application('kit', { plugins: [marked] })
      .globalOption('hush', { quiet: true, short: 'q', type: 'count' })
      .globalOption('level', { env: 'KIT_LEVEL', short: 'l', type: 'count' })
      .globalOption('skin', { aliases: ['no-theme', 'theme'], type: 'string' })
      .action(({ options, out }) => out.print(`${String(options.level)} ${String(options.skin)}`));
    expect(namesOf(app.inspect().globals)).toEqual(['hush', 'level', 'skin']);
    expect(JSON.stringify(app.inspect())).not.toContain('@acme/marked');
    await expect(run(app, ['-l', '--theme', 'dark'])).resolves.toMatchObject({
      stdout: '1 dark\n',
    });
    await expect(run(app, [], { env: { KIT_LEVEL: '3' } })).resolves.toMatchObject({
      stdout: '3 undefined\n',
    });
  });

  it('nothing supplies an unclaimed name, by any route', async () => {
    const seen = fresh();
    const app = new Application('kit', {
      plugins: [stamps(seen).withOptions({ ...all, ...localNames })],
    }).command(new Command('list').action(nothing));
    for (const word of ['--mode', '-m', '--no-cache', '--color', '--no-color', '--tags=a', '-t']) {
      const outcome = await run(app, ['list', word]);
      expect(outcome.status).toBe(2);
      expect(outcome.stderr).toContain('Unknown option');
    }
    const path: readonly string[] = ['stamps'];
    for (const name of ['mode', 'pair', 'input']) {
      const named = await app.invoke(path, { options: { [name]: 'x' } });
      expect(named.status === 'failed' && named.failure.message).toContain(
        `Unknown option "${name}"`,
      );
    }
    seen.action.length = 0;
    const env = { STAMP_LIMIT: '3', STAMP_MODE: 'fast' };
    await expect(run(app, ['stamps'], { env, stdin: 'piped' })).resolves.toMatchObject({
      status: 0,
    });
    expect(seen.action).toMatchObject([{ options: omitted }]);
  });

  it('another option takes the stdin claim of one removed from a set or a plugin', async () => {
    const source = optionSet({ file: { stdin: true, type: 'content' } });
    const read = new Command('read')
      .options(source.withOptions({ file: false }))
      .option('note', { stdin: true, type: 'content' })
      .action(async ({ options, out }) => out.print((await options.note?.text()) ?? 'none'));
    const attached = plugin('@acme/file', {
      localOptions: optionSet({ body: { stdin: true, type: 'content' } }),
    }).withOptions({ body: false });
    const app = new Application('kit', { plugins: [attached] }).command(read);
    await expect(run(app, ['read'], { stdin: 'piped' })).resolves.toMatchObject({
      stdout: 'piped\n',
    });
  });

  it('a set drops the option from the Command and its values', async () => {
    const paging = optionSet({
      limit: { short: 'l', type: 'string' },
      offset: { env: 'KIT_OFFSET', type: 'string' },
    });
    const app = new Application('kit').command(
      new Command('list')
        .options(paging.withOptions({ offset: false }))
        .option('offset', { short: 'o', type: 'boolean' })
        .action(({ options, out }) => out.print(JSON.stringify(options))),
    );
    expect(namesOf(childOf(app, 'list').options)).toEqual(['limit', 'offset']);
    const outcome = await run(app, ['list', '-o', '-l', '2'], { env: { KIT_OFFSET: '9' } });
    expect(JSON.parse(outcome.stdout)).toEqual({ limit: '2', offset: true });
  });
});

const bare = () => new Command('list').action(nothing);

describe('what the plugin reads', () => {
  it('reads every kind of option as an invocation that omits it gives', async () => {
    const plain = fresh();
    const removed = fresh();
    await run(new Application('kit', { plugins: [stamps(plain)] }).command(bare()), ['stamps']);
    const app = new Application('kit', {
      plugins: [stamps(removed).withOptions({ ...all, ...localNames })],
    }).command(bare());
    await run(app, ['stamps']);
    expect(removed.middleware).toEqual([
      {
        node: null,
        options: omitted,
        own: { ...omitted, input: undefined, inputs: [], pair: undefined, pairs: [] },
        routing: undefined,
        spellings: {},
      },
    ]);
    expect(removed.action).toEqual([
      {
        nodes: [null, null],
        options: { ...omitted, input: undefined, inputs: [], pair: undefined, pairs: [] },
        supplied: {},
      },
    ]);
    // The options the plugin keeps read the same, but for the stdin claim its `input` still holds.
    expect(plain.middleware).toMatchObject([{ options: omitted, own: { ...omitted, pairs: [] } }]);
  });

  it('validates a default once, and passes an omission to a validator that asks for it', async () => {
    const calls: unknown[] = [];
    const installed = plugin('@acme/judge', {
      commands: [
        new Command('show')
          .option('file', {
            type: 'string',
            validate: recorded<string | undefined>(calls, 'file'),
            validateOmitted: true,
          })
          .option('label', { type: 'string', validate: recorded(calls, 'label') })
          .action(({ options, out }) => out.print(JSON.stringify(options))),
      ],
      options: {
        mode: { default: 'plain', type: 'string', validate: recorded(calls, 'mode') },
      },
    }).withOptions({ file: false, mode: false });
    const app = new Application('kit', { plugins: [installed] })
      .globalOption('file', { type: 'string' })
      .globalOption('mode', { type: 'string' });
    const outcome = await run(app, ['show', '--file', 'APP', '--mode', 'APP', '--label', 'x']);
    expect(JSON.parse(outcome.stdout)).toEqual({ file: 'NONE', label: 'X', mode: 'PLAIN' });
    expect(calls).toEqual([
      { name: 'mode', of: 'mode', phase: 'default', supplied: undefined, value: 'plain' },
      {
        name: 'label',
        of: 'label',
        phase: 'invocation',
        supplied: { label: 'x' },
        value: 'x',
      },
      {
        name: 'file',
        of: 'file',
        phase: 'invocation',
        supplied: { label: 'x' },
        value: undefined,
      },
    ]);
  });

  it('an omission its validator rejects fails the run, and names the declared option', async () => {
    const needed: StandardSchemaV1<string | undefined, string> = {
      '~standard': {
        validate: (value) =>
          typeof value === 'string' ? { value } : { issues: [{ message: 'Name a region.' }] },
        vendor: 'test',
        version: 1,
      },
    };
    const installed = plugin('@acme/region', {
      commands: [
        new Command('sync')
          .option('region', { type: 'string', validate: needed, validateOmitted: true })
          .action(nothing),
      ],
    }).withOptions({ region: false });
    const app = new Application('kit', { plugins: [installed] }).globalOption('region', {
      type: 'string',
    });
    await expect(run(app, ['sync', '--region', 'west'])).resolves.toEqual({
      status: 2,
      stderr: 'kit: Option "region": Name a region.\n',
      stdout: '',
    });
  });

  it('a default its validator rejects is still the declaration fault, under the declared name', async () => {
    const reject: StandardSchemaV1<string, string> = {
      '~standard': {
        validate: () => ({ issues: [{ message: 'Use a level.' }] }),
        vendor: 'test',
        version: 1,
      },
    };
    const installed = plugin('@acme/level', {
      options: { level: { default: 'x', type: 'string', validate: reject } },
    }).withOptions({ level: false });
    const outcome = await run(new Application('kit', { plugins: [installed] }).action(nothing), []);
    expect(outcome.status).toBe(1);
    expect(outcome.stderr).toContain('Option "level" has an invalid default.');
  });
});

/** An application that declares a global option under each name the plugin gave up. */
const taken = (seen: Seen) =>
  new Application('kit', { plugins: [stamps(seen).withOptions({ ...all, ...localNames })] })
    .globalOption('mode', { env: 'STAMP_MODE', short: 'm', type: 'string' })
    .globalOption('tags', { type: 'boolean' })
    .globalOption('pair', { type: 'string' })
    .command(
      new Command('list')
        .option('limit', { env: 'STAMP_LIMIT', type: 'string' })
        .action(({ options, out }) => out.print(JSON.stringify(options))),
    )
    .command(
      new Command('nest').action(async ({ invoke }) => {
        const path: readonly string[] = ['stamps'];
        await invoke(path, { options: { mode: 'NESTED', pair: 'NESTED' } });
      }),
    );

describe('a new owner of the name', () => {
  const words = ['-m', 'APP', '--tags', '--pair', 'APP'];

  it("the application's action reads its own, and the plugin reads its omission", async () => {
    const seen = fresh();
    const outcome = await run(taken(seen), ['list', ...words, '--limit', 'APP']);
    expect(JSON.parse(outcome.stdout)).toEqual({
      limit: 'APP',
      mode: 'APP',
      pair: 'APP',
      tags: true,
    });
    expect(seen.middleware).toEqual([
      {
        node: null,
        options: { ...omitted, pair: 'APP' },
        own: omitted,
        routing: undefined,
        spellings: {},
      },
    ]);
  });

  it("the plugin's own Command never reads it, from argv, a variable, or a nested call", async () => {
    const own = { ...omitted, input: undefined, inputs: [], pair: undefined, pairs: [] };
    const seen = fresh();
    await run(taken(seen), ['stamps', ...words]);
    await run(taken(seen), ['stamps'], { env: { STAMP_MODE: 'APP' } });
    await run(taken(seen), ['nest']);
    expect(seen.action).toHaveLength(3);
    for (const read of seen.action) {
      expect(read).toEqual({ nodes: [null, null], options: own, supplied: {} });
    }
  });

  it.each([
    ['an unknown option', ['list', ...words, '--bogus'], omitted],
    ['a missing value', ['list', ...words, '--limit'], omitted],
    ['an unknown command', [...words, 'nope'], {}],
  ])('reads nothing of it under %s', async (_name, argv, own) => {
    const seen = fresh();
    const outcome = await run(taken(seen), argv);
    expect(outcome.status).toBe(2);
    expect(seen.middleware).toMatchObject([{ node: null, routing: undefined, spellings: {} }]);
    expect(JSON.stringify(seen.middleware)).not.toContain('"mode":"APP"');
    expect(seen.middleware).toHaveProperty('0.own', own);
  });

  it('a second installed plugin may contribute the name, and each reads its own', async () => {
    const seen: unknown[] = [];
    const reading = (identity: string) =>
      plugin(identity, {
        middleware: {
          activate: 'always',
          load: () =>
            Promise.resolve({
              default: async (context: MiddlewareContext) => {
                seen.push([identity, context.ownOptions]);
                await context.next();
              },
            }),
        },
        options: { mode: { default: identity, type: 'string' } },
      });
    const app = new Application('kit', {
      plugins: [
        reading('@acme/one').withOptions({ mode: false }),
        reading('@acme/two'),
        help(),
        format(),
      ],
    }).action(nothing);
    await run(app, ['--mode', 'typed']);
    expect(seen).toEqual([
      ['@acme/one', { mode: '@acme/one' }],
      ['@acme/two', { mode: 'typed' }],
    ]);
  });
});

describe('the other readers', () => {
  it('a question or a missing input names an option the Command no longer has', async () => {
    const asking = plugin('@acme/ask', {
      commands: [
        new Command('ask').option('target', { type: 'string' }).action((context) => {
          throw missingInputError(context, 'target');
        }),
        new Command('check').option('target', { type: 'string' }).action(async (context) => {
          const link = { message: 'Where?', option: 'target' } as const;
          const result = await validateLinkedValue(context, link, 'x');
          await context.out.print(JSON.stringify(result));
        }),
      ],
    }).withOptions({ target: false });
    const other = plugin('@acme/other', {
      onCommandAttach: (command) =>
        command.option('target', { type: 'string', validate: recorded([], 'other') }),
    });
    for (const plugins of [[asking], [asking, other]]) {
      const outcome = await run(new Application('kit', { plugins }), ['ask']);
      expect(outcome.status).toBe(1);
      expect(outcome.stderr).toContain('@loomcli/core/missing-input-name');
      expect(outcome.stderr).toContain('received option "target"');
    }
    const checked = await run(new Application('kit', { plugins: [asking, other] }), ['check']);
    expect(checked.stdout).toBe('{"value":"x"}\n');
  });

  it('a configuration source reads its own omission, and never asks for a removed option', async () => {
    const marked: StandardSchemaV1<true> = {
      '~standard': { validate: () => ({ value: true }), vendor: 'test', version: 1 },
    };
    const linked = extension('@acme/source/linked', { schema: marked, target: 'option' });
    const seen: unknown[] = [];
    const source = plugin('@acme/source', {
      extensions: [linked],
      options: { file: { default: 'kit.json', type: 'string' } },
      source: {
        binding: linked,
        load: () =>
          Promise.resolve({
            default: ({ options, ownOption, requests }: SourceContext) => {
              seen.push([options, ownOption('file'), namesOf(requests)]);
              return Promise.resolve({ level: { label: 'the file', value: 'set' } });
            },
          }),
      },
    }).withOptions({ file: false });
    const bound = plugin('@acme/bound', {
      options: { level: { extensions: [linked(true)], type: 'string' } },
    }).withOptions({ level: false });
    const base = new Application('kit', { plugins: [source, bound] }).globalOption('file', {
      type: 'string',
    });
    const app = base.action(({ options, out }) => out.print(JSON.stringify(options)));
    await expect(run(app, ['--file', 'mine'])).resolves.toHaveProperty(
      'stdout',
      '{"file":"mine"}\n',
    );
    expect(seen).toEqual([]);
    const again = base
      .globalOption('level', { extensions: [linked(true)], type: 'string' })
      .action(({ options, out }) => out.print(JSON.stringify(options)));
    await expect(run(again, ['--file', 'mine'])).resolves.toHaveProperty(
      'stdout',
      '{"file":"mine","level":"set"}\n',
    );
    expect(seen).toEqual([[{ file: 'kit.json' }, null, ['level']]]);
  });

  it('a provider that states its plugin reads the omission, and one that does not fails', async () => {
    const poolOptions = { url: { default: 'pg://local', type: 'string' } } as const;
    const stating: Provider<'pool', string, OwnOptionValues<typeof poolOptions>> = provider(
      'pool',
      {
        load: () =>
          Promise.resolve({
            default: ({ options, ownOption }) =>
              `${options.url} ${ownOption('url')?.name ?? 'none'}`,
          }),
        plugin: '@acme/pool',
      },
    );
    const silent: Provider<'raw', string, PluginOptionValues<typeof poolOptions>> = provider(
      'raw',
      {
        load: () => Promise.resolve({ default: ({ options }) => options.url }),
      },
    );
    const database: Plugin = plugin('@acme/pool', {
      commands: [
        new Command('migrate', { uses: [stating] }).action(({ out, provided }) =>
          out.print(provided.pool),
        ),
        new Command('raw', { uses: [silent] }).action(({ out, provided }) =>
          out.print(provided.raw),
        ),
      ],
      options: poolOptions,
    });
    const app = new Application('kit', {
      plugins: [database.withOptions({ url: false })],
    }).globalOption('url', { type: 'string' });
    const migrate = await run(app, ['migrate', '--url', 'mine']);
    expect(migrate.stdout).toBe('pg://local none\n');
    const raw = await run(app, ['raw', '--url', 'mine']);
    expect(raw.status).toBe(1);
    expect(raw.stderr.replaceAll(/\s+/gu, ' ')).toContain(
      'Provider "raw" reads option "url", which this application removed from plugin "@acme/pool".',
    );
  });

  it('a remap to a removed option leaves the word unknown, whoever took the name', async () => {
    const words = plugin('@acme/words', {
      commands: [new Command('report').option('layout', { type: 'string' }).action(nothing)],
      onUnknownOption: ({ spelling }) => {
        const remaps: Record<string, string> = {
          '--loud': '-l',
          '--tint': '--no-hue',
          '--wide': '--layout=wide',
        };
        const remap = remaps[spelling];
        return remap === undefined ? undefined : { remap: [remap], takesValue: false };
      },
      options: {
        hue: { polarity: 'both', type: 'boolean' },
        level: { short: 'l', type: 'count' },
      },
    }).withOptions({ hue: false, layout: false, level: false });
    const app = new Application('kit', { plugins: [words] })
      .globalOption('layout', { short: 'l', type: 'string' })
      .globalOption('hue', { polarity: 'both', type: 'boolean' });
    for (const word of ['--wide', '--loud', '--tint']) {
      const outcome = await run(app, ['report', word]);
      expect(outcome.status).toBe(2);
      expect(outcome.stderr).toContain(`Unknown option "${word}"`);
    }
  });

  it('a hook sees no removed option on the Command, and a failure hook finds no node', async () => {
    const listed: unknown[] = [];
    const attaching = plugin('@acme/attach', {
      onCommandAttach: (command) => {
        const next = command.option('stamp', { type: 'string' }).option('kept', { type: 'string' });
        listed.push(next.options);
        return next;
      },
      onFailure: (_failure, { ownOption }) => `stamp is ${ownOption('stamp')?.name ?? 'gone'}`,
    }).withOptions({ stamp: false });
    const app = new Application('kit', { plugins: [attaching] })
      .option('stamp', { type: 'boolean' })
      .action(nothing);
    await expect(run(app, ['--bogus'])).resolves.toMatchObject({
      stderr: expect.stringContaining('stamp is gone'),
    });
    expect(listed).toEqual([['stamp', 'kept']]);
    expect(app.inspect().root.options).toMatchObject([
      { name: 'stamp', type: 'boolean' },
      { name: 'kept' },
    ]);
  });
});

const tracing = (ran: string[], activate: 'always' | ('audit' | 'trace')[]) =>
  plugin('@acme/trace', {
    middleware: {
      activate,
      load: () =>
        Promise.resolve({
          default: async ({ next }: MiddlewareContext) => {
            ran.push('ran');
            await next();
          },
        }),
    },
    options: {
      audit: { env: 'KIT_AUDIT', type: 'boolean' },
      trace: { short: 't', type: 'count' },
    },
  }).withOptions({ audit: false });

describe('activation', () => {
  it.each([
    ['a removed sole trigger never runs it', ['audit'], ['--audit'], 0],
    ['another trigger still runs it', ['audit', 'trace'], ['-t'], 1],
    ['the name alone runs nothing', ['audit', 'trace'], ['--audit'], 0],
    ['an always-active one runs as before', 'always', [], 1],
  ] as const)('%s', async (_name, activate, argv, count) => {
    const ran: string[] = [];
    const installed = tracing(ran, activate === 'always' ? activate : [...activate]);
    const app = new Application('kit', { plugins: [installed] })
      .globalOption('audit', { env: 'KIT_AUDIT', type: 'boolean' })
      .action(nothing);
    await expect(run(app, [...argv], { env: { KIT_AUDIT: '1' } })).resolves.toHaveProperty(
      'status',
      0,
    );
    expect(ran).toHaveLength(count);
  });
});

/** The option set the group cases remove members from, one option of each value class. */
const members = () =>
  optionSet({
    json: { polarity: 'both', type: 'boolean' },
    level: { short: 'l', type: 'count' },
    yaml: { type: 'string' },
  });

/** One set with one group call, or several. */
type Grouping = (set: ReturnType<typeof members>) => OptionSet;

/** The application each owner of a group makes of it, with the removal the owner's user states. */
const owners: readonly [string, (group: Grouping, edits: Record<string, false>) => Application][] =
  [
    [
      'a set',
      (group, edits) =>
        new Application('kit').options(group(members()).withOptions(edits)).action(nothing),
    ],
    [
      "a plugin's Command",
      (group, edits) => {
        const held: Plugin = plugin('@acme/held', {
          commands: [new Command('list').options(group(members())).action(nothing)],
        });
        return new Application('kit', { plugins: [held.withOptions(edits)] });
      },
    ],
    [
      'an attached set',
      (group, edits) => {
        const held: Plugin = plugin('@acme/held', { localOptions: group(members()) });
        return new Application('kit', { plugins: [held.withOptions(edits)] }).command(
          new Command('list').action(nothing),
        );
      },
    ],
  ];

describe.each(owners)('the groups of %s', (owner, build) => {
  const groupsOf = (application: Application) => {
    const { root } = application.inspect();
    return owner === 'a set' ? root.optionGroups : childOf(application, 'list').optionGroups;
  };

  it.each<[string, Grouping, Record<string, false>, unknown[]]>([
    [
      'exclusive holds over two',
      (set) => set.exclusive('json', 'yaml', 'level'),
      { yaml: false },
      [{ kind: 'exclusive', options: ['json', 'level'] }],
    ],
    ['exclusive goes away below two', (set) => set.exclusive('json', 'yaml'), { yaml: false }, []],
    [
      'oneRequired holds over the members left',
      (set) => set.oneRequired('json', 'yaml', 'level'),
      { json: false },
      [{ kind: 'oneRequired', options: ['yaml', 'level'] }],
    ],
    [
      'oneRequired keeps its last member',
      (set) => set.oneRequired('json', 'yaml', 'level').exclusive('json', 'yaml', 'level'),
      { json: false, level: false },
      [{ kind: 'oneRequired', options: ['yaml'] }],
    ],
    [
      'requiredTogether goes away whole',
      (set) => set.requiredTogether('json', 'yaml'),
      { json: false, yaml: false },
      [],
    ],
    [
      'requires goes away with its option',
      (set) => set.requires('json', 'yaml'),
      { json: false },
      [],
    ],
    [
      'requires goes away with its option and what it needed',
      (set) => set.requires('json', 'yaml'),
      { json: false, yaml: false },
      [],
    ],
  ])('%s', (_name, group, edits, expected) => {
    const application = build(group, edits);
    expect(faultsOf(application)).toEqual([]);
    expect(groupsOf(application)).toEqual(expected);
  });

  it.each<[string, Grouping, Record<string, false>, string, string]>([
    [
      'every member of a oneRequired group',
      (set) => set.oneRequired('json', 'yaml'),
      { json: false, yaml: false },
      'json',
      'oneRequired',
    ],
    [
      'some of a requiredTogether group',
      (set) => set.requiredTogether('json', 'yaml', 'level'),
      { yaml: false },
      'yaml',
      'requiredTogether',
    ],
    [
      'an option a live requirement needs',
      (set) => set.requires('json', 'yaml', 'level'),
      { level: false },
      'level',
      'requires',
    ],
    [
      'the alternative to a member an exclusive group holds back',
      (set) => set.oneRequired('json', 'yaml').exclusive('json', 'level'),
      { yaml: false },
      'yaml',
      'oneRequired',
    ],
  ])('a removal of %s is a fault', (_name, group, edits, name, kind) => {
    const fault = thrown(() => build(group, edits).inspect());
    expect(fault).toContain('@loomcli/core/option-still-needed');
    expect(fault).toContain(
      owner === 'a set'
        ? `An option set has an edit that removes option "${name}", which a ${kind} group still needs.`
        : `Plugin "@acme/held" has an edit that removes option "${name}", which a ${kind} group of Command "list" still needs.`,
    );
    expect(fault).toContain(
      'Remove every option of the group that depends on it, or keep the option.',
    );
  });
});

describe('a required option', () => {
  it.each([
    ['required', { required: true, type: 'string' }],
    ['required without a terminal', { required: 'non-interactive', type: 'string' }],
    ['content with a minimum', { min: 1, multiple: true, type: 'content' }],
  ] as const)('a removal of one that is %s is a fault', (_name, config) => {
    const set: OptionSet = optionSet({ file: { type: 'string' }, stamp: config });
    const fault = thrown(() => set.withOptions({ stamp: false }));
    expect(fault).toContain('@loomcli/core/option-still-needed');
    expect(fault).toContain(
      'An option set has an edit that removes option "stamp", which is required.',
    );
    const declared: Plugin = plugin('@acme/stamp', {
      commands: [new Command('list').options(set).action(nothing)],
    });
    const named =
      'Plugin "@acme/stamp" has an edit that removes option "stamp", which Command "list" requires.';
    const construct = thrown(
      () => new Application('kit', { plugins: [declared.withOptions({ stamp: false })] }),
    );
    expect(construct).toContain(named);
    expect(construct).toContain('Keep the option, or turn off its CLI input and bind a source.');
    const attached = plugin('@acme/stamp', { localOptions: set }).withOptions({ stamp: false });
    const app = new Application('kit', { plugins: [attached] }).command(
      new Command('list').action(nothing),
    );
    expect(faultsOf(app)).toEqual([expect.stringContaining(named)]);
  });
});

const pairing = (edits: Record<string, false>) => {
  const held: Plugin = plugin('@acme/own', {
    commands: [new Command('list').option('json', { type: 'string' }).action(nothing)],
    onCommandAttach: (command) =>
      command.name === 'list'
        ? command.option('yaml', { type: 'string' }).requiredTogether('json', 'yaml')
        : command,
  });
  return new Application('kit', { plugins: [held.withOptions(edits)] });
};

describe("a hook's groups", () => {
  it("mix the plugin's removed option with the Command's own of that name", async () => {
    const mixing = plugin('@acme/mix', {
      onCommandAttach: (command) =>
        command
          .option('fields', { type: 'string' })
          .option('plain', { type: 'boolean' })
          .exclusive('fields', 'plain', 'title')
          .requires('fields', 'title'),
    }).withOptions({ fields: false });
    const app = new Application('kit', { plugins: [mixing] })
      .option('title', { type: 'string' })
      .option('fields', { type: 'string' })
      .action(({ options, out }) => out.print(options.fields ?? 'none'));
    expect(faultsOf(app)).toEqual([expect.stringContaining('share at least two options')]);
    const apart = plugin('@acme/apart', {
      onCommandAttach: (command) =>
        command
          .option('fields', { type: 'string' })
          .option('plain', { type: 'boolean' })
          .exclusive('fields', 'plain', 'title')
          .oneRequired('fields', 'plain', 'title'),
    }).withOptions({ fields: false });
    const built = new Application('kit', { plugins: [apart] })
      .option('title', { type: 'string' })
      .option('fields', { type: 'string' })
      .action(({ options, out }) => out.print(options.fields ?? 'none'));
    expect(built.inspect().root.optionGroups).toEqual([
      { kind: 'exclusive', options: ['plain', 'title'] },
      { kind: 'oneRequired', options: ['plain', 'title'] },
    ]);
    await expect(run(built, ['--fields', 'mine', '--plain'])).resolves.toMatchObject({
      status: 0,
      stdout: 'mine\n',
    });
  });

  it('name an option its own Command declared and the application removed', () => {
    expect(faultsOf(pairing({ json: false }))).toEqual([
      expect.stringContaining('which a requiredTogether group of Command "list" still needs.'),
    ]);
    const whole = pairing({ json: false, yaml: false });
    expect(childOf(whole, 'list')).toMatchObject({ optionGroups: [], options: [] });
  });

  it('name no option another plugin attached and the application removed', () => {
    const first = plugin('@acme/first', {
      onCommandAttach: (command) => command.option('json', { type: 'string' }),
    }).withOptions({ json: false });
    const second = plugin('@acme/second', {
      onCommandAttach: (command) =>
        command.option('yaml', { type: 'string' }).exclusive('json', 'yaml'),
    });
    const app = new Application('kit', { plugins: [first, second] }).action(nothing);
    expect(faultsOf(app)).toEqual([expect.stringContaining('undeclared local option "json"')]);
  });
});

const left = (edits: Readonly<Record<string, false>>) => {
  const set: OptionSet = members().oneRequired('json', 'yaml', 'level');
  return new Application('kit')
    .options(set.withOptions(edits))
    .action(({ out }) => out.print('ran'));
};

describe('a oneRequired group of one', () => {
  it.each([
    [
      'a Boolean',
      { level: false, yaml: false },
      'Option "--json" is required. Supply "--json" or "--no-json".',
      '--json',
      'json',
    ],
    [
      'a string',
      { json: false, level: false },
      'Option "--yaml" is required. Supply a value.',
      '--yaml',
      'yaml',
    ],
    [
      'a count',
      { json: false, yaml: false },
      'Option "--level" is required. Supply "--level".',
      '--level',
      'level',
    ],
  ] as const)(
    'reports %s alone, and keeps the shape',
    async (_kind, gone, line, spelling, name) => {
      const app = left(gone);
      await expect(run(app, [])).resolves.toEqual({
        status: 2,
        stderr: `kit: ${line}\n`,
        stdout: '',
      });
      const named = await app.invoke([], {});
      const failure = named.status === 'failed' ? named.failure : undefined;
      expect(failure?.message).toBe(`Option "${name}" is required. Supply a value.`);
      expect(failure instanceof InputError && failure.problems).toEqual([
        {
          inputs: [{ global: false, kind: 'option', name }],
          reason: 'oneRequired',
          spellings: [name],
          supplied: [],
        },
      ]);
      const word = name === 'yaml' ? [spelling, 'x'] : [spelling];
      await expect(run(app, word)).resolves.toMatchObject({ status: 0, stdout: 'ran\n' });
    },
  );

  it('points to the host where the option has no CLI input', async () => {
    const set = optionSet({
      json: { type: 'boolean' },
      yaml: { cli: false, env: 'KIT_YAML', type: 'boolean' },
    }).oneRequired('json', 'yaml');
    const app = new Application('kit').options(set.withOptions({ json: false })).action(nothing);
    await expect(run(app, [])).resolves.toHaveProperty(
      'stderr',
      'kit: Option "yaml" is required. Set "KIT_YAML" in the environment.\n',
    );
  });

  it('counts as a required option for an exclusive group declared after the removal', () => {
    const set = members().oneRequired('json', 'yaml').withOptions({ yaml: false });
    for (const declare of [
      () => set.exclusive('json', 'level'),
      () =>
        new Command('list')
          .options(set)
          .option('wide', { type: 'boolean' })
          .exclusive('json', 'wide'),
    ]) {
      const fault = thrown(declare);
      expect(fault).toContain('@loomcli/core/option-group');
      expect(fault).toContain('exclusive group contains required option "json".');
    }
  });

  it('stays whole when CLI input alone is turned off', () => {
    const set = optionSet({
      json: { type: 'boolean' },
      yaml: { env: 'KIT_YAML', type: 'boolean' },
    }).exclusive('json', 'yaml');
    const app = new Application('kit')
      .options(set.withOptions({ yaml: { cli: false } }))
      .action(nothing);
    expect(app.inspect().root.optionGroups).toEqual([
      { kind: 'exclusive', options: ['json', 'yaml'] },
    ]);
  });
});

const removedEarlier = (owner: string) =>
  `${owner} has an edit for option "stamp", which an earlier edit removed.`;

const setNames = (held: OptionSet) =>
  namesOf(new Application('kit').options(held).action(nothing).inspect().root.options);

const globalNames = (held: Plugin) =>
  namesOf(new Application('kit', { plugins: [held] }).action(nothing).inspect().globals);

describe('finality', () => {
  it('only another removal may follow one, and the receiver keeps the option', () => {
    const set: OptionSet = optionSet({ note: { type: 'string' }, stamp: { type: 'string' } });
    const gone = set.withOptions({ stamp: false });
    const again = gone.withOptions({ note: { name: 'stamp' }, stamp: false });
    expect([set, gone, again].map(setNames)).toEqual([['note', 'stamp'], ['note'], ['stamp']]);
    for (const held of [gone, again]) {
      for (const edit of [{ name: 'label' }, { cli: true }, {}]) {
        const fault = thrown(() => held.withOptions({ stamp: edit }));
        expect(fault).toContain('@loomcli/core/option-already-removed');
        expect(fault).toContain(removedEarlier('An option set'));
        expect(fault).toContain('Remove this edit, or derive from the value before the removal.');
      }
    }
  });

  it('holds for one plugin value installed twice, each as its application left it', () => {
    const installed: Plugin = plugin('@acme/stamp', { options: { stamp: { type: 'string' } } });
    const gone = installed.withOptions({ stamp: false });
    expect(thrown(() => gone.withOptions({ stamp: { name: 'label' } }))).toContain(
      removedEarlier('Plugin "@acme/stamp"'),
    );
    expect(globalNames(gone.withOptions({ stamp: false }))).toEqual([]);
    expect(globalNames(installed)).toEqual(['stamp']);
  });

  it("an option the plugin's author removed from a set is none of the plugin's", () => {
    const set = optionSet({ note: { type: 'string' }, stamp: { type: 'string' } });
    const dropped = set.withOptions({ stamp: false });
    const attached: Plugin = plugin('@acme/stamp', { localOptions: dropped });
    const applied: Plugin = plugin('@acme/stamp', {
      commands: [new Command('list').options(dropped).action(nothing)],
    });
    const live: Plugin = plugin('@acme/stamp', {
      commands: [new Command('list').options(dropped).action(nothing)],
      onCommandAttach: (command) =>
        command.name === null ? command.option('stamp', { type: 'string' }) : command,
    });
    const install = (held: Plugin) => new Application('kit', { plugins: [held] }).action(nothing);
    const rename = { stamp: { name: 'label' } };
    for (const held of [attached, applied, live]) {
      expect(faultsOf(install(held.withOptions({ stamp: false })))).toEqual([]);
    }
    expect(faultsOf(install(attached.withOptions(rename)))).toEqual([
      expect.stringContaining(removedEarlier('Plugin "@acme/stamp"')),
    ]);
    expect(thrown(() => install(applied.withOptions(rename)))).toContain(
      '@loomcli/core/option-already-removed',
    );
    expect(namesOf(install(live.withOptions(rename)).inspect().root.options)).toEqual(['label']);
    expect(namesOf(install(live.withOptions({ stamp: false })).inspect().root.options)).toEqual([]);
  });

  it('a removal whose key names no option of the plugin matches nothing', () => {
    const wide: Plugin = plugin('@acme/stamp', { options: { stamp: { type: 'string' } } });
    const app = new Application('kit', { plugins: [wide.withOptions({ stmap: false })] })
      .globalOption('stmap', { type: 'string' })
      .action(nothing);
    expect(faultsOf(app)).toEqual([expect.stringContaining('@loomcli/core/option-edit-unmatched')]);
  });

  it('a key two options of one Command share takes no removal, which could mean either', () => {
    const path = optionSet({ path: { type: 'string' } });
    const copying: Plugin = plugin('@acme/copy', {
      commands: [
        new Command('copy')
          .options(path.withOptions({ path: { name: 'from' } }))
          .options(path.withOptions({ path: { name: 'to' } }))
          .action(nothing),
      ],
    });
    const applied = thrown(
      () => new Application('kit', { plugins: [copying.withOptions({ path: false })] }),
    );
    expect(applied).toContain('@loomcli/core/option-declared-twice');
    const crossed: Plugin = plugin('@acme/copy', {
      commands: [
        new Command('copy').options(path.withOptions({ path: { name: 'from' } })).action(nothing),
      ],
      onCommandAttach: (command) =>
        command.name === 'copy' ? command.attachOptions(path) : command,
    });
    expect(
      faultsOf(new Application('kit', { plugins: [crossed.withOptions({ path: false })] })),
    ).toEqual([expect.stringContaining('@loomcli/core/option-declared-twice')]);
  });
});

describe('extension values', () => {
  const text: StandardSchemaV1<string, string> = {
    '~standard': {
      validate: (value) =>
        typeof value === 'string' && value !== ''
          ? { value: `<${value}>` }
          : { issues: [{ message: 'Use text.' }] },
      vendor: 'test',
      version: 1,
    },
  };
  const hint = extension('@acme/hint', { schema: text, target: 'option' });
  const note = extension('@acme/note', { collect: true, schema: text, target: 'option' });
  const carried = {
    stamp: { extensions: [hint('one'), note('a')], type: 'string' },
  } as const;
  const read = (option: OptionNode | undefined) =>
    option && [readExtension(option, hint), readExtension(option, note)];

  it('add one layer for each call, a set before a plugin', () => {
    const set = optionSet(carried)
      .withOptions({ stamp: { extensions: [note('b')] } })
      .withOptions({ stamp: { extensions: [hint('two'), note('c')], name: 'label' } });
    const applied = new Application('kit').options(set).action(nothing).inspect();
    expect(read(applied.root.options[0])).toEqual(['<two>', ['<a>', '<b>', '<c>']]);
    const edits = { stamp: { extensions: [note('d')] } };
    const attached: Plugin = plugin('@acme/stamp', { localOptions: set });
    const declared: Plugin = plugin('@acme/stamp', {
      commands: [new Command('list').options(set).action(nothing)],
    });
    for (const held of [attached, declared]) {
      const app = new Application('kit', {
        plugins: [held.withOptions(edits).withOptions({ stamp: { extensions: [hint('three')] } })],
      });
      const graph = held === attached ? app.command(new Command('list').action(nothing)) : app;
      expect(read(childOf(graph, 'list').options[0])).toEqual([
        '<three>',
        ['<a>', '<b>', '<c>', '<d>'],
      ]);
    }
    const global = plugin('@acme/stamp', { options: carried }).withOptions(edits);
    const [option] = new Application('kit', { plugins: [global] })
      .action(nothing)
      .inspect().globals;
    expect(read(option)).toEqual(['<one>', ['<a>', '<d>']]);
  });

  it('bind a source the option was not declared with', async () => {
    const yes: StandardSchemaV1<true> = {
      '~standard': { validate: () => ({ value: true }), vendor: 'test', version: 1 },
    };
    const linked = extension('@acme/source/linked', { schema: yes, target: 'option' });
    const source = plugin('@acme/source', {
      extensions: [linked],
      source: {
        binding: linked,
        load: () =>
          Promise.resolve({
            default: () => Promise.resolve({ stamp: { label: 'the file', value: 'set' } }),
          }),
      },
    });
    const set = optionSet({ stamp: { required: true, type: 'string' } }).withOptions({
      stamp: { cli: false, extensions: [linked(true)] },
    });
    const app = new Application('kit', { plugins: [source] })
      .options(set)
      .action(({ options, out }) => out.print(options.stamp));
    await expect(run(app, [])).resolves.toMatchObject({ status: 0, stdout: 'set\n' });
  });

  it('are judged at the call, for a set and for a plugin', () => {
    const copy = extension('@acme/hint', { schema: text, target: 'option' });
    const held: Plugin = plugin('@acme/stamp', { options: carried });
    for (const [edit, rule, owner] of [
      [
        (value: typeof hint, input: string) =>
          optionSet(carried).withOptions({ stamp: { extensions: [value(input)] } }),
        'invalid-extension-value',
        'An option set edit of option "stamp" holds an invalid "@acme/hint" value: Use text.',
      ],
      [
        (value: typeof hint, input: string) =>
          held.withOptions({ stamp: { extensions: [value(input)] } }),
        'invalid-extension-value',
        'Plugin "@acme/stamp" edit of option "stamp" holds an invalid "@acme/hint" value: Use text.',
      ],
    ] as const) {
      const fault = thrown(() => edit(hint, ''));
      expect(fault).toContain(`@loomcli/core/${rule}`);
      expect(fault).toContain(owner);
      expect(thrown(() => edit(copy, 'x'))).toContain('Extension "@acme/hint" is defined twice.');
    }
  });
});
