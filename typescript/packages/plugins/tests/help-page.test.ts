/*
 * Acceptance plan for the first-party help and version plugins (docs/plugins/README.md).
 *
 * The first-party plugins are proven when fixture applications install `help()` and `version()`
 * from `@loomcli/plugins` through `plugins`, ahead of other plugins so that help and version win a
 * tie, and public APIs alone produce the pages the reference pins. The byte comparisons run with
 * color and modifiers disabled, and separate expectations cover themed output. Each case runs
 * under Node and Bun. The cases:
 *
 * - Pages. A root with an action and children, a group, and a child with an action and children
 *   each print their usage forms, options, and hints. In the usage fixture below, `run --help`
 *   prints the page even though the required `source` argument is missing.
 * - Deprecated and hidden members. A deprecated Command prints its message on a second masthead
 *   line, and a hidden Command routed to directly prints its own page.
 * - Groups. A group prints a page with the children form alone and a `<group> <command>` row on its
 *   parent's page.
 * - Version. `--version` prints the application name and its declared version, an Application that
 *   omits `version` prints the unversioned sentinel (packages/plugins/tests/version.test.ts), and
 *   `--help --version` prints help (shared conformance case `projections-control-help-then-version`).
 */

import { Application, Command, plugin } from '@loomcli/core';
import { help } from '@loomcli/plugins/help';
import { expect, test } from 'vite-plus/test';

import { runOnMock } from './fixtures/in-process.ts';
import { run as fixtureRun } from './fixtures/run-app.js';

/** One page the fixture printed, with the single newline `out.print` appends. */
async function run(scenario: string, argv: string[]) {
  return await fixtureRun([scenario, ...argv]);
}

/** A page written by hand, as its lines. `out.print` ends it with exactly one newline. */
function page(...lines: string[]) {
  return { status: 0, stderr: '', stdout: `${lines.join('\n')}\n` };
}

test('a root with an action and children prints both usage forms and the closing hint', async () => {
  await expect(run('nested', ['--help'])).resolves.toEqual(
    page(
      'store · Keep a local store.',
      '',
      'USAGE',
      '  store [options]',
      '  store <command> [options]',
      '',
      'COMMANDS',
      '  cache <command>  Manage the cache.',
      '  sync [command]   Copy the store to a remote.',
      '',
      'GLOBAL OPTIONS',
      '  -h, --help     Show this help.',
      '  -V, --version  Print the version.',
      '',
      'Run store <command> --help for command details.',
    ),
  );
});

test('a group prints the children form alone, because it has no other form', async () => {
  await expect(run('nested', ['cache', '--help'])).resolves.toEqual(
    page(
      'store cache · Manage the cache.',
      '',
      'USAGE',
      '  store cache <command> [options]',
      '',
      'COMMANDS',
      '  clear  Empty the cache.',
      '',
      'GLOBAL OPTIONS',
      '  -h, --help     Show this help.',
      '  -V, --version  Print the version.',
      '',
      'Run store cache <command> --help for command details.',
    ),
  );
});

test('a child with an action and children of its own prints both forms', async () => {
  await expect(run('nested', ['sync', '--help'])).resolves.toEqual(
    page(
      'store sync · Copy the store to a remote.',
      '',
      'USAGE',
      '  store sync [options]',
      '  store sync <command> [options]',
      '',
      'COMMANDS',
      '  now  Copy it at once.',
      '',
      'GLOBAL OPTIONS',
      '  -h, --help     Show this help.',
      '  -V, --version  Print the version.',
      '',
      'Run store sync <command> --help for command details.',
    ),
  );
});

test('an option row spells each polarity and placeholder, and folds in the globals', async () => {
  await expect(run('cells', ['--help'])).resolves.toEqual(
    page(
      'app · Show one option row for each spelling.',
      '',
      'USAGE',
      '  app [options]',
      '',
      'OPTIONS',
      '  -f, --file <path>  The document to read.',
      '      --explain      Explain the selected command and exit.',
      '  -m <metric>        What each row counts.  (default: bytes)',
      '  -t, --total        Add a total row.',
      '      --no-quiet     Print nothing.',
      '      --[no-]cache   Use the cache.',
      '      --verbose      Say more.',
      '  -h, --help         Show this help.',
      '  -V, --version      Print the version.',
    ),
  );
});

