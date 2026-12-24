/*
 * Acceptance plan for `--fields` once the action has run
 * (docs/plugins/format.md#selecting-fields).
 *
 * The action may have written before it emits its result, so a selection the output cannot meet
 * never fails the run. Each application records its write, and each case proves that the write
 * happened once, that the run exits 0, and what reached each stream. The cases:
 *
 * - A field the output does not hold, over an object, an array, an object with no keys, and an
 *   empty array.
 * - Rows. The first row decides, the warning is written before the source finishes, and a later row
 *   that holds the field prints it. A whole view over rows says the same.
 * - A value that is not an object, each kind, and an array and rows that mix kinds.
 * - `toJSON`. A value, an array element, and a row are read as what it returns, an object or a
 *   string, under the key the view passes, and a returned array stays one `jsonl` line.
 * - An array with holes. Each view prints a hole as it does without `--fields`, with no warning.
 * - By name. A nested invocation warns with the declared name.
 * - Before the action. A view the option does not apply to and an empty name still exit 2, and the
 *   action never runs.
 * - `-q` keeps the warning, and a delimiter in a field name prints as it is.
 */
import { Application, Command } from '@loomcli/core';
import type { View } from '@loomcli/core';
import { format } from '@loomcli/plugins/format';
import { verbose } from '@loomcli/plugins/verbose';
import { mockProcess } from '@loomcli/testing';
import { expect, test } from 'vite-plus/test';

import { runOnMock } from './fixtures/in-process.ts';

const text: View<unknown> = { render: () => 'text\n' };

/** Runs a Command that records one write and then emits `value`. */
async function saved(value: unknown, argv: readonly string[]) {
  const writes: string[] = [];
  const save = new Command('save').result<unknown>({ views: { text } }).action(async ({ out }) => {
    writes.push('saved');
    await out.results(value);
  });
  const app = new Application('app', { plugins: [format(), verbose()] }).command(save);
  const outcome = await runOnMock(app, { argv: ['save', ...argv] });
  return { ...outcome, writes };
}

/** Runs a Command that records one write and then emits `rows`. */
async function savedRows(rows: Iterable<unknown> | AsyncIterable<unknown>, argv: string[]) {
  const writes: string[] = [];
  const save = new Command('save').rows<unknown>({ views: { text } }).action(async ({ out }) => {
    writes.push('saved');
    await out.results(rows);
  });
  const app = new Application('app', { plugins: [format()] }).command(save);
  const outcome = await runOnMock(app, { argv: ['save', ...argv] });
  return { ...outcome, writes };
}

const jsonl = ['--format', 'jsonl', '--fields'];

test('a field the value does not hold is warned about after the write, and the run exits 0', async () => {
  await expect(saved({ id: 'a-1', title: 'Work' }, [...jsonl, 'id,log'])).resolves.toEqual({
    status: 0,
    stderr:
      '⚠ Option "--fields" names "log", which the output does not hold. The output holds id, title.\n',
    stdout: '{"id":"a-1"}\n',
    writes: ['saved'],
  });
});

test('a value that holds none of the named fields prints an empty object', async () => {
  await expect(saved({ id: 'a-1' }, ['--format', 'json', '--fields', 'log,note'])).resolves.toEqual(
    {
      status: 0,
      stderr:
        '⚠ Option "--fields" names "log", "note", which the output does not hold. The output holds id.\n',
      stdout: '{}\n',
      writes: ['saved'],
    },
  );
});

test('an array is judged against the keys any element holds', async () => {
  const value = [{ id: 1 }, { id: 2, tags: [] }];
  await expect(saved(value, [...jsonl, 'tags,log'])).resolves.toMatchObject({
    status: 0,
    stderr:
      '⚠ Option "--fields" names "log", which the output does not hold. The output holds id, tags.\n',
    stdout: '{}\n{"tags":[]}\n',
  });
});

test('an output with no keys says so, and an empty array warns about nothing', async () => {
  await expect(saved({}, [...jsonl, 'id'])).resolves.toMatchObject({
    status: 0,
    stderr: '⚠ Option "--fields" names "id", but the output holds no fields.\n',
    stdout: '{}\n',
  });
  await expect(saved([], ['--format', 'json', '--fields', 'id'])).resolves.toMatchObject({
    status: 0,
    stderr: '',
    stdout: '[]\n',
  });
});

test('the first row decides, and a later row that holds the field prints it', async () => {
  const rows = [{ id: 1 }, { id: 2, log: 'x' }];
  const stderr =
    '⚠ Option "--fields" names "log", which the first row does not hold. The first row holds id.\n';
  await expect(savedRows(rows, [...jsonl, 'id,log'])).resolves.toEqual({
    status: 0,
    stderr,
    stdout: '{"id":1}\n{"id":2,"log":"x"}\n',
    writes: ['saved'],
  });
  await expect(savedRows(rows, ['--format', 'json', '--fields', 'log'])).resolves.toMatchObject({
    status: 0,
    stderr,
    stdout: '[\n  {},\n  {\n    "log": "x"\n  }\n]\n',
  });
  await expect(savedRows([{}], [...jsonl, 'id'])).resolves.toMatchObject({
    status: 0,
    stderr: '⚠ Option "--fields" names "id", but the first row holds no fields.\n',
    stdout: '{}\n',
  });
});

