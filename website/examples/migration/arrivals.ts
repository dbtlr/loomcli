import { Application, Command } from '@loomcli/core';
import { format } from '@loomcli/plugins/format';
import { help } from '@loomcli/plugins/help';
import { helpCommand } from '@loomcli/plugins/help/extension';
import { createValidator } from '@loomcli/validators';

import { arrivals, count, table } from './trains.ts';
import type { Train } from './trains.ts';

// The old parser decides which counts are valid, so 2.0 still means 2.
const trainCount = createValidator({
  parse(raw) {
    const value = count(raw);
    return value === undefined
      ? { issues: [{ message: 'Give a whole number from 1 to 4.' }] }
      : { value };
  },
});

const command = new Command('arrivals', {
  description: 'List arriving trains.',
  extensions: [
    helpCommand({
      examples: [
        {
          command: 'arrivals --limit 2 --format jsonl --fields time,track',
          note: 'Print the time and track of the next two trains as JSON Lines.',
        },
      ],
    }),
  ],
})
  .option('limit', {
    default: '4',
    description: 'Number of trains to show, from 1 to 4.',
    lastWins: true,
    short: 'n',
    type: 'string',
    validate: trainCount,
  })
  .option('from', {
    description: 'Show only trains from this city.',
    lastWins: true,
    type: 'string',
  })
  .rows<Train>({
    views: { table: { render: (rows, { style }) => style.escape(`${table(rows)}\n`) } },
  })
  .action(({ options, out }) => out.results(arrivals(options.limit, options.from)));

export const rail = new Application('rail', {
  description: 'Station timetable.',
  plugins: [help(), format()],
}).command(command);