test('a right cell carries the description, then the facts that apply, in one parenthesis', async () => {
  await expect(run('facts', ['--help'])).resolves.toEqual(
    page(
      'app · Show one right cell for each fact.',
      '',
      'USAGE',
      '  app <path> [depth] --field <field>... --legacy-field <legacy-field>... --source <source> [options]',
      '',
      'ARGUMENTS',
      '  path   Dot path to read.',
      '  depth  How deep to walk.  (default: 1)',
      '',
      'OPTIONS',
      '  -F, --field <field>                A field to keep.  (required; repeatable)',
      '      --legacy-field <legacy-field>  A field to keep, the old way.  (required; repeatable; deprecated: Use --field instead.)',
      '      --mode <mode>                  How to print.  (default: plain)',
      '      --tags <tags>                  The tags to keep.  (repeatable; default: one two)',
      '      --limit <limit>                How many rows.  (default: 3)',
      String.raw`      --label <label>                The label.  (default: a\nb)`,
      '      --count <count>                How many items.  (default: 10)',
      '      --nan <nan>                    The unset ratio.  (default: NaN)',
      '      --inf <inf>                    The upper bound.  (default: Infinity)',
      '      --note <note>                  A note.',
      '      --source <source>              (required)',
      '      --plain',
      '      --no-legacy-quiet              Print nothing, the old way.  (deprecated: Use --quiet instead.)',
      '  -h, --help                         Show this help.',
      '  -V, --version                      Print the version.',
    ),
  );
});

test('a counted option ends its spellings with an ellipsis, and an implied value brackets its placeholder', async () => {
  await expect(run('kinds', ['--help'])).resolves.toEqual(
    page(
      'copyit · Copy files with backups.',
      '',
      'USAGE',
      '  copyit <files...> --tag[=<tag>]... -m[<mode>] [options]',
      '',
      'ARGUMENTS',
      '  files  The files to copy.',
      '',
      'OPTIONS',
      '  -b, --backup[=<control>]  How to back up each file. Use none, simple, or numbered.  (implied: simple)',
      '      --suffix[=<suffix>]   The backup suffix.  (default: ~; implied: .bak)',
      '  -c[<color>]               (implied: auto)',
      String.raw`      --tag[=<tag>]         (required; repeatable; implied: a\nb)`,
      '  -m[<mode>]                (required; implied: fast)',
      '  -v, --verbose...          Say more.',
      '  -q...',
      '      --level...            (deprecated: Use -v instead.)',
      '  -h, --help                Show this help.',
      '  -V, --version             Print the version.',
    ),
  );
});

test('the quiet-marked option prints no ellipsis, because a further -q adds nothing', async () => {
  await expect(run('verbose', ['--help'])).resolves.toEqual(
    page(
      'fetchit · Fetch records.',
      '',
      'USAGE',
      '  fetchit [options]',
      '',
      'OPTIONS',
      '  -h, --help        Show this help.',
      '  -V, --version     Print the version.',
      '  -v, --verbose...  Show more detail. Repeat it for more.',
      '  -q, --quiet       Hide info and success messages.',
    ),
  );
});

test('a default JSON cannot render prints as String renders it', async () => {
  const result = await run('unencodable', ['--help']);
  expect(result).toMatchObject({ status: 0, stderr: '' });
  expect(result.stdout).toContain('  --shape <shape>  The shape.  (default: [object Object])\n');
  expect(result.stdout).toMatch(/^ {6}--list <list> {4}The list\. {2}\(default: 7\)$/mu);
});

test('a root with children prints GLOBAL OPTIONS and the action form', async () => {
  await expect(run('usage', ['--help'])).resolves.toEqual(
    page(
      'app · Do the work.',
      '',
      'USAGE',
      '  app [options]',
      '  app <command> [options]',
      '',
      'COMMANDS',
      '  run   Run one job.',
      '  pack  Pack the files.',
      '',
      'GLOBAL OPTIONS',
      '      --key <key>    The key to use.',
      '  -f, --file <file>  The document to read.',
      '  -h, --help         Show this help.',
      '  -V, --version      Print the version.',
      '',
      'Run app <command> --help for command details.',
    ),
  );
});

test('the action form holds the arguments, then the node required options', async () => {
  await expect(run('usage', ['run', '--help'])).resolves.toEqual(
    page(
      'app run · Run one job.',
      '',
      'USAGE',
      '  app run <source> [target] --out <out> --tag <tag>... [options]',
      '',
      'ARGUMENTS',
      '  source  Where to read.',
      '  target  Where to write.',
      '',
      'OPTIONS',
      '  -o, --out <out>    The output path.  (required)',
      '      --tag <tag>    A tag to apply.  (required; repeatable)',
      '      --mode <mode>  How to run.',
      '',
      'GLOBAL OPTIONS',
      '      --key <key>    The key to use.',
      '  -f, --file <file>  The document to read.',
      '  -h, --help         Show this help.',
      '  -V, --version      Print the version.',
    ),
  );
});

