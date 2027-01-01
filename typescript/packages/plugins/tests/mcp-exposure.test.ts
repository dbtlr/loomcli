/**
 * Acceptance plan for who may supply an option of a tool (docs/plugins/mcp.md, Who may supply an
 * option).
 *
 * In-process Applications prove the rules once, on the call path both transports share. Each test
 * compares `tools/list` with `tools/call` on the same session.
 *
 * - Exposure. Inherit, allow and deny, and a later inherit, on a declaration, an option set and a
 *   plugin's own options, local and global, beside the formatter.
 * - Calls. A denied, a released and an aliased key are refused before the action, and omitting the
 *   key reads the server's environment. An excluded option reads its default alone.
 * - Untouched. The command line, help and `invoke()` read the options as declared.
 * - Groups. The schema states only what a client can satisfy, and a run judges the rest.
 * - Faults. Each exposure that cannot hold, and each requirement nobody can meet.
 *
 * `mcp-runtime.test.ts` and `mcp-http.test.ts` prove the same rules once over each transport.
 */
import type { StandardSchemaV1 } from '@loomcli/core';
import { Application, Command, extension, optionSet, plugin } from '@loomcli/core';
import { completionInput } from '@loomcli/plugins/completion/extension';
import { format } from '@loomcli/plugins/format';
import { help } from '@loomcli/plugins/help';
import { helpInput } from '@loomcli/plugins/help/extension';
import { mcp } from '@loomcli/plugins/mcp';
import { mcpCommand, mcpInput } from '@loomcli/plugins/mcp/extension';
import type { McpExposure } from '@loomcli/plugins/mcp/extension';
import { mockProcess } from '@loomcli/testing';
import { describe, expect, it } from 'vite-plus/test';

import { ruleParts } from '../../../scripts/test-rules.js';
import { request } from '../../mcp/tests/session.js';
import { runOnMock } from './fixtures/in-process.js';
import { toolNamed, toolSession } from './mcp-helpers.js';

const opted = [mcpCommand({})];
const exposure = (stated: McpExposure) => ({ extensions: [mcpInput({ exposure: stated })] });
const leftOut = { extensions: [mcpInput({ exclude: true })] };

/** One tool's text and whether its call failed. */
interface Answer {
  readonly failed: boolean;
  readonly text: string;
}

/** Runs the steps against one served application and stops it. */
async function served<Value>(
  app: Pick<Application, 'run'>,
  env: Readonly<Record<string, string>>,
  steps: (tool: {
    readonly call: (name: string, args?: Readonly<Record<string, unknown>>) => Promise<Answer>;
    readonly schema: (name: string) => Promise<Readonly<Record<string, unknown>>>;
  }) => Promise<Value>,
): Promise<Value> {
  const { ask, close } = toolSession(app, mockProcess({ argv: ['mcp'], env }));
  try {
    return await steps({
      call: async (name, args = {}) => {
        const answer = await ask(request(1, 'tools/call', { arguments: args, name }));
        const { content, isError } = Object(Object(answer).result);
        return { failed: isError, text: Object(content[0]).text };
      },
      schema: async (name) => {
        const listing = await ask(request(1, 'tools/list'));
        const tools: unknown = Object(Object(listing).result).tools;
        return Object(toolNamed(tools, name)).inputSchema;
      },
    });
  } finally {
    await close();
  }
}

const refusal = (tool: string, key: string): Answer => ({
  failed: true,
  text: `Tool "${tool}" takes no argument "${key}". Use a property its input schema lists.`,
});

/** The identity, sentence and correction of the fault the Application's build raises. */
function faultOf(app: Pick<Application, 'inspect'>) {
  try {
    app.inspect();
  } catch (error) {
    return ruleParts(error instanceof Error ? error.message : '');
  }
  return undefined;
}

/** The opted-in Command each fault is about. */
const base = () => new Command('login', { extensions: opted });

/** An application of the MCP plugin whose one tool lists argument `path` beside option `path`. */
const shared = (stated: McpExposure) =>
  new Application('desk', { plugins: [mcp()] }).command(
    base()
      .argument('path', { required: true })
      .option('path', { cli: false, type: 'string', ...exposure(stated) })
      .action(() => undefined),
  );

/** The names a tool lists, in order. */
const listed = (schema: Readonly<Record<string, unknown>>) =>
  Object.keys(Object(schema.properties));

