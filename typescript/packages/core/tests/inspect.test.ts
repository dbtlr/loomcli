import { Application } from '@loomcli/core';
import { expect, test } from 'vite-plus/test';

import { invoke as invokeFixture } from './run-fixture.ts';

/** The fixture encodes a declared `undefined` as this marker, which JSON alone cannot carry. */
const none = '#undefined';

/** A declaration that carries no extension value reports the empty record, never a missing key. */
const bare = { extensions: {}, requiredWhen: null, schema: null };

/** The facts an option reports when its declaration states none of them, global or local. */
const owned = {
  aliases: [],
  control: false,
  deprecated: none,
  env: [],
  extensions: {},
  hidden: false,
  schema: null,
  visibleAliases: [],
};

async function invokeInspect(graph: string, mode = 'json') {
  const result = await invokeFixture(new URL('fixtures/inspect.mjs', import.meta.url), [
    graph,
    mode,
  ]);
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);
  return JSON.parse(result.stdout);
}

const leaf = {
  aliases: [],
  arguments: [],
  children: [],
  deprecated: none,
  description: none,
  extensions: {},
  hasAction: true,
  hidden: false,
  needsTerminal: false,
  optionGroups: [],
  options: [],
  passthrough: null,
  result: null,
  visibleAliases: [],
};

test('inspects a graph of globals, a root action, and three children', async () => {
  await expect(invokeInspect('jsonkit')).resolves.toEqual({
    configuration: null,
    description: none,
    globals: [
      {
        ...owned,
        arity: null,
        background: false,
        default: none,
        description: none,
        envAllowEmpty: false,
        envDelimiter: null,
        implied: null,
        lastWins: false,
        long: '--file',
        multiple: false,
        name: 'file',
        required: false,
        requiredWhen: null,
        short: '-f',
        type: 'string',
        validateOmitted: false,
        validated: false,
      },
      {
        ...owned,
        color: false,
        description: none,
        interaction: false,
        long: '--quiet',
        name: 'quiet',
        negative: null,
        plain: false,
        polarity: 'positive',
        short: '-q',
        type: 'boolean',
      },
    ],
    name: 'jsonkit',
    root: {
      aliases: [],
      arguments: [],
      children: [
        {
          ...leaf,
          arguments: [
            {
              ...bare,
              default: none,
              description: none,
              name: 'path',
              required: true,
              validateOmitted: false,
              validated: false,
              variadic: false,
            },
          ],
          name: 'get',
          passthrough: null,
          path: ['get'],
          result: null,
        },
        {
          ...leaf,
          arguments: [
            {
              ...bare,
              default: none,
              description: none,
              name: 'path',
              required: false,
              validateOmitted: false,
              validated: false,
              variadic: false,
            },
          ],
          name: 'keys',
          passthrough: null,
          path: ['keys'],
          result: null,
        },
        {
          ...leaf,
          name: 'select',
          optionGroups: [],
          options: [
            {
              ...owned,
              arity: null,
              background: false,
              default: none,
              description: none,
              envAllowEmpty: false,
              envDelimiter: null,
              implied: null,
              lastWins: false,
              long: '--field',
              multiple: true,
              name: 'field',
              required: true,
              requiredWhen: null,
              short: '-F',
              type: 'string',
              validateOmitted: false,
              validated: false,
            },
          ],
          passthrough: null,
          path: ['select'],
          result: null,
        },
      ],
      deprecated: none,
      description: none,
      extensions: {},
      hasAction: true,
      hidden: false,
      name: null,
      needsTerminal: false,
      optionGroups: [],
      options: [],
      passthrough: null,
      path: [],
      result: null,
      visibleAliases: [],
    },
    version: '0.0.0',
  });
});

test('an explicit version of 0.0.0 inspects identically to an omitted version', async () => {
  await expect(invokeInspect('jsonkit-versioned')).resolves.toEqual(await invokeInspect('jsonkit'));
});

