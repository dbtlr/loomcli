/*
 * Acceptance plan for task groups (docs/libs/prompts.md#task-groups). Each tree runs in
 * an application on a mock terminal 60 columns wide, or as wide as the test says, its clock and its
 * root's frame timer faked inside the action, so a frame draws only when the test moves the clock,
 * calls `update`, or ends a line. An override of the progress view notes each frame's data and the
 * default view's plain text for it, and a headless terminal emulator replays stderr where the test
 * reads the screen and its scrollback.
 *
 * - The tree. A parent's tasks draw indented under it in the order they opened, a task opened after
 *   an unrelated line still draws directly under its parent, and nesting reaches any depth.
 * - A task's end while its parent runs. Each end draws its end line in its place, `clear()` removes
 *   it, and its end line keeps the elapsed time it ended with.
 * - A parent's end. A still-open task takes the parent's end; success and a skip collapse the
 *   tasks with no blank row, `keepTasks` keeps them, and a failure, a warning, a failing run, and
 *   a cancellation keep them in scrollback; a nested group that fails keeps its tasks in place.
 *   `clear()` on a parent removes the whole tree.
 * - A task's log. Its rows draw indented under it; on a failure its kept lines wait and are written
 *   directly above its end line with the tree, and a later collapse discards them.
 * - The terminal's height. A tree on a short terminal never draws a frame taller than the
 *   terminal, its oldest finished rows give way first, no row shows twice in scrollback, and a kept
 *   tree is written whole. Each tree's log rows and finished rows share the height with other
 *   roots, and a cancelled or failed tree writes each line's kept lines above its own end line.
 * - One row while it runs. Every row of a running frame keeps to one row at every width, its parts
 *   giving way in turn, while an end line drawn on its own keeps its whole text; finished tasks with
 *   long labels leave no row behind.
 * - A large tree. Up to 24 running lines, each open, update, and task's end draws a frame. Past
 *   that, a loop of them draws none until the frame timer's next tick, which shows every line, and
 *   an open or an end once the last frame is an interval old draws at once. An end resolves before
 *   the tick, and its rows stay counted against the terminal's height until then. A question shows
 *   the lines that waited, as it is asked and as it closes, and the root's end writes them.
 * - Where the tree does not draw. Piped, under `TERM=dumb`, CI, `--plain`, `-q`, and an invocation
 *   by name, each line writes its plain lines when they happen, in the order they happen, a task's
 *   text stepping in after the glyph.
 * - The rest. `track()` on a task, `task()` after an end, each task's progress events, and the
 *   view's data, drawn by an override and built by hand, and an override written before `depth` and
 *   `tasks`.
 *
 * `progress-tasks-pty.test.ts` proves a drawn tree, its collapse, and a kept tree on a real
 * terminal.
 */
import { Application, FatalError, lanes, override } from '@loomcli/core';
import type { ActionContext, ProgressEvent, ViewContext } from '@loomcli/core';
import { plain as plainPlugin } from '@loomcli/plugins/plain';
import { verbose } from '@loomcli/plugins/verbose';
import { mockProcess } from '@loomcli/testing';
import { expect, test, vi } from 'vite-plus/test';

import { replay, until } from '../../../scripts/test-screen.js';
import type { Recorded } from '../../../scripts/test-screen.js';
import { progress, progressStyle, text as askText } from '../src/index.js';
import type { Progress } from '../src/index.js';
import { progressLine } from '../src/views.js';
import type { ProgressLine } from '../src/views.js';
import { observing, recording } from './support.js';

/** One frame the root drew: the data its view received and the default view's plain text for it. */
interface Drawn {
  readonly data: ProgressLine;
  readonly text: string;
}

/** What a script reads beside the action's context. */
interface Scene {
  /** Fires the frame timers once, 100 ms on, which draws each tree's next frame. */
  readonly tick: () => void;
  /** Notes a named point in the order of stderr's writes, once the writes issued before it land. */
  readonly mark: (name: string) => Promise<void>;
  /** Cancels the run, as an operator's Ctrl-C does. */
  readonly cancel: () => void;
}

/** How a run is set up. */
interface Setup {
  readonly columns?: number;
  readonly rows?: number;
  readonly terminal?: 'tty' | 'pipe' | 'invoke';
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly argv?: readonly string[];
  /** The spinner's interval, 100 ms when omitted. */
  readonly interval?: number;
  /** What the operator types at the terminal. */
  readonly keys?: readonly string[];
  readonly render?: (data: ProgressLine, context: ViewContext) => string;
  /** Overrides the info and error lane views, each to draw its name, a colon, and the message. */
  readonly laneOverride?: boolean;
}

/** What a run left: its frames, its screen events, its stderr, its messages, and its events. */
interface Outcome {
  readonly code: number | string;
  readonly columns: number;
  readonly events: Recorded[];
  readonly frames: Drawn[];
  readonly messages: string | undefined;
  readonly progress: ProgressEvent[];
  readonly rows: number;
  readonly stderr: string;
}

/** A spinner of one frame, so a test reads a still line, whose timer fires each 100 ms. */
const spinner = { frames: ['◐'], interval: 100 };

/** The environment of a run with no color. */
const noColor = { COLORTERM: undefined, FORCE_COLOR: undefined, NO_COLOR: '1', TERM: 'xterm' };

/** Lets every pending promise settle. */
function flush(): Promise<void> {
  return new Promise((resolve) => {
    setImmediate(resolve);
  });
}

/** Runs `script` as an action, the clock at 0 when it starts, and answers what the run left. */
async function grouped(
  script: (context: ActionContext<unknown>, scene: Scene) => Promise<void>,
  {
    argv = [],
    columns = 60,
    env = {},
    interval = spinner.interval,
    keys,
    laneOverride,
    render,
    rows = 24,
    terminal = 'tty',
  }: Setup = {},
): Promise<Outcome> {
  const frames: Drawn[] = [];
  const reported: ProgressEvent[] = [];
  const mock = mockProcess({
    argv: [...argv],
    env: { ...noColor, ...env },
    terminal: {
      columns,
      ...(keys === undefined ? {} : { keys }),
      rows,
      streams: terminal === 'tty' ? ['stderr'] : [],
    },
  });
  const screen = recording(mock);
  const caller = new AbortController();
  const app = new Application('deploy', {
    description: 'Show a task group.',
    plugins: [progressStyle({ spinner: { ...spinner, interval } }), verbose(), plainPlugin()],
    views: [
      override(progressLine, {
        render: (data, context) => {
          const text = (render ?? progressLine.render)(data, context);
          frames.push({ data, text: context.plain(text) });
          return text;
        },
      }),
      ...(laneOverride
        ? [
            override(lanes.info, { render: (message) => `info: ${message}` }),
            override(lanes.error, { render: (message) => `error: ${message}` }),
          ]
        : []),
    ],
  }).action(async (context) => {
    // Scope the fake clock to the action so run setup and teardown keep real timers.
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(0);
    try {
      await script(context, {
        cancel: () => {
          caller.abort();
        },
        mark: async (name) => {
          await flush();
          screen.mark(name);
        },
        tick: () => {
          vi.advanceTimersByTime(spinner.interval);
        },
      });
    } finally {
      vi.useRealTimers();
    }
  });
  let code: number | string = 0;
  let messages: string | undefined = undefined;
  if (terminal === 'invoke') {
    const outcome = await app.invoke(
      [],
      {},
      {
        onProgress: (event) => {
          reported.push(event);
        },
        process: mockProcess({ env: noColor }),
      },
    );
    code = outcome.status;
    messages = outcome.status === 'cancelled' ? undefined : outcome.messages;
  } else {
    code = await app.run({ process: mock, signal: caller.signal });
  }
  return {
    code,
    columns,
    events: screen.events(),
    frames,
    messages,
    progress: reported,
    rows,
    stderr: mock.stderr.text,
  };
}

/** Every row the emulator holds, scrollback first, once it has taken the events up to the mark. */
async function shown(outcome: Outcome, mark?: string): Promise<readonly string[]> {
  const screen = await replay(until(outcome.events, mark), {
    columns: outcome.columns,
    rows: outcome.rows,
  });
  return screen.lines;
}

/** The rows that appear more than once among `rows`, blank rows aside. */
function repeated(rows: readonly string[]): string[] {
  const seen = new Map<string, number>();
  for (const line of rows.filter((row) => row !== '')) {
    seen.set(line, (seen.get(line) ?? 0) + 1);
  }
  return [...seen].filter(([, count]) => count > 1).map(([line]) => line);
}

/** Each event as `[id, state, label]`, which a test reads in order. */
function eventsOf(outcome: Outcome): (readonly [number, string, string])[] {
  return outcome.progress.map(({ id, label, state }) => [id, state, label] as const);
}

/** The labels of a frame's tasks, at every depth, each after two spaces for each level. */
function outline(data: ProgressLine): string[] {
  return [
    `${'  '.repeat(data.depth ?? 0)}${data.state} ${data.label}`,
    ...(data.tasks ?? []).flatMap((task) => outline(task)),
  ];
}

test('a parent draws its two tasks indented under it, in the order they opened', async () => {
  const outcome = await grouped(async (context, { mark, tick }) => {
    const deploying = progress(context, { label: 'Deploying' });
    deploying.task({ label: 'Building the image' });
    deploying.task({ label: 'Pushing the image', total: 3 }).update({ completed: 1 });
    tick();
    await mark('running');
  });
  await expect(shown(outcome, 'running')).resolves.toEqual([
    '◐ Deploying · 0.1s',
    '  ◐ Building the image · 0.1s',
    '  ◐ Pushing the image ▰▰▰▱▱▱▱▱▱▱ 1/3 · 0.1s',
  ]);
});

