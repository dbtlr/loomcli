import { Application, Command, plugin } from '@loomcli/core';
import { format } from '@loomcli/plugins/format';
import { help } from '@loomcli/plugins/help';
import { manifest } from '@loomcli/plugins/manifest';

import { stamp } from './stamp.js';

interface Screening {
  film: string;
  screen: string;
  start: string;
}

const programme: readonly Screening[] = [
  { film: '35mm', screen: '02', start: '17:10' },
  { film: 'dcp', screen: '03', start: '18:00' },
  { film: '35mm', screen: '01', start: '19:20' },
];

/** The length of a filter that names no format. */
const none = 0;

// `--format` is the film's format here, so the formatter's own option takes another name.
const shows = new Command('shows', { description: 'List the screenings.' })
  .option('format', { description: 'Keep one film format.', multiple: true, type: 'string' })
  .rows<Screening>({
    views: { list: { render: (rows) => rows.map((row) => `${row.start} ${row.film}\n`).join('') } },
  })
  .action(({ options, out }) =>
    out.results(
      options.format.length > none
        ? programme.filter(({ film }) => options.format.includes(film))
        : programme,
    ),
  );

const halls = new Command('halls', { description: 'Count the halls.' })
  .result<{ halls: number }>({
    views: { text: { render: (value) => `${String(value.halls)} halls\n` } },
  })
  .action(({ out }) => out.results({ halls: 3 }));

const days = new Command('days', { description: 'Work with days.' }).command(
  new Command('list', { description: 'List the days.' }).action(({ out }) => out.print('sat')),
);

/** Another plugin's Command, which the stamp plugin's default placement leaves alone. */
const doctor = plugin('attached-options/doctor', {
  commands: [
    new Command('doctor', { description: 'Check the projectors.' }).action(({ out }) =>
      out.print('ready'),
    ),
  ],
});

await new Application('attached-options', {
  description: 'Rename options that plugins attach.',
  plugins: [
    help(),
    manifest(),
    format().withOptions({ format: { name: 'output' } }),
    stamp().withOptions({ stamp: { name: 'label' } }),
    doctor,
  ],
})
  .command(shows)
  .command(halls)
  .command(days)
  .run();