test('a required variadic argument prints its ellipsis inside the required brackets', async () => {
  await expect(run('usage', ['pack', '--help'])).resolves.toEqual(
    page(
      'app pack · Pack the files.',
      '',
      'USAGE',
      '  app pack <files...> [options]',
      '',
      'ARGUMENTS',
      '  files  The files to pack.',
      '',
      'GLOBAL OPTIONS',
      '      --key <key>    The key to use.',
      '  -f, --file <file>  The document to read.',
      '  -h, --help         Show this help.',
      '  -V, --version      Print the version.',
    ),
  );
});

test('a node with no description prints its path alone, with details joined by line feeds', async () => {
  await expect(run('prose', ['--help'])).resolves.toEqual(
    page(
      'app',
      '',
      '  first line',
      '  second line',
      '  third line',
      '',
      'USAGE',
      '  app [options]',
      '',
      'OPTIONS',
      '  -h, --help     Show this help.',
      '  -V, --version  Print the version.',
      '',
      'EXAMPLES',
      '  $ app run one',
      '    The first job.',
      '  $ app run two',
    ),
  );
});

test('a hidden child leaves no row in COMMANDS, and a child that is also deprecated leaves none', async () => {
  await expect(run('children', ['--help'])).resolves.toEqual(
    page(
      'app · Do the work.',
      '',
      'USAGE',
      '  app [options]',
      '  app <command> [options]',
      '',
      'COMMANDS',
      '  get              Read one value at a path.',
      '  fetch            Read one value at a path.  (deprecated: Use get instead.)',
      '  cache <command>  Manage the cache.',
      '',
      'GLOBAL OPTIONS',
      '  -h, --help     Show this help.',
      '  -V, --version  Print the version.',
      '',
      'Run app <command> --help for command details.',
    ),
  );
});

test('a deprecated Command carries its message on a second masthead line', async () => {
  await expect(run('children', ['fetch', '--help'])).resolves.toEqual(
    page(
      'app fetch · Read one value at a path.',
      '  Deprecated: Use get instead.',
      '',
      'USAGE',
      '  app fetch [options]',
      '',
      'GLOBAL OPTIONS',
      '  -h, --help     Show this help.',
      '  -V, --version  Print the version.',
    ),
  );
});

test('a Command that needs a terminal says so under its masthead, and help prints without one', async () => {
  const app = new Application('monitor', { plugins: [help()] })
    .command(
      new Command('top', { description: 'Show a live view.' })
        .needsTerminal()
        .action(() => undefined),
    )
    .action(() => undefined);
  const result = await runOnMock(app, { argv: ['top', '--help'] });
  expect(result).toMatchObject({ status: 0, stderr: '' });
  expect(result.stdout).toBe(
    [
      'monitor top · Show a live view.',
      '  Needs a terminal: stdin and stderr, outside CI.',
      '',
      'USAGE',
      '  monitor top [options]',
      '',
      'GLOBAL OPTIONS',
      '  -h, --help  Show this help.',
      '',
    ].join('\n'),
  );
});

test('a negative-only option prints no default fact on either page, and keeps its bindings', async () => {
  const app = new Application('app', { plugins: [help()] })
    .option('input', {
      description: 'Ask no questions.',
      env: 'APP_INPUT',
      polarity: 'negative',
      type: 'boolean',
    })
    .option('cache', { description: 'Skip the cache.', polarity: 'negative', type: 'boolean' })
    .action(() => undefined);
  const expected = page(
    'app',
    '',
    'USAGE',
    '  app [options]',
    '',
    'OPTIONS',
    '      --no-input  Ask no questions.  (env: APP_INPUT)',
    '      --no-cache  Skip the cache.',
    '  -h, --help      Show this help.',
  );
  await expect(runOnMock(app, { argv: ['--help'] })).resolves.toMatchObject(expected);
  await expect(runOnMock(app, { argv: ['-h'] })).resolves.toMatchObject(expected);
});

test('a line break in a description or a deprecation message prints as one space', async () => {
  await expect(run('multiline', ['--help'])).resolves.toEqual(
    page(
      'app · Do the work.',
      '',
      'USAGE',
      '  app [options]',
      '  app <command> [options]',
      '',
      'COMMANDS',
      '  fetch  Read one value at a path.  (deprecated: Use get instead.)',
      '',
      'GLOBAL OPTIONS',
      '  -h, --help     Show this help.',
      '  -V, --version  Print the version.',
      '',
      'Run app <command> --help for command details.',
    ),
  );
  await expect(run('multiline', ['fetch', '--help'])).resolves.toEqual(
    page(
      'app fetch · Read one value at a path.',
      '  Deprecated: Use get instead.',
      '',
      'USAGE',
      '  app fetch [options]',
      '',
      'OPTIONS',
      '      --depth <depth>  How deep to walk.',
      '',
      'GLOBAL OPTIONS',
      '  -h, --help     Show this help.',
      '  -V, --version  Print the version.',
    ),
  );
});

