// Acceptance plan for options supplied by the host (docs/core/options.md).
// Exercise the public projections and the actual CLI and MCP calls on an in-process Application.
import { createInterface } from 'node:readline';
import { PassThrough } from 'node:stream';

import { Application, Command } from '@loomcli/core';
import { completion } from '@loomcli/plugins/completion';
import { help } from '@loomcli/plugins/help';
import { manifest } from '@loomcli/plugins/manifest';
import { mcp } from '@loomcli/plugins/mcp';
import { mcpCommand, mcpInput } from '@loomcli/plugins/mcp/extension';
import { commandReferences } from '@loomcli/plugins/skills';
import { suggestions } from '@loomcli/plugins/suggestions';
import { mockProcess } from '@loomcli/testing';
import { oneOf } from '@loomcli/validators';
import { expect, test } from 'vite-plus/test';

import { request } from '../../mcp/tests/session.js';
import { runOnMock } from './fixtures/in-process.js';

test('an MCP tool rejects an override before dispatch and keeps the server’s connection', async () => {
  const seen: string[] = [];
  const remote = new Command('remote', { extensions: [mcpCommand({})] })
    .option('read', { type: 'boolean' })
    .option('profile', { cli: false, env: 'APP_PROFILE', type: 'string' });
  const app = new Application('list', { extensions: [mcpCommand({})], plugins: [mcp()] })
    .globalOption('region', { cli: false, env: 'REGION', type: 'string' })
    .command(remote.requires('read', 'profile').action(() => undefined))
    .option('connection', { cli: false, env: 'CONNECTION', required: true, type: 'string' })
    .option('token', {
      cli: false,
      env: 'TOKEN',
      extensions: [mcpInput({ exclude: true })],
      type: 'string',
    })
    .action(async ({ options, out }) => {
      seen.push(options.connection);
      await out.print([options.connection, options.region, options.token ?? 'omitted'].join('/'));
    });

  const mock = mockProcess({
    argv: ['mcp'],
    env: { CONNECTION: 'reader', REGION: 'west', TOKEN: 'excluded' },
  });
  const { ask, close } = toolSession(app, mock);
  try {
    const listing = await ask(request(1, 'tools/list'));
    expect(listing).toHaveProperty('result.tools.0.inputSchema', {
      additionalProperties: false,
      properties: {},
      type: 'object',
    });
    for (const key of ['connection', 'region']) {
      const answer = await ask(
        request(key, 'tools/call', { arguments: { [key]: 'override' }, name: 'list' }),
      );
      expect(answer).toMatchObject({
        result: {
          content: [
            {
              text: `Tool "list" takes no argument "${key}". Use a property its input schema lists.`,
              type: 'text',
            },
          ],
          isError: true,
        },
      });
    }
    expect(seen).toEqual([]);
    const answer = await ask(request(2, 'tools/call', { name: 'list' }));
    expect(answer).toMatchObject({
      result: { content: [{ text: 'reader/west/omitted\n', type: 'text' }], isError: false },
    });
    expect(seen).toEqual(['reader']);
    const missing = await ask(
      request(3, 'tools/call', { arguments: { read: true }, name: 'remote' }),
    );
    expect(missing).toMatchObject({
      result: {
        content: [
          {
            text: expect.stringContaining(
              'Remove "read", or have the host supply "profile".\nlist: The host can supply "profile" through the "APP_PROFILE" environment variable.',
            ),
          },
        ],
        isError: true,
      },
    });
  } finally {
    await close();
  }
});

function toolSession(app: Pick<Application, 'run'>, mock: ReturnType<typeof mockProcess>) {
  // Keep stdin open for the replies. EOF cancels outstanding calls.
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const lines = createInterface({ input: stdout });
  const replies = lines[Symbol.asyncIterator]();
  const running = app.run({ process: { ...mock, stdin, stdout } });
  const ask = async (message: ReturnType<typeof request>): Promise<unknown> => {
    stdin.write(`${JSON.stringify(message)}\n`);
    const reply = await replies.next();
    return JSON.parse(reply.value);
  };
  const close = async () => {
    stdin.end();
    lines.close();
    await expect(running).resolves.toBe(0);
  };
  return { ask, close };
}

