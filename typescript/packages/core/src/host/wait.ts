/**
 * The real timer a wait runs on, which the real process handle's `wait` and core's fallback for a
 * handle with none share.
 */
/*
 * Read through the module object at each call, so a test's fake timers, which replace the
 * module's functions, reach the wait under Bun as under Node.
 */
import timers from 'node:timers/promises';

import type { Host } from './types.js';

/**
 * Waits `milliseconds` on a real timer and resolves with no value. It rejects with the signal's
 * `reason`, not Node's `AbortError`, when the signal aborts first or has already aborted, and the
 * abort clears the timer, so a cancelled wait holds the process open no longer.
 */
export async function realWait(
  milliseconds: number,
  options?: { readonly signal?: AbortSignal },
): Promise<void> {
  const signal = options?.signal;
  try {
    await timers.setTimeout(milliseconds, undefined, signal === undefined ? undefined : { signal });
  } catch (error) {
    if (signal?.aborted === true) {
      // The reason is whatever the aborter passed, so it is rethrown as it is.
      // eslint-disable-next-line @typescript-eslint/only-throw-error
      throw signal.reason;
    }
    throw error;
  }
}

/**
 * The host's `wait` for a handle: the handle's own `wait` called with the same arguments, or the
 * real timer when the handle has none. Every call passes through, one whose signal has already
 * aborted included, so a mock records it.
 */
export function hostWait(handle: {
  readonly wait?: NonNullable<Host['wait']> | undefined;
}): NonNullable<Host['wait']> {
  return (milliseconds, options) =>
    handle.wait === undefined
      ? realWait(milliseconds, options)
      : handle.wait(milliseconds, options);
}
