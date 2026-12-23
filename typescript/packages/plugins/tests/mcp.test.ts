/*
 * Acceptance plan for the MCP plugin (docs/plugins/mcp.md).
 *
 * The plugin is proven when fixture applications install `mcp()` and opt Commands in, some with
 * `annotations: { openWorld: false, readOnly: true }`, and public APIs alone produce these results
 * under Node and Bun:
 *
 * - A real session. A process test launches a fixture application's `mcp` Command and drives a
 *   session over stdio: `server/discover` names the application, its version, and its description;
 *   `tools/list` lists the opted-in Commands in graph order, the root first, with each Command's
 *   schema, and no property for a hidden or control-marked option (the first-party control marks
 *   are proven in control-marks.test.ts); and a call of each tool answers as below. Closing stdin
 *   ends the process with exit 0.
 * - Results. A call renders the Command's piped view, or the view its `mcpCommand` value names, and
 *   answers the output as text with no `structuredContent`; a view that declares
 *   `application/json` answers its text and as `structuredContent`; a Command that warns
 *   answers the output and then the warning as a second text item; and a failure answers
 *   `isError: true` with the failure's report as text and `structuredContent` `{ exitCode: 65,
 *   failure: { code: 'missing', exitCode: 65, message: 'Nothing is at "x". Read another path.',
 *   hints: [] } }`.
 * - Errors. An unknown tool and non-object arguments answer `-32602`. A key outside the schema
 *   answers the plugin's tool execution error. A value of the wrong shape and a missing required
 *   argument answer `isError: true` with the by-name sentence, no help hint, and a form whose code
 *   is `invalid-input`. A fixture tool whose action throws a `TypeError` answers the form
 *   `internal` with `Something went wrong.` from a bundle.
 * - Cancellation and concurrency. A fixture tool that waits on its signal is cancelled by
 *   `notifications/cancelled` and answers nothing while a second call answers. Two overlapping
 *   calls answer by their own ids. A run cancelled through a caller signal aborts both calls in
 *   flight.
 * - Progress. A fixture tool with a progress line of total 3 that updates to 1, 2, and 3 and ends,
 *   called with a progress token, sends five `notifications/progress` with `progress` 1, 2, 3, 4,
 *   and 5, none with a `total`, and the messages `Fetching records 0/3 (started)`, `Fetching
 *   records 1/3 (updated)`, `Fetching records 2/3 (updated)`, `Fetching records 3/3 (updated)`, and
 *   `Fetching records 3/3 (ended)`, before its result, whose text holds the start and end lines. A
 *   spinner line that starts, changes its label once, and ends sends `progress` 1, 2, and 3. A
 *   spinner line `Fetching records` that ends with the message `Fetched 3 records.` sends `Fetching
 *   records (started)` and `Fetched 3 records. (ended)`. Two lines that each start and end in one
 *   call share the token and one counter, so their four notifications read `progress` 1 to 4 in the
 *   order their events were delivered, and none is left out. A line skipped with a message sends
 *   `Fetched nothing: the cache is fresh (skipped)`, a counted line warned with one sends `Fetched
 *   118 of 120 records 118/120 (warned)`, and a cleared line sends `Reading the cache (ended)`, and
 *   the result's text holds each start line and the skipped and warned end lines. The same call without a token sends no
 *   notification, and a call the client cancels sends none after its cancellation. A hand-drawn
 *   region that reports `{ completed: 1 }` with no label sends the message `1 (started)`, and one
 *   that reports `{}` sends `(started)`.
 * - Fixtures. Fixture applications prove a hidden Command that opts in listed, a deprecated one
 *   listed with its message opening the description, an alias never listed, a description and a
 *   property description override, annotations projected and omitted, the build faults, among them a view the result does not declare, with
 *   their diagnostics in both builds, a property derived for each kind of input with a `null`
 *   schema, an array property for a multiple option, a mapped `json` view under another key chosen
 *   for `structuredContent`, a view under `application/json` whose text does not parse answering
 *   text alone, and the install accepted on a root that declares arguments.
 * - Packed consumers. `check:packed` installs the packed pack, imports `@loomcli/plugins/mcp` and
 *   `@loomcli/plugins/mcp/extension`, compiles against their declarations, finds no `@loom/mcp`
 *   among the tarball's dependencies or in any of its built files, and serves an MCP session from a
 *   fixture application under Node and Bun.
 */