const selectors = optionSet({
  connection: {
    description: 'The account to read with.',
    env: 'DESK_CONNECTION',
    extensions: [mcpInput({ description: 'Ask the operator which account.' })],
    type: 'string',
    visibleAliases: ['account'],
  },
  token: { default: 'none', env: 'DESK_TOKEN', ...leftOut, type: 'string' },
  workspace: { cli: false, env: 'DESK_WORKSPACE', type: 'string' },
});

/** A Command over the selectors that records each run and prints what it read. */
function reader(name: string, set: typeof selectors, seen: string[] = []) {
  return new Command(name, { description: 'Read.', extensions: opted })
    .options(set)
    .action(({ options, out }) => {
      seen.push(name);
      return out.print(
        `${options.connection ?? 'none'}/${options.workspace ?? 'none'}/${options.token}`,
      );
    });
}

describe('an option set', () => {
  const env = { DESK_CONNECTION: 'host', DESK_TOKEN: 'secret', DESK_WORKSPACE: 'server' };
  const allowed = selectors.withOptions({ workspace: exposure('allow') });
  const denied = allowed.withOptions({ connection: exposure('deny') });
  const reset = denied.withOptions({
    connection: exposure('inherit'),
    workspace: exposure('inherit'),
  });

  it('a tool lists what a call may name: by default, allowed, denied, and reset to the default', async () => {
    const seen: string[] = [];
    const app = new Application('desk', { plugins: [mcp()] })
      .command(reader('plain', selectors, seen))
      .command(reader('allow', allowed, seen))
      .command(reader('deny', denied, seen))
      .command(reader('reset', reset, seen));
    await served(app, env, async ({ call, schema }) => {
      const account = { failed: false, text: 'client/server/none\n' };
      const space = { failed: false, text: 'host/client/none\n' };
      for (const [tool, names, answers] of [
        ['plain', ['connection'], [account, refusal('plain', 'workspace')]],
        ['allow', ['connection', 'workspace'], [account, space]],
        ['deny', ['workspace'], [refusal('deny', 'connection'), space]],
        ['reset', ['connection'], [account, refusal('reset', 'workspace')]],
      ] as const) {
        expect(listed(await schema(tool))).toEqual(names);
        expect([
          await call(tool, { connection: 'client' }),
          await call(tool, { workspace: 'client' }),
        ]).toEqual(answers);
      }
    });
    // A refused key starts no run.
    expect(seen).toEqual(['plain', 'allow', 'allow', 'deny', 'reset']);
  });

  it('a later exposure keeps the description, and a later description keeps the exposure', async () => {
    const described = denied.withOptions({
      connection: { extensions: [mcpInput({ description: 'Pick an account.' })] },
    });
    const app = new Application('desk', { plugins: [mcp()] })
      .command(reader('reset', reset))
      .command(reader('described', described));
    await served(app, {}, async ({ schema }) => {
      await expect(schema('reset')).resolves.toHaveProperty(
        'properties.connection.description',
        'Ask the operator which account.',
      );
      expect(listed(await schema('described'))).toEqual(['workspace']);
    });
  });

  it('a call refuses a denied key, its visible alias and its released name, and reads the host without them', async () => {
    const renamed = denied.withOptions({ connection: { name: 'login' } });
    const seen: string[] = [];
    const app = new Application('desk', { plugins: [mcp()] }).command(
      new Command('show', { extensions: opted }).options(renamed).action(({ options, out }) => {
        seen.push('show');
        return out.print(options.login ?? 'none');
      }),
    );
    await served(app, env, async ({ call, schema }) => {
      expect(listed(await schema('show'))).toEqual(['workspace']);
      for (const key of ['login', 'account', 'connection']) {
        await expect(call('show', { [key]: 'client' })).resolves.toEqual(refusal('show', key));
      }
      expect(seen).toEqual([]);
      await expect(call('show')).resolves.toEqual({ failed: false, text: 'host\n' });
    });
  });

  it('an allowed option is named by the public name its edit gives, and the released name is no key', async () => {
    const renamed = allowed.withOptions({ workspace: { name: 'space' } });
    const app = new Application('desk', { plugins: [mcp()] }).command(
      new Command('show', { extensions: opted })
        .options(renamed)
        .action(({ options, out }) => out.print(options.space ?? 'none')),
    );
    await served(app, {}, async ({ call, schema }) => {
      expect(listed(await schema('show'))).toEqual(['connection', 'space']);
      await expect(call('show', { space: 'client' })).resolves.toEqual({
        failed: false,
        text: 'client\n',
      });
      await expect(call('show', { workspace: 'client' })).resolves.toEqual(
        refusal('show', 'workspace'),
      );
    });
  });

  it('excluding an allowed option takes the host value out of a call, which a denial leaves in', async () => {
    const excluded = allowed.withOptions({ workspace: leftOut });
    const app = new Application('desk', { plugins: [mcp()] })
      .command(reader('deny', allowed.withOptions({ workspace: exposure('deny') })))
      .command(reader('exclude', excluded));
    await served(app, env, async ({ call, schema }) => {
      for (const tool of ['deny', 'exclude']) {
        expect(listed(await schema(tool))).toEqual(['connection']);
        await expect(call(tool, { workspace: 'client' })).resolves.toEqual(
          refusal(tool, 'workspace'),
        );
        await expect(call(tool, { token: 'client' })).resolves.toEqual(refusal(tool, 'token'));
      }
      await expect(call('deny')).resolves.toEqual({ failed: false, text: 'host/server/none\n' });
      await expect(call('exclude')).resolves.toEqual({ failed: false, text: 'host/none/none\n' });
    });
  });

  it('the command line, help and invoke() read the options as declared', async () => {
    const app = new Application('desk', { plugins: [help(), mcp()] }).command(
      reader('show', denied),
    );
    for (const spelling of ['--connection', '--account']) {
      await expect(runOnMock(app, { argv: ['show', spelling, 'typed'] })).resolves.toMatchObject({
        status: 0,
        stdout: 'typed/none/none\n',
      });
    }
    const refused = await runOnMock(app, { argv: ['show', '--workspace', 'typed'] });
    expect(refused.status).toBe(2);
    expect(refused.stderr).toContain('Unknown option "--workspace"');
    const page = await runOnMock(app, { argv: ['show', '--help'] });
    expect(page.stdout).toContain('--connection');
    expect(page.stdout).not.toContain('workspace');
    await expect(
      app.invoke(
        ['show'],
        { options: { connection: 'direct', workspace: 'direct' } },
        { process: mockProcess() },
      ),
    ).resolves.toMatchObject({ output: 'direct/direct/none\n' });
  });

  it('a Command that never opted in is no tool, whatever its options allow', async () => {
    const local = new Command('local')
      .options(allowed)
      .option('closed', { hidden: true, ...exposure('allow'), type: 'string' })
      .action(() => undefined);
    const app = new Application('desk', { plugins: [mcp()] })
      .command(local)
      .command(reader('show', allowed));
    const { ask, close } = toolSession(app, mockProcess({ argv: ['mcp'] }));
    try {
      await expect(ask(request(1, 'tools/list'))).resolves.toMatchObject({
        result: { tools: [{ name: 'show' }] },
      });
      await expect(ask(request(2, 'tools/call', { name: 'local' }))).resolves.toMatchObject({
        error: { message: 'Unknown tool "local". Call tools/list for the tool names.' },
      });
    } finally {
      await close();
    }
  });
});

