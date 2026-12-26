import {
  Application,
  Command,
  MisplacedOptionError,
  override,
  plugin,
  UsageError,
} from '@loomcli/core';

import { scenario as fixtureScenario } from './scenario.mjs';

/** Runs a fresh fixture scenario with only the supplied process facts. */
async function runFixture(words, fixtureOptions = {}) {
  const fixture = fixtureScenario({ ...fixtureOptions, argv: words });
  const { createProcess, stdout: writeStdout } = fixture;
  try {
    const [scenario, ...argv] = words;

    /** What a usage failure carries and the path routing reached, so a test reads both. */
    const facts = {
      render: (failure, { path }) =>
        `${JSON.stringify({
          command: failure instanceof MisplacedOptionError ? failure.command : undefined,
          commands: failure.commands,
          message: failure.message,
          name: failure.name,
          path,
          spelling: failure.spelling,
        })}\n`,
    };

    /** Every action prints the path it ran on and the values it received. */

    /** A help stand-in: `-h` takes the invocation over and prints the routed path. */
    const help = plugin('@fixture/help', {
      middleware: {
        activate: ['help'],
        load: () => ({
          default: ({ command, out }) => out.print(`help:[${command.path.join(' ')}]`),
        }),
      },
      options: { help: { short: 'h', type: 'boolean' } },
    });

    /** A middleware that always runs and prints the global values and whether a request was handed over. */
    const observer = plugin('@fixture/observer', {
      middleware: {
        activate: 'always',
        load: () => ({
          default: async ({ next, options, out, request }) => {
            await out.print(
              `observed:${JSON.stringify(options)}:${request === null ? 'null' : 'request'}`,
            );
            await next();
          },
        }),
      },
    });

    /**
     * The contract's graph: global `--file`, `-f` and `--quiet`, `-q`, a `get` with Boolean `-p` and
     * `-r` and a string `-d`, a `keys` that shares `-r`, a `cache` group whose `clear` declares
     * `--force`, and a hidden and a deprecated Command whose letters no listing shows.
     */
    function kit() {
      const get = new Command('get')
        .argument('path', { required: true })
        .option('pretty', { short: 'p', type: 'boolean' })
        .option('raw', { short: 'r', type: 'boolean' })
        .option('depth', { short: 'd', type: 'string' })
        .passthrough()
        .action(report(['get']));
      const keys = new Command('keys')
        .argument('path', {})
        .option('raw', { short: 'r', type: 'boolean' })
        .passthrough()
        .action(report(['keys']));
      const cache = new Command('cache')
        .command(
          new Command('clear')
            .option('force', { type: 'boolean' })
            .passthrough()
            .action(report(['cache', 'clear'])),
        )
        .command(new Command('list').passthrough().action(report(['cache', 'list'])));
      const debug = new Command('debug', { hidden: true })
        .option('xray', { short: 'x', type: 'boolean' })
        .passthrough()
        .action(report(['debug']));
      const fetch = new Command('fetch', { deprecated: 'Use get instead.' })
        .option('yank', { short: 'y', type: 'boolean' })
        .passthrough()
        .action(report(['fetch']));
      const old = new Command('old', { deprecated: 'Use cache instead.' }).command(
        new Command('sub')
          .option('xenon', { short: 'x', type: 'boolean' })
          .passthrough()
          .action(report(['old', 'sub'])),
      );
      const plugins = scenario === 'observed' ? [observer, help] : [help];
      return new Application('kit', { plugins, views: [override(UsageError, facts)] })
        .globalOption('file', { short: 'f', type: 'string' })
        .globalOption('quiet', { short: 'q', type: 'boolean' })
        .command(get)
        .command(keys)
        .command(cache)
        .command(debug)
        .command(fetch)
        .command(old)
        .passthrough()
        .action(report([]));
    }

    /**
     * A root with an action and children, and its own Boolean `-p`, root-only `--verbose`, and string
     * `-n`. Its child `get` declares `-p` alike, `-n` as a Boolean, and its own `-r`. The child `cache`
     * has an action and a child `list`, and both declare `--deep`; `list` declares `-p` too.
     */
    function rooted() {
      const get = new Command('get')
        .argument('path', {})
        .option('pretty', { short: 'p', type: 'boolean' })
        .option('raw', { short: 'r', type: 'boolean' })
        .option('numbered', { short: 'n', type: 'boolean' })
        .option('level', { type: 'string' })
        .option('dry', { type: 'boolean' })
        .passthrough()
        .action(report(['get']));
      const list = new Command('list')
        .option('deep', { type: 'boolean' })
        .option('plain', { short: 'p', type: 'boolean' })
        .passthrough()
        .action(report(['cache', 'list']));
      const cache = new Command('cache')
        .option('deep', { type: 'boolean' })
        .command(list)
        .passthrough()
        .action(report(['cache']));
      return new Application('rooted', { plugins: [help], views: [override(UsageError, facts)] })
        .globalOption('quiet', { short: 'q', type: 'boolean' })
        .option('pretty', { short: 'p', type: 'boolean' })
        .option('verbose', { type: 'boolean' })
        .option('name', { short: 'n', type: 'string' })
        .option('level', { type: 'boolean' })
        .option('dry', { type: 'string' })
        .command(get)
        .command(cache)
        .passthrough()
        .action(report([]));
    }

    /**
     * Groups that declare options some of their children take. `vault` hides `--vault` and `--root`,
     * as a group that only carries them to a child does, and `note` has an action. The root has one
     * too, and declares `--trace`, which no child takes, and `--secret`, which `vault` declares too.
     * Only the group `vault index` declares `--shards`, and only `vault audit`, which hides it, `--trail`.
     */
    function grouped() {
      const text = { type: 'string' };
      const flag = { type: 'boolean' };
      const leaf = (name, options = {}, settings = {}) => {
        let command = new Command(name, settings);
        for (const [option, config] of Object.entries(options)) {
          command = command.option(option, config);
        }
        return command.passthrough().action(report([name]));
      };
      const vault = new Command('vault')
        .option('vault', { aliases: ['store'], hidden: true, short: 'v', type: 'string' })
        .option('root', { hidden: true, type: 'string' })
        .option('hooks', { hidden: true, polarity: 'both', type: 'boolean' })
        .option('secret', { hidden: true, type: 'string' })
        .option('format', { hidden: true, type: 'string' })
        .command(leaf('list'))
        .command(
          leaf('status', {
            format: text,
            hooks: { polarity: 'both', type: 'boolean' },
            root: text,
            vault: { aliases: ['store'], short: 'v', type: 'string' },
          }),
        )
        .command(leaf('check', { root: text }))
        .command(leaf('repair', { root: text, secret: text, vault: text }, { hidden: true }))
        .command(leaf('fix', { secret: text, vault: text }, { deprecated: 'Use check instead.' }))
        .command(
          leaf('audit', {
            secret: { hidden: true, type: 'string' },
            trail: { hidden: true, type: 'boolean' },
          }),
        )
        .command(
          new Command('index')
            .option('format', { hidden: true, type: 'string' })
            .option('vault', { hidden: true, type: 'string' })
            .option('shards', text)
            .command(leaf('build', { format: text }))
            .command(leaf('drop')),
        );
      const note = new Command('note')
        .option('tag', text)
        .option('draft', { hidden: true, type: 'boolean' })
        .command(leaf('add', { draft: flag, tag: text }))
        .command(leaf('show'))
        .passthrough()
        .action(report(['note']));
      const attic = new Command('attic', { hidden: true })
        .option('dust', flag)
        .command(leaf('open', { dust: flag }))
        .command(leaf('shut'))
        .passthrough()
        .action(report(['attic']));
      return new Application('grouped', { plugins: [help], views: [override(UsageError, facts)] })
        .option('trace', flag)
        .option('secret', text)
        .command(vault)
        .command(note)
        .command(attic)
        .command(leaf('other', { nowhere: flag, secret: text, vault: text }))
        .passthrough()
        .action(report([]));
    }

    const scenarios = { grouped, rooted };
    const code = await (scenarios[scenario] ?? kit)().run({
      process: createProcess({ argv }),
    });
    writeStdout(`resolved:${code}\n`);
  } catch (error) {
    if (error !== fixture.stopped) {
      fixture.thrown(error);
    }
  }
  return fixture.result();
}

function report(command) {
  return ({ args, options, out, passthrough }) =>
    out.print(JSON.stringify({ args, command, options, passthrough }));
}

export { runFixture as run };