import { describe, expect, it } from 'vite-plus/test';

import { ruleParts } from '../../../scripts/test-rules.js';
import { handshakeRequest, initialize, request } from '../../mcp/tests/session.js';
import type { Message } from '../../mcp/tests/session.js';
import { inspectScenario, run } from './fixtures/mcp-app.js';
import { called, kitInfo, serve, toolNamed, toolsOf } from './mcp-helpers.js';

describe('discovery', () => {
  it('server/discover names the application as the server and offers tools alone', async () => {
    const session = serve('listing');
    session.send(request(1, 'server/discover'));
    const answer: Message = await session.next();
    const ending = await session.close();
    expect(answer).toEqual({
      id: 1,
      jsonrpc: '2.0',
      result: {
        _meta: kitInfo,
        cacheScope: 'private',
        capabilities: { tools: {} },
        resultType: 'complete',
        supportedVersions: ['2026-07-28', '2025-11-25', '2025-06-18'],
        ttlMs: 0,
      },
    });
    expect(ending).toMatchObject({ status: 0, stderr: '' });
  });

  it('an application with no description leaves it out of the identity', async () => {
    const session = serve('calls');
    session.send(request(1, 'tools/list'));
    const answer = await session.next();
    await session.close();
    expect(answer.result).toHaveProperty(['_meta'], {
      'io.modelcontextprotocol/serverInfo': { name: 'calls', version: '2.0.0' },
    });
  });
});

