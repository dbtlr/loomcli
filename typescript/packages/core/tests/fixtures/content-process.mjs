import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { closeSync } from 'node:fs';
import { text } from 'node:stream/consumers';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';

import { Application, processHandle } from '@loomcli/core';

import { fixtureHome } from '../../../../scripts/fixture-home.mjs';
import { fileApplication, scalarApplication } from './content.mjs';

const [scenario, ...argv] = process.argv.slice(2);
const [path] = argv;

/**
 * Runs `probes` while another thread looks up descriptor 0's path. Every process on macOS shares
 * one vnode per descriptor number, and a lookup of it disturbs a `stat` in progress.
 */
async function whileLookedUp(probes) {
  const done = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));
  const worker = new Worker(new URL('lookup-worker.mjs', import.meta.url), {
    workerData: { done, path: '/dev/fd/0' },
  });
  const exited = once(worker, 'exit');
  await once(worker, 'online');
  try {
    return await probes();
  } finally {
    Atomics.store(done, 0, 1);
    await exited;
  }
}

/** The scenario each case below runs again as a child whose stdin is a pipe. */
const piped = {
  'argv-pipe-contended': 'argv-contended',
  'named-pipe': 'named-file-unread',
  'named-pipe-contended': 'named-contended',
};

if (Object.hasOwn(piped, scenario)) {
  // A contended child checks hundreds of paths or more, which a busy host slows past five seconds.
  // Its test gives this fixture a longer limit than the child's, so the child's ends first.
  const timeout = scenario.endsWith('-contended') ? 20_000 : 5000;
  process.stdout.write(
    execFileSync(
      'sh',
      [
        '-c',
        String.raw`printf "transport sentinel\n" | "$@"`,
        'content-input',
        process.execPath,
        fileURLToPath(import.meta.url),
        piped[scenario],
        path,
      ],
      { encoding: 'utf8', timeout },
    ),
  );
}

if (['named-redirected', 'named-fifo', 'argv-pipe', 'argv-substitution'].includes(scenario)) {
  const scripts = {
    'argv-pipe': String.raw`printf "transport sentinel\n" | "$@"`,
    'argv-substitution': String.raw`"$@" <(printf "source sentinel\n")`,
    'named-fifo': String.raw`mkfifo "$1"; fifo=$1; shift; printf "source sentinel\n" > "$fifo" & exec "$@"`,
    'named-redirected': 'source=$1; shift; exec "$@" < "$source"',
  };
  const named = scenario.startsWith('named-');
  process.stdout.write(
    execFileSync(
      scenario === 'argv-substitution' ? 'bash' : 'sh',
      [
        '-c',
        scripts[scenario],
        'content-input',
        ...(named ? [path] : []),
        process.execPath,
        fileURLToPath(import.meta.url),
        named ? 'named-file-unread' : 'scalar',
        ...(named ? [path] : ['--file', ...(path === undefined ? [] : [path])]),
      ],
      { encoding: 'utf8', timeout: 5000 },
    ),
  );
}

if (['named-file-unread', 'file-closed-stdin'].includes(scenario)) {
  if (scenario === 'file-closed-stdin') {
    closeSync(0);
  }
  const app = fileApplication();
  const outcome = await app.invoke([], { args: { file: path } });
  process.stdout.write(
    JSON.stringify(
      scenario === 'named-file-unread'
        ? { outcome, remaining: await text(process.stdin) }
        : outcome,
    ),
  );
}

if (scenario === 'named-contended') {
  const app = fileApplication();
  const outcomes = new Set();
  await whileLookedUp(async () => {
    for (let index = 0; index < 500; index++) {
      const { exitCode, messages, output, status } = await app.invoke([], { args: { file: path } });
      outcomes.add(JSON.stringify({ exitCode, messages, output, status }));
    }
  });
  process.stdout.write(
    JSON.stringify({
      outcomes: [...outcomes].map((outcome) => JSON.parse(outcome)),
      remaining: await text(process.stdin),
    }),
  );
}

if (scenario === 'argv-contended') {
  const app = new Application('content', { description: 'Count the sources.' })
    .argument('files', {
      description: 'The sources.',
      required: true,
      type: 'content',
      variadic: true,
    })
    .action(async ({ args, out }) => out.print(String(args.files.length)));
  await whileLookedUp(() =>
    app.run({
      process: processHandle({
        argv: Array.from({ length: 2000 }, () => path),
        home: fixtureHome(),
      }),
    }),
  );
}

if (scenario === 'scalar') {
  await scalarApplication().run({ process: processHandle({ argv, home: fixtureHome() }) });
}
