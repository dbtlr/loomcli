import { Application, Command, optionSet } from '@loomcli/core';
import { help } from '@loomcli/plugins/help';
import { mcp } from '@loomcli/plugins/mcp';
import { mcpCommand, mcpInput } from '@loomcli/plugins/mcp/extension';

import { service } from './service.js';
import type { Ticket } from './service.js';

// The two selectors as an operator would type them. Each Command edits them for its callers.
const selectors = optionSet({
  connection: {
    description: 'The connection profile to read with.',
    env: 'DESK_CONNECTION',
    required: true,
    type: 'string',
  },
  workspace: {
    description: 'The workspace to read: inbox or archive-2026. All of them by default.',
    env: 'DESK_WORKSPACE',
    type: 'string',
  },
});

// A tool only reads the fake service, which lives in this process.
const tool = [mcpCommand({ annotations: { openWorld: false, readOnly: true } })];

const lines = (tickets: readonly Ticket[]) =>
  tickets.map(({ id, subject, workspace }) => `${id}\t${subject}\t${workspace}`).join('\n');

// Case 1: the command line cannot name the connection, and the tool inherits that.
// `false` removes the workspace, so no route supplies it.
const list = new Command('list', { description: 'List every ticket.', extensions: tool })
  .options(selectors.withOptions({ connection: { cli: false }, workspace: false }))
  .action(({ options, out }) => out.print(lines(service.open(options.connection).read())));

// Case 2: a tool's caller alone may choose the workspace, under the public name `folder`.
const browse = new Command('browse', {
  description: 'List the tickets of one folder, or of all of them.',
  extensions: tool,
})
  .options(
    selectors.withOptions({
      connection: { cli: false },
      workspace: { cli: false, extensions: [mcpInput({ exposure: 'allow' })], name: 'folder' },
    }),
  )
  .action(({ options, out }) =>
    out.print(lines(service.open(options.connection).read(options.folder))),
  );

// Case 3: the command line alone may choose the connection.
// The workspace is excluded from the tool, so a call never reads DESK_WORKSPACE.
const review = new Command('review', {
  description: 'List the tickets for a review.',
  extensions: tool,
})
  .options(
    selectors.withOptions({
      connection: { extensions: [mcpInput({ exposure: 'deny' })] },
      workspace: { extensions: [mcpInput({ exclude: true })] },
    }),
  )
  .action(({ options, out }) =>
    out.print(lines(service.open(options.connection).read(options.workspace))),
  );

// No `mcpCommand`: this Command is no tool, whatever its options would allow.
const count = new Command('count', { description: 'Count the tickets.' })
  .options(selectors)
  .action(({ options, out }) =>
    out.print(String(service.open(options.connection).read(options.workspace).length)),
  );

export const app = new Application('desk', {
  description: 'Read support tickets.',
  plugins: [help(), mcp()],
  version: '1.0.0',
})
  .command(list)
  .command(browse)
  .command(review)
  .command(count);