describe("a plugin's options", () => {
  /** A plugin that owns a global option and a Command, as an installed one beside the formatter does. */
  const region = () =>
    plugin('@fixture/region', {
      commands: [
        new Command('regions', { extensions: opted })
          .option('area', { type: 'string' })
          .option('scope', { cli: false, type: 'string' })
          .action(({ options, ownOption, out }) =>
            out.print(
              `${ownOption('region')?.name ?? 'none'}/${options.area ?? 'none'}/${options.scope ?? 'none'}`,
            ),
          ),
      ],
      options: { region: { env: 'DESK_REGION', type: 'string' } },
    });
  const show = new Command('show', { extensions: opted })
    .rows<{ zone: unknown }>({
      views: { list: { render: (rows) => rows.map(({ zone }) => `${String(zone)}\n`).join('') } },
    })
    .action(({ options, out }) => {
      const read: Readonly<Record<string, unknown>> = options;
      return out.results([{ zone: read.zone }]);
    });

  it('a denied and renamed global option is off every tool, and its host value still reaches a call', async () => {
    const edited = region().withOptions({ region: { ...exposure('deny'), name: 'zone' } });
    const app = new Application('desk', { plugins: [help(), format(), mcp(), edited] }).command(
      show,
    );
    await served(app, { DESK_REGION: 'west' }, async ({ call, schema }) => {
      for (const tool of ['show', 'regions']) {
        expect(listed(await schema(tool))).not.toContain('zone');
        for (const key of ['zone', 'region']) {
          await expect(call(tool, { [key]: 'client' })).resolves.toEqual(refusal(tool, key));
        }
      }
      await expect(call('show')).resolves.toEqual({ failed: false, text: 'west\n' });
      await expect(call('regions')).resolves.toEqual({ failed: false, text: 'zone/none/none\n' });
    });
    const typed = await runOnMock(app, { argv: ['show', '--zone', 'west', '--format', 'json'] });
    expect(typed.stdout).toContain('"zone": "west"');
  });

  it("an application allows, denies and resets the options a plugin's Command declares", async () => {
    const closed = region().withOptions({ area: exposure('deny'), scope: exposure('allow') });
    const env = { DESK_REGION: 'west' };
    const over = (installed: ReturnType<typeof region>) =>
      new Application('desk', { plugins: [format(), mcp(), installed] });
    await served(over(closed), env, async ({ call, schema }) => {
      const names = listed(await schema('regions'));
      expect(names).toContain('scope');
      expect(names).not.toContain('area');
      await expect(call('regions', { area: 'client' })).resolves.toEqual(
        refusal('regions', 'area'),
      );
      await expect(call('regions', { region: 'east', scope: 'client' })).resolves.toEqual({
        failed: false,
        text: 'region/none/client\n',
      });
    });
    const back = closed.withOptions({ area: exposure('inherit'), scope: exposure('inherit') });
    await served(over(back), env, async ({ call }) => {
      await expect(call('regions', { area: 'client' })).resolves.toEqual({
        failed: false,
        text: 'region/client/none\n',
      });
      await expect(call('regions', { scope: 'client' })).resolves.toEqual(
        refusal('regions', 'scope'),
      );
    });
  });
});

