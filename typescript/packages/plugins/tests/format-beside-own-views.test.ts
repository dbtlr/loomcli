/*
 * Acceptance plan for a renamed formatter beside an application's own views
 * (docs/core/results.md#the-piped-view, docs/core/failure-views.md, and
 * docs/plugins/format.md). `format-rename.test.ts` holds the rename itself.
 *
 * `shelf holds` already filters by `--format`, a book's binding, prints a list at a terminal and
 * tab-separated rows in a pipe, and has scripts that match one of its error lines. It installs the
 * formatter as `--output` and keeps all of that.
 *
 * - Views. The application's views still print by destination, through an alias, with repeated
 *   filters in row order, and an empty result prints its own sentence or nothing.
 * - Selection. `--output` wins over both, and JSON Lines of no rows is no bytes.
 * - Own failure view. A rejected binding prints the application's line, a value that names an
 *   encoding included, and a failure the formatter raises keeps the formatter's sentence.
 * - Encoded failures. With JSON selected, the failure is the formatter's JSON line.
 */
import { Application, Command, InputError, override } from '@loomcli/core';
import { format } from '@loomcli/plugins/format';
import { oneOf } from '@loomcli/validators';
import { describe, expect, it } from 'vite-plus/test';

import { runOnMock } from './fixtures/in-process.ts';

interface Hold {
  binding: string;
  shelf: string;
  title: string;
}

const waiting: readonly Hold[] = [
  { binding: 'cloth', shelf: 'A1', title: 'Field Notes' },
  { binding: 'paper', shelf: 'C4', title: 'Harbour' },
  { binding: 'board', shelf: 'B2', title: 'Tall Trees' },
];

const inputErrors = override(InputError, {
  render: (failure, { message, style }) =>
    failure.problems.some(
      (problem) => problem.reason === 'invalid' && problem.input.name === 'format',
    )
      ? 'shelf: unknown binding\n'
      : `shelf: ${style.escape(message)}\n`,
});

function shelf(holds: readonly Hold[] = waiting) {
  const command = new Command('holds')
    .visibleAlias('h')
    .option('format', {
      multiple: true,
      short: 'f',
      type: 'string',
      validate: oneOf(['cloth', 'paper', 'board']),
    })
    .rows<Hold>({
      views: {
        list: {
          render: (rows) =>
            rows.length === 0
              ? 'No holds.\n'
              : rows.map((row) => `${row.title} on ${row.shelf}\n`).join(''),
        },
        tsv: { render: (rows) => rows.map((row) => `${row.shelf}\t${row.title}\n`).join('') },
      },
    })
    .views({}, { piped: 'tsv' })
    .action(({ options, out }) =>
      out.results(
        holds.filter(
          (row) =>
            options.format.length === 0 ||
            options.format.some((binding) => binding === row.binding),
        ),
      ),
    );
  return new Application('shelf', {
    plugins: [format().withOptions({ format: { name: 'output' } })],
    views: [inputErrors],
  }).command(command);
}

const terminal = { terminal: { columns: 80, rows: 24, streams: ['stdout' as const] } };
const filtered = ['h', '--format', 'board', '-f', 'cloth'];

async function ran(argv: string[], fields: object = {}, holds?: readonly Hold[]) {
  return runOnMock(shelf(holds), { ...fields, argv });
}

describe("the application's views", () => {
  it('a terminal and a pipe each get their own, with the filters in row order', async () => {
    await expect(ran(filtered, terminal)).resolves.toEqual({
      status: 0,
      stderr: '',
      stdout: 'Field Notes on A1\nTall Trees on B2\n',
    });
    await expect(ran(filtered)).resolves.toEqual({
      status: 0,
      stderr: '',
      stdout: 'A1\tField Notes\nB2\tTall Trees\n',
    });
  });

  it('an empty result prints the sentence at a terminal and nothing in a pipe', async () => {
    await expect(ran(['holds'], terminal, [])).resolves.toMatchObject({
      status: 0,
      stdout: 'No holds.\n',
    });
    await expect(ran(['holds'], {}, [])).resolves.toEqual({ status: 0, stderr: '', stdout: '' });
  });
});

describe('--output', () => {
  it.each([
    ['a terminal', terminal],
    ['a pipe', {}],
  ])('selects JSON Lines at %s, and no rows are no bytes', async (_label, fields) => {
    const argv = ['holds', '--format', 'paper', '--output', 'jsonl', '--fields', 'shelf'];
    await expect(ran(argv, fields)).resolves.toEqual({
      status: 0,
      stderr: '',
      stdout: '{"shelf":"C4"}\n',
    });
    await expect(ran(argv, fields, [])).resolves.toEqual({ status: 0, stderr: '', stdout: '' });
  });
});

describe("the application's failure view", () => {
  it.each(['json', 'jsonl', 'tsv', 'vellum', ''])(
    'the binding %j prints the line a script matches',
    async (binding) => {
      for (const fields of [{}, terminal]) {
        await expect(ran(['holds', `--format=${binding}`], fields)).resolves.toEqual({
          status: 2,
          stderr: 'shelf: unknown binding\n',
          stdout: '',
        });
      }
    },
  );

  it("fields without an encoding keep the formatter's correction", async () => {
    await expect(ran(['holds', '--fields', 'shelf'])).resolves.toEqual({
      status: 2,
      stderr:
        'shelf: Option "--fields" applies only to the json and jsonl output the formatter provides. Remove the option, or select json or jsonl with "--output".\n',
      stdout: '',
    });
  });

  it('a selected JSON output encodes the failure in place of the view', async () => {
    const outcome = await ran(['holds', '--format', 'vellum', '--output', 'jsonl']);
    expect(outcome).toMatchObject({ status: 2, stdout: '' });
    expect(JSON.parse(outcome.stderr)).toMatchObject({
      error: { code: 'invalid-input', exitCode: 2 },
    });
  });
});