test('reports the version and every declared description, and the root reports the graph one', async () => {
  await expect(invokeInspect('described')).resolves.toEqual({
    configuration: null,
    description: 'Reads a JSON document.',
    globals: [
      {
        ...owned,
        arity: null,
        background: false,
        default: none,
        description: 'The document to read.',
        envAllowEmpty: false,
        envDelimiter: null,
        implied: null,
        lastWins: false,
        long: '--file',
        multiple: false,
        name: 'file',
        required: false,
        requiredWhen: null,
        short: '-f',
        type: 'string',
        validateOmitted: false,
        validated: false,
      },
    ],
    name: 'described',
    root: {
      aliases: [],
      arguments: [],
      children: [
        {
          aliases: [],
          arguments: [
            {
              ...bare,
              default: none,
              description: 'The path to read.',
              name: 'path',
              required: true,
              validateOmitted: false,
              validated: false,
              variadic: false,
            },
          ],
          children: [],
          deprecated: none,
          description: 'Reads one value.',
          extensions: {},
          hasAction: true,
          hidden: false,
          name: 'get',
          needsTerminal: false,
          optionGroups: [],
          options: [
            {
              ...owned,
              color: false,
              description: 'Prints the value unquoted.',
              interaction: false,
              long: '--raw',
              name: 'raw',
              negative: null,
              plain: false,
              polarity: 'positive',
              short: null,
              type: 'boolean',
            },
          ],
          passthrough: null,
          path: ['get'],
          result: null,
          visibleAliases: [],
        },
      ],
      deprecated: none,
      description: 'Reads a JSON document.',
      extensions: {},
      hasAction: true,
      hidden: false,
      name: null,
      needsTerminal: false,
      optionGroups: [],
      options: [],
      passthrough: null,
      path: [],
      result: null,
      visibleAliases: [],
    },
    version: '1.2.0',
  });
});

test('reports hidden and deprecated on every Command and option, and neither on the root', async () => {
  await expect(invokeInspect('listing')).resolves.toEqual({
    configuration: null,
    description: none,
    globals: [
      {
        ...owned,
        arity: null,
        background: false,
        default: none,
        deprecated: 'Use --path instead.',
        description: none,
        envAllowEmpty: false,
        envDelimiter: null,
        implied: null,
        lastWins: false,
        long: '--file',
        multiple: false,
        name: 'file',
        required: false,
        requiredWhen: null,
        short: '-f',
        type: 'string',
        validateOmitted: false,
        validated: false,
      },
      {
        ...owned,
        color: false,
        description: none,
        hidden: true,
        interaction: false,
        long: '--quiet',
        name: 'quiet',
        negative: null,
        plain: false,
        polarity: 'positive',
        short: null,
        type: 'boolean',
      },
    ],
    name: 'listing',
    root: {
      aliases: [],
      arguments: [],
      children: [
        {
          ...leaf,
          deprecated: 'Use get instead.',
          name: 'fetch',
          optionGroups: [],
          options: [
            {
              ...owned,
              arity: null,
              background: false,
              default: none,
              deprecated: 'Use --plain instead.',
              description: none,
              envAllowEmpty: false,
              envDelimiter: null,
              hidden: true,
              implied: null,
              lastWins: false,
              long: '--raw',
              multiple: false,
              name: 'raw',
              required: false,
              requiredWhen: null,
              short: null,
              type: 'string',
              validateOmitted: false,
              validated: false,
            },
          ],
          passthrough: null,
          path: ['fetch'],
          result: null,
        },
        { ...leaf, hidden: true, name: 'debug', path: ['debug'] },
      ],
      deprecated: none,
      description: none,
      extensions: {},
      hasAction: true,
      hidden: false,
      name: null,
      needsTerminal: false,
      optionGroups: [],
      options: [],
      passthrough: null,
      path: [],
      result: null,
      visibleAliases: [],
    },
    version: '0.0.0',
  });
});

test('inspects a group at two named levels below the root', async () => {
  await expect(invokeInspect('nested')).resolves.toEqual({
    configuration: null,
    description: none,
    globals: [],
    name: 'store',
    root: {
      aliases: [],
      arguments: [],
      children: [
        {
          aliases: ['c'],
          arguments: [],
          children: [
            { ...leaf, name: 'clear', path: ['cache', 'clear'] },
            { ...leaf, aliases: ['ls', 'l'], name: 'list', path: ['cache', 'list'] },
          ],
          deprecated: none,
          description: none,
          extensions: {},
          hasAction: false,
          hidden: false,
          name: 'cache',
          needsTerminal: false,
          optionGroups: [],
          options: [],
          passthrough: null,
          path: ['cache'],
          result: null,
          visibleAliases: [],
        },
      ],
      deprecated: none,
      description: none,
      extensions: {},
      hasAction: true,
      hidden: false,
      name: null,
      needsTerminal: false,
      optionGroups: [],
      options: [],
      passthrough: null,
      path: [],
      result: null,
      visibleAliases: [],
    },
    version: '0.0.0',
  });
});