describe('a required value', () => {
  it('a missing denied option points to the host, and a listed one asks the caller', async () => {
    const app = new Application('desk', { plugins: [mcp()] }).command(
      new Command('show', { extensions: opted })
        .option('connection', {
          env: 'DESK_CONNECTION',
          ...exposure('deny'),
          required: true,
          type: 'string',
        })
        .option('space', {
          cli: false,
          env: 'DESK_SPACE',
          ...exposure('allow'),
          required: true,
          type: 'string',
        })
        .action(({ options, out }) => out.print(`${options.connection}/${options.space}`)),
    );
    await served(app, {}, async ({ call, schema }) => {
      // The host may fill the allowed option, so the schema never demands it of the client.
      await expect(schema('show')).resolves.toEqual({
        additionalProperties: false,
        properties: { space: { type: 'string' } },
        type: 'object',
      });
      await expect(call('show')).resolves.toEqual({
        failed: true,
        text:
          'desk: Option "connection" is required. Set "DESK_CONNECTION" in the environment.\n' +
          'desk: Option "space" is required. Supply a value.\n',
      });
    });
    await served(app, { DESK_CONNECTION: 'host' }, async ({ call }) => {
      await expect(call('show', { space: 'client' })).resolves.toEqual({
        failed: false,
        text: 'host/client\n',
      });
    });
  });

  it('a list the host may fill takes no minimum the caller must meet but one it declares', async () => {
    const files = {
      cli: false,
      envDelimiter: ',',
      ...exposure('allow'),
      multiple: true,
      type: 'content',
    } as const;
    const app = new Application('desk', { plugins: [mcp()] }).command(
      new Command('show', { extensions: opted })
        .option('files', { ...files, env: 'DESK_FILES', required: true })
        .option('pair', { ...files, env: 'DESK_PAIR', min: 2 })
        .action(() => undefined),
    );
    await served(app, {}, async ({ schema }) => {
      const read = await schema('show');
      expect(read).not.toHaveProperty('required');
      expect(read).toHaveProperty('properties.files.minItems', 0);
      expect(read).toHaveProperty('properties.pair.minItems', 2);
    });
  });

  it('a missing hidden option points to the host as well', async () => {
    const app = new Application('desk', { plugins: [mcp()] }).command(
      new Command('show', { extensions: opted })
        .option('secret', { env: 'DESK_SECRET', hidden: true, required: true, type: 'string' })
        .action(() => undefined),
    );
    await served(app, {}, async ({ call }) => {
      await expect(call('show')).resolves.toEqual({
        failed: true,
        text: 'desk: Option "secret" is required. Set "DESK_SECRET" in the environment.\n',
      });
    });
  });
});