test('a task opened after an unrelated line still draws directly under its parent', async () => {
  const outcome = await grouped(async (context, { mark }) => {
    const deploying = progress(context, { label: 'Deploying' });
    progress(context, { label: 'Watching the logs' });
    deploying.task({ label: 'Building the image' });
    await mark('running');
  });
  await expect(shown(outcome, 'running')).resolves.toEqual([
    '◐ Deploying · 0.0s',
    '  ◐ Building the image · 0.0s',
    '◐ Watching the logs · 0.0s',
  ]);
});

test('tasks nest to any depth, each level two columns further in', async () => {
  const outcome = await grouped(async (context, { mark }) => {
    const deploying = progress(context, { label: 'Deploying' });
    const building = deploying.task({ label: 'Building' });
    const compiling = building.task({ label: 'Compiling' });
    compiling.task({ label: 'Parsing' });
    deploying.task({ label: 'Pushing' });
    await mark('running');
  });
  await expect(shown(outcome, 'running')).resolves.toEqual([
    '◐ Deploying · 0.0s',
    '  ◐ Building · 0.0s',
    '    ◐ Compiling · 0.0s',
    '      ◐ Parsing · 0.0s',
    '  ◐ Pushing · 0.0s',
  ]);
  expect(outline(lastRunning(outcome))).toEqual([
    'running Deploying',
    '  running Building',
    '    running Compiling',
    '      running Parsing',
    '  running Pushing',
  ]);
});

test.each<[string, (task: Progress) => Promise<unknown>, string | undefined, string]>([
  ['end', (task) => task.end('Built the image'), '  ✔ Built the image · 0.1s', 'ended'],
  ['skip', (task) => task.skip('Built nothing'), '  ℹ Built nothing · 0.1s', 'skipped'],
  ['fail', (task) => task.fail(), '  ✘ Building the image · 0.1s', 'failed'],
  [
    'warn',
    (task) => task.warn('Built with 2 warnings'),
    '  ⚠ Built with 2 warnings · 0.1s',
    'warned',
  ],
  [
    'a resolved track',
    (task) => task.track(Promise.resolve(3), { done: (count) => `Built ${String(count)} layers` }),
    '  ✔ Built 3 layers · 0.1s',
    'ended',
  ],
  [
    'a rejected track',
    (task) =>
      task
        .track(Promise.reject(new Error('no space')), { failed: 'Ran out of space' })
        .catch(() => undefined),
    '  ✘ Ran out of space · 0.1s',
    'failed',
  ],
  ['clear', (task) => task.clear(), undefined, 'ended'],
])(
  '%s on a task draws its end in its place while the parent runs',
  async (_name, end, row, state) => {
    const outcome = await grouped(async (context, { mark, tick }) => {
      const deploying = progress(context, { label: 'Deploying' });
      const building = deploying.task({ label: 'Building the image' });
      deploying.task({ label: 'Pushing the image' });
      tick();
      await end(building);
      await mark('ended');
    });
    await expect(shown(outcome, 'ended')).resolves.toEqual([
      '◐ Deploying · 0.1s',
      ...(row === undefined ? [] : [row]),
      '  ◐ Pushing the image · 0.1s',
    ]);
    const ending = await grouped(
      async (context) => {
        const deploying = progress(context, { label: 'Deploying' });
        const building = deploying.task({ label: 'Building the image' });
        await end(building);
        await deploying.end();
      },
      { terminal: 'invoke' },
    );
    expect(eventsOf(ending).map(([id, event]) => [id, event])).toEqual([
      [1, 'started'],
      [2, 'started'],
      [2, state],
      [1, 'ended'],
    ]);
  },
);

test("a finished task's end line keeps the elapsed time it ended with while its parent runs on", async () => {
  const outcome = await grouped(async (context, { mark, tick }) => {
    const deploying = progress(context, { label: 'Deploying' });
    const building = deploying.task({ label: 'Building the image' });
    tick();
    await building.end('Built the image');
    for (let count = 0; count < 4; count += 1) {
      tick();
    }
    await mark('later');
  });
  await expect(shown(outcome, 'later')).resolves.toEqual([
    '◐ Deploying · 0.5s',
    '  ✔ Built the image · 0.1s',
  ]);
});

test("a parent's success collapses its tasks, so only its end line stays, with no blank row", async () => {
  const outcome = await grouped(async (context, { mark, tick }) => {
    const deploying = progress(context, { label: 'Deploying' });
    const building = deploying.task({ label: 'Building the image' });
    building.task({ label: 'Compiling' });
    deploying.task({ label: 'Pushing the image' });
    await building.fail();
    tick();
    await mark('running');
    await deploying.end('Deployed');
    await mark('ended');
  });
  await expect(shown(outcome, 'running')).resolves.toEqual([
    '◐ Deploying · 0.1s',
    '  ✘ Building the image · 0.0s',
    '    ✘ Compiling · 0.0s',
    '  ◐ Pushing the image · 0.1s',
  ]);
  await expect(shown(outcome, 'ended')).resolves.toEqual(['✔ Deployed · 0.1s']);
  expect(outline(outcome.frames.at(-1)?.data ?? progressData())).toEqual(['ended Deployed']);
});

test('a skip on a parent collapses its tasks as a success does', async () => {
  const outcome = await grouped(async (context) => {
    const deploying = progress(context, { label: 'Deploying' });
    deploying.task({ label: 'Building the image' });
    await deploying.skip('Deployed nothing: the image is current');
  });
  await expect(shown(outcome)).resolves.toEqual([
    'ℹ Deployed nothing: the image is current · 0.0s',
  ]);
});

test('keepTasks keeps the tasks under a parent that succeeds, written into scrollback', async () => {
  const outcome = await grouped(async (context, { tick }) => {
    const deploying = progress(context, { keepTasks: true, label: 'Deploying' });
    const building = deploying.task({ label: 'Building the image' });
    building.task({ label: 'Compiling' });
    const pushing = deploying.task({ label: 'Pushing the image' });
    tick();
    await building.end('Built the image');
    tick();
    await pushing.end('Pushed the image');
    await deploying.end('Deployed');
  });
  const rows = await shown(outcome);
  expect(rows).toEqual([
    '✔ Deployed · 0.2s',
    '  ✔ Built the image · 0.1s',
    '  ✔ Pushed the image · 0.2s',
  ]);
  expect(repeated(rows)).toEqual([]);
});

test("keepTasks is the group's own: a task's own tasks collapse by the task's setting", async () => {
  const outcome = await grouped(async (context) => {
    const deploying = progress(context, { keepTasks: true, label: 'Deploying' });
    const building = deploying.task({ label: 'Building' });
    building.task({ label: 'Compiling' });
    const pushing = deploying.task({ keepTasks: true, label: 'Pushing' });
    pushing.task({ label: 'Uploading' });
    await deploying.end('Deployed');
  });
  await expect(shown(outcome)).resolves.toEqual([
    '✔ Deployed · 0.0s',
    '  ✔ Building · 0.0s',
    '  ✔ Pushing · 0.0s',
    '    ✔ Uploading · 0.0s',
  ]);
});

test.each<[string, (line: Progress) => Promise<void>, readonly string[]]>([
  [
    'fail',
    (line) => line.fail(),
    [
      '✘ Deploying · 0.1s',
      '  ✔ Built the image · 0.1s',
      '  ✘ Pushing the image · 0.1s',
      '    ✘ Uploading · 0.1s',
    ],
  ],
  [
    'warn',
    (line) => line.warn('Deployed with problems'),
    [
      '⚠ Deployed with problems · 0.1s',
      '  ✔ Built the image · 0.1s',
      '  ⚠ Pushing the image · 0.1s',
      '    ⚠ Uploading · 0.1s',
    ],
  ],
])(
  "a parent's %s keeps its tasks under it, and its open tasks take its end",
  async (_name, end, rows) => {
    const outcome = await grouped(async (context, { tick }) => {
      const deploying = progress(context, { label: 'Deploying' });
      const building = deploying.task({ label: 'Building the image' });
      const pushing = deploying.task({ label: 'Pushing the image' });
      pushing.task({ label: 'Uploading' });
      tick();
      await building.end('Built the image');
      await end(deploying);
    });
    const screen = await shown(outcome);
    expect(screen).toEqual(rows);
    expect(repeated(screen)).toEqual([]);
  },
);

test.each<[string, (line: Progress) => Promise<void>, readonly string[]]>([
  ['end', (line) => line.end('Deployed'), ['✔ Deployed', '  ✔ Pushing', '    ✔ Uploading']],
  ['skip', (line) => line.skip('Skipped'), ['ℹ Skipped', '  ℹ Pushing', '    ℹ Uploading']],
])(
  'with keepTasks, a %s on the parent shows the end each open task took, with its own label',
  async (_name, end, rows) => {
    const outcome = await grouped(async (context) => {
      const deploying = progress(context, { keepTasks: true, label: 'Deploying' });
      const pushing = deploying.task({ keepTasks: true, label: 'Pushing' });
      pushing.task({ label: 'Uploading' });
      await end(deploying);
    });
    const screen = await shown(outcome);
    expect(screen.map((row) => row.replace(/ · \d+\.\ds$/u, ''))).toEqual(rows);
  },
);

