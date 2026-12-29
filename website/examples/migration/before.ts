import { parseArgs } from 'node:util';

import { arrivals, count, stations, table } from './trains.ts';

function printArrivals(words: string[]) {
  if (words.includes('--help') || words.includes('-h')) {
    console.log('Usage: rail arrivals [-n, --limit <count>] [--from <city>]');
    return;
  }
  try {
    const { values } = parseArgs({
      args: words,
      options: {
        from: { type: 'string' },
        limit: { default: '4', short: 'n', type: 'string' },
      },
    });
    const limit = count(values.limit);
    if (limit === undefined) {
      throw new Error('The count is out of range.');
    }
    console.log(table(arrivals(limit, values.from)));
  } catch {
    console.error('rail: provide a train count from 1 to 4');
    process.exitCode = 2;
  }
}

const [command, ...args] = process.argv.slice(2);

switch (command) {
  case 'arrivals':
    printArrivals(args);
    break;
  case 'stations':
    console.log(stations.join('\n'));
    break;
  case undefined:
  case '--help':
    console.log(
      'Usage: rail <command>\n\n  arrivals  List arriving trains\n  stations  List stations',
    );
    break;
  default:
    console.error('rail: unknown command');
    process.exitCode = 2;
}