describe('option groups', () => {
  const text = { type: 'string' } as const;
  const groups = new Application('desk', { plugins: [mcp()] }).command(
    new Command('show', { extensions: opted })
      .option('user', { ...text, env: 'DESK_USER', ...exposure('deny') })
      .option('profile', text)
      .option('json', { type: 'boolean' })
      .option('limit', { ...text, cli: false, ...exposure('allow') })
      .oneRequired('user', 'profile')
      .exclusive('json', 'limit')
      .action(({ options, out }) =>
        out.print(`${options.user ?? 'none'}/${options.profile ?? 'none'}`),
      ),
  );

  it('the schema states a group of listed options and leaves one with a denied member to the run', async () => {
    await served(groups, {}, async ({ call, schema }) => {
      const { allOf } = await schema('show');
      expect(allOf).toEqual([
        {
          not: {
            allOf: [
              { properties: { json: { const: true } }, required: ['json'] },
              { required: ['limit'] },
            ],
          },
        },
      ]);
      await expect(call('show')).resolves.toEqual({
        failed: true,
        text:
          'desk: One of options "user" and "profile" is required. Supply "profile".\n' +
          'desk: The host can supply "user" through the "DESK_USER" environment variable.\n',
      });
      await expect(call('show', { profile: 'client' })).resolves.toMatchObject({
        text: 'none/client\n',
      });
      const both = await call('show', { json: true, limit: '1', profile: 'client' });
      expect(both.text).toContain('cannot be used together');
    });
    await served(groups, { DESK_USER: 'host' }, async ({ call }) => {
      await expect(call('show')).resolves.toEqual({ failed: false, text: 'host/none\n' });
    });
  });
});

