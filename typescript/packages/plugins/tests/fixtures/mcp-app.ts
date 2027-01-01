import {
  Application,
  Command,
  DeclarationError,
  EX_DATAERR,
  FatalError,
  optionSet,
  override,
} from '@loomcli/core';
import type { ActionContext, OptionConfig } from '@loomcli/core';
import { json, jsonl } from '@loomcli/plugins/format/views';
import { help } from '@loomcli/plugins/help';
import { manifest } from '@loomcli/plugins/manifest';
import { mcp } from '@loomcli/plugins/mcp';
import type { McpSettings } from '@loomcli/plugins/mcp';
import { mcpArgument, mcpCommand, mcpInput } from '@loomcli/plugins/mcp/extension';
import { records } from '@loomcli/plugins/records';
import { table } from '@loomcli/plugins/table';
import { verbose } from '@loomcli/plugins/verbose';
import { progress as progressLine } from '@loomcli/prompts';
import { dateTime, integer, number } from '@loomcli/validators';
import { z } from 'zod';

import { runOnMock } from './in-process.ts';
import { bothKeysScenario, requiredContentExcluded } from './invalid-mcp-input.mjs';
import { ruleText } from './rule-text.mjs';

const dispatch = ({ out }: Pick<ActionContext<unknown>, 'out'>) => out.print('dispatched');

/** A validator that accepts any value and publishes exactly the given input-side JSON Schema. */
function shaped(schema: unknown): {
  '~standard': {
    version: 1;
    vendor: string;
    validate: (value: unknown) => { value: unknown };
    jsonSchema: { input: () => unknown; output: () => Record<string, unknown> };
  };
} {
  return {
    '~standard': {
      jsonSchema: { input: () => schema, output: () => ({}) },
      validate: (value: unknown) => ({ value }),
      vendor: 'fixture',
      version: 1 satisfies 1,
    },
  };
}

const dialect = 'https://json-schema.org/draft/2020-12/schema';

/** A data failure the action raises, which declares its own failure code and exit code 65. */
class MissingError extends FatalError {
  static code = 'missing';

  static override readonly exitCode = EX_DATAERR;

  constructor(message: string) {
    super(message);
    this.name = 'MissingError';
  }
}

/** A failure whose view the application overrides with one that renders nothing. */
class SilentError extends FatalError {
  static code = 'silent';

  constructor() {
    super('Nothing to say.');
    this.name = 'SilentError';
  }
}

