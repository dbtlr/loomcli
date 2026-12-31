/*
 * Acceptance plan for the short spelling and alias lists an option edit changes
 * (docs/core/options.md#what-an-edit-changes and
 * docs/core/plugin-contract.md#editing-a-plugins-options).
 *
 * Every case runs an Application in process on a mock process, or reads the fault a call throws.
 *
 * - What an edit states. Each property merges alone: the last value wins, an omitted or undefined one
 *   survives, the two alias lists are independent, and a rename invents no alias.
 * - One option still. Every spelling an edit leaves counts, collects, repeats, or replaces.
 * - One batch. Letters swap and move between options, plugins and the application at once.
 * - Short-only and marked options. What each cannot take is a declaration fault.
 * - Collisions. An edited alias or letter meets the ordinary checks, whoever owns the other side.
 * - A plugin's remap words. A word means the plugin's option by each letter, alias and set name its
 *   code gave the option, whatever the application's edit left of them.
 * - Projections. The graph holds what the edits left, and no alias is a key of invoke().
 */
import { Application, Command, optionSet, plugin } from '@loomcli/core';
import type { OptionEdit, OptionSet, Plugin } from '@loomcli/core';
import { format } from '@loomcli/plugins/format';
import { help } from '@loomcli/plugins/help';
import { table } from '@loomcli/plugins/table';
import { mockProcess } from '@loomcli/testing';
import { describe, expect, it } from 'vite-plus/test';

interface Runnable {
  run: (options: { process: ReturnType<typeof mockProcess> }) => Promise<number>;
}

/** One run on a mock process: its status and what it wrote. */
async function run(application: Runnable, ...argv: string[]) {
  const mock = mockProcess({ argv });
  const status = await application.run({ process: mock });
  return { status, stderr: mock.stderr.text, stdout: mock.stdout.text };
}

