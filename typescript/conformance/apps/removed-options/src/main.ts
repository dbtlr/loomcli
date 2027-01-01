import { Application, Command, optionSet } from '@loomcli/core';
import { format } from '@loomcli/plugins/format';
import { help } from '@loomcli/plugins/help';
import { manifest } from '@loomcli/plugins/manifest';

import { stamps } from './stamps.js';

interface Note {
  readonly id: number;
  readonly title: string;
}

const notes: readonly Note[] = [
  { id: 1, title: 'Groceries' },
  { id: 2, title: 'Ideas' },
];

// The formatter gave up `fields`, so this option searches and never selects.
const list = new Command('list', { description: 'List the notes.' })
  .option('fields', { description: 'Search these fields.', type: 'string' })
  .rows<Note>({
    views: {
      list: { render: (rows) => rows.map(({ id, title }) => `${String(id)} ${title}\n`).join('') },
    },
  })
  .action(async ({ options, out }) => {
    const read: Readonly<Record<string, string | undefined>> = options;
    await out.info(`mode ${read.mode ?? 'none'}`);
    return out.results(notes.filter(({ title }) => title.includes(options.fields ?? '')));
  });

// The removal leaves `json` alone in both groups, so it must be supplied.
const encodings = optionSet({
  json: { description: 'Print JSON.', type: 'boolean' },
  yaml: { description: 'Print YAML.', type: 'boolean' },
})
  .oneRequired('json', 'yaml')
  .exclusive('json', 'yaml');

const exportNotes = new Command('export', { description: 'Export the notes.' })
  .options(encodings.withOptions({ yaml: false }))
  .action(({ out }) => out.print('exported'));

const open = new Command('open', { description: 'Open a box.' })
  // The shared fixture states no description, which the manifest of both languages records.
  // eslint-disable-next-line @loomcli/undescribed
  .argument('name', { required: true })
  .action(({ args, out }) => out.print(args.name));

await new Application('removed', {
  description: 'Show what removing an option leaves.',
  plugins: [
    help({ command: true }).withOptions({ help: false }),
    format().withOptions({ fields: false }),
    manifest(),
    stamps().withOptions({ audit: false, cache: false, group: false, limit: false, mode: false }),
  ],
  version: '1.0.0',
})
  .globalOption('mode', {
    description: 'Choose the application mode.',
    env: 'STAMPS_MODE',
    type: 'string',
  })
  .command(list)
  .command(exportNotes)
  .command(new Command('box', { description: 'Keep notes in a box.' }).command(open))
  .run();
