/**
 * The waits a run makes through `host.wait`, under ADR-0237 and docs/core/host.md#waits.
 *
 * - Through the handle. `host.wait` reaches the handle's `wait` with the same arguments, in a run, an
 *   invocation by name, and an action's `invoke`, and passes a wait whose signal has already
 *   aborted too.
 * - The real timer. A handle with no `wait` gives its run a wait on a real timer, which a signal
 *   that has already aborted rejects with its reason; the real handle's own wait ends early on an
 *   abort with the signal's reason, not Node's `AbortError`.
 */
import { Application, Command, processHandle } from '@loomcli/core';
import type { Host, ProcessHandle } from '@loomcli/core';
import { expect, test, vi } from 'vite-plus/test';

type Wait = NonNullable<ProcessHandle['wait']>;

/** A real handle whose own facts are fixed, with the given `wait` or none. */
function handleWith(wait?: Wait): ProcessHandle {
  const { wait: _real, ...bare } = processHandle({ argv: [], cwd: '/work', env: {} });
  return wait === undefined ? bare : { ...bare, wait };
}

/** An application whose root action hands `host` to `use`. */
function appUsing(use: (host: Host, signal: AbortSignal) => Promise<void>): Application {
  return new Application('notes').action(async ({ host, signal }) => {
    await use(host, signal);
  });
}

test('host.wait passes the handle its milliseconds and options, an aborted signal included', async () => {
  const wait = vi.fn<Wait>(() => Promise.resolve());
  const aborted = AbortSignal.abort(new Error('stopped'));
  const handle = handleWith(wait);
  const app = appUsing(async (host, signal) => {
    await host.wait?.(40, { signal });
    await host.wait?.(7);
    await host.wait?.(9, { signal: aborted });
  });
  await app.run({ process: handle });
  expect(wait.mock.calls.map(([milliseconds]) => milliseconds)).toEqual([40, 7, 9]);
  expect(wait.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);
  expect(wait.mock.calls[1]?.[1]).toBeUndefined();
  expect(wait.mock.calls[2]?.[1]?.signal).toBe(aborted);
});

test('an invocation by name and an action invoke reach the handle through host.wait', async () => {
  const wait = vi.fn<Wait>(() => Promise.resolve());
  const app = new Application('notes')
    .command(
      new Command('inner', { description: 'Waits.' }).action(async ({ host }) => {
        await host.wait?.(11);
      }),
    )
    .command(
      new Command('outer', { description: 'Invokes inner.' }).action(async ({ invoke }) => {
        await invoke(['inner'], {});
      }),
    );
  await app.invoke(['inner'], {}, { process: handleWith(wait) });
  await app.run({ process: { ...handleWith(wait), argv: ['outer'] } });
  expect(wait.mock.calls.map(([milliseconds]) => milliseconds)).toEqual([11, 11]);
});

test('a handle with no wait gives its run a wait on the real timer', async () => {
  let elapsed = 0;
  const app = appUsing(async (host) => {
    const started = performance.now();
    await host.wait?.(40);
    elapsed = performance.now() - started;
  });
  await app.run({ process: handleWith() });
  expect(elapsed).toBeGreaterThanOrEqual(35);
});

test('a signal that has already aborted rejects the wait with its reason, whether or not the handle has a wait', async () => {
  const reason = new Error('stopped');
  const seen: unknown[] = [];
  const app = appUsing(async (host) => {
    await host.wait?.(10_000, { signal: AbortSignal.abort(reason) }).catch((error: unknown) => {
      seen.push(error);
    });
  });
  await app.run({ process: handleWith() });
  await app.run({ process: handleWith(processHandle().wait) });
  expect(seen).toEqual([reason, reason]);
  expect(seen[0]).toBe(reason);
});

test('the real handle wait ends early on an abort and rejects with the signal reason', async () => {
  const reason = new Error('stopped');
  const controller = new AbortController();
  const started = performance.now();
  const pending = processHandle().wait?.(60_000, { signal: controller.signal });
  setTimeout(() => {
    controller.abort(reason);
  }, 10);
  await expect(pending).rejects.toBe(reason);
  expect(performance.now() - started).toBeLessThan(5000);
});

test('the real handle wait resolves with no value after its time', async () => {
  await expect(processHandle().wait?.(5)).resolves.toBeUndefined();
});
