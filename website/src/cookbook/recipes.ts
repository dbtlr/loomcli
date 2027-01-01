import { recipeVersions } from '../loom-release.ts';
import { languages, type Language } from '../project-language.ts';
import type { Task } from './tasks.ts';

const table = 'id  status\nA3  open\nB8  ready';
const rows = [
  { id: 'A3', status: 'open' },
  { id: 'B8', status: 'ready' },
];
const lines = rows.map((row) => JSON.stringify(row)).join('\n');
const trains = 'TIME   TRAIN  FROM    TRACK\n09:05  IR 13  Chur    7\n09:11  IC 1   Geneva  12';

function transcript(label: string, command: string, output: string) {
  return { label, text: '$ ' + command + '\n' + output };
}

/** Each step is plain prose with backticks for code. The two readers share every instruction. */
export function recipe(language: Language, task: Task) {
  const rust = language === 'rust';
  const base = '/' + language + '/cookbook/' + task.slug;
  const setup = rust
    ? 'Enable the `format` feature of `loomcli-plugins`. Import `loomcli_plugins::format::format` and add `.plugins((format(),))` to the application.'
    : 'Import `format` from `@loomcli/plugins/format` and add `format()` to the application’s `plugins` list.';
  const conflict =
    'Check for options and arguments named `format` or `fields` across the app, including groups and global options, before installing Formatter.';
  const recipes = {
    'keep-a-script-working': {
      start: 'Save the current output',
      before:
        'Use this when the command declares a result and its usual view is a table. If it prints the table itself, declare a view first. Run a safe call with fixed data. Save standard output, standard error and the exit status in a fresh directory.',
      change: 'Add Formatter',
      how:
        conflict +
        ' ' +
        setup +
        ' Keep the current views, default and action. A caller can now request `--format json` for one call.',
      check:
        'Compare all three saved results byte for byte with the same call after the change. Run the original script. Parse the explicit JSON and check that it contains the same rows. Then run the original call again.',
      outputs: [transcript('Terminal', 'items', table), transcript('Pipe', 'items | cat', table)],
      question: 'Will adding JSON break my script?',
    },
    'change-piped-output': {
      start: 'Check what scripts read',
      before:
        'Compare a terminal call with a redirect to a file. If a script relies on the original table, update it to ask for `--format table` before changing the default. For optional JSON alone, leave the piped view unchanged.',
      change: 'Set the piped view',
      how:
        'Start with a command that declares a table and uses Formatter. ' +
        (rust
          ? 'Add `.piped_view("json")` to the command’s row views after declaring the table.'
          : "Add `.views({}, { piped: 'json' })` after the command’s rows declaration.") +
        ' Keep the table as the terminal default.',
      check:
        'Use the same data for both calls. Compare the terminal table with the original. Parse the pipe and redirected file as JSON. Check that `items --format table` still sends the table through a pipe.',
      outputs: [
        transcript('Terminal', 'items', table),
        transcript('Pipe', 'items | cat', JSON.stringify(rows, null, 2)),
      ],
      question: 'When does Loom use the piped view?',
    },
    'select-fields': {
      start: 'Inspect one row',
      before:
        'Run `items --format jsonl` with at least one result. Check the spelling of the top-level keys. Use a JSON or JSON Lines view supplied by Formatter. A view you provide yourself handles its own field selection.',
      change: 'Ask for the fields you need',
      how: 'Add `--fields id` to keep only the identifier. Separate multiple names with commas, as in `--fields id,status`. The action still returns each complete row.',
      check:
        'Parse every line and compare its keys and values. Check standard error too. Try a misspelling with nonempty data. A warning and empty objects can accompany a successful exit.',
      outputs: [
        transcript('All fields', 'items --format jsonl', lines),
        transcript(
          'Only the ID',
          'items --format jsonl --fields id',
          rows.map(({ id }) => JSON.stringify({ id })).join('\n'),
        ),
      ],
      question: 'What happens if a field is missing?',
    },
    'stream-json-lines': {
      start: 'Check when output arrives',
      before:
        'Pause a source after its first row and see whether a caller receives that row before the second is ready. A single JSON array requires the complete result.',
      change: 'Emit one row at a time',
      how:
        'Declare rows and install Formatter. ' +
        (rust
          ? 'Pass a fallible iterator to `RowSource::try_iter` and await `context.out.results`. Return an error from the source if a read fails.'
          : 'Pass an async generator to `out.results` and await it. Yield each row and throw a Loom failure if a read fails.') +
        ' Ask for `--format jsonl`. Avoid collecting the rows first.',
      check:
        'Read the first line before resuming the source. Then make the source fail after one row. With a `FatalError`, the example exits with status 1 and reports the error on standard error. Keep that separate from the valid line on standard output. Check the command’s own status before accepting the export as complete.',
      outputs: [
        transcript('Complete · stdout', 'items --format jsonl', lines),
        transcript('Interrupted source · stdout', 'items --format jsonl', lines.split('\n')[0]!),
      ],
      question: 'What if the stream stops early?',
    },
    'migrate-one-command': {
      start: 'Record the old calls',
      before:
        'Save output, errors and exit status for the command you’re moving and one you’re leaving alone. Include a pipe, help, bad input, repeated options and a call with no results. Use fixed data and safe calls.',
      change: 'Route one command to Loom',
      how:
        'Keep the old router. Send only `arrivals` to Loom with its command name and the original arguments. ' +
        (rust
          ? 'Match the command as an OS string and return Loom’s exit code from that branch.'
          : 'Call `await rail.run()` inside the matching branch.') +
        ' Reuse the lookup, validation and table layout. Leave `stations` on the old path.',
      check:
        'Replay the same calls and inspect every difference, including errors and help. Preserve any behavior a caller relies on before switching over. Run the original scripts too.',
      outputs: [
        transcript('Before', 'rail arrivals --limit 2', trains),
        transcript('After', 'rail arrivals --limit 2', trains),
      ],
      question: 'Which words reach the command?',
    },
  };
  const entry = recipes[task.slug];
  return {
    ...task,
    base,
    release: 'Loom ' + recipeVersions[language] + ' for ' + languages[language],
    steps: [
      {
        id: 'before',
        title: entry.start,
        body: entry.before,
        command:
          task.slug === 'keep-a-script-working'
            ? 'items > out.txt 2> err.txt\necho $? > status.txt'
            : undefined,
      },
      { id: 'change', title: entry.change, body: entry.how },
      { id: 'check', title: 'Check the result', body: entry.check },
    ],
    outputs: entry.outputs,
    question: entry.question,
    rule: '/' + language + '/' + task.reference.replace('#', '?from=' + task.slug + '#'),
    example: base + '/example/',
  };
}

export function recipeMarkdown(entry: ReturnType<typeof recipe>) {
  return (
    [
      '# ' + entry.title,
      entry.release,
      entry.summary,
      ...entry.steps.flatMap((step) =>
        step.command
          ? ['## ' + step.title, step.body, '```sh\n' + step.command + '\n```']
          : ['## ' + step.title, step.body],
      ),
      ...entry.outputs.flatMap((output) => [
        '### ' + output.label,
        '```console\n' + output.text + '\n```',
      ]),
      '[' + entry.question + '](' + entry.rule + ')',
      '[Example](' + entry.example + ')',
    ].join('\n\n') + '\n'
  );
}