test('reports the declared result on every Command, and null where none is declared', async () => {
  const children = await invokeInspect('results').then((fixtureResult) =>
    fixtureResult.root.children.map((child: { name: string; result: unknown }) => [
      child.name,
      child.result,
    ]),
  );
  expect(children).toEqual([
    [
      'count',
      {
        default: 'table',
        kind: 'value',
        mediaTypes: { table: null },
        piped: 'table',
        views: ['table'],
      },
    ],
    // The names keep their record order.
    // The later views() call appended one name and moved the default to it.
    [
      'paths',
      {
        default: 'wide',
        kind: 'rows',
        mediaTypes: { list: null, table: null, wide: null },
        piped: 'wide',
        views: ['list', 'table', 'wide'],
      },
    ],
    ['plain', null],
  ]);
  await expect(
    invokeInspect('results').then((fixtureResult) => fixtureResult.root.result),
  ).resolves.toBeNull();
});

test('reports the accepted spellings of each polarity and of a short-only option', async () => {
  await expect(
    invokeInspect('polarity').then((fixtureResult) => fixtureResult.root.options),
  ).resolves.toEqual([
    {
      ...owned,
      color: false,
      description: none,
      interaction: false,
      long: '--total',
      name: 'total',
      negative: '--no-total',
      plain: false,
      polarity: 'both',
      short: '-t',
      type: 'boolean',
    },
    {
      ...owned,
      color: false,
      description: none,
      interaction: false,
      long: '--color',
      name: 'color',
      negative: null,
      plain: false,
      polarity: 'positive',
      short: null,
      type: 'boolean',
    },
    {
      ...owned,
      color: false,
      description: none,
      interaction: false,
      long: null,
      name: 'cache',
      negative: '--no-cache',
      plain: false,
      polarity: 'negative',
      short: null,
      type: 'boolean',
    },
    {
      ...owned,
      arity: null,
      background: false,
      default: none,
      description: none,
      envAllowEmpty: false,
      envDelimiter: null,
      implied: null,
      lastWins: false,
      long: null,
      multiple: false,
      name: 'mode',
      required: false,
      requiredWhen: null,
      short: '-m',
      type: 'string',
      validateOmitted: false,
      validated: false,
    },
  ]);
});

test('reads each spelling role from the table, including a name that begins with "no-"', async () => {
  await expect(
    invokeInspect('roles').then((fixtureResult) => fixtureResult.root.options),
  ).resolves.toEqual([
    {
      ...owned,
      color: false,
      description: none,
      interaction: false,
      long: '--no-color',
      name: 'no-color',
      negative: '--no-no-color',
      plain: false,
      polarity: 'both',
      short: '-n',
      type: 'boolean',
    },
    {
      ...owned,
      arity: null,
      background: false,
      default: none,
      description: none,
      envAllowEmpty: false,
      envDelimiter: null,
      implied: null,
      lastWins: false,
      long: null,
      multiple: true,
      name: 'field',
      required: false,
      requiredWhen: null,
      short: '-F',
      type: 'string',
      validateOmitted: false,
      validated: false,
    },
  ]);
});