/** Every opted-in shape the listing projects, beside Commands that never become tools. */
function listing() {
  const read = new Command('read', {
    description: 'Read one value.',
    extensions: [mcpCommand({ annotations: { openWorld: false, readOnly: true } })],
  })
    .alias('r')
    .argument('path', {
      description: 'The path to read.',
      extensions: [mcpArgument({ description: 'A dot path from the document root.' })],
      required: true,
    })
    .option('depth', {
      default: '1',
      description: 'How deep to read.',
      type: 'string',
      validate: shaped({
        $schema: dialect,
        description: 'The schema says.',
        minimum: 1,
        type: 'integer',
      }),
    })
    .option('quiet', {
      description: 'Say less.',
      extensions: [mcpInput({ description: 'Print the value alone.' })],
      type: 'boolean',
    })
    .option('old-depth', {
      deprecated: 'Use depth instead.',
      description: 'The former depth.',
      type: 'string',
    })
    .option('internal', { description: 'An internal switch.', hidden: true, type: 'boolean' })
    .option('style', { control: true, description: 'Choose how to print.', type: 'string' })
    .action(dispatch);
  const kinds = new Command('kinds', {
    description: 'Take every kind of input.',
    extensions: [mcpCommand({})],
  })
    .argument('first', { description: 'One open word.', required: true })
    .argument('rest', { description: 'More open words.', variadic: true })
    .option('name', { default: 'anon', description: 'An open string.', type: 'string' })
    .option('flag', { description: 'A flag.', type: 'boolean' })
    .option('level', { description: 'A count.', type: 'count' })
    .option('tag', { description: 'A tag.', multiple: true, required: true, type: 'string' })
    .option('topic', {
      description: 'A topic.',
      multiple: true,
      required: 'non-interactive',
      type: 'string',
    })
    .option('label', {
      default: ['a', 'b'],
      description: 'A label.',
      multiple: true,
      type: 'string',
    })
    .option('size', {
      description: 'A size.',
      multiple: true,
      type: 'string',
      validate: shaped({ $schema: dialect, enum: ['s', 'm'], type: 'string' }),
    })
    .option('box', { arity: 2, description: 'A box.', type: 'string' })
    .option('point', {
      arity: 2,
      description: 'A point.',
      multiple: true,
      required: true,
      type: 'string',
      validate: shaped({ type: 'integer' }),
    })
    .option('unset', {
      default: undefined,
      description: 'No default to publish.',
      type: 'string',
      validate: shaped({ type: 'string' }),
    })
    .action(dispatch);
  const clearAll = new Command('clear-all', {
    description: 'Clear every entry.',
    extensions: [mcpCommand({ annotations: { destructive: true } })],
  }).action(dispatch);
  const cache = new Command('cache', { description: 'Manage the cache.' }).command(clearAll);
  const secret = new Command('secret', {
    description: 'A hidden tool.',
    extensions: [mcpCommand({})],
    hidden: true,
  }).action(dispatch);
  const old = new Command('old', {
    deprecated: 'Use read instead.',
    description: 'Read one value the old way.',
    extensions: [mcpCommand({})],
  }).action(dispatch);
  const worded = new Command('worded', {
    description: 'A core description.',
    extensions: [mcpCommand({ description: 'An agent description.\nIt keeps its line break.' })],
  }).action(dispatch);
  const bare = new Command('bare', { extensions: [mcpCommand({})] }).action(dispatch);
  const plain = new Command('plain', { description: 'Never a tool.' }).action(dispatch);
  return new Application('kit', {
    description: 'A fixture kit.',
    extensions: [mcpCommand({ annotations: { destructive: false, idempotent: true } })],
    plugins: [mcp()],
    version: '1.2.3',
  })
    .globalOption('file', { description: 'The document.', type: 'string' })
    .globalOption('verbose', { description: 'Say more.', type: 'count' })
    .globalOption('trace', { description: 'Trace the run.', hidden: true, type: 'boolean' })
    .globalOption('mode', { control: true, description: 'Choose a mode.', type: 'string' })
    .command(read)
    .command(kinds)
    .command(cache)
    .command(secret)
    .command(old)
    .command(worded)
    .command(bare)
    .command(plain)
    .action(dispatch);
}

function numericDefaults() {
  return new Application('draw', { extensions: [mcpCommand({})], plugins: [mcp()] })
    .option('scale', { default: '1.25e-1', type: 'string', validate: number() })
    .option('limit', { default: 3, type: 'string', validate: z.coerce.number() })
    .option('point', {
      arity: 2,
      default: [
        ['007', '-2'],
        ['0', '4'],
      ],
      multiple: true,
      type: 'string',
      validate: integer(),
    })
    .option('steps', {
      default: ['1', '1e3'],
      multiple: true,
      type: 'string',
      validate: z.coerce.number().int(),
    })
    .option('timeout', {
      default: '+10',
      type: 'string',
      validate: z.coerce.number().default(5),
    })
    .action(dispatch);
}

/** Descriptions and deprecation messages an author wrote across several lines. */
function multiline() {
  const fetch = new Command('fetch', {
    deprecated: 'Use get\ninstead.',
    description: 'Read one value\r\nat a path.',
    extensions: [mcpCommand({})],
  })
    .argument('path', { description: 'The\npath.' })
    .option('depth', {
      deprecated: 'Use\n--level.',
      description: 'How deep\nto walk.',
      type: 'string',
    })
    .action(dispatch);
  return new Application('kit', {
    description: 'A fixture\nkit.',
    plugins: [mcp()],
    version: '1.2.3',
  })
    .command(fetch)
    .action(dispatch);
}

