/*
 * Acceptance plan for option edits and attached sets
 * (docs/core/options.md#editing-a-sets-options, docs/core/plugin-contract.md#editing-a-plugins-options,
 * and docs/core/lifecycle-hooks.md#attaching-an-option-set).
 *
 * Every case runs an Application in process on a mock process, or reads the fault a call throws.
 *
 * - A set's edits. The option, its validator, and its groups follow the new name; the receiver is
 *   unchanged; edits key by declared name through a chain; one call swaps two names; the faults.
 * - One set, two routes. Applied directly and attached by a plugin, a set gives the same options.
 * - Placement. The default follows the contributor, a hook replaces it, and neither depends on
 *   installation order, an alias, or a name.
 * - A plugin's own names. Its middleware, routing reads, group calls, and remap words keep the
 *   declared name, while everyone else reads the public one.
 * - Faults. A collision names both owners, and an edit that matches nothing names its key.
 */
import { Application, Command, optionSet, plugin } from '@loomcli/core';
import type { AttachedCommand, MiddlewareContext, OptionSet, Plugin } from '@loomcli/core';
import { mockProcess } from '@loomcli/testing';
import { oneOf } from '@loomcli/validators';
import { describe, expect, it } from 'vite-plus/test';

/** One run on a mock process: its status and what it wrote. */
async function run(
  application: { run: (options: { process: ReturnType<typeof mockProcess> }) => Promise<number> },
  argv: string[],
) {
  const mock = mockProcess({ argv });
  const status = await application.run({ process: mock });
  return { status, stderr: mock.stderr.text, stdout: mock.stdout.text };
}

/** The exit code of one run. */
async function statusOf(...call: Parameters<typeof run>) {
  const { status } = await run(...call);
  return status;
}