describe('build faults', () => {
  const text = { type: 'string' } as const;
  const anyKey: StandardSchemaV1<true, true> = {
    '~standard': { validate: () => ({ value: true }), vendor: 'test', version: 1 },
  };
  const key = extension('@fixture/source/key', { schema: anyKey, target: 'option' });
  const source = plugin('@fixture/source', {
    extensions: [key],
    source: {
      binding: key,
      load: () => Promise.resolve({ default: () => Promise.resolve({}) }),
    },
  });
  const withSource = { plugins: [mcp(), source] };

  it.each([
    [
      'hidden',
      base().option('workspace', { ...text, hidden: true, ...exposure('allow') }),
      'Command "login" allows option "workspace" to callers of its MCP tool and hides it.',
      'Remove hidden from the option, or remove the exposure from its mcpInput value.',
    ],
    [
      'control',
      base().option('workspace', { control: true, type: 'boolean', ...exposure('allow') }),
      'Command "login" allows option "workspace" to callers of its MCP tool and makes it a control option.',
      'Remove control from the option, or remove the exposure from its mcpInput value.',
    ],
    [
      'allowed after an exclusion',
      base().options(
        optionSet({ workspace: { ...text, ...leftOut } }).withOptions({
          workspace: exposure('allow'),
        }),
      ),
      'Command "login" excludes option "workspace" from its MCP tool and then allows it to callers of the tool.',
      'Remove exclude from its mcpInput value, or remove the exposure stated after it.',
    ],
  ])('an exposure that cannot hold: %s', (_name, command, sentence, correction) => {
    const app = new Application('desk', { plugins: [mcp()] }).command(
      command.action(() => undefined),
    );
    expect(faultOf(app)).toEqual({
      correction,
      identity: '@loomcli/plugins/mcp/exposure-conflict',
      sentence,
    });
  });

  it('an exposure that cannot hold on a global option names it as one', () => {
    const app = new Application('desk', { plugins: [mcp()] })
      .globalOption('zone', { ...text, hidden: true, ...exposure('allow') })
      .command(base().action(() => undefined));
    expect(() => app.inspect()).toThrow(
      'Command "login" allows global option "zone" to callers of its MCP tool and hides it.',
    );
  });

  it('an exclusion stands aside for no later value but a contradiction, which a later choice replaces', () => {
    const allowed = optionSet({ workspace: { ...text, cli: false, ...exposure('allow') } });
    const once = allowed.withOptions({ workspace: leftOut });
    const replaced = once
      .withOptions({ workspace: exposure('allow') })
      .withOptions({ workspace: exposure('inherit') });
    for (const set of [once, replaced]) {
      const app = new Application('desk', { plugins: [mcp()] }).command(
        base()
          .options(set)
          .action(() => undefined),
      );
      expect(app.check()).toEqual([]);
    }
  });

  const nobody = 'and no source supplies it';
  const optional = "Make the option optional, bind a source, or let the tool's caller supply it.";
  const bound = `Bind a source for "user", or let the tool's caller supply it.`;
  const denied = { ...text, ...exposure('deny') };

  it.each([
    [
      'a required option',
      base().option('user', { ...denied, required: true }),
      `Command "login" requires option "user" and denies it to callers of its MCP tool, ${nobody}, which leaves every call without a value.`,
      optional,
    ],
    [
      'an option required off a terminal',
      base().option('user', { ...denied, required: 'non-interactive' }),
      `Command "login" requires option "user" and denies it to callers of its MCP tool, ${nobody}, which leaves every call without a value.`,
      optional,
    ],
    [
      'an option with only help and completion values beside no source',
      base().option('user', {
        ...text,
        extensions: [
          mcpInput({ exposure: 'deny' }),
          helpInput({ placeholder: 'name' }),
          completionInput({ values: 'file' }),
        ],
        required: true,
      }),
      `Command "login" requires option "user" and denies it to callers of its MCP tool, ${nobody}, which leaves every call without a value.`,
      optional,
    ],
    [
      'a requirement',
      base().option('user', denied).option('password', text).requires('password', 'user'),
      `Command "login" makes option "password" require option "user" and denies "user" to callers of its MCP tool, ${nobody}, so a call that supplies "password" always fails.`,
      bound,
    ],
    [
      'a oneRequired group closed in three ways',
      base()
        .option('user', denied)
        .option('token', { ...text, ...leftOut })
        .option('profile', { ...text, cli: false })
        .oneRequired('user', 'token', 'profile'),
      'Command "login" requires one of options "user", "token", and "profile", denies "user" to callers of its MCP tool, excludes "token" from its MCP tool, gives "profile" no CLI input, and no source supplies them, which leaves every call without a value.',
      "Bind a source for one of them, or let the tool's caller supply it.",
    ],
    [
      'a requiredTogether group',
      base().option('user', denied).option('password', text).requiredTogether('user', 'password'),
      `Command "login" requires options "user" and "password" together and denies "user" to callers of its MCP tool, ${nobody}, so a call that supplies the rest always fails.`,
      bound,
    ],
  ])('nobody can supply %s', (_name, command, sentence, correction) => {
    for (const plugins of [[mcp()], [mcp(), source]]) {
      const app = new Application('desk', { plugins }).command(command.action(() => undefined));
      expect(faultOf(app)).toEqual({
        correction,
        identity: '@loomcli/plugins/mcp/required-input-excluded',
        sentence,
      });
    }
  });

  it('a denied requirement a variable, a configuration key or the host might meet stays a rule the run checks', () => {
    const required = { ...text, required: true } as const;
    const commands = [
      base().option('user', { ...required, env: 'DESK_USER', ...exposure('deny') }),
      base().option('user', {
        ...required,
        extensions: [mcpInput({ exposure: 'deny' }), key(true)],
      }),
      base().option('user', { ...required, hidden: true }),
      base().option('user', denied).option('profile', text).oneRequired('user', 'profile'),
      base().option('user', denied).option('password', denied).requiredTogether('user', 'password'),
      base().option('user', denied).option('password', denied).requires('password', 'user'),
    ];
    for (const command of commands) {
      const app = new Application('desk', withSource).command(command.action(() => undefined));
      expect(app.check()).toEqual([]);
    }
  });

  it('an allowed option and an argument of one name are one property, and a denied option is none', () => {
    expect(() => shared('allow').inspect()).toThrow(
      'Command "login" declares argument "path" and option "path", which one MCP tool lists under one name.',
    );
    expect(shared('deny').check()).toEqual([]);
  });
});