test('a cancelled run keeps the tree under the cancelled root, every open task cancelled', async () => {
  const outcome = await grouped(async (context, { cancel, tick }) => {
    const deploying = progress(context, { label: 'Deploying' });
    const building = deploying.task({ label: 'Building the image' });
    deploying.task({ label: 'Pushing the image' });
    tick();
    await building.end('Built the image');
    cancel();
    await flush();
  });
  expect(outcome.code).toBe(130);
  await expect(shown(outcome)).resolves.toEqual([
    '■ Deploying (cancelled)',
    '  ✔ Built the image · 0.1s',
    '  ■ Pushing the image (cancelled)',
  ]);
});

test('a failing run writes the kept tree above the failure report', async () => {
  const outcome = await grouped(async (context) => {
    const deploying = progress(context, { label: 'Deploying' });
    await deploying.task({ label: 'Building the image' }).end('Built the image');
    deploying.task({ label: 'Pushing the image' });
    throw new FatalError('The registry refused the push. Sign in, then retry.');
  });
  expect(outcome.code).toBe(1);
  const rows = await shown(outcome);
  // The run fails after the action, where the clock is real again, so the open lines' time is not fixed.
  expect(rows[0]).toMatch(/^✘ Deploying · /u);
  expect(rows[1]).toBe('  ✔ Built the image · 0.0s');
  expect(rows[2]).toMatch(/^ {2}✘ Pushing the image · /u);
  expect(rows[3]).toBe('The registry refused the push. Sign in, then retry.');
});

test('an action that returns with a tree open ends it as a success, so its tasks collapse', async () => {
  const outcome = await grouped(async (context) => {
    const deploying = progress(context, { label: 'Deploying' });
    deploying.task({ label: 'Building the image' });
  });
  const rows = await shown(outcome);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatch(/^✔ Deploying · /u);
});

test('a nested group that fails while its root runs keeps its tasks in place in the frame', async () => {
  const outcome = await grouped(async (context, { mark }) => {
    const deploying = progress(context, { label: 'Deploying' });
    const building = deploying.task({ label: 'Building' });
    await building.task({ label: 'Compiling' }).fail();
    building.task({ label: 'Linking' });
    await building.fail();
    deploying.task({ label: 'Pushing' });
    await mark('running');
  });
  await expect(shown(outcome, 'running')).resolves.toEqual([
    '◐ Deploying · 0.0s',
    '  ✘ Building · 0.0s',
    '    ✘ Compiling · 0.0s',
    '    ✘ Linking · 0.0s',
    '  ◐ Pushing · 0.0s',
  ]);
  expect(outline(lastRunning(outcome))).toEqual([
    'running Deploying',
    '  failed Building',
    '    failed Compiling',
    '    failed Linking',
    '  running Pushing',
  ]);
});

test('a nested group that succeeds collapses in place while its root runs', async () => {
  const outcome = await grouped(async (context, { mark }) => {
    const deploying = progress(context, { label: 'Deploying' });
    const building = deploying.task({ label: 'Building' });
    await building.task({ label: 'Compiling' }).fail();
    building.task({ label: 'Linking' });
    await building.end('Built');
    await mark('running');
  });
  await expect(shown(outcome, 'running')).resolves.toEqual([
    '◐ Deploying · 0.0s',
    '  ✔ Built · 0.0s',
  ]);
});

test('clear() on a parent removes the whole tree, and its open tasks report ended first', async () => {
  const outcome = await grouped(async (context, { mark }) => {
    await context.out.info('lane line');
    const deploying = progress(context, { label: 'Deploying' });
    const building = deploying.task({ label: 'Building' });
    building.task({ label: 'Compiling' });
    await mark('running');
    await deploying.clear();
  });
  await expect(shown(outcome)).resolves.toEqual(['ℹ lane line']);
  const cleared = await grouped(
    async (context) => {
      const deploying = progress(context, { label: 'Deploying' });
      deploying.task({ label: 'Building' }).task({ label: 'Compiling' });
      await deploying.clear();
    },
    { terminal: 'invoke' },
  );
  expect(eventsOf(cleared)).toEqual([
    [1, 'started', 'Deploying'],
    [2, 'started', 'Building'],
    [3, 'started', 'Compiling'],
    [3, 'ended', 'Compiling'],
    [2, 'ended', 'Building'],
    [1, 'ended', 'Deploying'],
  ]);
});

test("a task's log rows draw under it, two columns further in", async () => {
  const outcome = await grouped(async (context, { mark, tick }) => {
    const deploying = progress(context, { label: 'Deploying' });
    const pushing = deploying.task({ label: 'Pushing the image', total: 3 });
    await pushing.log('Pushed layer sha256:4f1c');
    pushing.update({ completed: 1 });
    pushing.task({ label: 'Uploading' });
    tick();
    await mark('running');
  });
  await expect(shown(outcome, 'running')).resolves.toEqual([
    '◐ Deploying · 0.1s',
    '  ◐ Pushing the image ▰▰▰▱▱▱▱▱▱▱ 1/3 · 0.1s',
    '    Pushed layer sha256:4f1c',
    '    ◐ Uploading · 0.1s',
  ]);
});

test("a failed task's kept lines wait, and are written directly above its end line when the tree stays", async () => {
  const outcome = await grouped(async (context, { mark, tick }) => {
    const deploying = progress(context, { label: 'Deploying' });
    const building = deploying.task({ label: 'Building' });
    await building.log('tsc error TS2304');
    const linking = building.task({ label: 'Linking' });
    await linking.log('ld: symbol not found');
    await linking.fail();
    await mark('linking');
    await building.fail();
    await deploying.log('registry unreachable');
    tick();
    await mark('building');
    await deploying.fail();
  });
  await expect(shown(outcome, 'linking')).resolves.toEqual([
    '◐ Deploying · 0.0s',
    '  ◐ Building · 0.0s',
    '    tsc error TS2304',
    '    ✘ Linking · 0.0s',
  ]);
  await expect(shown(outcome, 'building')).resolves.toEqual([
    '◐ Deploying · 0.1s',
    '  registry unreachable',
    '  ✘ Building · 0.0s',
    '    ✘ Linking · 0.0s',
  ]);
  const rows = await shown(outcome);
  expect(rows).toEqual([
    '  registry unreachable',
    '✘ Deploying · 0.1s',
    '    tsc error TS2304',
    '  ✘ Building · 0.0s',
    '      ld: symbol not found',
    '    ✘ Linking · 0.0s',
  ]);
  expect(repeated(rows)).toEqual([]);
});

test("a group's later success discards its failed task's kept lines with it", async () => {
  const outcome = await grouped(async (context) => {
    const deploying = progress(context, { label: 'Deploying' });
    const building = deploying.task({ label: 'Building' });
    await building.log('retrying after a timeout');
    await building.fail();
    await deploying.end('Deployed');
  });
  await expect(shown(outcome)).resolves.toEqual(['✔ Deployed · 0.0s']);
  expect(outcome.stderr).not.toContain('retrying');
});

test('a tree on a short terminal draws no frame taller than the terminal, its oldest finished rows giving way first', async () => {
  const outcome = await grouped(
    async (context, { mark, tick }) => {
      const deploying = progress(context, { label: 'Deploying' });
      for (const name of ['one', 'two', 'three', 'four']) {
        const step = deploying.task({ label: `Step ${name}` });
        tick();
        await step.end(`Did ${name}`);
      }
      const pushing = deploying.task({ label: 'Pushing' });
      await pushing.log(['a', 'b', 'c', 'd', 'e', 'f'].map((row) => `log ${row}`).join('\n'));
      tick();
      await mark('running');
      await pushing.fail();
      tick();
      await mark('pushed');
      await deploying.fail();
    },
    { rows: 8 },
  );
  for (const frame of outcome.frames) {
    expect(frame.text.split('\n').length).toBeLessThanOrEqual(8);
  }
  const running = await shown(outcome, 'running');
  expect(running.slice(-8)).toEqual([
    '◐ Deploying · 0.5s',
    '  ✔ Did four · 0.1s',
    '  ◐ Pushing · 0.1s',
    '    log b',
    '    log c',
    '    log d',
    '    log e',
    '    log f',
  ]);
  expect(repeated(running)).toEqual([]);
  const pushed = await shown(outcome, 'pushed');
  expect(pushed.slice(-6)).toEqual([
    '◐ Deploying · 0.6s',
    '  ✔ Did one · 0.1s',
    '  ✔ Did two · 0.1s',
    '  ✔ Did three · 0.1s',
    '  ✔ Did four · 0.1s',
    '  ✘ Pushing · 0.1s',
  ]);
  const rows = await shown(outcome);
  expect(repeated(rows)).toEqual([]);
  expect(rows.slice(-12)).toEqual([
    '✘ Deploying · 0.6s',
    '  ✔ Did one · 0.1s',
    '  ✔ Did two · 0.1s',
    '  ✔ Did three · 0.1s',
    '  ✔ Did four · 0.1s',
    '    log a',
    '    log b',
    '    log c',
    '    log d',
    '    log e',
    '    log f',
    '  ✘ Pushing · 0.1s',
  ]);
});