test.each([
  [true, false],
  [false, true],
  [false, false],
] as const)(
  'oneRequired only offers sources available to the call (local CLI %s, excluded connection CLI %s)',
  async (local, connection) => {
    const app = new Application('kit', { extensions: [mcpCommand({})], plugins: [mcp()] })
      .option('local', { cli: local, env: 'KIT_LOCAL', type: 'boolean' })
      .option('connection', {
        cli: connection,
        env: 'KIT_CONNECTION',
        extensions: [mcpInput({ exclude: true })],
        type: 'string',
      })
      .oneRequired('local', 'connection')
      .action(() => undefined);
    const mock = mockProcess({ argv: ['mcp'], env: { KIT_CONNECTION: 'reader' } });
    const { ask, close } = toolSession(app, mock);
    try {
      const reply = await ask(request(1, 'tools/call', { name: 'kit' }));
      const message = local
        ? 'One of options "local" and "connection" is required. Supply at least one of them.'
        : 'One of options "local" and "connection" is required. Have the host supply at least one of them.\nThe host can supply "local" through the "KIT_LOCAL" environment variable.';
      expect(reply).toMatchObject({
        result: { isError: true, structuredContent: { failure: { message } } },
      });
    } finally {
      await close();
    }
  },
);

function inventory() {
  return new Application('kit', { plugins: [help(), manifest(), completion(), suggestions()] })
    .globalOption('region', { cli: false, env: 'REGION', type: 'string' })
    .command(
      new Command('list')
        .option('connection', {
          cli: false,
          env: 'CONNECTION',
          required: true,
          type: 'string',
          validate: oneOf(['reader', 'writer']),
        })
        .option('detail', { type: 'boolean' })
        .requires('detail', 'connection')
        .action(() => undefined),
    );
}

test('help, generated references and the manifest omit restricted options and their groups', async () => {
  const app = inventory();
  const helpPage = await runOnMock(app, { argv: ['list', '--help'] });
  const listed = await runOnMock(app, { argv: ['list', '--manifest'] });
  const references = commandReferences(app.inspect(), { commands: [[]], guidance: false });
  const manual = references.map(({ content }) => content).join('');
  expect(helpPage.status).toBe(0);
  expect(listed.status).toBe(0);
  expect(JSON.parse(listed.stdout)).toHaveProperty('command.optionGroups', []);
  for (const output of [helpPage.stdout, manual, listed.stdout]) {
    expect(output).toContain('--detail');
    expect(output).not.toMatch(/connection|region/iu);
  }
});

test('completion and suggestions offer no CLI input or correction for a host value', async () => {
  const app = inventory();
  const completed = await runOnMock(app, {
    argv: ['completion', '__complete', '--', 'list', '--'],
  });
  expect(completed.stdout).toContain('--detail');
  expect(completed.stdout).not.toMatch(/connection|region/iu);
  const rejected = await runOnMock(app, { argv: ['list'], env: { CONNECTION: 'readre' } });
  expect(rejected.status).toBe(2);
  expect(rejected.stderr).toContain('from CONNECTION');
  expect(rejected.stderr).not.toContain('Did you mean');
});

test('the help Command still works and answers for a disabled help option', async () => {
  const app = new Application('kit', {
    plugins: [help({ command: true }).withOptions({ help: { cli: false } })],
  }).command(new Command('list').action(() => undefined));
  const page = await runOnMock(app, { argv: ['help'] });
  expect(page.status).toBe(0);
  expect(page.stdout).toContain('list');
  expect(page.stdout).not.toContain('--help');
  const error = await runOnMock(app, { argv: ['list', '--bogus'] });
  expect(error.status).toBe(2);
  expect(error.stderr).toContain('Run "kit help list" to see the usage.\n');
});

test('the MCP Command description never advertises a transport option the operator cannot use', async () => {
  const app = new Application('kit', {
    plugins: [help(), mcp().withOptions({ http: { cli: false } })],
  });
  const page = await runOnMock(app, { argv: ['mcp', '--help'] });
  expect(page.status).toBe(0);
  expect(page.stdout).toContain("Serve this application's tools to an MCP client.");
  expect(page.stdout).not.toContain('--http');
});
