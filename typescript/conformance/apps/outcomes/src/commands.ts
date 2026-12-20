import { Command, escapeControlCharacters } from '@loomcli/core';
import type { ActionHandler } from '@loomcli/core';
import { records } from '@loomcli/plugins/records';
import { table } from '@loomcli/plugins/table';
import { text } from '@loomcli/validators';

import { formatJson, jsonLayout } from './layout.js';
import { NameNotFoundError, namesInput, readNames } from './names.js';
import type { Name } from './names.js';

/** The length an empty list reports as its longest name. */
const NO_LENGTH = 0;

const showInputs = new Command('show', { description: 'Print one name and its position.' })
  .option('file', namesInput)
  .options(jsonLayout)
  .argument('name', { description: 'The name to print.', required: true });

/** `show` and its former spelling `fetch` declare the same inputs, so they share this action. */
const showName: ActionHandler<typeof showInputs> = async ({ args, log, options, out, style }) => {
  const names = await readNames({ log, options });
  const found = names.find(({ name }) => name === args.name);
  if (found === undefined) {
    throw new NameNotFoundError(args.name);
  }
  await out.print(style.escape(formatJson(found, options)));
};

// `stats length max` sits three levels below the root.
const max = new Command('max', { description: 'Print the length of the longest name.' })
  .option('file', namesInput)
  .action(async ({ log, options, out }) => {
    const names = await readNames({ log, options });
    const lengths = names.map(({ name }) => name.length);
    await out.print(String(Math.max(NO_LENGTH, ...lengths)));
  });

const show = showInputs.action(showName);

const fetch = new Command('fetch', {
  deprecated: 'Use show instead.',
  description: 'Print one name and its position.',
})
  .option('file', namesInput)
  .options(jsonLayout)
  .argument('name', { description: 'The name to print.', required: true })
  .action(showName);

// `ls` routes to `list`, and no projection advertises it.
const list = new Command('list', { description: 'Print the names, one per line.' })
  .option('file', namesInput)
  .alias('ls')
  .argument('prefix', { description: 'Print only the names that start with it.' })
  .action(async ({ args, log, options, out, style }) => {
    const prefix: string = args.prefix ?? '';
    for (const { name } of await readNames({ log, options })) {
      if (name.startsWith(prefix)) {
        await out.print(style.escape(name));
      }
    }
  });

const pick = new Command('pick', { description: 'Print the named names as a JSON array.' })
  .option('file', namesInput)
  .option('name', {
    description: 'A name to pick. Repeat it for several.',
    multiple: true,
    required: true,
    short: 'n',
    type: 'string',
    validate: text(),
  })
  .options(jsonLayout)
  .action(async ({ log, options, out, style }) => {
    const names = await readNames({ log, options });
    const known = new Set(names.map(({ name }) => name));
    const picked: string[] = [];
    for (const name of options.name) {
      if (known.has(name)) {
        picked.push(name);
      } else {
        await out.warn(
          `Name not found: "${style.escape(escapeControlCharacters(name))}". Run outcomes to list the names.`,
        );
      }
    }
    await out.print(style.escape(formatJson(picked, options)));
  });

const stats = new Command('stats', { description: 'Report facts about the names.' }).command(
  new Command('length', { description: 'Measure the names.' }).command(max),
);

// A hidden Command routes and runs, and no listing shows it.
const dump = new Command('dump', { description: 'Print the names as JSON.', hidden: true })
  .option('file', namesInput)
  .options(jsonLayout)
  .action(async ({ log, options, out, style }) => {
    const names = await readNames({ log, options });
    const values = names.map(({ name }) => name);
    await out.print(style.escape(formatJson(values, options)));
  });

// A person at a terminal reads the `list` records, and a pipe reads the `jsonl` view.
const entries = new Command('entries', { description: 'Write each name as a row.' })
  .option('file', namesInput)
  .rows<Name>({
    views: {
      list: records({ identifier: 'name' }),
      table: table({ columns: ['name', 'position'] }),
    },
  })
  .views({}, { piped: 'jsonl' })
  .action(async ({ log, options, out }) => out.results(await readNames({ log, options })));

export { dump, entries, fetch, list, pick, show, stats };
