import { Application, Command, optionSet } from '@loomcli/core';
import type { ViewContext } from '@loomcli/core';
import { format } from '@loomcli/plugins/format';
import { help } from '@loomcli/plugins/help';
import { manifest } from '@loomcli/plugins/manifest';
import { table } from '@loomcli/plugins/table';

import { desk } from './desk.js';
import { profiles } from './profiles.js';
import type { Ticket } from './service.js';

// A table at a terminal, and tab-separated rows in a pipe.
const views = {
  table: table<Ticket>({ columns: ['id', 'subject'] }),
  tsv: {
    render: (rows: readonly Ticket[], { style }: ViewContext) =>
      rows.map((ticket) => style.escape(`${ticket.id}\t${ticket.subject}\n`)).join(''),
  },
};

const list = new Command('list', { description: 'List the tickets.', uses: [desk] })
  .option('connection', {
    // The host chooses: no command line can spell this option.
    cli: false,
    description: 'The connection profile to read with.',
    env: 'DESK_CONNECTION',
    required: true,
    type: 'string',
  })
  .rows<Ticket>({ views })
  .views({}, { piped: 'tsv' })
  .action(({ options, out, provided }) =>
    out.results(provided.desk.open(options.connection).read()),
  );

// A selector that several Commands could share.
const selector = optionSet({
  connection: {
    description: 'The connection profile to read with.',
    env: 'DESK_CONNECTION',
    type: 'string',
  },
});

const inbox = new Command('inbox', {
  description: "List the tickets of the service's default connection.",
  uses: [desk],
})
  // `false` removes the option, so neither a command line nor `DESK_CONNECTION` supplies it.
  .options(selector.withOptions({ connection: false }))
  .rows<Ticket>({ views })
  .views({}, { piped: 'tsv' })
  .action(({ out, provided }) => out.results(provided.desk.open().read()));

export const app = new Application('desk', {
  description: 'Read support tickets.',
  plugins: [
    help(),
    manifest(),
    format(),
    // The same restriction on an option a plugin contributes.
    profiles().withOptions({ profile: { cli: false } }),
  ],
  version: '1.0.0',
})
  .command(list)
  .command(inbox);