test("a kept tree is written whole when every finished row gave way to the terminal's height", async () => {
  const outcome = await grouped(
    async (context, { mark }) => {
      const deploying = progress(context, { label: 'Deploying' });
      await deploying.log(['a', 'b', 'c'].map((row) => `log ${row}`).join('\n'));
      await deploying.task({ label: 'Building' }).end('Built');
      await deploying.task({ label: 'Pushing' }).fail();
      await mark('running');
      await deploying.fail();
    },
    { rows: 3 },
  );
  await expect(shown(outcome, 'running')).resolves.toEqual([
    '◐ Deploying · 0.0s',
    '  log b',
    '  log c',
  ]);
  const rows = await shown(outcome);
  expect(rows.slice(-6)).toEqual([
    '  log a',
    '  log b',
    '  log c',
    '✘ Deploying · 0.0s',
    '  ✔ Built · 0.0s',
    '  ✘ Pushing · 0.0s',
  ]);
});

/** The script every not-live case runs: three levels, ends out of order, and a parent's end that an open task takes. */
async function outOfOrder(context: ActionContext<unknown>): Promise<void> {
  const deploying = progress(context, { label: 'Deploying' });
  const building = deploying.task({ label: 'Building the image' });
  const compiling = building.task({ label: 'Compiling' });
  const pushing = deploying.task({ label: 'Pushing the image' });
  await compiling.end('Compiled');
  await pushing.log('npm error code E404');
  await pushing.fail();
  deploying.task({ label: 'Cleaning up' });
  await deploying.warn('Deployed with problems');
}

/** What `outOfOrder` writes where the tree does not draw. */
const plainLines = [
  'ℹ Deploying',
  'ℹ   Building the image',
  'ℹ     Compiling',
  'ℹ   Pushing the image',
  '✔     Compiled',
  '    npm error code E404',
  '✘   Pushing the image',
  'ℹ   Cleaning up',
  '⚠   Building the image',
  '⚠   Cleaning up',
  '⚠ Deployed with problems',
  '',
].join('\n');

test.each([
  { name: 'piped', setup: { terminal: 'pipe' } },
  { name: 'under TERM=dumb', setup: { env: { TERM: 'dumb' } } },
  { name: 'under CI', setup: { env: { CI: 'true' } } },
  { name: 'with --plain', setup: { argv: ['--plain'] } },
] as const)(
  '$name, each line writes its plain lines when they happen, indented',
  async ({ setup }) => {
    const outcome = await grouped(outOfOrder, setup);
    expect(outcome.stderr).toBe(plainLines);
    expect(outcome.frames).toEqual([]);
  },
);

test('under -q only the failed and warned lines and the kept lines print, indented', async () => {
  const outcome = await grouped(outOfOrder, { argv: ['-q'] });
  expect(outcome.stderr).toBe(
    [
      '    npm error code E404',
      '✘   Pushing the image',
      '⚠   Building the image',
      '⚠   Cleaning up',
      '⚠ Deployed with problems',
      '',
    ].join('\n'),
  );
});

test('under app.invoke the same lines land in messages', async () => {
  const outcome = await grouped(outOfOrder, { terminal: 'invoke' });
  expect(outcome.messages).toBe(plainLines);
});

test("piped, a task's long line wraps nowhere, and its continuation lines keep the indent", async () => {
  const outcome = await grouped(
    async (context) => {
      const deploying = progress(context, { label: 'Deploying' });
      await deploying.task({ label: 'Building\nthe image' }).end();
      await deploying.end();
    },
    { terminal: 'pipe' },
  );
  expect(outcome.stderr).toBe(
    'ℹ Deploying\nℹ   Building\n    the image\n✔   Building\n    the image\n✔ Deploying\n',
  );
});

test("an application's lane override draws a task's start and end lines, the indent inside the message", async () => {
  const outcome = await grouped(
    async (context) => {
      const deploying = progress(context, { label: 'Deploying' });
      const building = deploying.task({ label: 'Building' });
      await building.task({ label: 'Compiling' }).fail('Compile failed');
      await building.skip();
      await deploying.fail();
    },
    { laneOverride: true, terminal: 'pipe' },
  );
  expect(outcome.stderr).toBe(
    [
      'info: Deploying',
      'info:   Building',
      'info:     Compiling',
      'error:     Compile failed',
      'info:   Building',
      'error: Deploying',
      '',
    ].join('\n'),
  );
});

test('a task two levels down steps in four spaces after the glyph, as its kept lines step in six columns', async () => {
  const outcome = await grouped(
    async (context) => {
      const deploying = progress(context, { label: 'Deploying' });
      const compiling = deploying.task({ label: 'Building' }).task({ label: 'Compiling' });
      await compiling.log('error TS2322');
      await compiling.fail();
      await deploying.fail();
    },
    { terminal: 'pipe' },
  );
  expect(outcome.stderr).toBe(
    [
      'ℹ Deploying',
      'ℹ   Building',
      'ℹ     Compiling',
      '      error TS2322',
      '✘     Compiling',
      '✘   Building',
      '✘ Deploying',
      '',
    ].join('\n'),
  );
});

test("piped, a failing run writes the open tasks' failure lines before the root's, and a cancellation writes no end line", async () => {
  const failing = await grouped(
    async (context) => {
      const deploying = progress(context, { label: 'Deploying' });
      deploying.task({ label: 'Building' }).task({ label: 'Compiling' });
      throw new FatalError('The build failed. Fix the errors above, then deploy again.');
    },
    { terminal: 'pipe' },
  );
  expect(failing.stderr).toBe(
    [
      'ℹ Deploying',
      'ℹ   Building',
      'ℹ     Compiling',
      '✘     Compiling',
      '✘   Building',
      '✘ Deploying',
      'The build failed. Fix the errors above, then deploy again.',
      '',
    ].join('\n'),
  );
  const cancelled = await grouped(
    async (context, { cancel }) => {
      const deploying = progress(context, { label: 'Deploying' });
      const building = deploying.task({ label: 'Building' });
      await building.log('half built');
      cancel();
      await flush();
    },
    { terminal: 'pipe' },
  );
  expect(cancelled.stderr).toBe('ℹ Deploying\nℹ   Building\n    half built\n');
});

test('track() on a task returns the value and ends the task, and rethrows a rejection after failing it', async () => {
  const thrown = new Error('no space');
  const outcome = await grouped(
    async (context) => {
      const deploying = progress(context, { label: 'Deploying' });
      await expect(
        deploying.task({ label: 'Building' }).track(Promise.resolve(3), {
          done: (count) => `Built ${String(count)} layers`,
        }),
      ).resolves.toBe(3);
      await expect(
        deploying
          .task({ label: 'Pushing' })
          .track(Promise.reject(thrown), { failed: 'Pushed nothing' }),
      ).rejects.toBe(thrown);
      await deploying.end();
    },
    { terminal: 'pipe' },
  );
  expect(outcome.stderr).toBe(
    'ℹ Deploying\nℹ   Building\n✔   Built 3 layers\nℹ   Pushing\n✘   Pushed nothing\n✔ Deploying\n',
  );
});

test('track() on a task its parent has ended reads neither message, returns the value, and rethrows a rejection', async () => {
  const read: string[] = [];
  const thrown = new Error('no space');
  const outcome = await grouped(
    async (context) => {
      const deploying = progress(context, { label: 'Deploying' });
      const building = deploying.task({ label: 'Building' });
      const pushing = deploying.task({ label: 'Pushing' });
      await deploying.end();
      await expect(
        building.track(Promise.resolve(3), {
          done: () => {
            read.push('done');
            return 'Built';
          },
        }),
      ).resolves.toBe(3);
      await expect(
        pushing.track(Promise.reject(thrown), {
          failed: () => {
            read.push('failed');
            return 'Pushed nothing';
          },
        }),
      ).rejects.toBe(thrown);
    },
    { terminal: 'pipe' },
  );
  expect(read).toEqual([]);
  expect(outcome.stderr).toBe(
    'ℹ Deploying\nℹ   Building\nℹ   Pushing\n✔   Building\n✔   Pushing\n✔ Deploying\n',
  );
});

test.each<[string, (line: Progress) => Promise<void>]>([
  ['ended', (line) => line.end()],
  ['failed', (line) => line.fail()],
  ['skipped', (line) => line.skip()],
  ['warned', (line) => line.warn()],
  ['cleared', (line) => line.clear()],
])('task() on a line that %s returns a task that has ended too', async (_name, end) => {
  const thrown = new Error('late work');
  const outcome = await grouped(
    async (context) => {
      const deploying = progress(context, { label: 'Deploying' });
      await end(deploying);
      const late = deploying.task({ label: 'Too late' });
      late.update({ completed: 1, label: 'Still too late', total: 2 });
      await expect(late.log('a line')).resolves.toBeUndefined();
      await expect(late.track(Promise.resolve(7))).resolves.toBe(7);
      await expect(late.track(Promise.reject(thrown))).rejects.toBe(thrown);
      await late.end();
      await late.fail();
      await late.skip();
      await late.warn();
      await late.clear();
      await late.task({ label: 'Later still' }).end();
    },
    { terminal: 'invoke' },
  );
  expect(outcome.progress.map(({ label }) => label)).not.toContain('Too late');
  expect(outcome.progress.map(({ id }) => id)).toEqual([1, 1]);
  expect(outcome.messages).not.toContain('late');
});

test('task() on a task that has ended returns a task that has ended too', async () => {
  const outcome = await grouped(
    async (context) => {
      const deploying = progress(context, { label: 'Deploying' });
      const building = deploying.task({ label: 'Building' });
      await building.end();
      await building.task({ label: 'Too late' }).end();
      await deploying.end();
    },
    { terminal: 'pipe' },
  );
  expect(outcome.stderr).toBe('ℹ Deploying\nℹ   Building\n✔   Building\n✔ Deploying\n');
});