/** Negative-only options, each described for the `--no-` spelling an operator types, beside one of both polarities. */
function negativeOnly() {
  const build = new Command('build', { extensions: [mcpCommand({})] })
    .option('hooks', { description: 'Skip hooks.', polarity: 'negative', type: 'boolean' })
    .option('cache', {
      description: 'Skip the cache.',
      extensions: [mcpInput({ description: 'Whether to read the cache.' })],
      polarity: 'negative',
      type: 'boolean',
    })
    .option('lint', {
      deprecated: 'Use check instead.',
      description: 'Skip\nlint.',
      polarity: 'negative',
      type: 'boolean',
    })
    .option('tests', { polarity: 'negative', type: 'boolean' })
    .option('minify', { description: 'Minify the output.', polarity: 'both', type: 'boolean' })
    .action(dispatch);
  return new Application('kit', { plugins: [mcp()], version: '1.2.3' })
    .command(build)
    .action(dispatch);
}

/** Resolves when the call's signal aborts, reporting both moments on the process's own stderr. */
function waitForAbort({ args, signal }: { args: { label: string }; signal: AbortSignal }) {
  process.stderr.write(`started ${args.label}\n`);
  return new Promise<void>((resolve) => {
    signal.addEventListener('abort', () => {
      process.stderr.write(`aborted ${args.label}\n`);
      resolve();
    });
  });
}

/** Tools whose calls take each path a run can end on. */
function calls(env: Record<string, string | undefined> = {}) {
  const opted = { extensions: [mcpCommand({})] };
  const echo = new Command('echo', { description: 'Echo the inputs.', ...opted })
    .argument('word', { description: 'A word.', required: true })
    .option('times', { description: 'How many times.', type: 'string' })
    .option('loud', { description: 'Shout.', type: 'boolean' })
    .action(({ args, options, out }) =>
      out.print(
        JSON.stringify({
          args,
          file: z.string().optional().parse(Reflect.get(options, 'file')),
          loud: options.loud,
          times: options.times,
        }),
      ),
    );
  const draw = new Command('draw', { description: 'Draw points.', ...opted })
    .option('point', { arity: 2, multiple: true, type: 'string' })
    .action(({ options, out }) => out.print(JSON.stringify(options.point)));
  const members = new Command('members', {
    description: 'List the members.',
    extensions: [mcpCommand({ view: 'wire' })],
  })
    .rows<{ key: string }>({
      views: {
        lines: jsonl(),
        text: { row: (row) => `${row.key}\n` },
        wire: json({ map: (rows: readonly { key: string }[]) => rows.map((row) => row.key) }),
      },
    })
    .action(({ out }) => out.results([{ key: 'a' }, { key: 'b' }]));
  const lines = new Command('lines', { description: 'List lines.', ...opted })
    .result({ views: { lines: jsonl() } })
    .action(({ out }) => out.results([1, 2]));
  const lies = new Command('lies', { description: 'Promise JSON and print text.', ...opted })
    .result({ views: { lies: { mediaType: 'application/json', render: () => 'not json\n' } } })
    .action(({ out }) => out.results(1));
  const warned = new Command('warned', { description: 'Print and warn.', ...opted }).action(
    async ({ out }) => {
      await out.print('the value');
      await out.warn('a warning');
    },
  );
  const quiet = new Command('quiet', { description: 'Print nothing.', ...opted }).action(() => {});
  const missing = new Command('missing', { description: 'Fail with data.', ...opted }).action(
    () => {
      throw new MissingError('Nothing is at "x". Read another path.');
    },
  );
  const partial = new Command('partial', { description: 'Print, then fail.', ...opted }).action(
    async ({ out }) => {
      await out.print('half');
      throw new MissingError('The rest is missing.');
    },
  );
  const crash = new Command('crash', { description: 'Throw a defect.', ...opted }).action(() => {
    throw new TypeError('The fixture broke.');
  });
  const silent = new Command('silent', { description: 'Fail with no text.', ...opted }).action(
    () => {
      throw new SilentError();
    },
  );
  const wait = new Command('wait', { description: 'Wait for the abort.', ...opted })
    .argument('label', { description: 'The label to report.', required: true })
    .action(waitForAbort);
  return new Application('calls', {
    ...(env.FIXTURE_BUILD === undefined ? {} : { description: 'Call each tool.' }),
    plugins: [mcp()],
    version: '2.0.0',
    views: [override(SilentError, { render: () => '' })],
  })
    .globalOption('file', { description: 'The document.', type: 'string' })
    .command(echo)
    .command(draw)
    .command(members)
    .command(lines)
    .command(lies)
    .command(warned)
    .command(quiet)
    .command(missing)
    .command(partial)
    .command(crash)
    .command(silent)
    .command(wait);
}