test('the warning about a row is written while the source is still open', async () => {
  const process = mockProcess({ argv: ['save', ...jsonl, 'log'] });
  const seen: string[] = [];
  async function* rows() {
    yield { id: 1 };
    // The formatter has judged the first row once the source is asked for the second.
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
    seen.push(process.stderr.text);
    yield { id: 2 };
  }
  const save = new Command('save')
    .rows<unknown>({ views: { text } })
    .action(({ out }) => out.results(rows()));
  await new Application('app', { plugins: [format()] }).command(save).run({ process });
  expect(seen).toEqual([
    '⚠ Option "--fields" names "log", which the first row does not hold. The first row holds id.\n',
  ]);
  expect(process.exitCode).toBe(0);
});

test.each([
  [null, 'null', 'null\n'],
  ['done', 'a string', '"done"\n'],
  [3, 'a number', '3\n'],
  [true, 'a Boolean', 'true\n'],
])('%j is printed unchanged with a warning', async (value, kind, stdout) => {
  await expect(saved(value, [...jsonl, 'id'])).resolves.toEqual({
    status: 0,
    stderr: `⚠ Option "--fields" selects fields of objects, but the output holds ${kind}, which is printed unchanged.\n`,
    stdout,
    writes: ['saved'],
  });
});

test('objects beside other values keep the named fields, with one warning for the kind', async () => {
  const mixed = [{ id: 1, title: 'a' }, 'x', [2]];
  const stderr =
    '⚠ Option "--fields" selects fields of objects, but the output holds a string, which is printed unchanged.\n';
  const stdout = '{"id":1}\n"x"\n[2]\n';
  await expect(saved(mixed, [...jsonl, 'id'])).resolves.toMatchObject({
    status: 0,
    stderr,
    stdout,
  });
  await expect(savedRows(mixed, [...jsonl, 'id'])).resolves.toMatchObject({
    status: 0,
    stderr,
    stdout,
  });
});

test('an invocation by name warns with the declared name', async () => {
  const save = new Command('save')
    .result<unknown>({ views: { text } })
    .action(({ out }) => out.results({ id: 1 }));
  const app = new Application('app', { plugins: [format()] }).command(save);
  // A hook-declared option exists only at run time, so the path is not a literal one.
  const path: readonly string[] = ['save'];
  const outcome = await app.invoke(
    path,
    { options: { fields: ['log'], format: 'jsonl' } },
    { process: mockProcess({}) },
  );
  expect(outcome).toMatchObject({
    messages:
      '⚠ Option "fields" names "log", which the output does not hold. The output holds id.\n',
    output: '{}\n',
  });
});

test('a mistake the formatter sees before the action still exits 2, and nothing is written', async () => {
  await expect(saved({ id: 1 }, ['--format', 'text', '--fields', 'id'])).resolves.toMatchObject({
    status: 2,
    stdout: '',
    writes: [],
  });
  await expect(saved({ id: 1 }, [...jsonl, 'id,'])).resolves.toMatchObject({
    status: 2,
    stdout: '',
    writes: [],
  });
});

test('-q keeps the warning, and a value in it prints as it is', async () => {
  await expect(saved({ '\u{E000}k': 1 }, [...jsonl, '\u{E000}x', '-q'])).resolves.toMatchObject({
    status: 0,
    stderr:
      '⚠ Option "--fields" names "\u{E000}x", which the output does not hold. The output holds \u{E000}k.\n',
  });
});

test('a message the action writes after its result follows the warning', async () => {
  const save = new Command('save').result<unknown>({ views: { text } }).action(async ({ out }) => {
    await out.results({ id: 1 });
    await out.success('Saved.');
  });
  const app = new Application('app', { plugins: [format()] }).command(save);
  await expect(runOnMock(app, { argv: ['save', ...jsonl, 'id,log'] })).resolves.toEqual({
    status: 0,
    stderr:
      '⚠ Option "--fields" names "log", which the output does not hold. The output holds id.\n✔ Saved.\n',
    stdout: '{"id":1}\n',
  });
});

/** An instance whose JSON form is what `json` returns, with keys of its own that are never printed. */
class Encoded {
  readonly secret = 'kept out';
  private readonly json: (key: string) => unknown;

  constructor(json: (key: string) => unknown) {
    this.json = json;
  }

  toJSON(key: string): unknown {
    return this.json(key);
  }
}

const note = new Encoded(() => ({ id: 7, title: 'a' }));
const objectWarning =
  '⚠ Option "--fields" selects fields of objects, but the output holds a string, which is printed unchanged.\n';

