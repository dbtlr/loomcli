import { Command, escapeControlCharacters, optionSet } from '@loomcli/core';
import type { ActionHandler } from '@loomcli/core';
import { helpCommand, helpInput } from '@loomcli/plugins/help/extension';
import { records } from '@loomcli/plugins/records';
import { table } from '@loomcli/plugins/table';
import { integer, text } from '@loomcli/validators';

import { aboutCommand } from './about.js';
import { entries, findEntry } from './entries.js';
import type { Entry } from './entries.js';

/** The JSON layout `show`, the deprecated `read`, and `pick` share, with an exclusive pair. */
const layout = optionSet({
  compact: { description: 'Print the JSON on one line.', type: 'boolean' },
  indent: {
    default: '2',
    description: 'Indent nested JSON by this many spaces, from 0 to 8.',
    extensions: [helpInput({ placeholder: 'spaces' })],
    type: 'string',
    validate: integer({ max: 8, min: 0 }),
  },
}).exclusive('compact', 'indent');

function formatJson(value: object, { compact, indent }: { compact: boolean; indent: number }) {
  return JSON.stringify(value, undefined, compact ? undefined : indent);
}

/** Help details that exercise every inline the help page renders from Markdown. */
const showDetails = `Show prints one entry as JSON.

- A **name** selects an entry, such as \`alpha\`.
- An unknown name fails, such as \`zeta\`.

Each entry is *JSON*; see [the format](https://www.json.org/json-en.html).`;

/** The action `show` and its former spelling `read` share, so both read one inputs type. */
const showEntry: ActionHandler<typeof show> = async ({ args, log, options, out, style }) => {
  log.debug('Showing {name}.', { name: args.name });
  const entry =
    findEntry(args.name) ??
    out.fatal(
      `No entry is named "${style.escape(escapeControlCharacters(args.name))}". Run projections list to list the entries.`,
    );
  await out.print(style.escape(formatJson(entry, options)));
};

const readSection = helpCommand({ section: ['Entry commands', 'Read'] });

const show = new Command('show', {
  description: 'Print one entry.',
  extensions: [
    helpCommand({
      details: showDetails,
      examples: [{ command: 'show alpha' }, { command: 'show alpha --compact' }],
      section: ['Entry commands', 'Read'],
    }),
    aboutCommand({ note: 'An entry is named by its first word.' }),
  ],
})
  .options(layout)
  .argument('name', { description: 'The entry to print.', required: true })
  .action(showEntry);

// `read` is the former spelling of `show`: it still routes and runs, and listings mark it.
const read = new Command('read', {
  deprecated: 'Use show instead.',
  description: 'Print one entry.',
  extensions: [readSection],
})
  .options(layout)
  .argument('name', { description: 'The entry to print.', required: true })
  .action(showEntry);

// `ls` routes to `list`, and no projection advertises it.
const list = new Command('list', {
  description: 'List the entry names.',
  extensions: [readSection],
})
  .alias('ls')
  .argument('prefix', { description: 'Keep the names that start with it.' })
  .action(async ({ args, out, style }) => {
    for (const { name } of entries) {
      if (name.startsWith(args.prefix ?? '')) {
        await out.print(style.escape(name));
      }
    }
  });

const pick = new Command('pick', {
  description: 'Print the named entries as one object.',
  extensions: [helpCommand({ section: ['Entry commands', 'Change'] })],
})
  .option('field', {
    description: 'An entry to keep. Repeat it for several.',
    multiple: true,
    required: true,
    short: 'F',
    type: 'string',
    validate: text(),
  })
  .options(layout)
  .action(async ({ options, out, style }) => {
    const picked: Record<string, string> = {};
    for (const field of options.field) {
      const entry = findEntry(field);
      if (entry === undefined) {
        await out.warn(
          `Entry not found: "${style.escape(escapeControlCharacters(field))}". Run projections list to list the entries.`,
        );
      } else {
        picked[entry.name] = entry.type;
      }
    }
    await out.print(style.escape(formatJson(picked, options)));
  });

// `tree branch leaf` sits three levels below the root, under two groups.
const leaf = new Command('leaf', {
  description: 'Print the leaf of the tree.',
  extensions: [helpCommand({ examples: [{ command: 'tree branch leaf alpha' }] })],
})
  .argument('name', { description: 'A name to print instead.' })
  .action(async ({ args, out, style }) => {
    await out.print(style.escape(args.name ?? 'leaf'));
  });

const branch = new Command('branch', { description: 'Hold the leaf.' }).command(leaf);

const tree = new Command('tree', {
  description: 'Hold a branch.',
  extensions: [readSection],
}).command(branch);

// `peek` is hidden: no listing or candidate names it, and it still routes and prints its own page.
const peek = new Command('peek', { description: 'List the entries as rows.', hidden: true })
  .rows<Entry>({
    views: { list: records({ identifier: 'name' }), table: table({ columns: ['name', 'type'] }) },
  })
  .views({}, { piped: 'jsonl' })
  .action(({ out }) => out.results(entries));

export { list, peek, pick, read, show, tree };