/**
 * Tools that differ in the view their call renders. `chosen` pipes text and also declares a JSON
 * view, `unjsoned` pipes lines, `wired` pipes JSON, `named` pipes text and names its JSON view for
 * MCP, and `tabled` pipes JSON and names a text view for MCP.
 */
function piped() {
  const opted = { extensions: [mcpCommand({})] };
  const text = { render: (value: { key: string }) => `${value.key}\n` };
  const chosen = new Command('chosen', { description: 'Pipe text.', ...opted })
    .result<{ key: string }>({ views: { text, wire: json() } })
    .views({}, { piped: 'text' })
    .action(({ out }) => out.results({ key: 'a' }));
  const unjsoned = new Command('unjsoned', { description: 'Pipe lines.', ...opted })
    .result<{ key: string }>({ views: { lines: jsonl(), text } })
    .views({}, { piped: 'lines' })
    .action(({ out }) => out.results({ key: 'a' }));
  const wired = new Command('wired', { description: 'Pipe JSON.', ...opted })
    .result<{ key: string }>({ views: { text, wire: json() } })
    .views({}, { piped: 'wire' })
    .action(({ out }) => out.results({ key: 'a' }));
  const named = new Command('named', {
    description: 'Pipe text, name JSON.',
    extensions: [mcpCommand({ view: 'json' })],
  })
    .result<{ key: string }>({ views: { json: json(), text } })
    .views({}, { piped: 'text' })
    .action(({ out }) => out.results({ key: 'a' }));
  const tabled = new Command('tabled', {
    description: 'Pipe JSON, name text.',
    extensions: [mcpCommand({ view: 'text' })],
  })
    .result<{ key: string }>({ views: { text, wire: json() } })
    .views({}, { piped: 'wire' })
    .action(({ out }) => out.results({ key: 'a' }));
  return new Application('piped', { plugins: [mcp()], version: '2.0.0' })
    .command(chosen)
    .command(unjsoned)
    .command(wired)
    .command(named)
    .command(tabled);
}

/**
 * One tool with a local and a global option the author excluded, both bound to a variable and
 * declaring a default, a group of two options that carry only an `mcpInput` description, and help
 * and the manifest installed, which still show the excluded options.
 */