describe('the listing', () => {
  it('tools/list lists every opted-in Command in graph order, the root first, in one page', async () => {
    const session = serve('listing');
    session.send(request(1, 'tools/list'));
    const answer = await session.next();
    await session.close();
    const result = Object(answer.result);
    expect(result).toMatchObject({ cacheScope: 'private', resultType: 'complete', ttlMs: 0 });
    expect(result).not.toHaveProperty('nextCursor');
    expect(result.tools.map((tool: unknown) => Object(tool).name)).toEqual([
      'kit',
      'read',
      'kinds',
      'cache_clear_all',
      'secret',
      'old',
      'worded',
      'bare',
    ]);
  });

  it('the root tool lists the global options it can take, minus hidden and control options', async () => {
    expect(toolNamed(await toolsOf('listing'), 'kit')).toEqual({
      annotations: { destructiveHint: false, idempotentHint: true },
      description: 'A fixture kit.',
      inputSchema: {
        additionalProperties: false,
        properties: {
          file: { description: 'The document.', type: 'string' },
          verbose: { description: 'Say more.', minimum: 0, type: 'integer' },
        },
        type: 'object',
      },
      name: 'kit',
    });
  });

  it('a tool lists arguments, then local options, then globals, with each published schema', async () => {
    expect(toolNamed(await toolsOf('listing'), 'read')).toEqual({
      annotations: { openWorldHint: false, readOnlyHint: true },
      description: 'Read one value.',
      inputSchema: {
        additionalProperties: false,
        properties: {
          depth: { default: 1, description: 'How deep to read.', minimum: 1, type: 'integer' },
          file: { description: 'The document.', type: 'string' },
          'old-depth': {
            description: 'Deprecated: Use depth instead.\nThe former depth.',
            type: 'string',
          },
          path: { description: 'A dot path from the document root.', type: 'string' },
          quiet: { description: 'Print the value alone.', type: 'boolean' },
          verbose: { description: 'Say more.', minimum: 0, type: 'integer' },
        },
        required: ['path'],
        type: 'object',
      },
      name: 'read',
    });
  });

  it('lists numeric defaults in their declared shape and omits a whole default if one word fails', async () => {
    const draw = Object(toolNamed(await toolsOf('numericDefaults'), 'draw'));
    const { properties } = draw.inputSchema;
    expect(properties.scale).toEqual({ default: 0.125, type: 'number' });
    expect(properties.limit.default).toBe(3);
    expect(properties.point.default).toEqual([
      [7, -2],
      [0, 4],
    ]);
    expect(properties.steps).not.toHaveProperty('default');
    expect(properties.timeout).not.toHaveProperty('default');
  });

  it('the properties keep declaration order: arguments, local options, then globals', async () => {
    const read = Object(toolNamed(await toolsOf('listing'), 'read'));
    expect(Object.keys(read.inputSchema.properties)).toEqual([
      'path',
      'depth',
      'quiet',
      'old-depth',
      'file',
      'verbose',
    ]);
  });

  it('an input with no published schema reads one derived from its kind', async () => {
    const kinds = Object(toolNamed(await toolsOf('listing'), 'kinds'));
    expect(kinds.annotations).toBeUndefined();
    expect(kinds.inputSchema).toEqual({
      additionalProperties: false,
      properties: {
        box: {
          description: 'A box.',
          items: { type: 'string' },
          maxItems: 2,
          minItems: 2,
          type: 'array',
        },
        file: { description: 'The document.', type: 'string' },
        first: { description: 'One open word.', type: 'string' },
        flag: { description: 'A flag.', type: 'boolean' },
        label: {
          default: ['a', 'b'],
          description: 'A label.',
          items: { type: 'string' },
          type: 'array',
        },
        level: { description: 'A count.', minimum: 0, type: 'integer' },
        name: { default: 'anon', description: 'An open string.', type: 'string' },
        point: {
          description: 'A point.',
          items: { items: { type: 'integer' }, maxItems: 2, minItems: 2, type: 'array' },
          minItems: 1,
          type: 'array',
        },
        rest: { description: 'More open words.', items: { type: 'string' }, type: 'array' },
        size: {
          description: 'A size.',
          items: { enum: ['s', 'm'], type: 'string' },
          type: 'array',
        },
        tag: { description: 'A tag.', items: { type: 'string' }, minItems: 1, type: 'array' },
        topic: { description: 'A topic.', items: { type: 'string' }, minItems: 1, type: 'array' },
        unset: { description: 'No default to publish.', type: 'string' },
        verbose: { description: 'Say more.', minimum: 0, type: 'integer' },
      },
      required: ['first', 'tag', 'topic', 'point'],
      type: 'object',
    });
  });

  it('a tool name joins the path with underscores, each hyphen written as one, and no application name', async () => {
    expect(toolNamed(await toolsOf('listing'), 'cache_clear_all')).toMatchObject({
      annotations: { destructiveHint: true },
      description: 'Clear every entry.',
    });
  });

  it('a hidden Command that opts in is a tool, and an alias never is', async () => {
    const tools = await toolsOf('listing');
    expect(toolNamed(tools, 'secret')).toMatchObject({ description: 'A hidden tool.' });
    expect(toolNamed(tools, 'r')).toBeUndefined();
  });

  it("a deprecated tool's description opens with its migration message", async () => {
    expect(toolNamed(await toolsOf('listing'), 'old')).toMatchObject({
      description: 'Deprecated: Use read instead.\nRead one value the old way.',
    });
  });

  it('a line break in a core description or a deprecation message reads as one space', async () => {
    expect(toolNamed(await toolsOf('multiline'), 'fetch')).toMatchObject({
      description: 'Deprecated: Use get instead.\nRead one value at a path.',
      inputSchema: {
        properties: {
          depth: { description: 'Deprecated: Use --level.\nHow deep to walk.' },
          path: { description: 'The path.' },
        },
      },
    });
    const session = serve('multiline');
    session.send(request(1, 'server/discover'));
    const answer: Message = await session.next();
    await session.close();
    expect(JSON.stringify(answer.result)).toContain('"description":"A fixture kit."');
  });

  it('a negative-only option says to send false for what its core description says', async () => {
    const build = Object(toolNamed(await toolsOf('negativeOnly'), 'build'));
    expect(JSON.stringify(build.inputSchema.properties)).toBe(
      String.raw`{"hooks":{"type":"boolean","description":"Send false for this: Skip hooks."},"cache":{"type":"boolean","description":"Whether to read the cache."},"lint":{"type":"boolean","description":"Deprecated: Use check instead.\nSend false for this: Skip lint."},"tests":{"type":"boolean"},"minify":{"type":"boolean","description":"Minify the output."}}`,
    );
  });

  it("the extension's description replaces the core one, and a tool with neither carries none", async () => {
    const tools = await toolsOf('listing');
    expect(toolNamed(tools, 'worded')).toMatchObject({
      description: 'An agent description.\nIt keeps its line break.',
    });
    expect(toolNamed(tools, 'bare')).not.toHaveProperty('description');
  });
});