test('each task reports one start and one end under its own label, its open tasks ending before it', async () => {
  const outcome = await grouped(
    async (context) => {
      const deploying = progress(context, { label: 'Deploying' });
      const building = deploying.task({ label: 'Building', total: 2 });
      building.update({ completed: 1 });
      building.task({ label: 'Compiling' });
      deploying.task({ label: 'Pushing' });
      await deploying.fail('Deploy failed');
    },
    { terminal: 'invoke' },
  );
  expect(eventsOf(outcome)).toEqual([
    [1, 'started', 'Deploying'],
    [2, 'started', 'Building'],
    [2, 'updated', 'Building'],
    [3, 'started', 'Compiling'],
    [4, 'started', 'Pushing'],
    [3, 'failed', 'Compiling'],
    [2, 'failed', 'Building'],
    [4, 'failed', 'Pushing'],
    [1, 'failed', 'Deploy failed'],
  ]);
});

test("under core's close the root's end event comes first, then each open task's in opening order", async () => {
  const outcome = await grouped(
    async (context) => {
      const deploying = progress(context, { label: 'Deploying' });
      deploying.task({ label: 'Building' }).task({ label: 'Compiling' });
      deploying.task({ label: 'Pushing' });
      throw new FatalError('The deploy failed. Fix the errors above, then deploy again.');
    },
    { terminal: 'invoke' },
  );
  expect(eventsOf(outcome).slice(4)).toEqual([
    [1, 'failed', 'Deploying'],
    [2, 'failed', 'Building'],
    [3, 'failed', 'Compiling'],
    [4, 'failed', 'Pushing'],
  ]);
  expect(outcome.messages).toBe(
    [
      'ℹ Deploying',
      'ℹ   Building',
      'ℹ     Compiling',
      'ℹ   Pushing',
      '✘     Compiling',
      '✘   Building',
      '✘   Pushing',
      '✘ Deploying',
      'The deploy failed. Fix the errors above, then deploy again.',
      '',
    ].join('\n'),
  );
});

test('every frame carries depth and tasks, and an override draws the tree it chooses from them', async () => {
  const outcome = await grouped(
    async (context, { mark }) => {
      const deploying = progress(context, { label: 'Deploying' });
      const building = deploying.task({ label: 'Building' });
      building.task({ label: 'Compiling' });
      await mark('running');
    },
    {
      render: (data) => listed(data).join('\n'),
    },
  );
  await expect(shown(outcome, 'running')).resolves.toEqual([
    'Deploying (0)',
    '- Building (1)',
    '-- Compiling (2)',
  ]);
  for (const { data } of outcome.frames) {
    expect(data.depth).toBe(0);
    expect(data.tasks).toBeDefined();
  }
});

test('the default view draws hand-built data without depth or tasks as one line, and with them as a tree', async () => {
  const mock = mockProcess({ env: noColor });
  const base = progressData();
  await new Application('rows', { description: 'Draw progress data.' })
    .action(async ({ out }) => {
      await out.draw(base, progressLine);
      await out.draw('\n', { render: (text: string) => text });
      await out.draw(
        {
          ...base,
          tasks: [
            { ...base, depth: 1, label: 'Built', log: ['a log row'], state: 'ended' },
            {
              ...base,
              depth: 1,
              label: 'Pushing',
              tasks: [{ ...base, depth: 2, label: 'Uploading' }],
            },
          ],
        },
        progressLine,
      );
      await out.draw('\n', { render: (text: string) => text });
    })
    .run({ process: mock });
  expect(mock.stderr.text).toBe(
    [
      '* Work · 0.0s',
      '* Work · 0.0s',
      '  ✔ Built · 0.0s',
      '    a log row',
      '  * Pushing · 0.0s',
      '    * Uploading · 0.0s',
      '',
    ].join('\n'),
  );
});

/** The data of the last running frame the root drew. */
function lastRunning(outcome: Outcome): ProgressLine {
  const running = outcome.frames.filter(({ data }) => data.state === 'running');
  return running[running.length - 1]?.data ?? progressData();
}

/** A tree an override draws as a list: each line's label and depth after a dash for each level. */
function listed(data: ProgressLine): string[] {
  const depth = data.depth ?? 0;
  const mark = depth === 0 ? '' : `${'-'.repeat(depth)} `;
  return [
    `${mark}${data.label} (${String(depth)})`,
    ...(data.tasks ?? []).flatMap((task) => listed(task)),
  ];
}

/** A running line's data as an application builds it by hand, without `depth` or `tasks`. */
function progressData(): ProgressLine {
  return {
    bar: { complete: '#', incomplete: '-' },
    completed: undefined,
    elapsed: 0,
    frame: '*',
    label: 'Work',
    state: 'running',
    total: undefined,
  };
}

test('a task that opens when the stack has no row left makes the line beside it shrink first', async () => {
  const outcome = await grouped(
    async (context, { mark, tick }) => {
      const watching = progress(context, { label: 'Watching' });
      await watching.log(['a', 'b', 'c', 'd', 'e', 'f'].map((row) => `log ${row}`).join('\n'));
      tick();
      const deploying = progress(context, { label: 'Deploying' });
      deploying.task({ label: 'Building' });
      await mark('opened');
    },
    { rows: 6 },
  );
  const rows = await shown(outcome, 'opened');
  expect(repeated(rows)).toEqual([]);
  expect(rows.slice(-6)).toEqual([
    '◐ Watching · 0.1s',
    '  log d',
    '  log e',
    '  log f',
    '◐ Deploying · 0.0s',
    '  ◐ Building · 0.0s',
  ]);
});

/** `count` numbered lines that start with `prefix`, joined by line breaks. */
function numbered(prefix: string, count: number): string {
  return Array.from({ length: count }, (_line, index) => `${prefix} ${String(index)}`).join('\n');
}

/** The rows of each running frame the roots drew, the tallest first. */
function runningHeights(outcome: Outcome): number[] {
  return outcome.frames
    .filter(({ data }) => data.state === 'running')
    .map(({ text }) => text.split('\n').length)
    .toSorted((left, right) => right - left);
}

test("a task's log rows are fitted to the terminal's height, and its collapse leaves only the root's end line", async () => {
  const outcome = await grouped(
    async (context, { mark }) => {
      const deploying = progress(context, { label: 'Deploying' });
      const installing = deploying.task({ label: 'Installing', logRows: 10 });
      await installing.log(numbered('npm', 10));
      installing.update({});
      await mark('running');
      installing.update({});
      await deploying.end();
    },
    { rows: 6 },
  );
  expect(runningHeights(outcome)[0]).toBeLessThanOrEqual(6);
  const running = await shown(outcome, 'running');
  expect(running.slice(-6)).toEqual([
    '◐ Deploying · 0.0s',
    '  ◐ Installing · 0.0s',
    '    npm 6',
    '    npm 7',
    '    npm 8',
    '    npm 9',
  ]);
  await expect(shown(outcome)).resolves.toEqual(['✔ Deploying · 0.0s']);
});

test("a tree's finished rows give way to a second root's log rows that come after them, and no row shows twice", async () => {
  const outcome = await grouped(
    async (context, { mark }) => {
      const deploying = progress(context, { label: 'Deploying' });
      for (let index = 0; index < 10; index += 1) {
        await deploying.task({ label: `Step ${String(index)}` }).end();
      }
      await mark('finished');
      const watching = progress(context, { label: 'Watching', logRows: 10 });
      await watching.log(numbered('log', 10));
      watching.update({});
      deploying.update({});
      watching.update({});
      await mark('steady');
    },
    { rows: 10 },
  );
  const finished = await shown(outcome, 'finished');
  expect(finished.slice(-10)).toEqual([
    '◐ Deploying · 0.0s',
    ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((index) => `  ✔ Step ${String(index)} · 0.0s`),
  ]);
  const steady = await shown(outcome, 'steady');
  expect(steady.slice(-10)).toEqual([
    '◐ Deploying · 0.0s',
    '◐ Watching · 0.0s',
    ...[2, 3, 4, 5, 6, 7, 8, 9].map((index) => `  log ${String(index)}`),
  ]);
  expect(repeated(steady)).toEqual([]);
  expect(runningHeights(outcome)[0]).toBeLessThanOrEqual(10);
});

test("a second root's log rows that come before a tree's finished rows keep them out, and no row shows twice", async () => {
  const outcome = await grouped(
    async (context, { mark }) => {
      const deploying = progress(context, { label: 'Deploying' });
      const watching = progress(context, { label: 'Watching', logRows: 10 });
      await watching.log(numbered('log', 10));
      for (let index = 0; index < 10; index += 1) {
        await deploying.task({ label: `Step ${String(index)}` }).end();
      }
      watching.update({});
      deploying.update({});
      watching.update({});
      await mark('steady');
    },
    { rows: 10 },
  );
  const steady = await shown(outcome, 'steady');
  expect(steady.slice(-10)).toEqual([
    '◐ Deploying · 0.0s',
    '◐ Watching · 0.0s',
    ...[2, 3, 4, 5, 6, 7, 8, 9].map((index) => `  log ${String(index)}`),
  ]);
  expect(repeated(steady)).toEqual([]);
});