function excluded() {
  const show = new Command('show', {
    description: 'Show the values the action read.',
    extensions: [mcpCommand({})],
  })
    .option('secret', {
      default: 'default-secret',
      description: 'A local option the tool leaves out.',
      env: 'FIXTURE_SECRET',
      extensions: [mcpInput({ exclude: true })],
      type: 'string',
    })
    .option('plain', { description: 'An option the tool lists.', type: 'string' })
    .option('left', {
      description: 'The left choice.',
      extensions: [mcpInput({ description: 'Choose left.' })],
      type: 'string',
    })
    .option('right', {
      description: 'The right choice.',
      extensions: [mcpInput({ description: 'Choose right.' })],
      type: 'string',
    })
    .oneRequired('left', 'right')
    .action(({ options, out }) => out.print(JSON.stringify(options)));
  return new Application('excl', {
    description: 'Exclude options.',
    plugins: [help(), manifest(), mcp()],
    version: '1.0.0',
  })
    .globalOption('region', {
      default: 'default-region',
      description: 'A global option the tool leaves out.',
      env: 'FIXTURE_REGION',
      extensions: [mcpInput({ exclude: true })],
      type: 'string',
    })
    .command(show);
}

/** Tools whose actions report progress, through progress lines and through regions drawn by hand. */
function progress() {
  const opted = { extensions: [mcpCommand({})] };
  const counted = new Command('counted', { description: 'Count three records.', ...opted }).action(
    async (context) => {
      const line = progressLine(context, { label: 'Fetching records', total: 3 });
      for (const completed of [1, 2, 3]) {
        line.update({ completed });
      }
      await line.end();
    },
  );
  const spinner = new Command('spinner', { description: 'Spin once.', ...opted }).action(
    async (context) => {
      const line = progressLine(context, { label: 'Building the index' });
      line.update({ label: 'Writing the index' });
      await line.end();
    },
  );
  const finished = new Command('finished', { description: 'End with a message.', ...opted }).action(
    async (context) => {
      await progressLine(context, { label: 'Fetching records' }).end('Fetched 3 records.');
    },
  );
  const pair = new Command('pair', { description: 'Run two lines.', ...opted }).action(
    async (context) => {
      const first = progressLine(context, { label: 'First' });
      const second = progressLine(context, { label: 'Second' });
      await first.end();
      await second.end();
    },
  );
  const ends = new Command('ends', { description: 'Skip, warn, and clear.', ...opted }).action(
    async (context) => {
      await progressLine(context, { label: 'Fetching records' }).skip(
        'Fetched nothing: the cache is fresh',
      );
      const short = progressLine(context, { label: 'Fetching more', total: 120 });
      short.update({ completed: 118 });
      await short.warn('Fetched 118 of 120 records');
      await progressLine(context, { label: 'Reading the cache' }).clear();
    },
  );
  const bare = new Command('bare', { description: 'Report by hand.', ...opted }).action(
    ({ out }) => {
      out.region().report({ completed: 1 });
      out.region().report({});
    },
  );
  const waiting = new Command('waiting', { description: 'Wait with a line.', ...opted }).action(
    (context) => {
      progressLine(context, { label: 'Waiting' });
      return waitForAbort({ args: { label: 'waiting' }, signal: context.signal });
    },
  );
  return new Application('progress', { plugins: [mcp()], version: '1.0.0' })
    .command(counted)
    .command(spinner)
    .command(finished)
    .command(pair)
    .command(ends)
    .command(bare)
    .command(waiting);
}

/**
 * The HTTP server's settings, as the test's variables name them: an authorize hook that wants the
 * bearer token `sesame` or that throws, and a body limit.
 */
function httpSettings(env: Record<string, string | undefined>): McpSettings {
  const hooks: Record<string, McpSettings['authorize']> = {
    throw: () => {
      throw new TypeError('token.trim is not a function');
    },
    token: ({ headers }) => headers.get('authorization') === 'Bearer sesame',
  };
  const authorize = hooks[env.FIXTURE_AUTHORIZE ?? ''];
  return {
    ...(authorize === undefined ? {} : { authorize }),
    ...(env.FIXTURE_MAX_BODY === undefined ? {} : { maxBodyBytes: Number(env.FIXTURE_MAX_BODY) }),
  };
}

/**
 * Tools served over HTTP: one that echoes, one that waits for its signal, and one with a progress
 * line, beside a Command that needs a terminal and never opts in, with the verbose plugin for -v.
 */
