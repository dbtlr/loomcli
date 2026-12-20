import { Application } from '@loomcli/core';
import type { ContentOption } from '@loomcli/core';
import { color } from '@loomcli/plugins/color';
import { completion } from '@loomcli/plugins/completion';
import { format } from '@loomcli/plugins/format';
import { help } from '@loomcli/plugins/help';
import { helpCommand, helpInput } from '@loomcli/plugins/help/extension';
import { manifest } from '@loomcli/plugins/manifest';
import { manpage } from '@loomcli/plugins/manpage';
import { mcp } from '@loomcli/plugins/mcp';
import { records } from '@loomcli/plugins/records';
import { suggestions } from '@loomcli/plugins/suggestions';
import { loomTheme } from '@loomcli/plugins/theme';
import { verbose } from '@loomcli/plugins/verbose';
import { version } from '@loomcli/plugins/version';

import Package from '../package.json' with { type: 'json' };
import { about, aboutCommand } from './about.js';
import { list, peek, pick, read, show, tree } from './commands.js';
import { entries } from './entries.js';
import type { Entry } from './entries.js';

const source = {
  description: 'The text to read. Omit it to read piped text.',
  extensions: [helpInput({ placeholder: 'path' })],
  required: true,
  short: 's',
  stdin: true,
  type: 'content',
} satisfies ContentOption;

/**
 * One command graph that every projection reads: nested groups, an alias, hidden and deprecated
 * Commands, help sections, a plugin's Command and control option, and the first-party Commands.
 */
await new Application('projections', {
  description: 'Project one command graph onto every surface.',
  extensions: [
    helpCommand({
      commandSections: [['Entry commands', 'Read'], ['Entry commands', 'Change'], ['Commands']],
      details: 'With no subcommand, projections lists every entry as a record.',
      examples: [{ command: '-s notes.txt' }, { command: 'show alpha' }],
    }),
    aboutCommand({ note: 'The root lists the entries.' }),
  ],
  plugins: [
    help({ command: true }),
    suggestions(),
    version(),
    format({ short: 'o' }),
    manifest({ short: 'M' }),
    loomTheme(),
    about(),
    color(),
    verbose(),
    completion(),
    mcp(),
    manpage(),
  ],
  version: Package.version,
})
  .option('source', source)
  .command(show)
  .command(list)
  .command(pick)
  .command(tree)
  .command(read)
  .command(peek)
  .rows<Entry>({ views: { records: records({ identifier: 'name' }) } })
  .action(async ({ options, out }) => {
    const text = await options.source.text();
    await out.info(`Read ${new TextEncoder().encode(text).length} bytes.`);
    await out.results(entries);
  })
  .run();