test('a root that opens when a tree fills the terminal with finished rows makes the tree give a row up first', async () => {
  const outcome = await grouped(
    async (context, { mark }) => {
      const deploying = progress(context, { label: 'Deploying' });
      for (let index = 0; index < 12; index += 1) {
        await deploying.task({ label: `Step ${String(index)}` }).end();
      }
      progress(context, { label: 'Watching' });
      deploying.update({});
      await mark('steady');
    },
    { rows: 10 },
  );
  const steady = await shown(outcome, 'steady');
  expect(steady.slice(-10)).toEqual([
    '◐ Deploying · 0.0s',
    ...[4, 5, 6, 7, 8, 9, 10, 11].map((index) => `  ✔ Step ${String(index)} · 0.0s`),
    '◐ Watching · 0.0s',
  ]);
  expect(repeated(steady)).toEqual([]);
});

test("a tree that fails beside a logged root gives its rows back, and the root's log grows to its whole need", async () => {
  const outcome = await grouped(
    async (context, { mark }) => {
      const deploying = progress(context, { label: 'Deploying' });
      for (let index = 0; index < 6; index += 1) {
        await deploying.task({ label: `Step ${String(index)}` }).end();
      }
      const watching = progress(context, { label: 'Watching', logRows: 8 });
      await watching.log(numbered('log', 8));
      watching.update({});
      await deploying.fail();
      watching.update({});
      watching.update({});
      await mark('failed');
    },
    { rows: 10 },
  );
  const failed = await shown(outcome, 'failed');
  expect(failed.slice(-9)).toEqual([
    '◐ Watching · 0.0s',
    ...[0, 1, 2, 3, 4, 5, 6, 7].map((index) => `  log ${String(index)}`),
  ]);
});

test("a cancelled tree writes each line's kept lines directly above its own cancelled line", async () => {
  const outcome = await grouped(async (context, { cancel }) => {
    const deploying = progress(context, { label: 'Deploying' });
    const installing = deploying.task({ label: 'Installing' });
    await installing.log('npm http fetch 1\nnpm http fetch 2');
    await deploying.log('registry reachable');
    cancel();
    await flush();
  });
  expect(outcome.code).toBe(130);
  await expect(shown(outcome)).resolves.toEqual([
    '  registry reachable',
    '■ Deploying (cancelled)',
    '    npm http fetch 1',
    '    npm http fetch 2',
    '  ■ Installing (cancelled)',
  ]);
});

test("a task's kept lines open with the dropped-lines sentence at the task's indent", async () => {
  const outcome = await grouped(async (context) => {
    const deploying = progress(context, { label: 'Deploying' });
    const installing = deploying.task({ label: 'Installing', logLimit: 2 });
    await installing.log(numbered('npm', 5));
    await installing.fail();
    await deploying.fail();
  });
  await expect(shown(outcome)).resolves.toEqual([
    '✘ Deploying · 0.0s',
    '    3 earlier lines were dropped.',
    '    npm 3',
    '    npm 4',
    '  ✘ Installing · 0.0s',
  ]);
});

test('an override written before depth and tasks draws the root alone while it runs, and every line of a kept tree, flat', async () => {
  const outcome = await grouped(
    async (context, { mark }) => {
      const deploying = progress(context, { label: 'Deploying' });
      const building = deploying.task({ label: 'Building' });
      await building.log('tsc error TS2304');
      await building.task({ label: 'Linking' }).end('Linked');
      await building.fail();
      await mark('running');
      await deploying.fail();
    },
    { render: (data) => `${data.state} ${data.label}` },
  );
  await expect(shown(outcome, 'running')).resolves.toEqual(['running Deploying']);
  await expect(shown(outcome)).resolves.toEqual([
    'failed Deploying',
    '    tsc error TS2304',
    'failed Building',
    'ended Linked',
  ]);
});

/** A label 52 columns wide, which no row of a terminal 40 columns wide holds whole. */
const longLabel = 'Uploading packages/frontend/src/components/Chart.tsx';

test('a running line with a label too wide for the row draws one row that ends its label with the ellipsis', async () => {
  const outcome = await grouped(
    async (context, { mark }) => {
      const uploading = progress(context, { label: longLabel });
      await mark('running');
      await uploading.end();
    },
    { columns: 40 },
  );
  await expect(shown(outcome, 'running')).resolves.toEqual([
    '◐ Uploading packages/frontend/sr… · 0.0s',
  ]);
  expect(outcome.frames.at(-1)?.text).toBe(`✔ ${longLabel} · 0.0s`);
});

/** Each row the default view draws for each of `lines` on a terminal `columns` wide. */
async function viewRows(lines: readonly ProgressLine[], columns: number): Promise<string[]> {
  const mock = mockProcess({ env: noColor, terminal: { columns, rows: 24, streams: ['stdout'] } });
  await new Application('rows', { description: 'Draw progress data.' })
    .action(async ({ out }) => {
      for (const line of lines) {
        await out.render(line, {
          render: (data, context) => `${progressLine.render(data, context)}\n`,
        });
      }
    })
    .run({ process: mock });
  return mock.stdout.text.split('\n').slice(0, -1);
}

/** A counted line 40 of 120 done after 12 seconds, with a rate of 3.3 a second and 24 seconds left. */
const fetching: ProgressLine = {
  bar: { complete: '▰', incomplete: '▱' },
  completed: 40,
  elapsed: 12_000,
  estimate: true,
  frame: '◓',
  label: 'Fetching records',
  rate: 10 / 3,
  remaining: 24_000,
  state: 'running',
  total: 120,
};

test('at every width from 1 to 80, a running counted line with its pace draws no row wider than the width, at depth 0 and 2', async () => {
  const line: ProgressLine = { ...fetching, label: 'x'.repeat(60), unit: 'files' };
  for (let columns = 1; columns <= 80; columns += 1) {
    const rows = await viewRows([line, { ...line, depth: 2 }], columns);
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.length, `a row ${String(columns)} columns wide`).toBeLessThanOrEqual(columns);
    }
  }
});

test.each([
  { columns: 69, row: '◓ Fetching records ▰▰▰▱▱▱▱▱▱▱ 40/120 · 12.0s · 3.3/s · about 24s left' },
  { columns: 68, row: '◓ Fetching records ▰▰▰▱▱▱▱▱▱▱ 40/120 · 12.0s · about 24s left' },
  { columns: 61, row: '◓ Fetching records ▰▰▰▱▱▱▱▱▱▱ 40/120 · 12.0s · about 24s left' },
  { columns: 60, row: '◓ Fetching records ▰▰▰▱▱▱▱▱▱▱ 40/120 · 12.0s' },
  { columns: 44, row: '◓ Fetching records ▰▰▰▱▱▱▱▱▱▱ 40/120 · 12.0s' },
  { columns: 43, row: '◓ Fetching recor… ▰▰▰▱▱▱▱▱▱▱ 40/120 · 12.0s' },
  { columns: 36, row: '◓ Fetchin… ▰▰▰▱▱▱▱▱▱▱ 40/120 · 12.0s' },
  { columns: 29, row: '◓ … ▰▰▰▱▱▱▱▱▱▱ 40/120 · 12.0s' },
  { columns: 28, row: '◓ … 40/120 · 12.0s' },
  { columns: 18, row: '◓ … 40/120 · 12.0s' },
  { columns: 17, row: '◓ … 40/120' },
  { columns: 10, row: '◓ … 40/120' },
  { columns: 9, row: '◓ …' },
  { columns: 3, row: '◓ …' },
  { columns: 2, row: '◓ ' },
  { columns: 1, row: '◓' },
])(
  'on a row $columns columns wide, the rate, the time left, the label, the bar, the elapsed time, and the counts give way in turn: "$row"',
  async ({ columns, row }) => {
    await expect(viewRows([fetching], columns)).resolves.toEqual([row]);
  },
);

test('a task row is fitted with its indent, and its parts give way in the same turn', async () => {
  await expect(viewRows([{ ...fetching, depth: 2 }], 33)).resolves.toEqual([
    '    ◓ … ▰▰▰▱▱▱▱▱▱▱ 40/120 · 12.0s',
  ]);
  await expect(viewRows([{ ...fetching, depth: 2 }], 6)).resolves.toEqual(['    ◓ ']);
});

test("an end line drawn on its own keeps its whole text, and a finished task's row under a running line is fitted", async () => {
  const ended: ProgressLine = { ...fetching, label: longLabel, state: 'ended' };
  await expect(
    viewRows([ended, { ...fetching, label: 'Deploying', tasks: [{ ...ended, depth: 1 }] }], 40),
  ).resolves.toEqual([
    `✔ ${longLabel} · 12.0s`,
    '◓ Deploying ▰▰▰▱▱▱▱▱▱▱ 40/120 · 12.0s',
    '  ✔ Uploading packages/frontend… · 12.0s',
  ]);
});

test('a label that holds a line break draws its first line and the ellipsis on a fitted row, and every line on an end line drawn on its own', async () => {
  const failed: ProgressLine = { ...fetching, label: 'Push failed\nreason: 404', state: 'failed' };
  await expect(
    viewRows(
      [
        { ...fetching, estimate: false, label: 'Copying files\nfrom the cache' },
        { ...fetching, estimate: false, label: 'Deploying', tasks: [{ ...failed, depth: 1 }] },
        failed,
      ],
      60,
    ),
  ).resolves.toEqual([
    '◓ Copying files… ▰▰▰▱▱▱▱▱▱▱ 40/120 · 12.0s',
    '◓ Deploying ▰▰▰▱▱▱▱▱▱▱ 40/120 · 12.0s',
    '  ✘ Push failed… · 12.0s',
    '✘ Push failed',
    'reason: 404 · 12.0s',
  ]);
});