function served(env: Record<string, string | undefined> = {}) {
  const opted = { extensions: [mcpCommand({})] };
  const echo = new Command('echo', { description: 'Echo the word.', ...opted })
    .argument('word', { description: 'A word.', required: true })
    .action(({ args, out }) => out.print(args.word));
  const wait = new Command('wait', { description: 'Wait for the abort.', ...opted })
    .argument('label', { description: 'The label to report.', required: true })
    .action(waitForAbort);
  const counted = new Command('counted', { description: 'Count two records.', ...opted }).action(
    async (context) => {
      const line = progressLine(context, { label: 'Fetching records', total: 2 });
      line.update({ completed: 1 });
      await line.end();
    },
  );
  const top = new Command('top', { description: 'A live view.' }).needsTerminal().action(dispatch);
  return new Application('served', {
    ...(env.FIXTURE_BUILD === undefined ? {} : { description: 'Serve over HTTP.' }),
    plugins: [mcp(httpSettings(env)), verbose()],
    version: '3.0.0',
  })
    .command(echo)
    .command(wait)
    .command(counted)
    .command(top);
}

/** A zone-less supplied or declared date-time, served through the same invocation door. */
function timeZone() {
  const stamp = new Command('stamp', {
    description: 'Resolve a local time.',
    extensions: [mcpCommand({})],
  })
    .option('at', {
      default: '2026-09-25T14:30:00',
      description: 'The local time.',
      type: 'string',
      validate: dateTime(),
    })
    .action(async ({ host, options, out }) => {
      await out.print(`${host.timeZone} ${options.at.toISOString()}`);
    });
  return new Application('clock', { description: 'Resolve times.', plugins: [mcp()] }).command(
    stamp,
  );
}

/**
 * One tool whose caller names a workspace no operator types, and reads with the connection the
 * server's environment selects, which an operator types.
 */
function exposure() {
  const selectors = optionSet({
    connection: {
      description: 'The account to read with.',
      env: 'FIXTURE_CONNECTION',
      required: true,
      type: 'string',
      visibleAliases: ['account'],
    },
    workspace: { cli: false, description: 'The workspace to read.', type: 'string' },
  });
  const read = new Command('read', { description: 'Read.', extensions: [mcpCommand({})] })
    .options(
      selectors.withOptions({
        connection: { extensions: [mcpInput({ exposure: 'deny' })] },
        workspace: { extensions: [mcpInput({ exposure: 'allow' })] },
      }),
    )
    .action(({ options, out }) => out.print(`${options.connection}/${options.workspace ?? 'all'}`));
  return new Application('desk', { description: 'Read a desk.', plugins: [mcp()] }).command(read);
}

/** One application for each build fault the plugin's hook raises. */
/** The options every fault's application shares: the build, a description, and the plugin. */
const faulty = { description: 'A faulty fixture.', plugins: [mcp()] };

/** A tool whose `file` option the author excluded, declared as the given settings say. */
function requiredExcluded(
  settings: { required: true } | { required: 'non-interactive' } | { required?: false },
) {
  const command = new Command('get', { description: 'Get.', extensions: [mcpCommand({})] });
  const fields = { description: 'The file.', extensions: [mcpInput({ exclude: true })] };
  const get = command.option('file', { ...fields, type: 'string', ...settings });
  return new Application('app', faulty)
    .command(get.action(dispatch))
    .command(new Command('plain', { description: 'Plain.' }).action(dispatch));
}

/** A tool whose `message` and `file` options form one group of the given kind, with the named members excluded. */
function groupExcluded(kind: 'oneRequired' | 'requiredTogether', outside: readonly string[]) {
  const declare = (name: string) =>
    ({
      description: `The ${name}.`,
      ...(outside.includes(name) ? { extensions: [mcpInput({ exclude: true })] } : {}),
      type: 'string',
    }) satisfies OptionConfig;
  const get = new Command('get', { description: 'Get.', extensions: [mcpCommand({})] })
    .option('message', declare('message'))
    .option('file', declare('file'));
  const grouped =
    kind === 'oneRequired'
      ? get.oneRequired('message', 'file')
      : get.requiredTogether('message', 'file');
  return new Application('app', faulty)
    .command(grouped.action(dispatch))
    .command(new Command('plain', { description: 'Plain.' }).action(dispatch));
}

