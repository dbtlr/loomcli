import { Application, Command, InputError, override, processHandle } from '@loomcli/core';
import { format } from '@loomcli/plugins/format';
import { help } from '@loomcli/plugins/help';
import { helpCommand } from '@loomcli/plugins/help/extension';
import { manifest } from '@loomcli/plugins/manifest';
import { oneOf } from '@loomcli/validators';

import { formats, listing, shows } from './programme';
import type { Show } from './programme';

/**
 * The router consumes `--day` ahead of the command word, so the day arrives here as a value. No
 * option declares it, which keeps `reel shows --day sat` rejected, as it always was.
 */
function showsCommand(day: string) {
  return new Command('shows', {
    description: 'List screenings for one festival day.',
    extensions: [
      helpCommand({
        details:
          'Choose the day before the command, as in reel --day sat shows: fri (the default), sat, or sun. JSON fields: start, title, screen, format. All are strings.',
        examples: [
          {
            command: 'shows --output jsonl --fields start,screen',
            note: "Read Friday's start times and screens, one JSON object per line.",
          },
        ],
      }),
    ],
  })
    .visibleAlias('ls')
    .option('format', {
      description: 'Include this film format. Repeat to include more. Default: all.',
      multiple: true,
      short: 'f',
      type: 'string',
      validate: oneOf(formats),
    })
    .rows<Show>({
      views: {
        list: { render: (rows, { style }) => style.escape(listing(rows, true)) },
        tsv: { render: (rows, { style }) => style.escape(listing(rows, false)) },
      },
    })
    .views({}, { piped: 'tsv' })
    .action(({ options, out }) => out.results(shows(day, options.format)));
}

/**
 * The projectionist's script compares this whole line, so a rejected film format keeps it,
 * and prints that line alone, even beside another mistake. Invalid input with no rejected film format
 * reads as Loom words it, with the hints.
 */
const inputErrors = override(InputError, {
  render: (failure, { application, hints, message, style }) => {
    const unknownFilm = failure.problems.some(
      (problem) => problem.reason === 'invalid' && problem.input.name === 'format',
    );
    if (unknownFilm) {
      return `${application}: unknown film format\n`;
    }
    const lines = message.split('\n').map((line) => `${application}: ${style.escape(line)}`);
    return [...lines, ...hints].map((line) => `${line}\n`).join('');
  },
});

/**
 * Runs the one command the router hands to Loom. `words` begins with the command word as typed,
 * `shows` or `ls`, followed by everything after it.
 */
export function runShows(version: string, day: string, words: readonly string[]) {
  const reel = new Application('reel', {
    description: 'Film festival.',
    // `--format` already means film format, so the formatter's option takes another name.
    plugins: [help(), manifest(), format().withOptions({ format: { name: 'output' } })],
    version,
    views: [inputErrors],
  }).command(showsCommand(day));
  return reel.run({ process: processHandle({ argv: words }) });
}