/** One tool call's answer, from a fresh session of the scenario's application. */

describe('an initialize-era client', () => {
  it('opens with initialize, then lists and calls tools in the shape of 2025-06-18', async () => {
    const session = serve('calls');
    session.send(initialize(0, '2025-06-18'));
    await expect(session.next()).resolves.toEqual({
      id: 0,
      jsonrpc: '2.0',
      result: {
        capabilities: { tools: {} },
        protocolVersion: '2025-06-18',
        serverInfo: { name: 'calls', version: '2.0.0' },
      },
    });
    session.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    session.send(handshakeRequest(1, 'tools/list'));
    const listing = await session.next();
    expect(Object.keys(Object(listing.result))).toEqual(['tools']);
    expect(toolNamed(Object(listing.result).tools, 'members')).toBeDefined();
    session.send(handshakeRequest(2, 'tools/call', { name: 'missing' }));
    await expect(session.next()).resolves.toMatchObject({
      result: { isError: true, structuredContent: { exitCode: 65 } },
    });
    await expect(session.close()).resolves.toMatchObject({ status: 0, stderr: '' });
  });

  it('answers a JSON view that prints an array as text alone', async () => {
    const session = serve('calls');
    session.send(initialize(0, '2025-11-25'));
    await session.next();
    session.send(handshakeRequest(1, 'tools/call', { name: 'members' }));
    await expect(session.next()).resolves.toEqual({
      id: 1,
      jsonrpc: '2.0',
      result: { content: [{ text: '[\n  "a",\n  "b"\n]\n', type: 'text' }], isError: false },
    });
    await session.close();
  });
});

describe('protocol errors', () => {
  it('an unknown tool is invalid params', async () => {
    const answer = await called('calls', 'ehco');
    expect(answer.error).toEqual({
      code: -32_602,
      message: 'Unknown tool "ehco". Call tools/list for the tool names.',
    });
  });

  it.each([[['hi']], ['hi'], [null]])('arguments of %j are invalid params', async (args) => {
    const answer = await called('calls', 'echo', args);
    expect(answer.error).toEqual({
      code: -32_602,
      message: 'Tool "echo" arguments must be an object. Supply a JSON object of named inputs.',
    });
  });

  it('a cursor is invalid params', async () => {
    const session = serve('calls');
    session.send(request(1, 'tools/list', { cursor: 'next' }));
    const answer = await session.next();
    await session.close();
    expect(answer.error).toEqual({
      code: -32_602,
      message: 'The cursor is not one this server issued. Call tools/list without a cursor.',
    });
  });
});

type Rule =
  | 'property-name-taken'
  | 'required-input-excluded'
  | 'tool-name-taken'
  | 'tool-needs-terminal'
  | 'tool-view-not-declared'
  | 'tool-view-without-result'
  | 'tool-without-action';