const faults = {
  'both-keys': bothKeysScenario,
  'one-required-all-excluded': () => groupExcluded('oneRequired', ['message', 'file']),
  'one-required-some-excluded': () => groupExcluded('oneRequired', ['file']),
  'optional-input-excluded': () => requiredExcluded({}),
  'property-name-taken': () =>
    new Application('app', faulty)
      .command(
        new Command('get', { description: 'Get.', extensions: [mcpCommand({})] })
          .argument('path', { description: 'A path.', required: true })
          .option('path', { description: 'Another path.', type: 'string' })
          .action(dispatch),
      )
      .command(new Command('plain', { description: 'Plain.' }).action(dispatch)),
  'property-name-taken-global': () =>
    new Application('app', faulty)
      .globalOption('path', { description: 'A global path.', type: 'string' })
      .command(
        new Command('get', { description: 'Get.', extensions: [mcpCommand({})] })
          .argument('path', { description: 'A path.', required: true })
          .action(dispatch),
      )
      .command(new Command('plain', { description: 'Plain.' }).action(dispatch)),
  'required-input-excluded': () => requiredExcluded({ required: true }),
  'required-input-excluded-content': requiredContentExcluded,
  'required-input-excluded-non-interactive': () =>
    requiredExcluded({ required: 'non-interactive' }),
  'root-arguments': () =>
    new Application('app', faulty)
      .argument('files', { description: 'The files.', variadic: true })
      .action(dispatch),
  'together-all-excluded': () => groupExcluded('requiredTogether', ['message', 'file']),
  'together-some-excluded': () => groupExcluded('requiredTogether', ['file']),
  'tool-name-taken': () => {
    const create = new Command('create', {
      description: 'Create.',
      extensions: [mcpCommand({})],
    }).action(dispatch);
    const scratch = new Command('scratch', { description: 'Scratch work.' }).command(create);
    const flat = new Command('scratch_create', {
      description: 'Create flat.',
      extensions: [mcpCommand({})],
    }).action(dispatch);
    return new Application('app', faulty)
      .command(scratch)
      .command(flat)
      .command(new Command('plain', { description: 'Plain.' }).action(dispatch));
  },
  'tool-name-taken-root': () =>
    new Application('app', { ...faulty, extensions: [mcpCommand({})] })
      .command(
        new Command('app', {
          description: 'Named like the application.',
          extensions: [mcpCommand({})],
        }).action(dispatch),
      )
      .action(dispatch),
  'tool-needs-terminal': () =>
    new Application('app', faulty)
      .command(
        new Command('top', { description: 'A live view.', extensions: [mcpCommand({})] })
          .needsTerminal()
          .action(dispatch),
      )
      .command(new Command('plain', { description: 'Plain.' }).action(dispatch)),
  'tool-needs-terminal-root': () =>
    new Application('app', { ...faulty, extensions: [mcpCommand({})] })
      .needsTerminal()
      .action(dispatch),
  'tool-view-not-declared': () =>
    new Application('app', faulty).command(
      new Command('get', { description: 'Get.', extensions: [mcpCommand({ view: 'table' })] })
        .result<{ key: string }>({
          views: { json: json(), jsonl: jsonl(), records: { render: () => '' } },
        })
        .action(dispatch),
    ),
  'tool-view-without-result': () =>
    new Application('app', faulty).command(
      new Command('get', {
        description: 'Get.',
        extensions: [mcpCommand({ view: 'records' })],
      }).action(dispatch),
    ),
  'tool-without-action': () => {
    const clear = new Command('clear', { description: 'Clear.' }).action(dispatch);
    const cache = new Command('cache', {
      description: 'The cache.',
      extensions: [mcpCommand({})],
    }).command(clear);
    return new Application('app', faulty)
      .command(cache)
      .command(new Command('plain', { description: 'Plain.' }).action(dispatch));
  },
  'tool-without-action-root': () =>
    new Application('app', { ...faulty, extensions: [mcpCommand({})] }).command(
      new Command('plain', { description: 'Plain.' }).action(dispatch),
    ),
};