test("a finished task's row is clipped while its root runs, and whole in the tree written when its tasks stay", async () => {
  const outcome = await grouped(
    async (context, { mark }) => {
      const deploying = progress(context, { label: 'Deploying' });
      await deploying.task({ label: longLabel }).end();
      const pushing = deploying.task({ label: `Pushing ${longLabel}` });
      await mark('running');
      await pushing.fail();
      await deploying.fail();
    },
    { columns: 40 },
  );
  await expect(shown(outcome, 'running')).resolves.toEqual([
    '◐ Deploying · 0.0s',
    '  ✔ Uploading packages/frontend/… · 0.0s',
    '  ◐ Pushing Uploading packages/f… · 0.0s',
  ]);
  const written = outcome.frames.filter(({ data }) => data.state !== 'running');
  expect(written.map(({ text }) => text)).toEqual([
    '✘ Deploying · 0.0s',
    `  ✔ ${longLabel} · 0.0s`,
    `  ✘ Pushing ${longLabel} · 0.0s`,
  ]);
  await expect(shown(outcome)).resolves.toEqual([
    '✘ Deploying · 0.0s',
    '  ✔ Uploading packages/frontend/src/comp',
    'onents/Chart.tsx · 0.0s',
    '  ✘ Pushing Uploading packages/frontend/',
    'src/components/Chart.tsx · 0.0s',
  ]);
});

/**
 * A root and `count` tasks in turn, each with a label of about 75 columns that ends, on a terminal
 * `columns` wide and `rows` tall, then the root's success.
 */
function longTasks(columns: number, rows: number, count: number): Promise<Outcome> {
  return grouped(
    async (context, { mark }) => {
      const copying = progress(context, { label: 'Copying' });
      for (let index = 0; index < count; index += 1) {
        const name = `Chart${String(index).padStart(2, '0')}.tsx`;
        await copying
          .task({ label: `Uploading packages/frontend/src/components/dashboard/widgets/${name}` })
          .end();
      }
      copying.update({});
      await mark('steady');
      await copying.end();
    },
    { columns, rows },
  );
}

test.each([
  {
    columns: 80,
    count: 30,
    finished: (index: number) =>
      `  ✔ Uploading packages/frontend/src/components/dashboard/widgets/Chart${String(index).padStart(2, '0')}… · 0.0s`,
    rows: 24,
  },
  {
    columns: 40,
    count: 10,
    finished: () => '  ✔ Uploading packages/frontend/… · 0.0s',
    rows: 8,
  },
])(
  'on $columns by $rows, $count finished tasks with long labels leave no row twice, and the collapse leaves only the end line',
  async ({ columns, count, finished, rows }) => {
    const outcome = await longTasks(columns, rows, count);
    const running = outcome.frames.filter(({ data }) => data.state === 'running');
    expect(Math.max(...runningHeights(outcome))).toBeLessThanOrEqual(rows);
    const widest = Math.max(
      ...running.flatMap(({ text }) => text.split('\n').map((row) => row.length)),
    );
    expect(widest).toBeLessThanOrEqual(columns);
    // The whole buffer, scrollback included, is the frame alone, so no row was left behind.
    const newest = Array.from({ length: rows - 1 }, (_row, index) => count - rows + 1 + index);
    await expect(shown(outcome, 'steady')).resolves.toEqual([
      '◐ Copying · 0.0s',
      ...newest.map((index) => finished(index)),
    ]);
    await expect(shown(outcome)).resolves.toEqual(['✔ Copying · 0.0s']);
  },
);

/** Opens `count` tasks under `line` in one loop and answers their handles. */
function openTasks(line: Progress, count: number): Progress[] {
  return Array.from({ length: count }, (_task, index) =>
    line.task({ label: `Task ${String(index + 1)}` }),
  );
}

test('200 tasks opened in one loop draw a frame each up to one screen of lines, then wait for the tick', async () => {
  const counts: number[] = [];
  const outcome = await grouped(
    async (context, { mark, tick }) => {
      const deploying = progress(context, { label: 'Deploying' });
      openTasks(deploying, 200);
      await mark('opened');
      tick();
      await mark('ticked');
      await deploying.end('Deployed');
    },
    {
      render: (data, context) => {
        counts.push(data.tasks?.length ?? 0);
        return progressLine.render(data, context);
      },
      rows: 250,
    },
  );
  // The root's first frame, 23 tasks that fill 24 lines, the tick's frame, and the end line.
  expect(counts).toHaveLength(26);
  expect(counts.slice(-3)).toEqual([23, 200, 0]);
  const screen = await shown(outcome, 'ticked');
  expect(screen).toHaveLength(201);
  expect(screen.at(-1)).toBe('  ◐ Task 200 · 0.1s');
  await expect(shown(outcome)).resolves.toEqual(['✔ Deployed · 0.1s']);
});

test('in a large tree, a task opened an interval after the last frame draws at once', async () => {
  const outcome = await grouped(
    async (context, { mark }) => {
      const deploying = progress(context, { label: 'Deploying' });
      openTasks(deploying, 30);
      // The clock moves and no timer fires, as while the action works without yielding.
      vi.setSystemTime(spinner.interval);
      deploying.task({ label: 'Opened later' });
      await mark('opened');
    },
    { rows: 250 },
  );
  const screen = await shown(outcome, 'opened');
  expect(screen).toHaveLength(32);
  expect(screen.at(-1)).toBe('  ◐ Opened later · 0.0s');
});

test('in a large tree, updates wait for the tick, which shows them all', async () => {
  const counts: number[] = [];
  const outcome = await grouped(
    async (context, { mark, tick }) => {
      const deploying = progress(context, { label: 'Deploying' });
      const tasks = Array.from({ length: 30 }, (_task, index) =>
        deploying.task({ label: `Task ${String(index)}`, total: 2 }),
      );
      tick();
      const before = counts.length;
      for (const task of tasks) {
        task.update({ completed: 1 });
      }
      expect(counts).toHaveLength(before);
      tick();
      expect(counts).toHaveLength(before + 1);
      await mark('ticked');
    },
    {
      render: (data, context) => {
        counts.push(data.tasks?.length ?? 0);
        return progressLine.render(data, context);
      },
      rows: 250,
    },
  );
  const screen = await shown(outcome, 'ticked');
  expect(screen.filter((row) => row.includes(' 1/2 '))).toHaveLength(30);
});

test('in a large tree with a slow spinner, a loop of opens waits for the tick too', async () => {
  const outcome = await grouped(
    async (context, { mark }) => {
      openTasks(progress(context, { label: 'Deploying' }), 30);
      await mark('opened');
    },
    { interval: 400, rows: 250 },
  );
  await expect(shown(outcome, 'opened')).resolves.toHaveLength(24);
});

test('a question asked right after a loop of opens shows every task above it', async () => {
  const outcome = await grouped(
    async (context, { mark }) => {
      openTasks(progress(context, { label: 'Deploying' }), 30);
      const asked = askText(
        {
          ...context,
          out: observing(context.out, () => mark('asking')),
        },
        { message: 'Continue' },
      );
      await asked;
    },
    { keys: ['yes\r'], rows: 250 },
  );
  const screen = await shown(outcome, 'asking');
  expect(screen.slice(0, 31).at(-1)).toBe('  ◐ Task 30 · 0.0s');
  expect(screen[31]).toContain('Continue');
});

test('a question that waited its turn shows the tasks opened while the one before it was open', async () => {
  const outcome = await grouped(
    async (context, { cancel, mark }) => {
      const deploying = progress(context, { label: 'Deploying' });
      let opened = false;
      const first = {
        ...context,
        out: observing(context.out, () => {
          if (!opened) {
            opened = true;
            openTasks(deploying, 30);
          }
        }),
      };
      const second = {
        ...context,
        out: observing(context.out, async () => {
          await mark('second');
          cancel();
        }),
      };
      await Promise.all([
        askText(first, { message: 'First' }),
        askText(second, { message: 'Second' }),
      ]);
    },
    { keys: ['yes\r'], rows: 250 },
  );
  const screen = await shown(outcome, 'second');
  expect(screen.filter((row) => row.includes('Task '))).toHaveLength(30);
  expect(screen.at(-1)).toContain('Second');
});

test.each<[string, (line: Progress) => Promise<void>]>([
  ['fail', (line) => line.fail()],
  ['warn', (line) => line.warn()],
])('a %s right after a loop of opens writes every task', async (_name, end) => {
  const outcome = await grouped(async (context) => {
    const deploying = progress(context, { label: 'Deploying' });
    openTasks(deploying, 30);
    await end(deploying);
  });
  const screen = await shown(outcome);
  expect(screen).toHaveLength(31);
  expect(screen.at(-1)).toContain('Task 30 · 0.0s');
});

test('an action that throws right after a loop of opens writes every task above the report', async () => {
  const outcome = await grouped((context) => {
    openTasks(progress(context, { label: 'Deploying' }), 30);
    throw new FatalError('The registry refused the image.');
  });
  const screen = await shown(outcome);
  expect(outcome.code).toBe(1);
  expect(screen[30]).toContain('  ✘ Task 30 · ');
  expect(screen.filter((row) => row.includes('✘ Task'))).toHaveLength(30);
});