test('a value whose toJSON returns an object keeps the named fields of that object', async () => {
  await expect(saved(note, [...jsonl, 'id,secret'])).resolves.toMatchObject({
    status: 0,
    stderr:
      '⚠ Option "--fields" names "secret", which the output does not hold. The output holds id, title.\n',
    stdout: '{"id":7}\n',
  });
});

test('array elements and rows whose toJSON returns an object keep the named fields', async () => {
  const expected = { status: 0, stderr: '', stdout: '{"id":7}\n' };
  await expect(saved([note], [...jsonl, 'id'])).resolves.toMatchObject(expected);
  await expect(savedRows([note], [...jsonl, 'id'])).resolves.toMatchObject(expected);
  await expect(savedRows([note], ['--format', 'json', '--fields', 'id'])).resolves.toMatchObject({
    status: 0,
    stderr: '',
    stdout: '[\n  {\n    "id": 7\n  }\n]\n',
  });
});

test('a value, elements, and rows whose toJSON returns a string are printed with one warning', async () => {
  const url = new URL('https://a.example/x');
  const stdout = '"1970-01-01T00:00:00.000Z"\n"https://a.example/x"\n';
  const expected = { status: 0, stderr: objectWarning, stdout };
  await expect(saved(url, [...jsonl, 'id'])).resolves.toMatchObject({
    status: 0,
    stderr: objectWarning,
    stdout: '"https://a.example/x"\n',
  });
  await expect(saved([new Date(0), url], [...jsonl, 'id'])).resolves.toMatchObject(expected);
  await expect(savedRows([new Date(0), url], [...jsonl, 'id'])).resolves.toMatchObject(expected);
});

test('toJSON reads the key the selected view passes it', async () => {
  const keyed = new Encoded((key) => ({ key }));
  const lines = { stderr: '', stdout: '{"key":""}\n{"key":""}\n' };
  const document = {
    stderr: '',
    stdout: '[\n  {\n    "key": "0"\n  },\n  {\n    "key": "1"\n  }\n]\n',
  };
  const asJson = ['--format', 'json', '--fields', 'key'];
  await expect(saved([keyed, keyed], [...jsonl, 'key'])).resolves.toMatchObject(lines);
  await expect(savedRows([keyed, keyed], [...jsonl, 'key'])).resolves.toMatchObject(lines);
  await expect(saved([keyed, keyed], asJson)).resolves.toMatchObject(document);
  await expect(savedRows([keyed, keyed], asJson)).resolves.toMatchObject(document);
});

test('a value whose toJSON returns an array keeps the named fields of its elements', async () => {
  const notes = new Encoded(() => [{ id: 1, title: 'a' }, note]);
  await expect(saved(notes, [...jsonl, 'id'])).resolves.toMatchObject({
    status: 0,
    stderr: '',
    stdout: '[{"id":1},{"id":7}]\n',
  });
  await expect(saved(notes, ['--format', 'json', '--fields', 'id'])).resolves.toMatchObject({
    status: 0,
    stderr: '',
    stdout: '[\n  {\n    "id": 1\n  },\n  {\n    "id": 7\n  }\n]\n',
  });
});

test('an array with its own toJSON is read as each view reads it', async () => {
  // The `json` view applies it, and `jsonl` splits the array into lines without it.
  const notes = Object.assign([{ id: 1 }], { toJSON: () => ({ id: 2 }) });
  await expect(saved(notes, [...jsonl, 'id'])).resolves.toMatchObject({
    status: 0,
    stderr: '',
    stdout: '{"id":1}\n',
  });
  await expect(saved(notes, ['--format', 'json', '--fields', 'id'])).resolves.toMatchObject({
    status: 0,
    stderr: '',
    stdout: '{\n  "id": 2\n}\n',
  });
});

test('the json view does not apply the toJSON of an array subclass to the picked elements again', async () => {
  class Notes extends Array<{ id: string }> {
    toJSON() {
      return this.map(({ id }) => ({ id: `note-${id}`, title: 'Work' }));
    }
  }
  const run = await saved(Notes.of({ id: '1' }), ['--format', 'json', '--fields', 'id']);
  expect(run).toMatchObject({
    status: 0,
    stderr: '',
    stdout: '[\n  {\n    "id": "note-1"\n  }\n]\n',
  });
});

test('an array with holes prints each hole as the view prints it without --fields', async () => {
  const notes: unknown[] = [{ id: 1, title: 'Work' }];
  notes[2] = { id: 3, title: 'Home' };
  notes.length = 4;
  await expect(saved(notes, [...jsonl, 'id'])).resolves.toEqual({
    status: 0,
    stderr: '',
    stdout: '{"id":1}\n{"id":3}\n',
    writes: ['saved'],
  });
  const { status, stderr, stdout } = await saved(notes, ['--format', 'json', '--fields', 'id']);
  expect({ status, stderr }).toEqual({ status: 0, stderr: '' });
  expect(JSON.parse(stdout)).toEqual([{ id: 1 }, null, { id: 3 }, null]);
});
