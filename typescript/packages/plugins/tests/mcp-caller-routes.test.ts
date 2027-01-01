/**
 * Acceptance plan for what each route to a tool's options reaches (docs/plugins/mcp.md, Who may
 * supply an option).
 *
 * - Removal. A removed option is on no tool's schema and no command line, and the server's variable
 *   reaches neither, beside a denied option and an excluded one that the command line still takes.
 * - Refusals. A refused tool call and a refused command line load no provider, whichever way the
 *   option is closed to that caller.
 */
import { Application, Command, optionSet, plugin, provider } from '@loomcli/core';
import type { Provider } from '@loomcli/core';
import { format } from '@loomcli/plugins/format';
import { help } from '@loomcli/plugins/help';
import { mcp } from '@loomcli/plugins/mcp';
import { mcpCommand, mcpInput } from '@loomcli/plugins/mcp/extension';
import { mockProcess } from '@loomcli/testing';
import { describe, expect, it } from 'vite-plus/test';

import { request } from '../../mcp/tests/session.js';
import { runOnMock } from './fixtures/in-process.js';
import { toolSession } from './mcp-helpers.js';

const env = { SHOP_AISLE: 'host', SHOP_BIN: 'host', SHOP_SHELF: 'host', SHOP_TILL: 'host' };

const stock = optionSet({
  aisle: { env: 'SHOP_AISLE', type: 'string' },
  bin: { env: 'SHOP_BIN', type: 'string' },
  shelf: { env: 'SHOP_SHELF', type: 'string' },
});

/** A plugin that owns a global option and a Command, installed beside the formatter. */
const tills = plugin('@fixture/tills', {
  commands: [new Command('tills', { extensions: [mcpCommand({})] }).action(() => undefined)],
  options: { till: { env: 'SHOP_TILL', type: 'string' } },
});

/** The application, and each load of the provider its tool needs. */
function shop() {
  const loads: string[] = [];
  const ledger: Provider<'ledger', string> = provider('ledger', {
    load: () => {
      loads.push('ledger');
      return Promise.resolve({ default: () => 'open' });
    },
  });
  const count = new Command('count', { extensions: [mcpCommand({})], uses: [ledger] })
    .options(
      stock.withOptions({
        aisle: false,
        bin: { extensions: [mcpInput({ exclude: true })] },
        shelf: { extensions: [mcpInput({ exposure: 'deny' })] },
      }),
    )
    .action(({ options, out, provided }) => {
      const read: Readonly<Record<string, unknown>> = options;
      return out.print(
        [provided.ledger, read.aisle, options.bin, options.shelf, Object.hasOwn(read, 'aisle')]
          .map(String)
          .join('/'),
      );
    });
  const app = new Application('shop', {
    plugins: [help(), format(), mcp(), tills.withOptions({ till: false })],
  }).command(count);
  return { app, loads };
}

async function asked(app: Pick<Application, 'run'>, params: Readonly<Record<string, unknown>>) {
  const { ask, close } = toolSession(app, mockProcess({ argv: ['mcp'], env }));
  try {
    const answer = await ask(
      request(1, params.name === undefined ? 'tools/list' : 'tools/call', { ...params }),
    );
    return Object(answer).result;
  } finally {
    await close();
  }
}

describe('a removed option', () => {
  it('is on no route, beside a denied one and an excluded one the command line still takes', async () => {
    const { app } = shop();
    const listing = await asked(app, {});
    for (const tool of Object(listing).tools) {
      expect(tool.inputSchema.properties).toEqual({});
    }
    await expect(asked(app, { name: 'count' })).resolves.toMatchObject({
      content: [{ text: 'open/undefined/undefined/host/false\n' }],
      isError: false,
    });
    await expect(
      runOnMock(app, { argv: ['count', '--bin', 'typed', '--shelf', 'typed'], env }),
    ).resolves.toMatchObject({ status: 0, stdout: 'open/undefined/typed/typed/false\n' });
    await expect(runOnMock(app, { argv: ['count'], env })).resolves.toMatchObject({
      stdout: 'open/undefined/host/host/false\n',
    });
  });
});

describe('a refusal', () => {
  it.each(['aisle', 'bin', 'shelf', 'till'])(
    'of a tool call that names "%s" loads no provider',
    async (key) => {
      const { app, loads } = shop();
      await expect(
        asked(app, { arguments: { [key]: 'client' }, name: 'count' }),
      ).resolves.toMatchObject({
        content: [
          {
            text: `Tool "count" takes no argument "${key}". Use a property its input schema lists.`,
          },
        ],
        isError: true,
      });
      expect(loads).toEqual([]);
    },
  );

  it.each(['--aisle', '--till'])(
    'of a command line that names "%s" loads no provider',
    async (spelling) => {
      const { app, loads } = shop();
      const outcome = await runOnMock(app, { argv: ['count', spelling, 'typed'], env });
      expect(outcome.status).toBe(2);
      expect(outcome.stderr).toContain(`Unknown option "${spelling}"`);
      expect(loads).toEqual([]);
    },
  );

  it('of a tool-only option on the command line loads no provider', async () => {
    const loads: string[] = [];
    const ledger: Provider<'ledger', string> = provider('ledger', {
      load: () => {
        loads.push('ledger');
        return Promise.resolve({ default: () => 'open' });
      },
    });
    const app = new Application('shop', { plugins: [mcp()] }).command(
      new Command('count', { extensions: [mcpCommand({})], uses: [ledger] })
        .options(
          stock.withOptions({
            shelf: { cli: false, extensions: [mcpInput({ exposure: 'allow' })], name: 'rack' },
          }),
        )
        .action(({ options, out, provided }) => out.print(`${provided.ledger}/${options.rack}`)),
    );
    for (const spelling of ['--rack', '--shelf']) {
      const outcome = await runOnMock(app, { argv: ['count', spelling, 'typed'], env });
      expect(outcome.status).toBe(2);
    }
    expect(loads).toEqual([]);
    await expect(
      asked(app, { arguments: { rack: 'client' }, name: 'count' }),
    ).resolves.toMatchObject({ content: [{ text: 'open/client\n' }] });
    expect(loads).toEqual(['ledger']);
  });
});