/** What one run wrote to stdout. */
async function out(application: Runnable, ...argv: string[]) {
  const { stdout } = await run(application, ...argv);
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

/** The build faults of an application. */
const faultOf = (application: Pick<Application, 'check'>) =>
  application.check().map((fault) => fault.message);

/** The exit status of one run. */
async function statusOf(application: Runnable, ...argv: string[]) {
  const { status } = await run(application, ...argv);
  return status;
}

/** A Command whose action prints the options it read, keys sorted. */
const printing = () =>
  new Command('list').action(({ options, out: writer }) =>
    writer.print(JSON.stringify(options, Object.keys(options).toSorted())),
  );

const kit = optionSet({
  mode: { lastWins: true, short: 'm', type: 'string' },
  name: { short: 'n', type: 'string' },
  sign: { polarity: 'both', type: 'boolean', visibleAliases: ['seal'] },
  tag: { multiple: true, short: 'g', type: 'string' },
  tally: { aliases: ['count'], short: 't', type: 'count' },
});

const edited = kit.withOptions({
  mode: { name: 'style', short: 't' },
  sign: { aliases: ['approve'], visibleAliases: [] },
  tag: { aliases: ['label'], short: false },
  tally: { aliases: [], short: 'y', visibleAliases: ['passes'] },
});

/** An application whose `list` Command applies one set. */
const applying = (set: OptionSet) =>
  new Application('notes').command(
    new Command('list')
      .options(set)
      .action(({ options, out: writer }) =>
        writer.print(JSON.stringify(options, Object.keys(options).toSorted())),
      ),
  );

/** The options one `list` run printed. */
async function read(application: Runnable, ...argv: string[]): Promise<unknown> {
  return JSON.parse(await out(application, 'list', ...argv));
}

describe('what an edit states', () => {
  const app = applying(edited);

  it('moves a released letter to another option and reads it in a short group', async () => {
    await expect(read(app, '-yyt', 'plain')).resolves.toMatchObject({ style: 'plain', tally: 2 });
  });

  it('counts the long name, the new letter, and the visible alias together', async () => {
    await expect(read(app, '--tally', '-y', '--passes')).resolves.toMatchObject({ tally: 3 });
  });

  it('drops the cleared alias, the removed letter, and the replaced visible alias', async () => {
    for (const [spelling, argv] of [
      ['--count', ['--count']],
      ['-g', ['-g', 'a']],
      ['--seal', ['--seal']],
    ] as const) {
      const { status, stderr } = await run(app, 'list', ...argv);
      expect({ spelling, status, stderr }).toMatchObject({
        status: 2,
        stderr: expect.stringContaining(`Unknown option "${spelling}"`),
      });
    }
  });

  it('collects a list across the name and its new alias in supplied order', async () => {
    await expect(read(app, '--label', 'a', '--tag', 'b', '--label=c')).resolves.toMatchObject({
      tag: ['a', 'b', 'c'],
    });
  });

  it('takes the last value of a last-wins option across the name and the letter', async () => {
    await expect(read(app, '--style', 'one', '-t', 'two')).resolves.toMatchObject({ style: 'two' });
  });

  it('gives a Boolean alias both forms and names the spelling a repeat typed', async () => {
    await expect(read(app, '--approve')).resolves.toMatchObject({ sign: true });
    await expect(read(app, '--no-approve')).resolves.toMatchObject({ sign: false });
    const { stderr } = await run(app, 'list', '--sign', '--no-approve');
    expect(stderr).toContain('Option "--no-approve" can be supplied only once');
  });

  it('keeps a key a change of letter leaves, and adds no alias for a rename', async () => {
    const letters = applying(kit.withOptions({ name: { short: 'x' } }));
    await expect(read(letters, '-x', 'a')).resolves.toMatchObject({ name: 'a' });
    const renamed = applying(kit.withOptions({ name: { name: 'who' } }));
    const { stderr } = await run(renamed, 'list', '--name', 'a');
    expect(stderr).toContain('Unknown option "--name"');
  });

  it('adds a letter to an option without one, and changes nothing removing none', async () => {
    const added = applying(kit.withOptions({ sign: { short: 's' } }));
    await expect(read(added, '-s')).resolves.toMatchObject({ sign: true });
    const none = applying(kit.withOptions({ sign: { short: false } }));
    await expect(read(none, '--seal')).resolves.toMatchObject({ sign: true });
  });

  it('keeps what a later call omits or leaves undefined, and replaces what it states', async () => {
    const later = kit
      .withOptions({ tally: { aliases: ['n1'], short: 'y', visibleAliases: ['v1'] } })
      .withOptions({ tally: { aliases: ['n2'], ...Object.fromEntries([['short', undefined]]) } });
    const installed = applying(later);
    await expect(read(installed, '-y', '--n2', '--v1')).resolves.toMatchObject({ tally: 3 });
    await expect(statusOf(installed, 'list', '--n1')).resolves.toBe(2);
  });

  it('restores a short letter with a later edit', async () => {
    const restored = applying(
      kit.withOptions({ tag: { short: false } }).withOptions({ tag: { short: 'g' } }),
    );
    await expect(read(restored, '-g', 'a')).resolves.toMatchObject({ tag: ['a'] });
  });

  it('swaps two letters in one call', async () => {
    const swapped = applying(kit.withOptions({ mode: { short: 'n' }, name: { short: 'm' } }));
    await expect(read(swapped, '-n', 'a', '-m', 'b')).resolves.toMatchObject({
      mode: 'a',
      name: 'b',
    });
  });

  it('leaves the set it edits as it was', async () => {
    edited.withOptions({ sign: { aliases: [] } });
    await expect(read(applying(edited), '--approve')).resolves.toMatchObject({ sign: true });
    await expect(read(applying(kit), '--seal', '-t', '--count')).resolves.toMatchObject({
      sign: true,
      tally: 2,
    });
  });

  it('clears one alias list downstream and leaves the other', async () => {
    const both = kit.withOptions({ name: { aliases: ['hidden'], visibleAliases: ['shown'] } });
    const cleared = applying(both.withOptions({ name: { aliases: [] } }));
    await expect(read(cleared, '--shown', 'a')).resolves.toMatchObject({ name: 'a' });
    await expect(statusOf(cleared, 'list', '--hidden', 'a')).resolves.toBe(2);
  });

  it('keeps a name both lists hold visible, and ignores an alias of the public name', () => {
    const lists = kit.withOptions({
      name: { aliases: ['both', 'name'], visibleAliases: ['both'] },
    });
    const node = applying(lists).inspect().root.children[0]?.options[1];
    expect(node).toMatchObject({ aliases: ['both'], name: 'name', visibleAliases: ['both'] });
  });

  it('counts a listed alias again once a rename moves the name away from it', async () => {
    const later = kit
      .withOptions({ name: { aliases: ['who'], name: 'who' } })
      .withOptions({ name: { name: 'person' } });
    await expect(read(applying(later), '--who', 'a')).resolves.toMatchObject({ person: 'a' });
  });

  it('shows the accepted and the advertised names, and no alias keys an invocation', async () => {
    const node = applying(edited).inspect().root.children[0]?.options;
    expect(
      node?.map(({ aliases, name, short, visibleAliases }) => ({
        aliases,
        name,
        short,
        visibleAliases,
      })),
    ).toEqual([
      { aliases: [], name: 'style', short: '-t', visibleAliases: [] },
      { aliases: [], name: 'name', short: '-n', visibleAliases: [] },
      { aliases: ['approve'], name: 'sign', short: null, visibleAliases: [] },
      { aliases: ['label'], name: 'tag', short: null, visibleAliases: [] },
      { aliases: ['passes'], name: 'tally', short: '-y', visibleAliases: ['passes'] },
    ]);
    const called = await applying(edited).invoke(['list'], { options: { label: ['a'] } });
    expect(called.status).toBe('failed');
  });

  it('rejects an alias that is no declared name at the call', () => {
    expect(thrown(() => kit.withOptions({ name: { visibleAliases: ['-x'] } }))).toContain(
      '@loomcli/core/declared-name',
    );
    expect(
      thrown(() =>
        plugin('@acme/x', { commands: [] }).withOptions({ audit: { aliases: ['a b'] } }),
      ),
    ).toContain('@loomcli/core/declared-name');
  });

  it('rejects a letter another option keeps, and a negative form it collides with', () => {
    expect(thrown(() => kit.withOptions({ name: { short: 'm' } }))).toContain(
      '@loomcli/core/spelling-taken',
    );
    expect(thrown(() => kit.withOptions({ name: { aliases: ['no-seal'] } }))).toContain(
      '@loomcli/core/spelling-taken',
    );
  });

  it('rejects an edit of a key the set does not declare', () => {
    expect(
      thrown(() => (kit as ReturnType<typeof optionSet>).withOptions({ stmap: { short: 'x' } })),
    ).toContain('@loomcli/core/option-edit-unmatched');
  });
});

const solo = optionSet({
  quick: { short: 'q', shortOnly: true, type: 'boolean' },
});

describe('a short-only option', () => {
  it('takes another letter under the same key', async () => {
    const app = applying(solo.withOptions({ quick: { short: 'f' } }));
    await expect(read(app, '-f')).resolves.toMatchObject({ quick: true });
    await expect(statusOf(app, 'list', '-q')).resolves.toBe(2);
  });

  it('keeps its letter and takes no alias', () => {
    const untyped: OptionSet = solo;
    const edits: OptionEdit[] = [
      { short: false },
      { aliases: ['fast'] },
      { visibleAliases: ['fast'] },
    ];
    for (const edit of edits) {
      expect(thrown(() => untyped.withOptions({ quick: edit }))).toContain(
        '@loomcli/core/option-edit-spelling',
      );
    }
    expect(thrown(() => solo.withOptions({ quick: { aliases: [] } }))).toBe('nothing thrown');
  });

  it("judges a plugin's merged edits, so a later letter replaces a removal", async () => {
    const installed = plugin('@acme/solo', {
      options: { quick: { short: 'q', shortOnly: true, type: 'boolean' } },
    }).withOptions({ quick: { short: false } });
    expect(thrown(() => new Application('notes', { plugins: [installed] }))).toContain(
      '@loomcli/core/option-edit-spelling',
    );
    const replaced = new Application('notes', {
      plugins: [installed.withOptions({ quick: { short: 'f' } })],
    }).command(printing());
    await expect(statusOf(replaced, 'list', '-f')).resolves.toBe(0);
  });

  it('judges an attached short-only option at build', () => {
    const installed = plugin('@acme/solo', { localOptions: solo }).withOptions({
      quick: { short: false },
    });
    const app = new Application('notes', { plugins: [installed] }).command(printing());
    expect(faultOf(app).join('\n')).toContain('@loomcli/core/option-edit-spelling');
  });
});

const marked = () =>
  plugin('@acme/marks', {
    options: {
      background: { background: true, type: 'string' },
      color: { color: true, polarity: 'both', type: 'boolean' },
      plain: { plain: true, type: 'boolean' },
    },
  });

describe('a marked option', () => {
  it('takes no short spelling, and takes a name and an alias', async () => {
    for (const installed of [
      marked().withOptions({ background: { short: 'z' } }),
      marked().withOptions({ color: { short: 'z' } }),
      marked().withOptions({ plain: { short: 'z' } }),
    ]) {
      expect(thrown(() => new Application('notes', { plugins: [installed] }))).toContain(
        '@loomcli/core/option-edit-spelling',
      );
    }
    const app = new Application('notes', {
      plugins: [
        marked().withOptions({
          color: { aliases: ['paint'], short: false },
          plain: { name: 'bare' },
        }),
      ],
    }).command(printing());
    await expect(statusOf(app, 'list', '--paint', '--bare')).resolves.toBe(0);
  });
});

const shows = () =>
  new Command('shows', { description: 'List the screenings.' })
    .rows<{ screen: string }>({
      views: { lines: table({ columns: [{ header: 'SCREEN', key: 'screen' }] }) },
    })
    .action(({ out: writer }) => writer.results([{ screen: '02' }]));

const lettered = (identity: string, name: string, short: 'a' | 'b'): Plugin =>
  plugin(identity, { options: { [name]: { short, type: 'boolean' } } });

/** A plugin whose global, attached, and own-Command options each take an edit. */
const third = () =>
  plugin('@acme/audit', {
    commands: [
      new Command('report')
        .option('layout', { short: 'l', type: 'string' })
        .action(({ options, out: writer }) => writer.print(options.layout ?? 'none')),
    ],
    localOptions: optionSet({ attached: { short: 't', type: 'boolean' } }),
    options: { level: { short: 'e', type: 'string' } },
  });

const owned = () => new Command('shows').option('format', { type: 'string' });

/** An application with one plugin and one Command. */
const installing = (installed: Plugin, list = printing()) =>
  new Application('kit', { plugins: [installed] }).command(list);

describe('a remap word with a declared letter', () => {
  const filters = plugin('@acme/filters', {
    onUnknownOption: ({ spelling }) => {
      const words = { '--equal': '-l=high', '--group': '-nlhigh', '--try': '-n' }[spelling];
      return words === undefined ? undefined : { remap: [words], takesValue: false };
    },
    options: {
      force: { short: 'f', type: 'boolean' },
      level: { short: 'l', type: 'string' },
      preview: { short: 'n', type: 'boolean' },
    },
  });

  it('means its own option when two of its letters swap', async () => {
    const swapped = installing(
      filters.withOptions({ force: { short: 'n' }, preview: { short: 'f' } }),
    );
    await expect(out(swapped, 'list', '--try')).resolves.toBe('{"force":false,"preview":true}\n');
  });

  it('means its own option when the application takes the letter', async () => {
    const list = new Command('list')
      .option('now', { short: 'n', type: 'boolean' })
      .action(({ options, out: writer }) =>
        writer.print(JSON.stringify(options, Object.keys(options).toSorted())),
      );
    const taken = installing(
      filters.withOptions({ level: { short: 'v' }, preview: { short: 'p' } }),
      list,
    );
    await expect(out(taken, 'list', '--group')).resolves.toBe(
      '{"force":false,"level":"high","now":false,"preview":true}\n',
    );
  });

  it('means its own option when the letter is gone, renamed or not', async () => {
    const removed = installing(
      filters.withOptions({ level: { name: 'depth', short: false }, preview: { short: false } }),
    );
    await expect(out(removed, 'list', '--group')).resolves.toBe(
      '{"depth":"high","force":false,"preview":true}\n',
    );
    await expect(out(removed, 'list', '--equal')).resolves.toBe(
      '{"depth":"high","force":false,"preview":false}\n',
    );
  });

  it("means an attached option and the plugin's own Command's option", async () => {
    const words = plugin('@acme/words', {
      commands: [
        new Command('report')
          .option('plain-text', { polarity: 'negative', short: 'p', type: 'boolean' })
          .action(({ options, out: writer }) => writer.print(JSON.stringify(options))),
      ],
      localOptions: optionSet({ mode: { short: 'm', type: 'string' } }),
      onUnknownOption: ({ path, spelling }) =>
        spelling === '--try'
          ? { remap: [path[0] === 'report' ? '-p' : '-m5'], takesValue: false }
          : undefined,
    }).withOptions({ mode: { short: false }, 'plain-text': { short: false } });
    await expect(out(installing(words), 'list', '--try')).resolves.toBe('{"mode":"5"}\n');
    await expect(out(installing(words), 'report', '--try')).resolves.toBe('{"plain-text":false}\n');
  });

  it('reads as it stands without an edit', async () => {
    await expect(out(installing(filters), 'list', '--group')).resolves.toBe(
      '{"force":false,"level":"high","preview":true}\n',
    );
  });
});

describe('a remap word with a long spelling an edit took', () => {
  const words: Readonly<Record<string, string>> = {
    '--by-alias': '--where=a',
    '--by-negative': '--no-shiny',
    '--by-set': '--mark=s',
    '--by-visible': '--equals=v',
  };
  const filters = plugin('@acme/filters', {
    commands: [
      new Command('report')
        .options(optionSet({ stamp: { type: 'string' } }).withOptions({ stamp: { name: 'mark' } }))
        .action(({ options, out: writer }) => writer.print(JSON.stringify(options))),
    ],
    onUnknownOption: ({ spelling }) => {
      const word = words[spelling];
      return word === undefined ? undefined : { remap: [word], takesValue: false };
    },
    options: {
      eq: { aliases: ['where'], type: 'string', visibleAliases: ['equals'] },
      gloss: { aliases: ['shiny'], polarity: 'both', type: 'boolean' },
      ne: { aliases: ['unless'], type: 'string' },
    },
  });
  const moved = filters.withOptions({
    eq: { aliases: [], name: 'match', visibleAliases: [] },
    gloss: { aliases: ['matte'] },
    stamp: { name: 'seal' },
  });

  it.each([
    ['--by-alias', { gloss: false, match: 'a' }],
    ['--by-visible', { gloss: false, match: 'v' }],
    ['--by-negative', { gloss: false }],
  ])('%s means its own option when nobody holds the word now', async (word, expected) => {
    expect(JSON.parse(await out(installing(moved), 'list', word))).toEqual(expected);
  });

  it('means its own option when the application takes the words', async () => {
    const list = new Command('list')
      .option('where', { type: 'string' })
      .option('equals', { type: 'string' })
      .option('shiny', { polarity: 'negative', type: 'boolean' })
      .action(({ options, out: writer }) => writer.print(JSON.stringify(options)));
    const app = installing(moved, list);
    expect(JSON.parse(await out(app, 'list', '--by-alias'))).toMatchObject({ match: 'a' });
    expect(JSON.parse(await out(app, 'list', '--by-alias'))).not.toHaveProperty('where');
    expect(JSON.parse(await out(app, 'list', '--by-visible'))).toMatchObject({ match: 'v' });
    expect(JSON.parse(await out(app, 'list', '--by-negative'))).toMatchObject({ shiny: true });
  });

  it("means its own option when another of the plugin's options takes the word", async () => {
    const swapped = filters.withOptions({
      eq: { aliases: ['unless'] },
      ne: { aliases: ['where'] },
    });
    expect(JSON.parse(await out(installing(swapped), 'list', '--by-alias'))).toEqual({
      eq: 'a',
      gloss: false,
    });
  });

  it("means its Command's option by the name its set gave", async () => {
    const app = new Application('kit', { plugins: [moved] }).globalOption('mark', {
      type: 'string',
    });
    expect(JSON.parse(await out(app, 'report', '--by-set'))).toMatchObject({ mark: 's' });
    const unedited = new Application('kit', { plugins: [filters] });
    expect(JSON.parse(await out(unedited, 'report', '--by-set'))).toMatchObject({ mark: 's' });
  });

  it('reads as it stands without an edit', async () => {
    expect(JSON.parse(await out(installing(filters), 'list', '--by-alias'))).toEqual({
      eq: 'a',
      gloss: false,
    });
  });
});

describe("a plugin's options", () => {
  it("lets an edit win over a factory's setting", async () => {
    const app = new Application('reel', {
      plugins: [format({ short: 'f' }).withOptions({ format: { short: 'o' } })],
    }).command(shows());
    await expect(out(app, 'shows', '-o', 'jsonl')).resolves.toBe('{"screen":"02"}\n');
    await expect(statusOf(app, 'shows', '-f', 'jsonl')).resolves.toBe(2);
  });

  it("replaces and removes a first-party plugin's fixed letter", async () => {
    const app = new Application('reel', {
      plugins: [help().withOptions({ help: { short: 'H' } })],
    }).command(shows());
    await expect(out(app, 'shows', '-H')).resolves.toContain('List the screenings.');
    await expect(statusOf(app, 'shows', '-h')).resolves.toBe(2);
    const removed = new Application('reel', {
      plugins: [help().withOptions({ help: { short: false } })],
    }).command(shows());
    await expect(statusOf(removed, 'shows', '-h')).resolves.toBe(2);
    await expect(out(removed, 'shows', '--help')).resolves.toContain('List the screenings.');
  });

  it('moves letters between two plugins and the application in one batch', async () => {
    const app = new Application('kit', {
      plugins: [
        lettered('@acme/one', 'one', 'a').withOptions({ one: { short: 'b' } }),
        lettered('@acme/two', 'two', 'b').withOptions({ two: { short: 'z' } }),
      ],
    })
      .globalOption('mine', { short: 'a', type: 'boolean' })
      .command(printing());
    expect(JSON.parse(await out(app, 'list', '-abz'))).toEqual({
      mine: true,
      one: true,
      two: true,
    });
  });

  it("edits a third-party plugin's global, attached, and Command options", async () => {
    const app = new Application('kit', {
      plugins: [
        third().withOptions({
          attached: { aliases: ['also'], short: 'u' },
          layout: { short: 'y', visibleAliases: ['shape'] },
          level: { aliases: ['depth'], short: false },
        }),
      ],
    }).command(printing());
    expect(JSON.parse(await out(app, 'list', '-u', '--depth', 'x'))).toEqual({
      attached: true,
      level: 'x',
    });
    await expect(out(app, 'report', '-y', 'wide')).resolves.toBe('wide\n');
    await expect(out(app, 'report', '--shape', 'tall')).resolves.toBe('tall\n');
    await expect(statusOf(app, 'list', '--also')).resolves.toBe(0);
    await expect(statusOf(app, 'list', '-t')).resolves.toBe(2);
    await expect(statusOf(app, 'list', '-e', 'x')).resolves.toBe(2);
  });

  describe('an alias that collides with --format the application owns', () => {
    const renamed = { name: 'output', visibleAliases: ['format'] };

    it('names the Command and both owners for an attached option', () => {
      const app = new Application('reel', {
        plugins: [format().withOptions({ format: renamed })],
      }).command(
        owned()
          .rows<{ screen: string }>({
            views: { lines: table({ columns: [{ header: 'SCREEN', key: 'screen' }] }) },
          })
          .action(() => undefined),
      );
      const [fault] = faultOf(app);
      expect(fault).toContain('@loomcli/core/spelling-taken');
      expect(fault).toContain('Command "shows"');
      expect(fault).toContain('Plugin "@loomcli/plugins/format"');
      expect(fault).toContain('the local option "format"');
    });

    it('names both owners for a set applied directly', () => {
      const set = optionSet({ output: { type: 'string' } }).withOptions({
        output: { aliases: ['format'] },
      });
      expect(
        thrown(() => new Command('shows').option('format', { type: 'string' }).options(set)),
      ).toMatch(/"--format"[\s\S]*shows/u);
    });

    it('names both owners for a plugin global', () => {
      const installed = plugin('@acme/out', {
        options: { output: { type: 'string' } },
      }).withOptions({ output: { aliases: ['format'] } });
      const message = thrown(() =>
        new Application('reel', { plugins: [installed] }).globalOption('format', {
          type: 'string',
        }),
      );
      expect(message).toContain('@loomcli/core/spelling-taken');
      expect(message).toContain('plugin "@acme/out" option "output"');
      expect(message).toContain('the global option "format"');
    });

    it("names the Command and both owners for a plugin Command's option", () => {
      const installed = plugin('@acme/out', {
        commands: [
          new Command('export').option('output', { type: 'string' }).action(() => undefined),
        ],
      }).withOptions({ output: { aliases: ['format'] } });
      const message = thrown(() =>
        new Application('reel', { plugins: [installed] }).globalOption('format', {
          type: 'string',
        }),
      );
      expect(message).toContain('@loomcli/core/spelling-taken');
      expect(message).toContain('"@acme/out"');
      expect(message).toContain('export');
      expect(message).toContain('the global option "format"');
    });
  });
});

describe('remapping to an option without CLI input', () => {
  const words: Readonly<Record<string, string>> = {
    '--group': '-vl5',
    '--json': '--format=json',
    '--legacy': '--style=json',
    '--live': '-tlive',
    '--near': '-l5',
    '--off': '--no-colour',
    '--original': '--color',
    '--stamp-it': '--mark=value',
  };
  const restricted = plugin('@acme/report', {
    localOptions: optionSet({ stamp: { type: 'string' } }).withOptions({ stamp: { name: 'mark' } }),
    onUnknownOption: ({ spelling }) => {
      const word = words[spelling];
      return word === undefined ? undefined : { remap: [word], takesValue: spelling === '--near' };
    },
    options: {
      color: { aliases: ['colour'], polarity: 'both', type: 'boolean' },
      format: { aliases: ['style'], type: 'string' },
      limit: { short: 'l', type: 'string' },
      verbose: { short: 'v', type: 'boolean' },
    },
  }).withOptions({
    color: { cli: false },
    format: { cli: false, name: 'view' },
    limit: { cli: false },
    stamp: { cli: false, name: 'label' },
  });

  it('stops reading letters before an attached value that begins with a restricted letter', async () => {
    const list = new Command('list')
      .option('title', { short: 't', type: 'string' })
      .action(({ options, out: writer }) => writer.print(options.title ?? 'none'));
    await expect(out(installing(restricted, list), 'list', '--live')).resolves.toBe('live\n');
  });

  it.each(['--json', '--legacy', '--near=5', '--group', '--off', '--original', '--stamp-it'])(
    'reports %s even when another option now accepts the replacement',
    async (word) => {
      const reclaimed = new Command('list')
        .option('format', { aliases: ['style', 'mark'], type: 'string' })
        .option('lines', { short: 'l', type: 'string' })
        .option('paint', { aliases: ['color', 'colour'], polarity: 'both', type: 'boolean' })
        .action(({ out: writer }) => writer.print('ran'));
      for (const app of [installing(restricted), installing(restricted, reclaimed)]) {
        const result = await run(app, 'list', word);
        expect(result.status).toBe(2);
        expect(result.stdout).toBe('');
        expect(result.stderr).toContain(`Unknown option "${word.split('=')[0]}".`);
      }
    },
  );
});
