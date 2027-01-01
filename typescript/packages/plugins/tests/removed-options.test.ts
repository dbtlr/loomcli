/*
 * Acceptance plan for first-party plugins whose options an application removed
 * (docs/core/plugin-contract.md#a-removed-option, docs/plugins/help.md#help-variants,
 * docs/plugins/suggestions.md#helps-failure-hint, and docs/plugins/config.md).
 *
 * - The formatter. Without `--fields`, both encodings still work, an application's own `--fields`
 *   never reaches the formatter, and an unclaimed `--fields` is unknown, in a listing and at a group.
 * - Help. Its Command keeps working, and each hint names it, or nothing where no route is left.
 * - Configuration. A strict failure keeps its lines and names no option.
 * - Listings. Help, the references, the manifest, completion, and suggestions read the
 *   installed options alone, and a group of one reads as a required option.
 * - Every other option a factory declares. No page, sentence, or suggested command names it.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Application, Command, InputError, optionSet, plugin } from '@loomcli/core';
import type { MiddlewareContext, Plugin } from '@loomcli/core';
import { agentHooks } from '@loomcli/plugins/agent-hooks';
import { completion } from '@loomcli/plugins/completion';
import { configuration } from '@loomcli/plugins/config';
import { format } from '@loomcli/plugins/format';
import { help } from '@loomcli/plugins/help';
import { helpCommand, helpInput } from '@loomcli/plugins/help/extension';
import { helpPage } from '@loomcli/plugins/help/views';
import { manifest } from '@loomcli/plugins/manifest';
import { manpage } from '@loomcli/plugins/manpage';
import { mcp } from '@loomcli/plugins/mcp';
import { mcpCommand } from '@loomcli/plugins/mcp/extension';
import { selfUpdate } from '@loomcli/plugins/self-update';
import { service } from '@loomcli/plugins/service';
import { commandReferences, skills } from '@loomcli/plugins/skills';
import { suggestions } from '@loomcli/plugins/suggestions';
import { verbose } from '@loomcli/plugins/verbose';
import { version } from '@loomcli/plugins/version';
import { mockProcess } from '@loomcli/testing';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import { z } from 'zod';

import { runOnMock } from './fixtures/in-process.js';

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { force: true, recursive: true });
  }
});

function folder(files: Record<string, string> = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'loom-removed-'));
  roots.push(root);
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(join(root, name), text);
  }
  return root;
}

const nothing = () => undefined;
const notes = [
  { id: 1, title: 'Groceries' },
  { id: 2, title: 'Ideas' },
];
type Note = (typeof notes)[number];
const listView = {
  text: { render: (rows: readonly Note[]) => rows.map(({ title }) => `${title}\n`).join('') },
};

const noteApp = (own: boolean, installed: Plugin[] = []) => {
  const list = new Command('list', { description: 'List the notes.' });
  const box = new Command('box').command(new Command('open').action(nothing));
  const plugins = [help(), format().withOptions({ fields: false }), ...installed];
  return new Application('notes', { plugins })
    .command(
      own
        ? list
            .option('fields', { description: 'Search these fields.', type: 'string' })
            .rows<Note>({ views: listView })
            .action(({ options, out }) =>
              out.results(notes.filter(({ title }) => title.includes(options.fields ?? ''))),
            )
        : list.rows<Note>({ views: listView }).action(({ out }) => out.results(notes)),
    )
    .command(box);
};

const listing = (argv: string[], own = true) =>
  runOnMock(noteApp(own), { argv: ['list', ...argv] });

describe('the formatter without --fields', () => {
  it('still encodes the whole result, and never reads the option that took the name', async () => {
    for (const own of [true, false]) {
      const json = await listing(['--format', 'json'], own);
      expect(json.stderr).toBe('');
      expect(JSON.parse(json.stdout)).toEqual(notes);
      const lines = await listing(['--format', 'jsonl'], own);
      expect(
        lines.stdout
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line)),
      ).toEqual(notes);
    }
    const kept = await listing(['--fields', 'Gro', '--format', 'json']);
    expect(kept.stderr).toBe('');
    expect(JSON.parse(kept.stdout)).toEqual([notes[0]]);
    await expect(listing(['--fields', 'Gro'])).resolves.toHaveProperty('stdout', 'Groceries\n');
    const page = await listing(['--help']);
    expect(page.stdout).toContain('Search these fields.');
    expect(page.stdout).not.toContain('Select top-level fields');
  });

  it('refuses the option where nobody took the name, and still encodes that failure', async () => {
    for (const argv of [['list', '--fields', 'id'], ['box', '--fields', 'id'], ['--fields=id']]) {
      const outcome = await runOnMock(noteApp(false), { argv });
      expect(outcome.status).toBe(2);
      expect(outcome.stderr).toContain('Unknown option "--fields"');
    }
    const encoded = await runOnMock(noteApp(false), {
      argv: ['list', '--format', 'json', '--fields', 'id'],
    });
    expect(JSON.parse(encoded.stderr)).toMatchObject({ error: { code: 'unknown-option' } });
  });

  it('works beside a plugin that owns a global option and a Command', async () => {
    const sheet = plugin('@acme/sheet', {
      commands: [
        new Command('sheet').rows<Note>({ views: listView }).action(({ options, out }) => {
          const read: Readonly<Record<string, unknown>> = options;
          return out.results(notes.slice(0, Number(read.fields)));
        }),
      ],
      options: { fields: { short: 'f', type: 'count' } },
    });
    const outcome = await runOnMock(noteApp(false, [sheet]), {
      argv: ['sheet', '-f', '--format', 'json'],
    });
    expect(outcome.stderr).toBe('');
    expect(JSON.parse(outcome.stdout)).toEqual([notes[0]]);
  });
});

const store = (installed: Plugin) => {
  const clear = new Command('clear', {
    description: 'Clear the cache.',
    extensions: [helpCommand({ details: 'Every entry.' })],
  })
    .argument('name', { required: true })
    .action(nothing);
  return new Application('store', { plugins: [installed, suggestions(), completion()] }).command(
    new Command('cache', {
      description: 'Work with the cache.',
      extensions: [helpCommand({ details: 'Every cache.' })],
    }).command(clear),
  );
};

const unasked = () => help({ command: true }).withOptions({ help: false });

const paging = (marked: boolean) =>
  plugin('@acme/pages', {
    commands: [
      new Command('about', { extensions: [helpCommand({ opensHelp: true })] }).action(nothing),
    ],
    options: {
      about: {
        ...(marked ? { extensions: [helpInput({ opensHelp: true })] } : {}),
        type: 'boolean',
      },
      help: { type: 'boolean' },
    },
  });

const aboutPage = async (marked: boolean) => {
  const show = new Command('show', { extensions: [helpCommand({ details: 'More.' })] })
    .command(new Command('all').action(nothing))
    .action(({ command, graph, out }) =>
      out.render({ command, graph, variant: 'compact' as const }, helpPage),
    );
  const app = new Application('kit', { plugins: [paging(marked)] }).command(show);
  const outcome = await runOnMock(app, { argv: ['show'] });
  return outcome.stdout;
};

describe("the formatter's option under a name another plugin gave up", () => {
  it("reaches the formatter on that plugin's Command, and never the plugin", async () => {
    const seen: unknown[] = [];
    const film = plugin('@acme/film', {
      commands: [
        new Command('film').rows<Note>({ views: listView }).action(({ options, out, supplied }) => {
          const read: Readonly<Record<string, unknown>> = options;
          seen.push([read.format, supplied.options]);
          return out.results(notes);
        }),
      ],
      middleware: {
        activate: 'always',
        load: () =>
          Promise.resolve({
            default: async ({ next, ownOption, ownOptions }: MiddlewareContext) => {
              seen.push([ownOptions, ownOption('format')]);
              await next();
            },
          }),
      },
      options: { format: { default: '35mm', type: 'string' } },
    }).withOptions({ format: false });
    const app = new Application('reel', { plugins: [film, format()] });
    const good = await runOnMock(app, { argv: ['film', '--format', 'json'] });
    expect(good.stderr).toBe('');
    expect(JSON.parse(good.stdout)).toEqual(notes);
    const held = await runOnMock(app, { argv: ['film', '--format', 'json', '--nope'] });
    expect(JSON.parse(held.stderr)).toMatchObject({ error: { code: 'unknown-option' } });
    const own = [{ format: '35mm' }, null];
    expect(seen).toEqual([own, ['35mm', { fields: [] }], own]);
  });
});

describe('help without its option', () => {
  it('its Command prints the page, and the page names the Command', async () => {
    const root = await runOnMock(store(unasked()), { argv: ['help'] });
    expect(root.stdout).toContain('Run store help <command> for command details.\n');
    expect(root.stdout).not.toContain('--help');
    const cache = await runOnMock(store(unasked()), { argv: ['help', 'cache'] });
    expect(cache.stdout).toContain('Every cache.');
    expect(cache.stdout).toContain('Run store help cache <command> for command details.\n');
  });

  it.each([
    ['a missing subcommand', ['cache'], 'Run "store help cache" to see the usage.\n'],
    ['a missing argument', ['cache', 'clear'], 'Run "store help cache clear" to see the usage.\n'],
    ['an unknown command', ['nope'], 'Run "store help" to see the usage.\n'],
    ['its own Command', ['help', '--nope'], 'Run "store help" to see the usage.\n'],
    ['the removed option', ['cache', 'clear', '--help'], 'Run "store help cache clear" to'],
  ])('the hint for %s names the Command', async (_name, argv, hint) => {
    const outcome = await runOnMock(store(unasked()), { argv });
    expect(outcome.status).toBe(2);
    expect(outcome.stderr).toContain(hint);
    expect(outcome.stderr).not.toContain('--help" to see');
  });

  it('offers the option nowhere', async () => {
    const near = await runOnMock(store(unasked()), { argv: ['cache', 'clear', '--hel'] });
    expect(near.stderr).not.toContain('"--help"');
    const completed = await runOnMock(store(unasked()), {
      argv: ['completion', '__complete', '--', 'cache', 'clear', '--'],
    });
    expect(completed.stdout).not.toContain('--help');
  });

  it('prints no hint where the plugin attaches no Command', async () => {
    const show = new Command('show')
      .command(new Command('all').action(nothing))
      .action(({ command, graph, out }) =>
        out.render({ command, graph, variant: 'compact' as const }, helpPage),
      );
    const app = new Application('kit', { plugins: [help().withOptions({ help: false })] }).command(
      show,
    );
    const page = await runOnMock(app, { argv: ['show'] });
    expect(page.stdout).toContain('COMMANDS');
    expect(page.stdout).not.toContain('Run ');
    const failure = await runOnMock(app, { argv: ['show', '--nope'] });
    expect(failure.stderr).not.toContain('Run ');
  });

  it('a compact page points to the Command, and a marked option with a spelling comes first', async () => {
    const named = await aboutPage(false);
    expect(named).toContain('Run kit about show <command> for command details.\n');
    expect(named).toContain('Run kit about show for details and examples.\n');
    const spelled = await aboutPage(true);
    expect(spelled).toContain('Run kit show <command> --about for command details.\n');
    expect(spelled).toContain('Run kit show --about for details and examples.\n');
  });
});

describe('configuration without --config', () => {
  it('reads the found file, and a strict failure keeps its lines and names no option', async () => {
    const config = configuration({
      file: '.kit.json',
      schema: z.object({ size: z.number().optional() }),
      strict: true,
    });
    const app = new Application('kit', {
      plugins: [config.plugin.withOptions({ config: false, 'no-config': false })],
    })
      .globalOption('config', { type: 'string' })
      .command(
        new Command('show', { uses: [config.values] }).action(({ out, provided }) =>
          out.print(JSON.stringify(provided.config)),
        ),
      );
    const call = async (text: string) => {
      const root = folder({ '.kit.json': text, 'mine.json': '{"size":9}' });
      const fields = { cwd: root, env: { HOME: root } };
      const argv = ['show', '--config', 'mine.json'];
      const path: readonly string[] = ['show'];
      const named = await app.invoke(path, {}, { process: mockProcess(fields) });
      return { named, ran: await runOnMock(app, { ...fields, argv }) };
    };
    const good = await call('{"size":1}');
    expect(good.ran).toMatchObject({ status: 0, stdout: '{"size":1}\n' });
    for (const text of ['{"size":"big"}', '{']) {
      const { named, ran } = await call(text);
      expect(ran.status).toBe(2);
      expect(ran.stderr).toContain('.kit.json');
      expect(ran.stderr).not.toContain('--config');
      const failure = named.status === 'failed' ? named.failure : undefined;
      expect(failure instanceof InputError && failure.problems).toEqual([]);
    }
  });
});

describe('the listings', () => {
  const output = optionSet({
    json: { description: 'Print JSON.', type: 'boolean' },
    yaml: { description: 'Print YAML.', type: 'boolean' },
  })
    .oneRequired('json', 'yaml')
    .exclusive('json', 'yaml')
    .withOptions({ yaml: false });
  const app = () =>
    new Application('kit', {
      plugins: [help(), manifest(), completion(), suggestions(), mcp()],
    }).command(
      new Command('export', { extensions: [mcpCommand({})] }).options(output).action(nothing),
    );

  it('state a group of one as a required option, and never the option it lost', async () => {
    const page = await runOnMock(app(), { argv: ['export', '--help'] });
    expect(page.stdout).toContain('Supply --json.\n');
    const document = await runOnMock(app(), { argv: ['export', '--manifest'] });
    expect(JSON.parse(document.stdout)).toHaveProperty('command.optionGroups', [
      { kind: 'oneRequired', options: ['json'] },
    ]);
    const references = commandReferences(app().inspect(), { commands: [[]], guidance: false })
      .map(({ content }) => content)
      .join('');
    expect(references).toContain('Supply --json.');
    const completed = await runOnMock(app(), {
      argv: ['completion', '__complete', '--', 'export', '--'],
    });
    expect(completed.stdout).toContain('--json');
    const near = await runOnMock(app(), { argv: ['export', '--yam'] });
    for (const text of [
      page.stdout,
      document.stdout,
      references,
      completed.stdout,
      near.stderr.replace('--yam', ''),
    ]) {
      expect(text).not.toMatch(/yaml/iu);
    }
  });
});

const skill = '---\nname: pack\ndescription: Pack a kit.\n---\n\nRun kit pack.\n';

/** Each other option a factory declares, with the runs whose output named it before its removal. */
const named: readonly [string, () => Plugin, string, string[][]][] = [
  [
    'agentHooks agent',
    () => agentHooks({ hooks: [{ event: 'Stop', run: ['pack'] }] }).withOptions({ agent: false }),
    '--agent',
    [
      ['hooks', 'status'],
      ['hooks', 'install'],
      ['hooks', 'install', '--help'],
    ],
  ],
  [
    'mcp agent, force, and http',
    () => mcp().withOptions({ agent: false, force: false, http: false }),
    '--(agent|force|http)',
    [
      ['mcp', '--help'],
      ['mcp', 'install'],
      ['mcp', 'install', '--help'],
    ],
  ],
  [
    'skills agent, directory, force, and project',
    () =>
      skills({
        skills: [{ files: () => [{ content: skill, path: 'SKILL.md' }], name: 'pack' }],
      }).withOptions({ agent: false, directory: false, force: false, project: false }),
    '--(agent|directory|force|project)',
    [
      ['skills', 'status'],
      ['skills', 'install'],
      ['skills', 'install', '--help'],
      ['skills', 'uninstall', 'pack'],
    ],
  ],
  [
    'service account, check, and system',
    () =>
      service({ label: 'com.acme.kit', run: ['pack'], system: () => ({}) }).withOptions({
        account: false,
        check: false,
        system: false,
      }),
    '--(account|check|system)',
    [
      ['service', 'status'],
      ['service', 'start'],
      ['service', 'install', '--help'],
    ],
  ],
  [
    'selfUpdate channel, check, and refresh-notice',
    () => selfUpdate().withOptions({ channel: false, check: false, 'refresh-notice': false }),
    '--(channel|check|refresh-notice)',
    [['self-update'], ['self-update', '--help']],
  ],
  [
    'verbose quiet',
    () => verbose().withOptions({ quiet: false }),
    '--quiet|-q',
    [
      ['pack', '--help'],
      ['pack', '-v'],
    ],
  ],
  [
    'version',
    () => version().withOptions({ version: false }),
    '--version|-V',
    [['--help'], ['pack', '--nope']],
  ],
];

describe('every other first-party option', () => {
  it('a required one stays, because its Command needs it', () => {
    expect(
      () => new Application('kit', { plugins: [manpage().withOptions({ out: false })] }),
    ).toThrow('removes option "out", which Command "generate" requires.');
  });

  it.each(named)('%s is named nowhere once it is removed', async (_name, build, pattern, runs) => {
    for (const argv of runs) {
      const root = folder();
      mkdirSync(join(root, '.git'));
      mkdirSync(join(root, '.claude'));
      const app = new Application('kit', { plugins: [build(), help()] }).command(
        new Command('pack').action(nothing),
      );
      expect(app.check()).toEqual([]);
      const outcome = await runOnMock(app, {
        argv,
        cwd: root,
        env: {},
        home: root,
        programs: { systemctl: () => ({}) },
      });
      expect(`${outcome.stdout}${outcome.stderr}`).not.toMatch(new RegExp(pattern, 'u'));
      expect(outcome.stderr).not.toContain('@loomcli/');
    }
  });
});
