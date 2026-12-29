/*
 * Acceptance plan for edits of a plugin's global options and of the options its Commands declare
 * (docs/core/plugin-contract.md#editing-a-plugins-options and #a-plugins-own-names).
 *
 * Every case runs an Application in process on a mock process, or reads the fault a call throws. The
 * audit plugin offers no setting for its names, and the application takes the names it released.
 *
 * - One plugin value, two applications. Each graph holds its own names, however often it is read.
 * - Two owners of one name. Both values stay distinct from argv, from the environment, by name,
 *   under a held fault, and on an unknown command.
 * - Each reader of a plugin's own names. Middleware, activation, a configuration source, a hook, a
 *   Command's action, a validator, and a provider read the declared name.
 * - A provider that states no plugin. On the plugin's own Command, a read of a name the application
 *   released fails the run, and a copy or a listing of the options does not.
 * - Sets. The edit key is the set's key, and the action reads the name the set gave the option.
 * - Faults. A collision names both owners where the unedited one would throw, and an edit that
 *   matches nothing names its key.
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
  reportedSpelling,
  validationContext,
} from '@loomcli/core';
import type {
  ActionContext,
  CommandNode,
  Lifetime,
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
import { mockProcess } from '@loomcli/testing';
import { describe, expect, it } from 'vite-plus/test';

interface Runnable {
  run: (options: { process: ReturnType<typeof mockProcess> }) => Promise<number>;
}

/** One run on a mock process: its status and what it wrote. */
async function run(application: Runnable, argv: string[], env: Record<string, string> = {}) {
  const mock = mockProcess({ argv, env });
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

/** The node at one path of an application's graph. */
function nodeOf(application: Pick<Application, 'inspect'>, ...path: string[]): CommandNode {
  let node = application.inspect().root;
  for (const name of path) {
    const child = node.children.find((entry) => entry.name === name);
    if (child === undefined) {
      throw new Error(`No Command ${name}.`);
    }
    node = child;
  }
  return node;
}

const namesOf = (options: readonly OptionNode[]) => options.map((option) => option.name);

/** Accepts a value that ends in `.json`, and records what each call read. */
function jsonFile(calls: unknown[] = []): StandardSchemaV1<string, string> {
  return {
    '~standard': {
      validate: (value, options) => {
        const context = validationContext(options);
        calls.push({
          input: context?.input.name,
          publicName: context?.publicName,
          supplied: context?.phase === 'invocation' ? { ...context.supplied.options } : undefined,
        });
        return typeof value === 'string' && value.endsWith('.json')
          ? { value }
          : { issues: [{ message: `Name a .json file for ${context?.publicName ?? ''}.` }] };
      },
      vendor: 'test',
      version: 1,
    },
  };
}

type Read = (context: MiddlewareContext<typeof auditOptions>) => Promise<void> | void;

const auditOptions = {
  audit: { env: 'KIT_AUDIT', short: 'a', type: 'boolean' },
  level: { default: 'info', type: 'string' },
} as const;

/** What the audit plugin's Commands print of the options their actions read. */
const printed = ({
  options,
  supplied,
}: {
  options: Readonly<Record<string, unknown>>;
  supplied: ActionContext<unknown>['supplied'];
}) => JSON.stringify({ options, supplied: supplied.options });

/** A plugin with global options, a middleware, a Command, and a child, and no setting for a name. */
function audit(read: Read = () => undefined, activate: 'always' | ['audit'] = ['audit']) {
  return plugin('@acme/audit', {
    commands: [
      new Command('report')
        .option('config', { type: 'string' })
        .option('force', { short: 'f', type: 'boolean' })
        .command(
          new Command('send')
            .option('config', { type: 'string', validate: jsonFile() })
            .action(({ options, out, supplied }) => out.print(printed({ options, supplied }))),
        )
        .action(({ options, out, supplied }) => out.print(printed({ options, supplied }))),
    ],
    middleware: {
      activate,
      load: () =>
        Promise.resolve({
          default: async (context: MiddlewareContext<typeof auditOptions>) => {
            await read(context);
            await context.next();
          },
        }),
    },
    options: auditOptions,
  });
}

/** The audit plugin as the application installs it: every name it wants for itself released. */
const renamed = (read?: Read, activate?: 'always' | ['audit']) =>
  audit(read, activate).withOptions({
    audit: { name: 'trace' },
    config: { name: 'layout' },
    level: { name: 'detail' },
  });

/** An application that takes the released names `audit` and `config`. */
const kit = (read?: Read, activate?: 'always' | ['audit']) =>
  new Application('kit', { plugins: [renamed(read, activate)] })
    .globalOption('audit', { type: 'string' })
    .globalOption('config', { env: 'KIT_CONFIG', type: 'string' })
    .command(
      new Command('pack').action(({ options, out, supplied }) =>
        out.print(printed({ options, supplied })),
      ),
    );

describe('one plugin value in two applications', () => {
  it('each graph holds the names its application chose, on every read', () => {
    const installed = audit();
    const plain = new Application('plain', { plugins: [installed] }).command(
      new Command('pack').action(() => undefined),
    );
    const edited = new Application('kit', {
      plugins: [installed.withOptions({ audit: { name: 'trace' }, config: { name: 'layout' } })],
    }).command(new Command('pack').action(() => undefined));
    for (let reading = 0; reading < 2; reading += 1) {
      expect(namesOf(plain.inspect().globals)).toEqual(['audit', 'level']);
      expect(namesOf(nodeOf(plain, 'report').options)).toEqual(['config', 'force']);
      expect(namesOf(nodeOf(plain, 'report', 'send').options)).toEqual(['config']);
      expect(namesOf(edited.inspect().globals)).toEqual(['trace', 'level']);
      expect(namesOf(nodeOf(edited, 'report').options)).toEqual(['layout', 'force']);
      expect(namesOf(nodeOf(edited, 'report', 'send').options)).toEqual(['layout']);
    }
  });

  it('a rename keeps everything else the option declares, and no old spelling', async () => {
    const trace = kit()
      .inspect()
      .globals.find(({ name }) => name === 'trace');
    expect(trace).toMatchObject({
      env: ['KIT_AUDIT'],
      long: '--trace',
      name: 'trace',
      short: '-a',
      type: 'boolean',
    });
    const old = await run(kit(), ['report', '--level', 'debug']);
    expect(old.status).toBe(2);
    expect(old.stderr).toContain('"--level"');
  });

  it('the declared name restores the option, and the last name wins', () => {
    const chained = audit()
      .withOptions({ audit: { name: 'trace' }, level: { name: 'detail' } })
      .withOptions({ audit: { name: 'audit' }, level: { name: 'depth' } });
    const app = new Application('kit', { plugins: [chained] });
    expect(namesOf(app.inspect().globals)).toEqual(['audit', 'depth']);
  });

  it('one call swaps two names', async () => {
    const seen: unknown[] = [];
    const swapped = plugin('@acme/range', {
      middleware: {
        activate: ['from'],
        load: () =>
          Promise.resolve({
            default: async (context: MiddlewareContext) => {
              seen.push(context.ownOptions, context.spellings);
              await context.next();
            },
          }),
      },
      options: { from: { type: 'string' }, to: { type: 'string' } },
    }).withOptions({ from: { name: 'to' }, to: { name: 'from' } });
    const app = new Application('swap', { plugins: [swapped] }).action(({ options, out }) =>
      out.print(`${String(options.from)} ${String(options.to)}`),
    );
    const outcome = await run(app, ['--to', 'a', '--from', 'b']);
    expect(outcome).toMatchObject({ status: 0, stdout: 'b a\n' });
    expect(seen).toEqual([
      { from: 'a', to: 'b' },
      { from: '--to', to: '--from' },
    ]);
  });
});

describe('two owners of one name', () => {
  it("the application's action reads both values, from argv and by name", async () => {
    const expected = {
      options: { audit: 'Ada', config: 'release', detail: 'debug', trace: true },
      supplied: { audit: 'Ada', config: 'release', detail: 'debug', trace: true },
    };
    const words = ['--audit', 'Ada', '--config', 'release', '--trace', '--detail', 'debug'];
    const outcome = await run(kit(), ['pack', ...words]);
    expect(outcome.status).toBe(0);
    expect(JSON.parse(outcome.stdout)).toEqual(expected);
    const named = await kit().invoke(['pack'], {
      options: { audit: 'Ada', config: 'release', detail: 'debug', trace: true },
    });
    expect(named.status).toBe('completed');
    expect(named.status === 'completed' && JSON.parse(named.output)).toEqual(expected);
  });

  it("the plugin's action reads its own option where both owners supply `config`", async () => {
    const outcome = await run(kit(), ['report', '--config', 'release', '--layout', 'wide.txt']);
    expect(outcome.status).toBe(0);
    const { options, supplied } = JSON.parse(outcome.stdout);
    expect(options).toEqual({ audit: false, config: 'wide.txt', force: false, level: 'info' });
    expect(supplied).toEqual({ config: 'wide.txt' });
  });

  it("the application's value never answers for the plugin's omitted option", async () => {
    const outcome = await run(kit(), ['report', '--config', 'release', '--audit', 'Ada']);
    const { options, supplied } = JSON.parse(outcome.stdout);
    expect(options).toEqual({ audit: false, force: false, level: 'info' });
    expect(supplied).toEqual({});
  });

  it('an environment variable still fills the option declared with it', async () => {
    const env = { KIT_AUDIT: '1', KIT_CONFIG: 'release' };
    const outcome = await run(kit(), ['pack'], env);
    expect(JSON.parse(outcome.stdout).options).toMatchObject({ config: 'release', trace: true });
  });

  it('a call by name refuses a declared name nobody holds, and a caller uses public names', async () => {
    const path: readonly string[] = ['report'];
    const stale = await kit().invoke(path, { options: { level: 'debug' } });
    expect(stale.status).toBe('failed');
    const named = await kit().invoke(path, { options: { config: 'release', layout: 'wide' } });
    expect(named.status === 'completed' && JSON.parse(named.output).options.config).toBe('wide');
  });

  it("the middleware reads its own options beside the application's", async () => {
    const seen: unknown[] = [];
    const app = kit((context) => {
      seen.push({
        node: context.ownOption('audit')?.name,
        options: context.options,
        own: context.ownOptions,
        request: context.request?.options,
        spellings: context.spellings,
      });
    });
    await run(app, ['report', '--audit', 'Ada', '--config', 'release', '--trace', '--layout', 'w']);
    expect(seen).toEqual([
      {
        node: 'trace',
        options: { audit: true, config: 'release', level: 'info' },
        own: { audit: true, config: 'w', force: false, level: 'info' },
        request: { force: false, layout: 'w' },
        spellings: { audit: '--trace' },
      },
    ]);
  });

  it('both stay distinct under a held validation fault and a held structural fault', async () => {
    const seen: unknown[] = [];
    const app = kit((context) => {
      seen.push([context.ownOptions, context.ownOption('config')?.name]);
    });
    const rejected = await run(app, ['report', 'send', '--config', 'c', '--layout', 'x', '-a']);
    expect(rejected.status).toBe(2);
    expect(rejected.stderr).toBe('kit: Option "--layout": Name a .json file for layout.\n');
    const bogus = await run(app, [
      'report',
      'send',
      '--trace',
      '--config',
      'c',
      '--layout',
      'x.json',
      '--bogus',
    ]);
    expect(bogus.status).toBe(2);
    expect(seen).toEqual([
      [{ audit: true, level: 'info' }, 'layout'],
      [{ audit: true, config: 'x.json', level: 'info' }, 'layout'],
    ]);
  });

  it('both stay distinct on an unknown command', async () => {
    const seen: unknown[] = [];
    const app = kit(async (context) => {
      seen.push([
        await context.routingOption('audit'),
        await context.routingOption('config'),
        await context.routingOption('trace'),
      ]);
    }, 'always');
    const words = ['--audit', 'Ada', '--config', 'release', '--trace', 'nope'];
    await run(app, words);
    await run(app, ['--audit', 'Ada', 'nope']);
    await run(app, ['report', '--layout', 'wide', 'nope']);
    expect(seen).toEqual([
      // `config` is an option the plugin's own Command declares, so the root has none.
      [true, undefined, true],
      [undefined, undefined, undefined],
      [undefined, 'wide', undefined],
    ]);
  });
});

describe("another plugin's option on a plugin's Command", () => {
  const paper = plugin('@acme/paper', {
    commands: [
      new Command('report').action(({ options, out }) => out.print(JSON.stringify(options))),
    ],
    options: { format: { type: 'string' } },
  });
  const encoder = plugin('@acme/encoder', {
    onCommandAttach: (command) => command.option('format', { type: 'string' }),
  });

  it.each([
    ['the global option', [paper.withOptions({ format: { name: 'stock' } }), encoder], '--stock'],
    ['the attached one', [paper, encoder.withOptions({ format: { name: 'output' } })], '--format'],
  ])(
    'shares its declared name once the application renames %s',
    async (_renamed, plugins, spelling) => {
      const app = new Application('kit', { plugins });
      const ran = await run(app, ['report', spelling, 'A4']);
      expect(ran).toEqual({ status: 0, stderr: '', stdout: '{"format":"A4"}\n' });
    },
  );

  it("is still refused where the plugin's own set takes its own global's name", async () => {
    const stamps = optionSet({ stamp: { type: 'string' } }).withOptions({
      stamp: { name: 'label' },
    });
    const own = plugin('@acme/own', {
      commands: [new Command('report').action(() => undefined)],
      onCommandAttach: (command) => command.attachOptions(stamps),
      options: { label: { type: 'string' } },
    }).withOptions({ label: { name: 'tag' } });
    const ran = await run(new Application('kit', { plugins: [own] }), ['report']);
    expect(ran.status).toBe(1);
    expect(ran.stderr).toContain('uses that name for a global option of its own');
  });
});

describe('activation', () => {
  it('a host fill wakes the middleware, and neither a default nor the released name does', async () => {
    let woken = 0;
    const app = kit(() => {
      woken += 1;
    });
    await run(app, ['pack', '--audit', 'Ada']);
    await run(app, ['pack']);
    expect(woken).toBe(0);
    await run(app, ['pack'], { KIT_AUDIT: '0' });
    await run(app, ['pack', '--trace']);
    expect(woken).toBe(2);
  });

  it('a renamed option with a default wakes nothing until a tier supplies it', async () => {
    let woken = 0;
    const leveled = plugin('@acme/level', {
      middleware: {
        activate: ['level'],
        load: () =>
          Promise.resolve({
            default: async (context: MiddlewareContext) => {
              woken += 1;
              await context.next();
            },
          }),
      },
      options: { level: { default: 'info', env: 'KIT_LEVEL', type: 'string' } },
    }).withOptions({ level: { name: 'detail' } });
    const app = new Application('kit', { plugins: [leveled] }).action(() => undefined);
    await run(app, []);
    expect(woken).toBe(0);
    await run(app, [], { KIT_LEVEL: 'info' });
    expect(woken).toBe(1);
  });
});

describe('ownOption', () => {
  it('finds an option on another Command, and nothing another owner declared', async () => {
    const seen: unknown[] = [];
    const app = kit((context) => {
      const report = nodeOf({ inspect: () => context.graph }, 'report');
      seen.push(
        context.ownOption('config')?.name ?? null,
        context.ownOption('config', report)?.name,
        context.ownOption('audit', report)?.name,
        context.ownOption('trace'),
        report.options.includes(context.ownOption('force', report) ?? report.options[0]!),
      );
    }, 'always');
    await run(app, ['pack']);
    expect(seen).toEqual([null, 'layout', 'trace', null, true]);
  });

  it("a plugin's action finds its own options, and an application's the ones it reads", async () => {
    const seen: unknown[] = [];
    const installed = plugin('@acme/own', {
      commands: [
        new Command('mine').option('config', { type: 'string' }).action(({ graph, ownOption }) => {
          seen.push([
            ownOption('config')?.name,
            ownOption('level')?.name,
            ownOption('audit'),
            ownOption('config', nodeOf({ inspect: () => graph }, 'pack')),
          ]);
        }),
      ],
      options: { level: { type: 'string' } },
    }).withOptions({ config: { name: 'layout' }, level: { name: 'detail' } });
    const app = new Application('kit', { plugins: [installed] })
      .globalOption('audit', { type: 'string' })
      .command(
        new Command('pack').option('to', { type: 'string' }).action(({ graph, ownOption }) => {
          seen.push([
            ownOption('to')?.name,
            ownOption('detail')?.name,
            ownOption('audit')?.name,
            ownOption('level'),
            ownOption('layout', nodeOf({ inspect: () => graph }, 'mine'))?.name,
          ]);
        }),
      );
    await run(app, ['mine']);
    await run(app, ['pack']);
    expect(seen).toEqual([
      ['layout', 'detail', null, null],
      ['to', 'detail', 'audit', null, 'layout'],
    ]);
  });
});

describe('validators', () => {
  it('read declared names, and the name an operator knows', async () => {
    const calls: unknown[] = [];
    const installed = plugin('@acme/files', {
      commands: [
        new Command('open')
          .argument('target', { validate: jsonFile(calls) })
          .option('config', { type: 'string', validate: jsonFile(calls) })
          .action(() => undefined),
      ],
      options: { root: { type: 'string', validate: jsonFile(calls) } },
    }).withOptions({ config: { name: 'layout' }, root: { name: 'base' } });
    const app = new Application('kit', { plugins: [installed] }).globalOption('config', {
      type: 'string',
      validate: jsonFile(calls),
    });
    const argv = ['open', 't.json', '--config', 'c.json', '--layout', 'l.json', '--base', 'b.json'];
    await expect(run(app, argv)).resolves.toMatchObject({ status: 0 });
    const own = { config: 'l.json', root: 'b.json' };
    expect(calls).toEqual([
      {
        input: 'config',
        publicName: 'config',
        supplied: { base: 'b.json', config: 'c.json', layout: 'l.json' },
      },
      { input: 'root', publicName: 'base', supplied: own },
      { input: 'target', publicName: 'target', supplied: own },
      { input: 'config', publicName: 'layout', supplied: own },
    ]);
  });

  it('a default is judged under the declared name too', async () => {
    const calls: unknown[] = [];
    const installed = plugin('@acme/files', {
      options: { root: { default: 'r.json', type: 'string', validate: jsonFile(calls) } },
    }).withOptions({ root: { name: 'base' } });
    await run(
      new Application('kit', { plugins: [installed] }).action(() => undefined),
      [],
    );
    expect(calls).toEqual([{ input: 'root', publicName: 'base', supplied: undefined }]);
  });
});

/** Accepts any value, and records what the call read under `target`. */
const reading = (seen: unknown[]): StandardSchemaV1<string, string> => ({
  '~standard': {
    validate: (value, options) => {
      const context = validationContext(options);
      if (context?.phase === 'invocation') {
        seen.push([context.supplied.options.target, context.supplied.args.target]);
      }
      return { value: String(value) };
    },
    vendor: 'test',
    version: 1,
  },
});

/** A plugin whose Command and whose hook hold `target`, renamed, beside the application's own. */
const deploying = (seen: unknown[]) =>
  new Application('kit', {
    plugins: [
      plugin('@acme/deploy', {
        commands: [
          new Command('deploy').option('target', { type: 'string' }).action(() => undefined),
        ],
        onCommandAttach: (command) =>
          command.name === 'pack' ? command.option('target', { type: 'string' }) : command,
        options: { note: { type: 'string', validate: reading(seen) } },
      }).withOptions({ target: { name: 'place' } }),
    ],
  })
    .globalOption('target', { type: 'string' })
    .command(new Command('pack').action(() => undefined))
    .command(new Command('list').action(() => undefined));

describe("a validator beside an application's option under the released name", () => {
  const words = ['--note', 'n', '--target', 'APP'];

  it.each([
    ['its Command declares it', 'deploy', []],
    ['its Command declares it, under an unknown option', 'deploy', ['--bogus']],
    ['its Command declares it, under a surplus argument', 'deploy', ['extra']],
    ['its Command declares it, under a repeated option', 'deploy', ['--place', 'again']],
    ['its hook attached it', 'pack', []],
    ['its hook attached it, under an unknown option', 'pack', ['--bogus']],
  ])('reads its own option where %s', async (_name, command, tail) => {
    const seen: unknown[] = [];
    const outcome = await run(deploying(seen), [command, ...words, '--place', 'OWN', ...tail]);
    expect(outcome.status).toBe(tail.length === 0 ? 0 : 2);
    expect(seen).not.toEqual([]);
    expect(seen).not.toContainEqual(['APP', undefined]);
  });

  it("reads the application's where the plugin has no such option", async () => {
    const seen: unknown[] = [];
    const outcome = await run(deploying(seen), ['list', ...words, '--bogus']);
    expect(outcome.status).toBe(2);
    expect(seen).toEqual([['APP', undefined]]);
  });
});

describe('a configuration source', () => {
  const marked: StandardSchemaV1<true> = {
    '~standard': { validate: () => ({ value: true }), vendor: 'test', version: 1 },
  };
  const linked = extension('@acme/source/linked', { schema: marked, target: 'option' });

  it('reads its own options by declared names, and answers requests by public ones', async () => {
    const seen: unknown[] = [];
    const source = plugin('@acme/source', {
      extensions: [linked],
      options: { file: { type: 'string' } },
      source: {
        binding: linked,
        load: () =>
          Promise.resolve({
            default: (context: SourceContext) => {
              seen.push({
                file: context.ownOption('file')?.name,
                none: context.ownOption('level'),
                options: context.options,
                requests: namesOf(context.requests),
              });
              return Promise.resolve(
                Object.fromEntries(
                  context.requests.map(({ name }) => [name, { label: 'the file', value: name }]),
                ),
              );
            },
          }),
      },
    }).withOptions({ file: { name: 'settings' } });
    const other = plugin('@acme/log', {
      commands: [
        new Command('show')
          .option('level', { extensions: [linked(true)], type: 'string' })
          .action(({ options, out }) => out.print(String(options.level))),
      ],
    }).withOptions({ level: { name: 'detail' } });
    const app = new Application('kit', { plugins: [source, other] }).globalOption('file', {
      type: 'string',
    });
    const outcome = await run(app, ['show', '--file', 'mine', '--settings', 'theirs']);
    expect(outcome).toMatchObject({ status: 0, stdout: 'detail\n' });
    expect(seen).toEqual([
      { file: 'settings', none: null, options: { file: 'theirs' }, requests: ['detail'] },
    ]);
  });
});

describe('hooks', () => {
  it("a group names the Command's own option by its declared name", () => {
    const installed = plugin('@acme/group', {
      commands: [
        new Command('report').option('config', { type: 'string' }).action(() => undefined),
      ],
      onCommandAttach: (command) =>
        command.name === 'report'
          ? command.option('plain', { type: 'boolean' }).exclusive('config', 'plain')
          : command,
    }).withOptions({ config: { name: 'layout' }, plain: { name: 'bare' } });
    const app = new Application('kit', { plugins: [installed] });
    expect(nodeOf(app, 'report').optionGroups).toEqual([
      { kind: 'exclusive', options: ['layout', 'bare'] },
    ]);
  });

  it("a remap word reaches the plugin's global option and its Command's", async () => {
    const installed = plugin('@acme/words', {
      commands: [
        new Command('report')
          .option('config', { type: 'string' })
          .action(({ options, out }) => out.print(JSON.stringify(options))),
      ],
      onUnknownOption: ({ spelling }) =>
        spelling === '--wide'
          ? { remap: ['--config=wide', '--no-color-words', '--level=debug'], takesValue: false }
          : undefined,
      options: {
        'color-words': { polarity: 'both', type: 'boolean' },
        level: { type: 'string' },
      },
    }).withOptions({
      'color-words': { name: 'tint' },
      config: { name: 'layout' },
      level: { name: 'detail' },
    });
    const app = new Application('kit', { plugins: [installed] })
      .globalOption('config', { type: 'string' })
      .globalOption('level', { type: 'string' });
    const outcome = await run(app, ['report', '--wide']);
    expect(outcome.stderr).toBe('');
    expect(JSON.parse(outcome.stdout)).toEqual({
      'color-words': false,
      config: 'wide',
      level: 'debug',
    });
  });

  it('a failure hook spells its option as the application does', async () => {
    const installed = plugin('@acme/hint', {
      commands: [
        new Command('report').option('config', { type: 'string' }).action(() => undefined),
      ],
      onFailure: (_failure, { graph, ownOption }) => {
        const option = ownOption('audit');
        const config = ownOption('config', nodeOf({ inspect: () => graph }, 'report'));
        return option === null || config === null
          ? undefined
          : `Add ${reportedSpelling(option)} or ${reportedSpelling(config)}.`;
      },
      options: { audit: { type: 'boolean' } },
    }).withOptions({ audit: { name: 'trace' }, config: { name: 'layout' } });
    const app = new Application('kit', { plugins: [installed] })
      .globalOption('audit', { type: 'string' })
      .action(() => undefined);
    const outcome = await run(app, ['--bogus']);
    expect(outcome.stderr).toContain('Add --trace or --layout.');
  });
});

/** A plugin whose Command always reports its option missing. */
const asking = () =>
  plugin('@acme/ask', {
    commands: [
      new Command('ask').option('target', { type: 'string' }).action((context) => {
        throw missingInputError(context, 'target');
      }),
    ],
  });

describe('a missing input', () => {
  it('is found by the name the action reads, and reported by the public one', async () => {
    const app = new Application('kit', {
      plugins: [asking().withOptions({ target: { name: 'dest' } })],
    }).globalOption('target', { type: 'string' });
    const outcome = await run(app, ['ask', '--target', 'mine']);
    expect(outcome).toMatchObject({
      status: 2,
      stderr: 'kit: Option "--dest" is required when input is not interactive. Supply a value.\n',
    });
    const path: readonly string[] = ['ask'];
    const named = await app.invoke(path, {});
    const failure = named.status === 'failed' ? named.failure : undefined;
    expect(failure).toBeInstanceOf(InputError);
    expect(failure instanceof InputError && failure.problems).toEqual([
      {
        input: { global: false, kind: 'option', name: 'dest' },
        reason: 'missing',
        spelling: 'dest',
      },
    ]);
  });

  it('a global option is no local option of the Command, whoever asks', async () => {
    const app = new Application('kit').globalOption('level', { type: 'string' }).command(
      new Command('ask').action((context) => {
        throw missingInputError(context, 'level');
      }),
    );
    const outcome = await run(app, ['ask']);
    expect(outcome.status).toBe(1);
    expect(outcome.stderr).toContain('@loomcli/core/missing-input-name');
  });
});

describe("a plugin's provider", () => {
  const poolOptions = { url: { type: 'string' } } as const;
  type PoolOptions = typeof poolOptions;
  interface Opened {
    readonly name: string | undefined;
    readonly url: string | undefined;
  }
  const pool: Provider<'pool', Opened, OwnOptionValues<PoolOptions>, 'persistent'> = provider(
    'pool',
    {
      lifetime: 'persistent',
      load: () =>
        Promise.resolve({
          default: ({ options, ownOption }) => ({ name: ownOption('url')?.name, url: options.url }),
        }),
      plugin: '@acme/pool',
    },
  );
  const plainUrl: Provider<'plainUrl', Opened, { url: string | undefined }> = provider('plainUrl', {
    load: () =>
      Promise.resolve({
        default: ({ options, ownOption }) => ({ name: ownOption('url')?.name, url: options.url }),
      }),
  });
  const database = () =>
    plugin('@acme/pool', {
      commands: [
        new Command('migrate', { uses: [pool] }).action(({ out, provided }) =>
          out.print(JSON.stringify(provided.pool)),
        ),
      ],
      options: poolOptions,
    });

  it("reads the plugin's options by declared names beside the application's", async () => {
    const app = new Application('kit', {
      plugins: [database().withOptions({ url: { name: 'database-url' } })],
    })
      .globalOption('url', { type: 'string' })
      .command(
        new Command('get', { uses: [pool, plainUrl] }).action(({ out, provided }) =>
          out.print(JSON.stringify([provided.pool, provided.plainUrl])),
        ),
      );
    const words = ['--url', 'mine', '--database-url', 'theirs'];
    const get = await run(app, ['get', ...words]);
    expect(JSON.parse(get.stdout)).toEqual([
      { name: 'database-url', url: 'theirs' },
      { name: 'url', url: 'mine' },
    ]);
    const migrate = await run(app, ['migrate', ...words]);
    expect(JSON.parse(migrate.stdout)).toEqual({ name: 'database-url', url: 'theirs' });
  });
});

const databaseOptions = {
  'database-url': { type: 'string' },
  schema: { type: 'string' },
} as const;
type Reads = PluginOptionValues<typeof databaseOptions>;
type Reading = (context: { options: Reads }) => string;
const readUrl: Reading = ({ options }) => options['database-url'] ?? 'DEFAULT';

/** An application whose plugin ships `migrate` over a provider written before option edits. */
function migrating(
  open: Reading,
  names: Record<string, { name: string }> = { 'database-url': { name: 'db' } },
  lifetime: Lifetime = 'ephemeral',
) {
  const load = () => Promise.resolve({ default: open });
  const brief: Provider<'pool', string, Reads> = provider('pool', { load });
  const lasting: Provider<'pool', string, Reads, 'persistent'> = provider('pool', {
    lifetime: 'persistent',
    load,
  });
  const pool: Provider<'pool', string, Reads, Lifetime> =
    lifetime === 'persistent' ? lasting : brief;
  const migrate = new Command('migrate', { uses: [pool] })
    .command(
      new Command('status', { uses: [pool] }).action(({ out, provided }) =>
        out.print(provided.pool),
      ),
    )
    .action(({ out, provided }) => out.print(provided.pool));
  const database: Plugin = plugin('@acme/database', {
    commands: [migrate],
    options: databaseOptions,
  });
  return new Application('kit', { plugins: [database.withOptions(names)] });
}

const sentences = [
  '@loomcli/core/provider-plugin',
  'PROVIDER STATES NO PLUGIN',
  'Provider "pool" reads option "database-url", which this application renamed "db" for plugin "@acme/database".',
  "State plugin: '@acme/database' on the provider, so it reads the plugin's options by the names the plugin declares.",
];
/** The run's diagnostic as one line, whatever its width wrapped. */
const flat = (text: string) => text.replaceAll(/\s+/gu, ' ');

describe('a provider that states no plugin', () => {
  it.each([
    ['its Command', ['migrate'], 'ephemeral'],
    ['a Command below it', ['migrate', 'status'], 'ephemeral'],
    ['its Command, for a persistent value', ['migrate'], 'persistent'],
  ] as const)('fails the run from %s at the read of a released name', async (_name, path, life) => {
    const outcome = await run(migrating(readUrl, undefined, life), [...path, '--db', 'pg://prod']);
    expect(outcome.status).toBe(1);
    expect(outcome.stdout).toBe('');
    for (const part of sentences) {
      expect(flat(outcome.stderr)).toContain(part);
    }
  });

  it("fails a persistent value a nested run needs under another owner's outermost run", async () => {
    const app = migrating(readUrl, undefined, 'persistent').command(
      new Command('serve').action(async ({ invoke, out }) => {
        const path: readonly string[] = ['migrate'];
        const nested = await invoke(path, { options: { db: 'pg://prod' } });
        return out.print(nested.status === 'failed' ? nested.failure.message : nested.status);
      }),
    );
    const outcome = await run(app, ['serve']);
    expect(outcome.stdout).toContain(sentences[2]);
  });

  it('fails too where another option holds the released name', async () => {
    const app = migrating(readUrl).globalOption('database-url', { type: 'string' });
    const outcome = await run(app, ['migrate', '--db', 'theirs', '--database-url', 'mine']);
    expect(outcome.status).toBe(1);
    expect(flat(outcome.stderr)).toContain(sentences[2]);
    const swapped = migrating(readUrl, {
      'database-url': { name: 'schema' },
      schema: { name: 'database-url' },
    });
    const swap = await run(swapped, ['migrate', '--schema', 'pg://prod']);
    expect(swap.status).toBe(1);
    expect(flat(swap.stderr)).toContain('which this application renamed "schema"');
  });

  it('a copy or a listing of the options faults nothing, and holds no released name', async () => {
    const app = migrating(({ options }) =>
      JSON.stringify([{ ...options }, Object.keys(options), Object.entries(options).length]),
    ).globalOption('database-url', { type: 'string' });
    const outcome = await run(app, ['migrate', '--db', 'theirs', '--database-url', 'mine']);
    expect(outcome.stderr).toBe('');
    expect(JSON.parse(outcome.stdout)).toEqual([{ db: 'theirs' }, ['schema', 'db'].toSorted(), 2]);
  });

  it('reads every other name, and an unedited plugin reads as before', async () => {
    const schema = await run(
      migrating(({ options }) => options.schema ?? 'none'),
      ['migrate', '--schema', 'public'],
    );
    expect(schema).toEqual({ status: 0, stderr: '', stdout: 'public\n' });
    const plain = await run(migrating(readUrl, {}), ['migrate', '--database-url', 'pg://prod']);
    expect(plain).toEqual({ status: 0, stderr: '', stdout: 'pg://prod\n' });
    const kept = await run(migrating(readUrl, { 'database-url': { name: 'database-url' } }), [
      'migrate',
    ]);
    expect(kept.stdout).toBe('DEFAULT\n');
  });

  it("reads the public names on an application's own Command", async () => {
    const plain: Provider<'plain', string, { 'database-url': string | undefined }> = provider(
      'plain',
      { load: () => Promise.resolve({ default: ({ options }) => options['database-url'] ?? '' }) },
    );
    const app = migrating(readUrl)
      .globalOption('database-url', { type: 'string' })
      .command(
        new Command('get', { uses: [plain] }).action(({ out, provided }) =>
          out.print(provided.plain),
        ),
      );
    const outcome = await run(app, ['get', '--db', 'theirs', '--database-url', 'mine']);
    expect(outcome.stdout).toBe('mine\n');
  });
});

/** Every reader of a plugin whose Command and whose attached set hold two options under `path`. */
const crossed = (command: OptionSet, attached: OptionSet, seen: unknown[]) =>
  plugin('@acme/crossed', {
    commands: [
      new Command('move')
        .options(command)
        .option('note', { type: 'string', validate: jsonFile(seen) })
        .command(new Command('all').action(() => undefined))
        .action(({ options, out }) => out.print(JSON.stringify(options))),
    ],
    middleware: {
      activate: 'always',
      load: () =>
        Promise.resolve({
          default: async (context: MiddlewareContext) => {
            const { ownOption, ownOptions } = context;
            seen.push(
              { path: ownOptions.path, to: ownOptions.to },
              [ownOption('path')?.name, ownOption('to')?.name],
              [await context.routingOption('path'), await context.routingOption('to')],
            );
            await context.next();
          },
        }),
    },
    onCommandAttach: (attaching) => {
      const held = attaching.attachOptions(attached);
      return attaching.name === 'move' ? held.exclusive('path', 'note') : held;
    },
    onUnknownOption: ({ spelling }) =>
      spelling === '--here' ? { remap: ['--path=H'], takesValue: false } : undefined,
  });

describe('a set inside a plugin Command', () => {
  const target = optionSet({ path: { type: 'string' } });
  const copying = () =>
    plugin('@acme/copy', {
      commands: [
        new Command('copy')
          .options(target.withOptions({ path: { name: 'from' } }))
          .options(target.withOptions({ path: { name: 'to' } }))
          .action(({ options, out }) => out.print(`${options.from ?? ''} ${options.to ?? ''}`)),
      ],
    });
  const single = (read: (context: MiddlewareContext) => void = () => undefined) =>
    plugin('@acme/single', {
      commands: [
        new Command('one')
          .options(target.withOptions({ path: { name: 'from' } }))
          .action(({ options, out, ownOption }) =>
            out.print(`${options.from ?? ''} ${ownOption('from')?.name ?? 'none'}`),
          ),
      ],
      middleware: {
        activate: 'always',
        load: () =>
          Promise.resolve({
            default: async (context: MiddlewareContext) => {
              read(context);
              await context.next();
            },
          }),
      },
    });

  it("is edited by the set's key, and its action reads the name the set gave", async () => {
    const seen: unknown[] = [];
    const app = new Application('kit', {
      plugins: [
        single((context) => {
          seen.push(context.ownOptions, context.ownOption('path')?.name);
        }).withOptions({ path: { name: 'source' } }),
      ],
    });
    expect(namesOf(nodeOf(app, 'one').options)).toEqual(['source']);
    const outcome = await run(app, ['one', '--source', 'a']);
    expect(outcome.stdout).toBe('a source\n');
    expect(seen).toEqual([{ path: 'a' }, 'source']);
  });

  it('one edit reaches the set a plugin attaches and the set its Command applies', () => {
    const both = plugin('@acme/both', {
      commands: [new Command('mine').options(target).action(() => undefined)],
      onCommandAttach: (command) =>
        command.name === 'pack' ? command.attachOptions(target) : command,
    }).withOptions({ path: { name: 'where' } });
    const app = new Application('kit', { plugins: [both] }).command(
      new Command('pack').action(() => undefined),
    );
    expect(namesOf(nodeOf(app, 'mine').options)).toEqual(['where']);
    expect(namesOf(nodeOf(app, 'pack').options)).toEqual(['where']);
  });

  const moved = target.withOptions({ path: { name: 'to' } });

  it.each([
    ['the plugin attaches it renamed', target, moved],
    ['its Command applies it renamed', moved, target],
  ])(
    "two options under one key go by their sets' names where %s",
    async (_name, command, attached) => {
      const seen: unknown[] = [];
      const app = new Application('kit', { plugins: [crossed(command, attached, seen)] });
      const outcome = await run(app, ['move', '--path', 'P', '--to', 'T']);
      expect(outcome.stderr).toBe('');
      const names = ['path', 'to'];
      expect(seen).toEqual([{ path: 'P', to: 'T' }, names, [undefined, undefined]]);
      seen.length = 0;
      const unknown = await run(app, ['move', '--path', 'P', '--to', 'T', 'nope']);
      expect(unknown.status).toBe(2);
      expect(seen.at(-1)).toEqual(['P', 'T']);
      seen.length = 0;
      await run(app, ['move', '--here', '--to', 'T']);
      expect(seen[0]).toEqual({ path: 'H', to: 'T' });
      seen.length = 0;
      await run(app, ['move', '--to', 'T', '--note', 'n.json']);
      expect(seen[0]).toMatchObject({ supplied: { note: 'n.json', path: undefined, to: 'T' } });
      const grouped = await run(app, ['move', '--path', 'P', '--note', 'n.json']);
      expect(grouped.status).toBe(2);
      expect(grouped.stderr).toContain('--path');
      expect(grouped.stderr).toContain('--note');
      const wide: Plugin = crossed(command, attached, seen);
      const edited = wide.withOptions({ path: { name: 'where' } });
      const [fault = ''] = faultsOf(new Application('kit', { plugins: [edited] }));
      expect(fault).toContain('@loomcli/core/option-declared-twice');
    },
  );

  it('two options under one key build unedited, and an edit of the key cannot tell them apart', async () => {
    const app = new Application('kit', { plugins: [copying()] });
    const outcome = await run(app, ['copy', '--from', 'a', '--to', 'b']);
    expect(outcome.stdout).toBe('a b\n');
    const fault = thrown(
      () =>
        new Application('kit', {
          plugins: [copying().withOptions({ path: { name: 'where' } })],
        }),
    );
    expect(fault).toContain('@loomcli/core/option-declared-twice');
    expect(fault).toContain('"@acme/copy"');
    expect(fault).toContain('option "path"');
    expect(fault).toContain('Command "copy"');
  });
});

describe('faults', () => {
  it("a renamed global option meets the application's at its call, and names both owners", () => {
    const app = new Application('kit', { plugins: [renamed()] });
    const fault = thrown(() => app.globalOption('trace', { type: 'string' }));
    expect(fault).toContain('@loomcli/core/option-declared-twice');
    expect(fault).toContain(
      'Option "trace" is declared by plugin "@acme/audit" as option "audit", renamed "trace", and as a global option.',
    );
    expect(fault).toContain(
      'Rename the option with withOptions(), rename the global option, or omit the plugin.',
    );
  });

  it("an application's global option meets the option a plugin's Command declares", () => {
    const app = new Application('kit', { plugins: [renamed()] });
    const fault = thrown(() => app.globalOption('layout', { type: 'string' }));
    expect(fault).toContain(
      'Option "layout" is declared as a global option and by plugin "@acme/audit" as option "config", renamed "layout", on Command "report".',
    );
    expect(fault).toContain('Rename the option with withOptions(), rename the global option');
  });

  it('two plugins that end with one name fault where the application is constructed', () => {
    const other = plugin('@acme/trace', { options: { trace: { type: 'boolean' } } });
    const fault = thrown(() => new Application('kit', { plugins: [renamed(), other] }));
    expect(fault).toContain('"@acme/audit"');
    expect(fault).toContain('"@acme/trace"');
    expect(fault).toContain(
      'Rename the option with withOptions(), or install one of the two plugins.',
    );
  });

  it('a spelling collision names the declared and the public name', () => {
    const app = new Application('kit', { plugins: [renamed()] });
    const fault = thrown(() => app.globalOption('all', { short: 'a', type: 'boolean' }));
    expect(fault).toContain(
      'Option spelling "-a" is used by plugin "@acme/audit" option "audit", renamed "trace", and the global option "all".',
    );
  });

  it('a call judges a name and no collision, which waits for the constructor', () => {
    const wide: Plugin = audit();
    expect(thrown(() => wide.withOptions({ audit: { name: '--trace' } }))).toContain(
      '@loomcli/core/declared-name',
    );
    const same = audit().withOptions({ audit: { name: 'x' }, level: { name: 'x' } });
    expect(thrown(() => new Application('kit', { plugins: [same] }))).toContain(
      '@loomcli/core/option-declared-twice',
    );
    const resolved = same.withOptions({ level: { name: 'y' } });
    expect(namesOf(new Application('kit', { plugins: [resolved] }).inspect().globals)).toEqual([
      'x',
      'y',
    ]);
  });

  it('options on separate Commands may take one name in one call', () => {
    const separate = plugin('@acme/separate', {
      commands: [
        new Command('add').option('force', { type: 'boolean' }).action(() => undefined),
        new Command('drop').option('purge', { type: 'boolean' }).action(() => undefined),
      ],
    }).withOptions({ force: { name: 'yes' }, purge: { name: 'yes' } });
    const app = new Application('kit', { plugins: [separate] });
    expect(faultsOf(app)).toEqual([]);
    expect(namesOf(nodeOf(app, 'drop').options)).toEqual(['yes']);
  });

  it('a key the plugin adds nowhere is named, whoever else declares it', () => {
    const wide: Plugin = audit();
    const app = new Application('kit', {
      plugins: [wide.withOptions({ stmap: { name: 'label' } })],
    }).globalOption('stmap', { type: 'string' });
    const [fault] = faultsOf(app);
    expect(fault).toContain('@loomcli/core/option-edit-unmatched');
    expect(fault).toContain(
      'Plugin "@acme/audit" has an edit for option "stmap", which it adds nowhere in this application.',
    );
  });

  it("a key that is only another edit's new name matches nothing", () => {
    const tagging: Plugin = plugin('@acme/tag', {
      onCommandAttach: (command) => command.option('tag', { type: 'string' }),
    });
    const app = new Application('kit', {
      plugins: [tagging.withOptions({ mark: { name: 'other' }, tag: { name: 'mark' } })],
    }).command(new Command('pack').action(() => undefined));
    const [fault = ''] = faultsOf(app);
    expect(fault).toContain('@loomcli/core/option-edit-unmatched');
    expect(fault).toContain('option "mark"');
  });

  it("the plugin's Command stays the value an application cannot attach again", () => {
    const shared = new Command('doctor').option('config', { type: 'string' }).action(() => {});
    const installed = plugin('@acme/doctor', { commands: [shared] }).withOptions({
      config: { name: 'layout' },
    });
    const app = new Application('kit', { plugins: [installed] });
    expect(thrown(() => app.command(new Command('tools').command(shared)))).toContain(
      '@loomcli/core/command-attached-twice',
    );
  });
});
