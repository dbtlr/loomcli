#!/usr/bin/env bun
import { days } from './programme';

const version = '2.4.1';
function fail(message: string) {
  console.error(`reel: ${message}`);
  process.exitCode = 2;
}

async function main(args: string[]) {
  let day = 'fri';
  if (args[0] === '--day') {
    args.shift();
    day = args.shift() ?? '';
  } else if (args[0]?.startsWith('--day=')) {
    day = args.shift()!.slice('--day='.length);
  }
  if (!days.some((d) => d === day)) {
    fail('unknown festival day');
    return;
  }
  const command = args.shift();
  switch (command) {
    case undefined:
    case '-h':
    case '--help': {
      console.log(
        'reel · Film festival\nUsage: reel [--day fri|sat|sun] <command>\n' +
          '  shows (ls)   List screenings for the day (default fri)\n' +
          '  days         List festival days\nRun reel shows --help for options.',
      );
      break;
    }
    case '--version': {
      console.log(version);
      break;
    }
    case 'days': {
      console.log(days.join('\n'));
      break;
    }
    case 'ls':
    case 'shows': {
      const { runShows } = await import('./shows');
      await runShows(version, day, [command, ...args]);
      break;
    }
    default: {
      fail('unknown command');
    }
  }
}
await main(process.argv.slice(2));