test('200 tasks ended together draw no frame until one screen of lines still runs, then a frame each', async () => {
  let frames = 0;
  const outcome = await grouped(
    async (context, { mark, tick }) => {
      const tasks = openTasks(progress(context, { label: 'Deploying' }), 200);
      tick();
      const before = frames;
      await Promise.all(tasks.map((task) => task.end()));
      // The end that leaves the root and 23 tasks running draws, and so does each of those 23.
      expect(frames - before).toBe(24);
      await mark('ended');
    },
    {
      render: (data, context) => {
        frames += 1;
        return progressLine.render(data, context);
      },
      rows: 250,
    },
  );
  const screen = await shown(outcome, 'ended');
  expect(screen).toHaveLength(201);
  expect(screen.filter((row) => row.startsWith('  ✔ Task '))).toHaveLength(200);
});

test.each<[string, (task: Progress) => Promise<unknown>, string | undefined]>([
  ['end', (task) => task.end(), '  ✔ Task 1 · 0.1s'],
  ['fail', (task) => task.fail(), '  ✘ Task 1 · 0.1s'],
  ['skip', (task) => task.skip(), '  ℹ Task 1 · 0.1s'],
  ['warn', (task) => task.warn(), '  ⚠ Task 1 · 0.1s'],
  ['resolved track', (task) => task.track(Promise.resolve()), '  ✔ Task 1 · 0.1s'],
  ['clear', (task) => task.clear(), undefined],
])(
  'in a large tree, a %s resolves before its frame, which the next tick draws',
  async (_name, end, row) => {
    const outcome = await grouped(
      async (context, { mark, tick }) => {
        const tasks = openTasks(progress(context, { label: 'Deploying' }), 30);
        tick();
        await Promise.all(tasks.slice(0, 1).map((task) => end(task)));
        await mark('resolved');
        tick();
        await mark('ticked');
      },
      { rows: 250 },
    );
    const resolved = await shown(outcome, 'resolved');
    expect(resolved[1]).toBe('  ◐ Task 1 · 0.1s');
    const ticked = await shown(outcome, 'ticked');
    expect(ticked[1]).toBe(row ?? '  ◐ Task 2 · 0.2s');
  },
);

test.each<[string, (task: Progress) => Promise<void>]>([
  ['end', (task) => task.end()],
  ['fail', (task) => task.fail()],
  ['clear', (task) => task.clear()],
])(
  "in a large tree, a task's %s that waits keeps its rows from a second root until the tree draws",
  async (_name, end) => {
    const outcome = await grouped(
      async (context, { mark, tick }) => {
        const tasks = openTasks(progress(context, { label: 'Deploying' }), 26);
        const watching = progress(context, { label: 'Watching' });
        await tasks[0]?.log('step a\nstep b');
        await watching.log(numbered('log', 5));
        tick();
        tick();
        await Promise.all(tasks.slice(0, 2).map((task) => end(task)));
        watching.update({});
        await mark('waiting');
        tick();
        tick();
        await mark('drawn');
      },
      { rows: 30 },
    );
    // The stack fills the terminal before the ends, so a row more would leave one in scrollback.
    await expect(shown(outcome, 'waiting')).resolves.toHaveLength(30);
    const drawn = await shown(outcome, 'drawn');
    expect(drawn).toHaveLength(30);
    expect(repeated(drawn)).toEqual([]);
  },
);

test('in a large tree, an end an interval after the last frame draws at once', async () => {
  const outcome = await grouped(
    async (context, { mark }) => {
      const [first] = openTasks(progress(context, { label: 'Deploying' }), 30);
      // The clock moves and no timer fires, as while the action works without yielding.
      vi.setSystemTime(spinner.interval);
      await first?.end();
      await mark('ended');
    },
    { rows: 250 },
  );
  const ended = await shown(outcome, 'ended');
  expect(ended[1]).toBe('  ✔ Task 1 · 0.1s');
});

test('a question asked right after tasks end shows their ends above it', async () => {
  const outcome = await grouped(
    async (context, { mark, tick }) => {
      const tasks = openTasks(progress(context, { label: 'Deploying' }), 30);
      tick();
      await Promise.all(tasks.slice(0, 3).map((task) => task.end()));
      await askText(
        { ...context, out: observing(context.out, () => mark('asking')) },
        { message: 'Continue' },
      );
    },
    { keys: ['yes\r'], rows: 250 },
  );
  const screen = await shown(outcome, 'asking');
  expect(screen.filter((row) => row.includes('✔ Task'))).toHaveLength(3);
  expect(screen.at(-1)).toContain('Continue');
});

test('a large tree that fails right after tasks end writes the end each task took', async () => {
  const outcome = await grouped(
    async (context, { tick }) => {
      const deploying = progress(context, { label: 'Deploying' });
      const tasks = openTasks(deploying, 30);
      tick();
      await tasks[0]?.end();
      await tasks[1]?.clear();
      await deploying.fail();
    },
    { rows: 250 },
  );
  const screen = await shown(outcome);
  expect(screen).toHaveLength(30);
  expect(screen.slice(0, 3)).toEqual([
    '✘ Deploying · 0.1s',
    '  ✔ Task 1 · 0.1s',
    '  ✘ Task 3 · 0.1s',
  ]);
});

test.each<[string, (task: Progress) => Promise<void>]>([
  ['end', (task) => task.end()],
  ['clear', (task) => task.clear()],
])(
  "a line opened in another tree while a large tree's %s waits leaves no stale row",
  async (_name, end) => {
    const outcome = await grouped(
      async (context, { mark, tick }) => {
        const linking = progress(context, { label: 'Linking' });
        const compiling = progress(context, { label: 'Compiling' });
        const tasks = openTasks(compiling, 28);
        tick();
        await Promise.all(tasks.slice(0, 2).map((task) => end(task)));
        linking.task({ label: 'Archive' });
        const testing = progress(context, { label: 'Testing' });
        await mark('opened');
        tick();
        await testing.end();
        await linking.end();
        await compiling.end();
      },
      { rows: 30 },
    );
    await expect(shown(outcome, 'opened')).resolves.toHaveLength(30);
    await expect(shown(outcome)).resolves.toEqual([
      '✔ Testing · 0.1s',
      '✔ Linking · 0.2s',
      '✔ Compiling · 0.2s',
    ]);
  },
);

/** The log rows and finished rows a second root shows on the screen. */
function besideRows(rows: readonly string[]): string[] {
  return rows.filter((row) => row.startsWith('  log ') || row.startsWith('  ✔ Step '));
}

test.each<[string, number, (group: Progress, tasks: readonly Progress[]) => Promise<void>]>([
  [
    'short tasks that open and end between two frames',
    40,
    async (group) => {
      for (let index = 0; index < 20; index += 1) {
        await group.task({ label: 'Short' }).clear();
      }
    },
  ],
  [
    'ended tasks that new ones replace',
    33,
    async (group, tasks) => {
      for (const task of tasks.slice(0, 4)) {
        await task.clear();
        group.task({ label: 'Next' });
      }
    },
  ],
])('in a large tree, %s take no log row from a second root', async (_name, rows, change) => {
  const outcome = await grouped(
    async (context, { mark, tick }) => {
      const deploying = progress(context, { label: 'Deploying' });
      const tasks = openTasks(deploying, 26);
      const watching = progress(context, { label: 'Watching' });
      await watching.log(numbered('log', 5));
      tick();
      tick();
      await mark('before');
      await change(deploying, tasks);
      watching.update({});
      await mark('between');
      tick();
      await mark('ticked');
    },
    { rows },
  );
  for (const name of ['before', 'between', 'ticked']) {
    const screen = await shown(outcome, name);
    expect(besideRows(screen)).toHaveLength(5);
  }
});

test("in a large tree, an end that waits takes no finished row from a second root's tasks", async () => {
  const outcome = await grouped(
    async (context, { mark, tick }) => {
      const tasks = openTasks(progress(context, { label: 'Deploying' }), 26);
      const checking = progress(context, { label: 'Checking' });
      for (const label of ['Step 1', 'Step 2', 'Step 3']) {
        await checking.task({ label }).end();
      }
      tick();
      tick();
      await mark('before');
      await tasks[0]?.end();
      checking.update({});
      await mark('between');
    },
    { rows: 31 },
  );
  const before = await shown(outcome, 'before');
  expect(besideRows(before)).toHaveLength(3);
  const between = await shown(outcome, 'between');
  expect(besideRows(between)).toHaveLength(3);
});

test.each<[string, boolean]>([
  ['its own tree', false],
  ['a third root', true],
])(
  "a line opened in %s takes the rows of a large tree's ended tasks before another line's",
  async (_name, third) => {
    const outcome = await grouped(
      async (context, { mark, tick }) => {
        const watching = progress(context, { label: 'Watching' });
        const deploying = progress(context, { label: 'Deploying' });
        const tasks = openTasks(deploying, 26);
        await watching.log(numbered('log', 3));
        await tasks[0]?.log('step a\nstep b');
        tick();
        tick();
        await mark('before');
        await tasks[0]?.clear();
        if (third) {
          progress(context, { label: 'Testing' });
        } else {
          openTasks(deploying, 2);
        }
        await mark('opened');
      },
      { rows: 33 },
    );
    const before = await shown(outcome, 'before');
    expect(before).toHaveLength(33);
    expect(besideRows(before)).toHaveLength(3);
    const opened = await shown(outcome, 'opened');
    expect(besideRows(opened)).toHaveLength(3);
  },
);