test('a hidden Command routed to directly prints its own page like any other', async () => {
  await expect(run('children', ['debug', '--help'])).resolves.toEqual(
    page(
      'app debug · Dump the document.',
      '',
      'USAGE',
      '  app debug [options]',
      '',
      'OPTIONS',
      '      --depth <depth>  How deep to walk.',
      '',
      'GLOBAL OPTIONS',
      '  -h, --help     Show this help.',
      '  -V, --version  Print the version.',
    ),
  );
});

test('a group whose children are all hidden prints the children form and no other listing', async () => {
  await expect(run('children', ['cache', '--help'])).resolves.toEqual(
    page(
      'app cache · Manage the cache.',
      '',
      'USAGE',
      '  app cache <command> [options]',
      '',
      'GLOBAL OPTIONS',
      '  -h, --help     Show this help.',
      '  -V, --version  Print the version.',
    ),
  );
});

test('a root whose children are all hidden prints no children form, no COMMANDS, and no hint', async () => {
  await expect(run('unlisted', ['--help'])).resolves.toEqual(
    page(
      'app · Do the work.',
      '',
      'USAGE',
      '  app [options]',
      '',
      'GLOBAL OPTIONS',
      '  -h, --help     Show this help.',
      '  -V, --version  Print the version.',
    ),
  );
});

test('a hidden option, required ones included, leaves the action form, OPTIONS, and GLOBAL OPTIONS, and deprecated is last', async () => {
  await expect(run('scoped', ['--help'])).resolves.toEqual(
    page(
      'app · Do the work.',
      '',
      'USAGE',
      '  app [options]',
      '  app <command> [options]',
      '',
      'COMMANDS',
      '  run  Run one job.',
      '',
      'OPTIONS',
      '      --mode <mode>  How to print.  (default: plain; deprecated: Use --style instead.)',
      '',
      'GLOBAL OPTIONS',
      '      --key <key>  The key to use.',
      '  -h, --help       Show this help.',
      '  -V, --version    Print the version.',
      '',
      'Run app <command> --help for command details.',
    ),
  );
});

test('a hidden global option leaves GLOBAL OPTIONS on a non-root page', async () => {
  await expect(run('scoped', ['run', '--help'])).resolves.toEqual(
    page(
      'app run · Run one job.',
      '',
      'USAGE',
      '  app run [options]',
      '',
      'GLOBAL OPTIONS',
      '      --key <key>  The key to use.',
      '  -h, --help       Show this help.',
      '  -V, --version    Print the version.',
    ),
  );
});

test('a hidden option of either scope leaves the folded root OPTIONS', async () => {
  await expect(run('folded', ['--help'])).resolves.toEqual(
    page(
      'app · Do the work.',
      '',
      'USAGE',
      '  app [options]',
      '',
      'OPTIONS',
      '      --mode <mode>  How to print.',
      '      --key <key>    The key to use.',
      '  -h, --help         Show this help.',
      '  -V, --version      Print the version.',
    ),
  );
});

test('an option row lists its variables and its configuration key last among the facts but deprecated, never a value', async () => {
  const expected = page(
    'app · Show each binding fact.',
    '',
    'USAGE',
    '  app [options]',
    '',
    'OPTIONS',
    '      --region[=<region>]  The region to use.  (default: eu; implied: us; env: APP_REGION APP_ZONE; config: cloud.region)',
    '      --cache              Use the cache.  (env: APP_CACHE)',
    '      --retries <retries>  (config: retries)',
    '      --old <old>          (env: APP_OLD; config: old; deprecated: Use --region instead.)',
    '      --token <token>      The access token.',
    '  -h, --help               Show this help.',
    '  -V, --version            Print the version.',
  );
  // The compact page prints the same facts, and its hints follow.
  await expect(run('bindings', ['--help'])).resolves.toEqual(expected);
  const compact = await run('bindings', ['-h']);
  expect(compact.stdout).toContain('(env: APP_CACHE)');
  expect(compact.stdout).toContain('config: cloud.region)');
  expect(compact.stdout).not.toContain('APP_TOKEN');
});