describe('build faults', () => {
  it.each<[string, Rule, string, string]>([
    [
      'tool-name-taken',
      'tool-name-taken',
      'Commands "scratch create" and "scratch_create" both serve the MCP tool "scratch_create".',
      'Rename one Command, or remove mcpCommand from one of them.',
    ],
    [
      'tool-name-taken-root',
      'tool-name-taken',
      'The root Command and Command "app" both serve the MCP tool "app".',
      'Rename one Command, or remove mcpCommand from one of them.',
    ],
    [
      'tool-without-action',
      'tool-without-action',
      'Command "cache" carries mcpCommand and registers no action.',
      'Remove mcpCommand, or opt in the Commands under it.',
    ],
    [
      'tool-without-action-root',
      'tool-without-action',
      'The root Command carries mcpCommand and registers no action.',
      'Remove mcpCommand, or opt in the Commands under it.',
    ],
    [
      'tool-needs-terminal',
      'tool-needs-terminal',
      'Command "top" carries mcpCommand and needs a terminal, which no tool call has.',
      'Remove mcpCommand, or remove needsTerminal from the Command.',
    ],
    [
      'tool-needs-terminal-root',
      'tool-needs-terminal',
      'The root Command carries mcpCommand and needs a terminal, which no tool call has.',
      'Remove mcpCommand, or remove needsTerminal from the Command.',
    ],
    [
      'tool-view-not-declared',
      'tool-view-not-declared',
      'Command "get" names view "table" for its MCP tool, which its result does not declare.',
      'Name a view from json, jsonl, records, or remove view from mcpCommand.',
    ],
    [
      'tool-view-without-result',
      'tool-view-not-declared',
      'Command "get" names view "records" for its MCP tool and declares no result.',
      'Remove view from mcpCommand, or declare a result with that view.',
    ],
    [
      'property-name-taken',
      'property-name-taken',
      'Command "get" declares argument "path" and option "path", which one MCP tool lists under one name.',
      'Rename one of them, or remove mcpCommand.',
    ],
    [
      'property-name-taken-global',
      'property-name-taken',
      'Command "get" declares argument "path" and global option "path", which one MCP tool lists under one name.',
      'Rename one of them, or remove mcpCommand.',
    ],
    ...(['required-input-excluded', 'required-input-excluded-non-interactive'] as const).map(
      (scenario): [string, Rule, string, string] => [
        scenario,
        'required-input-excluded',
        'Command "get" requires option "file" and excludes it from its MCP tool, which leaves every call without a value.',
        'Make the option optional, or remove exclude from its mcpInput value.',
      ],
    ),
    [
      'required-input-excluded-content',
      'required-input-excluded',
      'Command "get" requires option "file" and excludes it from its MCP tool, which leaves every call without a value.',
      'Make the option optional, or remove exclude from its mcpInput value.',
    ],
    [
      'one-required-all-excluded',
      'required-input-excluded',
      'Command "get" requires one of options "message" and "file" and excludes every one from its MCP tool, which leaves every call without a value.',
      'Remove exclude from the mcpInput value of one of them.',
    ],
    [
      'together-some-excluded',
      'required-input-excluded',
      'Command "get" requires options "message" and "file" together and excludes "file" from its MCP tool, so a call that supplies the rest always fails.',
      'Exclude every option of the group from the tool, or none.',
    ],
  ])('%s fails every build under its rule', async (scenario, rule, sentence, correction) => {
    expect(inspectScenario(scenario)).toEqual({
      stdout: `thrown:1:@loomcli/plugins/mcp/${rule}: ${sentence} ${correction}\n`,
    });
    // A run that never serves a tool fails as the run that serves them does.
    for (const argv of [['plain'], ['mcp']]) {
      const developed = await run([scenario, ...argv], {
        env: { FIXTURE_BUILD: 'development' },
      });
      expect(developed).toMatchObject({ status: 1, stdout: '' });
      expect(ruleParts(developed.stderr)).toEqual({
        correction,
        identity: `@loomcli/plugins/mcp/${rule}`,
        sentence,
      });
      await expect(run([scenario, ...argv])).resolves.toEqual({
        status: 1,
        stderr: 'app: Something went wrong.\n',
        stdout: '',
      });
    }
  });

  it.each(['optional-input-excluded', 'one-required-some-excluded', 'together-all-excluded'])(
    '%s raises no fault, because a call can still satisfy every rule',
    async (scenario) => {
      expect(inspectScenario(scenario)).toEqual({
        stdout: 'inspected\n',
      });
    },
  );

  it('an application whose root declares arguments can install the plugin', async () => {
    expect(inspectScenario('root-arguments')).toEqual({ stdout: 'inspected\n' });
  });
});
