import { Application, Command, optionSet } from '@loomcli/core';
import { format } from '@loomcli/plugins/format';
import { help } from '@loomcli/plugins/help';
import { mcp } from '@loomcli/plugins/mcp';
import { mcpCommand, mcpInput } from '@loomcli/plugins/mcp/extension';

import { region } from './region.js';

const allow = mcpInput({ exposure: 'allow' });
const deny = mcpInput({ exposure: 'deny' });
const inherit = mcpInput({ exposure: 'inherit' });

const selectors = optionSet({
  connection: {
    description: 'The account to read with.',
    env: 'EXPOSURE_CONNECTION',
    extensions: [mcpInput({ description: 'Ask the operator which account.' })],
    required: true,
    type: 'string',
    visibleAliases: ['account'],
  },
  token: {
    description: 'The access token.',
    env: 'EXPOSURE_TOKEN',
    extensions: [mcpInput({ exclude: true })],
    type: 'string',
  },
  workspace: {
    cli: false,
    description: 'The workspace to read.',
    extensions: [allow],
    type: 'string',
  },
});
const denied = selectors.withOptions({ connection: { extensions: [deny] } });

type Values = Readonly<Record<string, string | boolean | undefined>>;

/** One line for each named option the action read. */
const lines = (options: Values, names: readonly string[]) =>
  names.map((name) => `${name}=${String(options[name] ?? 'none')}`).join('\n');

const selected = ['connection', 'workspace', 'token', 'zone'];

const inheriting = new Command('inherit', {
  description: 'Follow the command line.',
  extensions: [mcpCommand({})],
})
  .options(selectors.withOptions({ workspace: { extensions: [inherit] } }))
  .action(({ options, out }) => out.print(lines(options, selected)));

const denying = new Command('deny', {
  description: 'Keep the connection for the host.',
  extensions: [mcpCommand({})],
})
  .options(denied)
  .action(({ options, out }) => out.print(lines(options, selected)));

const back = new Command('back', {
  description: 'Give the connection back to the caller.',
  extensions: [mcpCommand({})],
})
  .options(denied.withOptions({ connection: { extensions: [inherit] } }))
  .action(({ options, out }) => out.print(lines(options, selected)));

const groups = new Command('groups', {
  description: 'Read options in groups.',
  extensions: [mcpCommand({})],
})
  .option('user', {
    description: 'The user to read as.',
    env: 'EXPOSURE_USER',
    extensions: [deny],
    type: 'string',
  })
  .option('profile', { description: 'The profile to read with.', type: 'string' })
  .option('json', { description: 'Read JSON.', type: 'boolean' })
  .option('limit', {
    cli: false,
    description: 'The most items to read.',
    extensions: [allow],
    type: 'string',
  })
  .oneRequired('user', 'profile')
  .exclusive('json', 'limit')
  .action(({ options, out }) =>
    out.print(lines(options, ['user', 'profile', 'json', 'limit', 'zone'])),
  );

// No `mcpCommand` opts this one in, so its allowed option makes it no tool.
const local = new Command('local', { description: 'Read from the command line alone.' })
  .options(selectors)
  .action(({ options, out }) => out.print(lines(options, selected)));

await new Application('exposure', {
  description: 'Show who may supply an option.',
  plugins: [
    help(),
    format(),
    mcp(),
    region().withOptions({ region: { extensions: [deny], name: 'zone' } }),
  ],
  version: '1.0.0',
})
  .command(inheriting)
  .command(denying)
  .command(back)
  .command(groups)
  .command(local)
  .run();