test("a multiple option's env fact names its delimiter as a JSON string after the variables, on both pages", async () => {
  const expected = page(
    'app · Show each list binding.',
    '',
    'USAGE',
    '  app [options]',
    '',
    'OPTIONS',
    '      --field <field>    A field to print.  (repeatable; env: APP_FIELDS FIELDS as a list separated by ",")',
    '      --word <word>      (repeatable; env: APP_WORDS as a list separated by " ")',
    '      --secret <secret>  (repeatable)',
    '  -h, --help             Show this help.',
    '  -V, --version          Print the version.',
  );
  await expect(run('list-bindings', ['--help'])).resolves.toEqual(expected);
  const compact = await run('list-bindings', ['-h']);
  expect(compact.stdout).toContain(
    '(repeatable; env: APP_FIELDS FIELDS as a list separated by ",")',
  );
  expect(compact.stdout).not.toContain('APP_SECRETS');
  expect(compact.stdout).not.toContain('";"');
});

/** A root that reads files and holds a `completion` group, with or without the passthrough mode. */
function reader(passthrough: boolean) {
  const files = new Application('textstat', { plugins: [help()] }).argument('files', {
    description: 'The files to count.',
    variadic: true,
  });
  const group = new Command('completion', { description: 'Print a script.' }).command(
    new Command('bash').action(() => undefined),
  );
  return (passthrough ? files.passthrough() : files).command(group).action(() => undefined);
}

test('a root with arguments and a visible child ends ARGUMENTS with the -- row', async () => {
  const result = await runOnMock(reader(false), { argv: ['--help'] });
  expect(result.stdout).toContain(
    [
      'ARGUMENTS',
      '  files  The files to count.',
      '  --     Read every later word as an argument, even a command name.',
    ].join('\n'),
  );
  expect(result.stdout).toContain(
    '  textstat [files...] [options]\n  textstat <command> [options]',
  );
});

test('the passthrough mode keeps its own row, and a child page or a childless root has no -- row', async () => {
  const passing = await runOnMock(reader(true), { argv: ['--help'] });
  expect(passing.stdout).toContain('-- <args>...');
  expect(passing.stdout).not.toContain('even a command name');
  const child = await runOnMock(reader(false), { argv: ['completion', '--help'] });
  expect(child.stdout).not.toContain('even a command name');
  const childless = new Application('textstat', { plugins: [help()] })
    .argument('files', { variadic: true })
    .action(() => undefined);
  const childlessPage = await runOnMock(childless, { argv: ['--help'] });
  expect(childlessPage.stdout).not.toContain('even a command name');
});

test('a root with arguments whose only child is hidden has no -- row', async () => {
  const hiddenOnly = new Application('textstat', { plugins: [help()] })
    .argument('files', { description: 'The files to count.', variadic: true })
    .command(new Command('internal', { hidden: true }).action(() => undefined))
    .action(() => undefined);
  const hiddenPage = await runOnMock(hiddenOnly, { argv: ['--help'] });
  expect(hiddenPage.stdout).toContain('  files  The files to count.');
  expect(hiddenPage.stdout).not.toContain('even a command name');
});

test('an arity option prints its placeholder once per word, in its row and in the action form', async () => {
  await expect(run('arity', ['draw', '--help'])).resolves.toEqual(
    page(
      'app draw · Draw one shape.',
      '',
      'USAGE',
      '  app draw --point <point> <point> (--edge <edge> <edge>)... [options]',
      '',
      'OPTIONS',
      '      --point <point> <point>      A corner.  (required)',
      '      --edge <edge> <edge>         (required; repeatable)',
      '      --size <size> <size>         (default: 800 600; env: BOX_SIZE as 2 values separated by "x")',
      '      --mark <mark> <mark> <mark>  (repeatable; default: [["1","2","3"]])',
      '',
      'GLOBAL OPTIONS',
      '  -h, --help     Show this help.',
      '  -V, --version  Print the version.',
    ),
  );
});

test('a dynamic spelling leaves help to the author and the declared help flag to its plugin', async () => {
  const filters = plugin('filters', {
    onUnknownOption: () => ({ remap: ['--eq=type:note'], takesValue: true }),
  });
  const app = new Application('app', { plugins: [help(), filters] }).command(
    new Command('find', { description: 'Filter by any field.' })
      .option('eq', { description: 'Match a field.', multiple: true, type: 'string' })
      .action(({ out }) => out.print('ran')),
  );
  const result = await runOnMock(app, { argv: ['find', '--type', 'note', '--help'] });
  expect(result).toMatchObject({ status: 0, stderr: '' });
  expect(result.stdout).toContain('Filter by any field.');
  expect(result.stdout).toContain('--eq');
  expect(result.stdout).not.toContain('--type');
});
