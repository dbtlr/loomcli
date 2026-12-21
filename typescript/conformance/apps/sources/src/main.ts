import { Application } from '@loomcli/core';
import type { ViewContext } from '@loomcli/core';
import { completion } from '@loomcli/plugins/completion';
import { configuration } from '@loomcli/plugins/config';
import { configInput } from '@loomcli/plugins/config/extension';
import { toml } from '@loomcli/plugins/config/toml';
import { format } from '@loomcli/plugins/format';
import { help } from '@loomcli/plugins/help';
import { logging } from '@loomcli/plugins/logging';
import { suggestions } from '@loomcli/plugins/suggestions';
import { table } from '@loomcli/plugins/table';
import { loomTheme } from '@loomcli/plugins/theme';
import { integer, oneOf } from '@loomcli/validators';
import { z } from 'zod';

/** One source as the action received it, beside the option values the run resolved. */
interface Row {
  source: string;
  text: string;
  level: string;
  limit: number;
  mark: boolean;
}

/**
 * The configuration file's schema. Both keys are optional, and a value the schema rejects is
 * dropped, not a failure. `limit` takes a number or a string, which the option's validator reads.
 */
const sourcesFile = z.object({
  limit: z.union([z.number(), z.string()]).optional(),
  mark: z.boolean().optional(),
});

// The search runs from the working directory to the directory below home, with no root marker.
const { plugin: configPlugin } = configuration({
  file: '.sources.{toml,json}',
  formats: [toml],
  root: false,
  schema: sourcesFile,
  short: 'c',
});

/** A marked row renders each cell in the theme's highlight token, so forced color shows it. */
function cell(
  value: boolean | number | string,
  row: Readonly<Row>,
  { style }: ViewContext,
): string {
  const text = style.escape(String(value));
  return row.mark ? style.highlight(text) : text;
}

/** The text cell quotes the source as a JSON string, so a line break or an empty source shows. */
function quotedCell(value: string, row: Readonly<Row>, context: ViewContext): string {
  return cell(JSON.stringify(value), row, context);
}

/** Counts the raw bytes of a stream, which text() would hide by replacing invalid bytes. */
async function byteCount(stream: AsyncIterable<Uint8Array | string>): Promise<number> {
  let total = 0;
  for await (const chunk of stream) {
    total += Buffer.byteLength(chunk);
  }
  return total;
}

/** The raw byte count of a stream, as the decimal string the text cell shows. */
async function countedText(stream: AsyncIterable<Uint8Array | string>): Promise<string> {
  return String(await byteCount(stream));
}

await new Application('sources', {
  description: 'Echo each source and the options the run resolved.',
  plugins: [
    help(),
    suggestions(),
    format({ short: 'f' }),
    configPlugin,
    logging(),
    loomTheme(),
    completion(),
  ],
})
  .argument('files', {
    description: 'The files and piped text to read. Use - to place stdin.',
    required: true,
    stdin: true,
    type: 'content',
    variadic: true,
  })
  .option('bytes', {
    description: 'Show each source byte count, read raw, in the text cell.',
    type: 'boolean',
  })
  .option('level', {
    default: 'low',
    description: 'A level each row repeats.',
    short: 'l',
    type: 'string',
    validate: oneOf(['low', 'medium', 'high']),
  })
  .option('limit', {
    // A second spelling, which binds the same option and which no listing shows.
    aliases: ['max'],
    default: '10',
    description: 'Show at most this many rows.',
    env: 'SOURCES_LIMIT',
    extensions: [configInput({ path: 'limit' })],
    short: 'm',
    type: 'string',
    validate: integer({ min: 0 }),
  })
  .option('mark', {
    description: 'Mark every row.',
    env: 'SOURCES_MARK',
    extensions: [configInput({ path: 'mark' })],
    short: 'k',
    type: 'boolean',
  })
  .rows<Row>({
    views: {
      table: table({
        columns: [
          { format: cell, header: 'SOURCE', key: 'source' },
          { format: quotedCell, header: 'TEXT', key: 'text' },
          { format: cell, header: 'LEVEL', key: 'level' },
          { align: 'right', format: cell, header: 'LIMIT', key: 'limit' },
          { format: cell, header: 'MARK', key: 'mark' },
        ],
      }),
    },
  })
  .action(async ({ args, options, out }) => {
    const rows: Row[] = [];
    const shown = args.files.filter((_source, index) => index < options.limit);
    // Each source is read in order, so a repeated stdin handle reads what the first one left.
    for (const source of shown) {
      rows.push({
        level: options.level,
        limit: options.limit,
        mark: options.mark,
        source: source.name,
        text: options.bytes ? await countedText(source.stream()) : await source.text(),
      });
    }
    await out.results(rows);
  })
  .run();