/**
 * One tool that reports the columns its views read and warns at length, served from a process
 * whose environment holds a narrow COLUMNS. A tool call is an invocation by name, with no terminal.
 */
function columns() {
  const measure = new Command('measure', {
    description: 'Report the columns.',
    extensions: [mcpCommand({})],
  }).action(async ({ out }) => {
    await out.render(null, { render: (_value, context) => `${String(context.columns)}\n` });
    await out.warn('a warning long enough to wrap at twenty columns');
  });
  return new Application('columns', { description: 'Report columns.', plugins: [mcp()] }).command(
    measure,
  );
}

/** A format that adds a second line to its value. */
const twoLines = (value: string) => `${value}\nsecond line`;

/**
 * One tool that renders a table with a multi-line format cell and records with an authored line
 * break, served from a process whose environment holds a narrow COLUMNS.
 */
function fitted() {
  const grid = new Command('grid', {
    description: 'Render a table and records.',
    extensions: [mcpCommand({})],
  }).action(async ({ out }) => {
    const rows = [
      { left: 'x y z', right: 'hello world' },
      { left: 'q', right: 'zz' },
    ];
    await out.render(
      rows,
      table({
        columns: [
          { header: 'A', key: 'left' },
          { align: 'right', format: twoLines, key: 'right' },
        ],
      }),
    );
    await out.render(
      [{ key: 'one', kind: 'first\nsecond words here' }],
      records({ identifier: 'key' }),
    );
  });
  return new Application('fitted', {
    description: 'Render fitted views.',
    plugins: [mcp()],
  }).command(grid);
}

/**
 * The narrow COLUMNS the process serving a scenario holds in its environment. Only the process
 * entry, `mcp.mjs`, sets it, before it builds the scenario, so building one in-process changes no
 * environment.
 */
const processColumns: Readonly<Record<string, string>> = { columns: '20', fitted: '10' };

const scenarios = {
  calls,
  columns,
  excluded,
  exposure,
  fitted,
  listing,
  multiline,
  negativeOnly,
  numericDefaults,
  piped,
  progress,
  served,
  timeZone,
  ...faults,
};

function createScenario(name: string, env: Record<string, string | undefined> = {}) {
  const factory = Object.entries(scenarios).find(([key]) => key === name)?.[1];
  if (factory === undefined) {
    throw new Error(`Unknown fixture scenario: ${name}`);
  }
  const value: unknown = factory(env);
  if (!(value instanceof Application)) {
    throw new Error('The fixture must declare an Application.');
  }
  return value;
}

/** Declaration-only evidence has no application run or process exit status. */
function inspectScenario(name: string) {
  try {
    createScenario(name).inspect();
    return { stdout: 'inspected\n' };
  } catch (error) {
    if (!(error instanceof DeclarationError)) {
      throw error;
    }
    return {
      stdout: `thrown:${error.exitCode}:${error.rule?.identity}: ${ruleText(error)}\n`,
    };
  }
}

async function run(args: string[], options: { env?: Record<string, string> } = {}) {
  const [name = '', ...argv] = args;
  const env = options.env ?? {};
  return await runOnMock(createScenario(name, env), {
    argv,
    env,
    release: { build: env.FIXTURE_BUILD === 'development' ? 'development' : 'distributed' },
  });
}

export { createScenario, inspectScenario, processColumns, run };