test('wraps a declared default and leaves an undeclared one undefined', async () => {
  const root = await invokeInspect('defaults').then((fixtureResult) => fixtureResult.root);
  expect(root.options).toEqual([
    {
      ...owned,
      arity: null,
      background: false,
      default: { value: '1' },
      description: none,
      envAllowEmpty: false,
      envDelimiter: null,
      implied: null,
      lastWins: false,
      long: '--depth',
      multiple: false,
      name: 'depth',
      required: false,
      requiredWhen: null,
      short: null,
      type: 'string',
      validateOmitted: false,
      validated: false,
    },
    {
      ...owned,
      arity: null,
      background: false,
      default: { value: none },
      description: none,
      envAllowEmpty: false,
      envDelimiter: null,
      implied: null,
      lastWins: false,
      long: '--limit',
      multiple: false,
      name: 'limit',
      required: false,
      requiredWhen: null,
      short: null,
      type: 'string',
      validateOmitted: false,
      validated: true,
    },
    {
      ...owned,
      arity: null,
      background: false,
      default: none,
      description: none,
      envAllowEmpty: false,
      envDelimiter: null,
      implied: null,
      lastWins: false,
      long: '--plain',
      multiple: false,
      name: 'plain',
      required: false,
      requiredWhen: null,
      short: null,
      type: 'string',
      validateOmitted: false,
      validated: false,
    },
  ]);
  expect(root.arguments).toEqual([
    {
      ...bare,
      default: { value: 'root' },
      description: none,
      name: 'path',
      required: false,
      validateOmitted: false,
      validated: false,
      variadic: false,
    },
  ]);
});

test('reports the option and the argument that validate their own omission', async () => {
  const root = await invokeInspect('omission').then((fixtureResult) => fixtureResult.root);
  expect(root.options).toEqual([
    {
      ...owned,
      arity: null,
      background: false,
      default: none,
      description: none,
      envAllowEmpty: false,
      envDelimiter: null,
      implied: null,
      lastWins: false,
      long: '--file',
      multiple: false,
      name: 'file',
      required: false,
      requiredWhen: null,
      short: null,
      type: 'string',
      validateOmitted: true,
      validated: true,
    },
    {
      ...owned,
      arity: null,
      background: false,
      default: none,
      description: none,
      envAllowEmpty: false,
      envDelimiter: null,
      implied: null,
      lastWins: false,
      long: '--size',
      multiple: false,
      name: 'size',
      required: false,
      requiredWhen: null,
      short: null,
      type: 'string',
      validateOmitted: false,
      validated: true,
    },
  ]);
  expect(root.arguments).toEqual([
    {
      ...bare,
      default: none,
      description: none,
      name: 'path',
      required: false,
      validateOmitted: true,
      validated: true,
      variadic: false,
    },
  ]);
});

test('throws a DeclarationError a consumer catches by class, without run()', async () => {
  await expect(invokeInspect('invalid', 'catch')).resolves.toEqual({
    caught: true,
    message: 'The root Command has no action. Register an action.',
    name: 'DeclarationError',
  });
});

test('reports an optional variadic argument with its declared default', async () => {
  await expect(
    invokeInspect('tails').then((fixtureResult) => fixtureResult.root.arguments),
  ).resolves.toEqual([
    {
      ...bare,
      default: { value: ['a'] },
      description: none,
      name: 'files',
      required: false,
      validateOmitted: false,
      validated: false,
      variadic: true,
    },
  ]);
});

test('inspect() leaves a default that only its validator rejects to run()', async () => {
  await expect(invokeInspect('schema-default', 'catch')).resolves.toEqual({
    caught: false,
  });
  const result = await invokeFixture(new URL('fixtures/inspect.mjs', import.meta.url), [
    'schema-default',
    'run',
  ]);
  expect(result.stderr).toBe('faults: Something went wrong.\n');
  expect(JSON.parse(result.stdout)).toEqual({ code: 1 });
});

test('run() still reports a build fault with code 1', async () => {
  const result = await invokeFixture(new URL('fixtures/inspect.mjs', import.meta.url), [
    'invalid',
    'run',
  ]);
  expect(result.stderr).toBe('invalid: Something went wrong.\n');
  expect(JSON.parse(result.stdout)).toEqual({ code: 1 });
});

test('returns frozen data and builds a new graph on each call', async () => {
  await expect(invokeInspect('jsonkit', 'freeze')).resolves.toEqual({
    attempts: [
      { label: 'name', rejected: true },
      { label: 'globals', rejected: true },
      { label: 'option', rejected: true },
      { label: 'root', rejected: true },
      { label: 'children', rejected: true },
      { label: 'argument', rejected: true },
      { label: 'aliases', rejected: true },
    ],
    repeats: 'jsonkit',
  });
});

test('an option declared with lastWins false inspects as lastWins false', () => {
  const graph = new Application('app')
    .option('editor', { lastWins: false, type: 'string' })
    .action(() => {})
    .inspect();
  expect(graph.root.options[0]).toMatchObject({ lastWins: false, name: 'editor', type: 'string' });
});