/** What one run wrote to stdout. */
async function stdoutOf(...call: Parameters<typeof run>) {
  const { stdout } = await run(...call);
  return stdout;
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

const stampOptions = optionSet({
  'log-group': {
    description: 'Group related runs.',
    type: 'string',
    validate: oneOf(['build', 'deploy']),
  },
  stamp: { description: 'Label this run.', type: 'string' },
}).requires('log-group', 'stamp');

/** A plugin that places the stamp set by default. */
const stamp = () => plugin('@acme/stamp', { localOptions: stampOptions });

/** A Command whose action prints the options it read. */
const printing = (name: string) =>
  new Command(name).action(({ options, out }) => out.print(JSON.stringify(options)));

/** The public names of the local options at one path of an application's graph. */
function optionsAt(application: Pick<Application, 'inspect'>, ...path: string[]): string[] {
  let node = application.inspect().root;
  for (const name of path) {
    const child = node.children.find((entry) => entry.name === name);
    if (child === undefined) {
      throw new Error(`No Command ${name}.`);
    }
    node = child;
  }
  return node.options.map((option) => option.name);
}

/** A plugin whose always-active middleware hands its context to `read` before it continues. */
function reading(
  read: (context: MiddlewareContext) => Promise<void> | void,
  onCommandAttach: (command: AttachedCommand<never>) => AttachedCommand,
): Plugin<{}> {
  return plugin('@acme/reading', {
    middleware: {
      activate: 'always',
      load: () =>
        Promise.resolve({
          default: async (context: MiddlewareContext) => {
            await read(context);
            await context.next();
          },
        }),
    },
    onCommandAttach,
  });
}

/** Declares an option `format` over two names. */
const attachFormat = (command: AttachedCommand<never>) =>
  command.option('format', { type: 'string', validate: oneOf(['json', 'text']) });

/** A Command whose own `format` its action prints. */
const shows = () =>
  new Command('shows')
    .option('format', { type: 'string' })
    .action(({ options, out }) => out.print(options.format ?? 'none'));

/** A plugin that attaches `tag` to every action. */
const tagging = () =>
  plugin('@acme/tag', {
    onCommandAttach: (command) =>
      command.hasAction ? command.option('tag', { type: 'string' }) : command,
  });

/** The build faults of an application. */
const faultOf = (application: Pick<Application, 'check'>) =>
  application.check().map((fault) => fault.message);

/** The options one plugin gives a Command named `list`. */
const optionsOf = (installed: Plugin) =>
  optionsAt(new Application('notes', { plugins: [installed] }).command(printing('list')), 'list');

/** A Command whose argument is named `tag`. */
const withArgument = (installed: Plugin) =>
  new Application('notes', { plugins: [installed] }).command(
    new Command('list').argument('tag', {}).action(() => undefined),
  );

/** A plugin that attaches `format`, installed as `output`, and what its middleware read, in run order. */
function recording() {
  const seen: unknown[] = [];
  const installed = reading(async (context) => {
    seen.push({
      node: context.ownOption('format')?.name ?? null,
      own: context.ownOptions.format,
      routed: await context.routingOption('format'),
    });
  }, attachFormat).withOptions({ format: { name: 'output' } });
  return { installed, seen };
}

describe("a set's edits", () => {
  const labels = stampOptions.withOptions({ stamp: { name: 'label' } });
  const notes = new Application('notes').command(
    new Command('list')
      .options(labels)
      .action(({ options, out }) =>
        out.print(`${options.label ?? 'none'} ${options['log-group'] ?? 'none'}`),
      ),
  );

  it('the action reads the option under its new name', async () => {
    await expect(run(notes, ['list', '--label', 'ci', '--log-group', 'build'])).resolves.toEqual({
      status: 0,
      stderr: '',
      stdout: 'ci build\n',
    });
  });

  it('a requirement and a validator follow the renamed option', async () => {
    const lacking = await run(notes, ['list', '--log-group', 'build']);
    expect(lacking.status).toBe(2);
    expect(lacking.stderr).toBe(
      'notes: Option "--log-group" requires option "--label". Supply it as well, or remove "--log-group".\n',
    );
    const rejected = await run(notes, ['list', '--label', 'ci', '--log-group', 'other']);
    expect(rejected.status).toBe(2);
    expect(rejected.stderr).toContain('build, deploy');
  });

  it('the old spelling is unknown and the original set keeps it', async () => {
    await expect(statusOf(notes, ['list', '--stamp', 'ci'])).resolves.toBe(2);
    const plain = new Application('plain').command(
      new Command('list')
        .options(stampOptions)
        .action(({ options, out }) => out.print(options.stamp ?? '')),
    );
    await expect(stdoutOf(plain, ['list', '--stamp', 'ci'])).resolves.toBe('ci\n');
    await expect(run(plain, ['list', '--log-group', 'build'])).resolves.toMatchObject({
      stderr: expect.stringContaining('"--stamp"'),
    });
  });

  it('a chain keys each edit by the declared name, and keeps what it leaves out', () => {
    const chained = stampOptions
      .withOptions({ 'log-group': { name: 'group' }, stamp: { name: 'tag' } })
      .requiredTogether('tag', 'group')
      .withOptions({ stamp: { name: 'label' } });
    const node = new Application('notes')
      .command(new Command('list').options(chained).action(() => undefined))
      .inspect().root.children[0];
    expect(node?.options.map((option) => option.name)).toEqual(['group', 'label']);
    expect(node?.optionGroups).toEqual([
      { kind: 'requires', option: 'group', requires: ['label'] },
      { kind: 'requiredTogether', options: ['label', 'group'] },
    ]);
  });

  it('the declared name restores the option', () => {
    const restored = labels.withOptions({ stamp: { name: 'stamp' } });
    const app = new Application('notes').command(
      new Command('list').options(restored).action(() => undefined),
    );
    expect(optionsAt(app, 'list')).toEqual(['log-group', 'stamp']);
  });

  it('one call swaps two names', async () => {
    const range = optionSet({
      from: { type: 'string' },
      to: { type: 'string' },
    }).withOptions({ from: { name: 'to' }, to: { name: 'from' } });
    const app = new Application('swap').command(
      new Command('list')
        .options(range)
        .action(({ options, out }) => out.print(`${options.to} ${options.from}`)),
    );
    expect(optionsAt(app, 'list')).toEqual(['to', 'from']);
    await expect(stdoutOf(app, ['list', '--to', 'a', '--from', 'b'])).resolves.toBe('a b\n');
  });

  it('a name two options end with, an invalid name, and an unknown key fault at the call', () => {
    expect(thrown(() => stampOptions.withOptions({ stamp: { name: 'log-group' } }))).toContain(
      '@loomcli/core/option-declared-twice',
    );
    expect(thrown(() => stampOptions.withOptions({ stamp: { name: '--label' } }))).toContain(
      '@loomcli/core/declared-name',
    );
    const wide: OptionSet = stampOptions;
    const unmatched = thrown(() => wide.withOptions({ stmap: { name: 'label' } }));
    expect(unmatched).toContain('@loomcli/core/option-edit-unmatched');
    expect(unmatched).toContain(
      'An option set has an edit for option "stmap", which it does not declare.',
    );
  });

  it('a spelling another option holds is taken', () => {
    const aliased = optionSet({
      format: { aliases: ['output'], type: 'string' },
      view: { type: 'string' },
    });
    expect(thrown(() => aliased.withOptions({ view: { name: 'output' } }))).toContain(
      '@loomcli/core/spelling-taken',
    );
  });
});

describe('a set a plugin attaches', () => {
  it('gives a Command what applying the set gives it', async () => {
    const direct = new Application('notes').command(
      new Command('list')
        .options(stampOptions.withOptions({ stamp: { name: 'label' } }))
        .action(({ options, out }) => out.print(JSON.stringify(options))),
    );
    const attached = new Application('notes', {
      plugins: [stamp().withOptions({ stamp: { name: 'label' } })],
    }).command(printing('list'));
    const [one, other] = [direct, attached].map((app) => app.inspect().root.children[0]);
    expect(JSON.stringify(other?.options)).toBe(JSON.stringify(one?.options));
    expect(other?.optionGroups).toEqual(one?.optionGroups);
    for (const argv of [
      ['list', '--label', 'ci', '--log-group', 'build'],
      ['list', '--log-group', 'build'],
      ['list', '--label', 'ci', '--log-group', 'other'],
      ['list', '--stamp', 'ci'],
    ]) {
      await expect(run(attached, argv)).resolves.toEqual(await run(direct, argv));
    }
  });

  it('one plugin value serves two applications under different names', () => {
    const installed = stamp();
    const plain = new Application('plain', { plugins: [installed] }).command(printing('list'));
    const renamed = new Application('renamed', {
      plugins: [installed.withOptions({ stamp: { name: 'label' } })],
    }).command(printing('list'));
    for (const app of [plain, renamed, plain, renamed]) {
      expect(optionsAt(app, 'list')).toContain(app === plain ? 'stamp' : 'label');
    }
  });

  it("the set's edits apply first, then the plugin's in order, all keyed by the declared name", () => {
    const team = plugin('@acme/stamp', {
      localOptions: stampOptions.withOptions({ stamp: { name: 'tag' } }),
    });
    expect(optionsOf(team)).toEqual(['log-group', 'tag']);
    expect(
      optionsOf(
        team
          .withOptions({ 'log-group': { name: 'group' }, stamp: { name: 'mark' } })
          .withOptions({ stamp: { name: 'label' } }),
      ),
    ).toEqual(['group', 'label']);
  });

  it('a set can be built for the Command it goes to', async () => {
    const selection = plugin('@acme/selection', {
      onCommandAttach: (command) => {
        const [first, ...rest] = command.result?.views ?? [];
        return first === undefined
          ? command
          : command.attachOptions(
              optionSet({ format: { type: 'string', validate: oneOf([first, ...rest]) } }),
            );
      },
    }).withOptions({ format: { name: 'output' } });
    const text = { render: (value: string) => value };
    const app = new Application('notes', { plugins: [selection] })
      .command(printing('plain'))
      .command(
        new Command('show')
          .result<string>({ views: { detail: text } })
          .action(({ out }) => out.results('ok')),
      );
    expect(optionsAt(app, 'plain')).toEqual([]);
    await expect(statusOf(app, ['show', '--output', 'detail'])).resolves.toBe(0);
    await expect(statusOf(app, ['show', '--output', 'compact'])).resolves.toBe(2);
  });
});

describe('placement', () => {
  /** An application, its own nested Commands, and Commands two plugins contribute. */
  function placed(installed: Plugin, reverse: boolean) {
    const doctor = plugin('@acme/doctor', {
      commands: [
        new Command('doctor')
          .visibleAlias('dr')
          .command(printing('check'))
          .action(() => undefined),
      ],
    });
    const plugins = reverse ? [doctor, installed] : [installed, doctor];
    return new Application('demo', { plugins })
      .command(new Command('notes').command(printing('list')))
      .command(new Command('reports').command(printing('show')).action(() => undefined))
      .action(() => undefined);
  }
  const paths = [
    [],
    ['notes'],
    ['notes', 'list'],
    ['reports'],
    ['reports', 'show'],
    ['history'],
    ['doctor'],
    ['doctor', 'check'],
  ];
  const receiving = (application: Pick<Application, 'inspect'>) =>
    paths
      .filter((path) => optionsAt(application, ...path).includes('label'))
      .map((path) => path.join(' '));
  const withHook = (include: (command: AttachedCommand) => boolean) =>
    plugin('@acme/stamp', {
      commands: [printing('history')],
      localOptions: stampOptions,
      onCommandAttach: (command) =>
        include(command) ? command.attachOptions(stampOptions) : command,
    }).withOptions({ stamp: { name: 'label' } });
  const byDefault = plugin('@acme/stamp', {
    commands: [printing('history')],
    localOptions: stampOptions,
  }).withOptions({ stamp: { name: 'label' } });

  describe.each([false, true])('with the installation order reversed: %s', (reverse) => {
    it("the default is every action of the application's and the plugin's own", () => {
      const expected = ['', 'notes list', 'reports', 'reports show', 'history'];
      expect(receiving(placed(byDefault, reverse))).toEqual(expected);
      const written = withHook((command) => command.hasAction && command.otherPlugin === null);
      expect(receiving(placed(written, reverse))).toEqual(expected);
    });

    it('a hook can select one path, or include one other plugin or all of them', () => {
      expect(
        receiving(
          placed(
            withHook((command) => command.path.join(' ') === 'notes list'),
            reverse,
          ),
        ),
      ).toEqual(['notes list']);
      expect(
        receiving(
          placed(
            withHook((command) => command.otherPlugin === '@acme/doctor'),
            reverse,
          ),
        ),
      ).toEqual(['doctor', 'doctor check']);
      expect(
        receiving(
          placed(
            withHook((command) => command.hasAction),
            reverse,
          ),
        ),
      ).toHaveLength(7);
    });

    it('an alias reaches a Command the default skipped, and finds no option there', async () => {
      const app = placed(byDefault, reverse);
      await expect(statusOf(app, ['dr', 'check', '--label', 'ci'])).resolves.toBe(2);
    });
  });

  it("an application's Command follows its own origin, whatever its name", () => {
    const shared = printing('doctor');
    const owned = new Application('one', { plugins: [stamp()] }).command(shared);
    const contributed = new Application('two', {
      plugins: [stamp(), plugin('@acme/doctor', { commands: [shared] })],
    });
    expect(optionsAt(owned, 'doctor')).toEqual(['log-group', 'stamp']);
    expect(optionsAt(contributed, 'doctor')).toEqual([]);
  });

  it('a hook declared for another purpose places nothing', () => {
    const app = new Application('notes', {
      plugins: [
        plugin('@acme/stamp', {
          localOptions: stampOptions,
          onCommandAttach: (command) => command.option('extra', { type: 'string' }),
        }),
      ],
    }).command(printing('list'));
    expect(optionsAt(app, 'list')).toEqual(['extra']);
  });
});

describe("a plugin's own names", () => {
  it('its middleware reads the option by the declared name, beside one of that name', async () => {
    const { installed, seen } = recording();
    const app = new Application('reel', { plugins: [installed] }).command(shows());
    const outcome = await run(app, ['shows', '--format', '35mm', '--output', 'json']);
    expect(outcome).toEqual({ status: 0, stderr: '', stdout: '35mm\n' });
    expect(seen).toEqual([{ node: 'output', own: 'json', routed: undefined }]);
  });

  it('the value stands under a held fault and on a group, and the node when it was omitted', async () => {
    const { installed, seen } = recording();
    const app = new Application('reel', { plugins: [installed] }).command(shows());
    await expect(statusOf(app, ['shows', '--output', 'json', '--bogus'])).resolves.toBe(2);
    await expect(statusOf(app, ['--output', 'text'])).resolves.toBe(2);
    await expect(statusOf(app, ['shows'])).resolves.toBe(0);
    expect(seen).toEqual([
      { node: 'output', own: 'json', routed: undefined },
      { node: 'output', own: 'text', routed: undefined },
      { node: 'output', own: undefined, routed: undefined },
    ]);
  });

  it("an unknown command never answers with the application's option of the released name", async () => {
    const { installed, seen } = recording();
    const app = new Application('reel', { plugins: [installed] })
      .globalOption('format', { type: 'string' })
      .command(printing('shows'));
    await run(app, ['--format', '35mm', '--output', 'json', 'nope']);
    await run(app, ['--format', '35mm', 'nope']);
    expect(seen).toEqual([
      { node: 'output', own: undefined, routed: 'json' },
      { node: 'output', own: undefined, routed: undefined },
    ]);
  });

  it('a declared name means its own option even where it attached none', async () => {
    const seen: unknown[] = [];
    const installed = reading(
      async (context) => {
        seen.push(await context.routingOption('format'), context.ownOption('format'));
      },
      (command) => (command.hasAction ? attachFormat(command) : command),
    ).withOptions({ format: { name: 'output' } });
    const app = new Application('reel', { plugins: [installed] })
      .globalOption('format', { type: 'string' })
      .command(printing('shows'));
    await run(app, ['--format', '35mm', 'nope']);
    expect(seen).toEqual([undefined, null]);
  });

  it('a declared local option is its own even where its hook attached the set nowhere', async () => {
    const seen: unknown[] = [];
    const installed = plugin('@acme/scope', {
      localOptions: optionSet({ scope: { type: 'string' } }),
      middleware: {
        activate: 'always',
        load: () =>
          Promise.resolve({
            default: async (context: MiddlewareContext) => {
              seen.push(await context.routingOption('scope'));
              await context.next();
            },
          }),
      },
      onCommandAttach: (command) => command,
    });
    const app = new Application('notes', { plugins: [installed] })
      .globalOption('scope', { type: 'string' })
      .command(printing('list'));
    await run(app, ['--scope', 'all', 'nope']);
    expect(seen).toEqual([undefined]);
  });

  it("a group call names its own option by the declared name, and the author's by the public one", async () => {
    const guard = plugin('@acme/guard', {
      onCommandAttach: (command) =>
        command.options.includes('raw')
          ? command.option('format', { type: 'string' }).exclusive('format', 'raw')
          : command,
    }).withOptions({ format: { name: 'output' } });
    const app = new Application('reel', { plugins: [guard] }).command(
      new Command('shows')
        .option('format', { type: 'string' })
        .option('raw', { type: 'boolean' })
        .action(() => undefined),
    );
    expect(app.inspect().root.children[0]?.optionGroups).toEqual([
      { kind: 'exclusive', options: ['output', 'raw'] },
    ]);
    await expect(statusOf(app, ['shows', '--format', 'a', '--raw'])).resolves.toBe(0);
    await expect(statusOf(app, ['shows', '--output', 'a', '--raw'])).resolves.toBe(2);
  });

  it('a remap word written with the declared name reaches its own option', async () => {
    const shorthand = plugin('@acme/shorthand', {
      onCommandAttach: (command) =>
        command.hasAction ? command.option('format', { type: 'string' }) : command,
      onUnknownOption: ({ spelling }) =>
        spelling === '--json' ? { remap: ['--format=json'], takesValue: false } : undefined,
    }).withOptions({ format: { name: 'output' } });
    const app = new Application('reel', { plugins: [shorthand] }).command(
      new Command('shows')
        .option('format', { type: 'string' })
        .action(({ options, out }) => out.print(JSON.stringify(options))),
    );
    await expect(stdoutOf(app, ['shows', '--json'])).resolves.toBe('{"output":"json"}\n');
  });

  it('an invocation by name takes the public names together', async () => {
    const { installed } = recording();
    const app = new Application('reel', { plugins: [installed] }).command(printing('shows'));
    const path: readonly string[] = ['shows'];
    const outcome = await app.invoke(path, { options: { output: 'json' } });
    expect(outcome).toMatchObject({ output: '{"output":"json"}\n', status: 'completed' });
    const stale = await app.invoke(path, { options: { format: 'json' } });
    expect(stale.status).toBe('failed');
  });
});

describe('faults', () => {
  it('a renamed option that still collides names the Command, the name, and both owners', () => {
    const [local] = faultOf(
      new Application('notes', {
        plugins: [tagging().withOptions({ tag: { name: 'label' } })],
      }).command(new Command('list').option('label', { type: 'string' }).action(() => undefined)),
    );
    expect(local).toContain('@loomcli/core/option-declared-twice');
    expect(local).toContain(
      'Plugin "@acme/tag" declares option "tag", renamed "label", on Command "list", which is already declared as a local option.',
    );
    expect(local).toContain('Rename the option with withOptions()');
    const [other] = faultOf(
      new Application('notes', {
        plugins: [stamp(), tagging().withOptions({ tag: { name: 'stamp' } })],
      }).command(printing('list')),
    );
    expect(other).toContain('"@acme/tag"');
    expect(other).toContain('"@acme/stamp"');
  });

  it("a collision with another plugin's global option offers no rename of that option", () => {
    const [fault] = faultOf(
      new Application('notes', {
        plugins: [tagging(), plugin('@acme/global', { options: { tag: { type: 'string' } } })],
      }).command(printing('list')),
    );
    expect(fault).toContain(
      'Rename the option with withOptions(), or install one of the two plugins.',
    );
  });

  it('a rename resolves a collision with an argument', () => {
    expect(faultOf(withArgument(tagging()))[0]).toContain('@loomcli/core/name-shared-across-kinds');
    expect(faultOf(withArgument(tagging().withOptions({ tag: { name: 'label' } })))).toEqual([]);
  });

  it('one plugin cannot hold two options of one declared name', () => {
    const twice = plugin('@acme/twice', {
      onCommandAttach: (command) =>
        command.hasAction
          ? command
              .attachOptions(stampOptions.withOptions({ stamp: { name: 'label' } }))
              .option('stamp', { type: 'string' })
          : command,
    });
    expect(
      faultOf(new Application('notes', { plugins: [twice] }).command(printing('list')))[0],
    ).toContain('@loomcli/core/option-declared-twice');
    expect(
      thrown(() =>
        plugin('@acme/both', {
          localOptions: stampOptions.withOptions({ stamp: { name: 'label' } }),
          options: { stamp: { type: 'string' } },
        }),
      ),
    ).toContain('@loomcli/core/option-declared-twice');
  });

  it.each([
    ['a global option of its own', { stamp: { type: 'string' } }],
    ['another option it attached', {}],
  ] as const)('one name used twice by a plugin is its own fault: %s', (clause, options) => {
    const repeated = plugin('@acme/repeated', {
      onCommandAttach: (command) =>
        command.hasAction
          ? command.option('stamp', { type: 'string' }).attachOptions(stampOptions)
          : command,
      options,
    });
    const [fault] = faultOf(
      new Application('notes', { plugins: [repeated] }).command(printing('list')),
    );
    expect(fault).toContain(
      `Plugin "@acme/repeated" attaches option "stamp" to Command "list" and uses that name for ${clause}.`,
    );
    expect(fault).toContain('Declare one of the two options under another name in the plugin.');
  });

  it('an edit no Command received is a fault, and another owner never satisfies it', () => {
    const wide: Plugin = tagging();
    const [fault] = faultOf(
      new Application('notes', {
        plugins: [stamp(), wide.withOptions({ stamp: { name: 'label' } })],
      }).command(printing('list')),
    );
    expect(fault).toContain('@loomcli/core/option-edit-unmatched');
    expect(fault).toContain(
      'Plugin "@acme/tag" has an edit for option "stamp", which it adds nowhere in this application.',
    );
  });

  it('an argument a hook declares satisfies no edit', () => {
    const wide: Plugin = plugin('@acme/target', {
      onCommandAttach: (command) => (command.hasAction ? command.argument('target', {}) : command),
    });
    const [fault] = faultOf(
      new Application('notes', {
        plugins: [wide.withOptions({ target: { name: 'to' } })],
      }).command(printing('list')),
    );
    expect(fault).toContain('@loomcli/core/option-edit-unmatched');
  });

  it('an edit of a declared local set is no fault where the set went to no Command', () => {
    const app = new Application('notes', {
      plugins: [
        stamp().withOptions({ stamp: { name: 'label' } }),
        plugin('@acme/doctor', { commands: [printing('doctor')] }),
      ],
    });
    expect(faultOf(app)).toEqual([]);
  });

  it("a plugin's edit faults at the call for an invalid name, and at build for one name given twice", () => {
    expect(thrown(() => stamp().withOptions({ stamp: { name: 'a b' } }))).toContain(
      '@loomcli/core/declared-name',
    );
    const twice = stamp().withOptions({ 'log-group': { name: 'x' }, stamp: { name: 'x' } });
    const [fault] = faultOf(
      new Application('notes', { plugins: [twice] }).command(printing('list')),
    );
    expect(fault).toContain('@loomcli/core/option-declared-twice');
    expect(fault).toContain('Give each option a name of its own with withOptions().');
  });
});
