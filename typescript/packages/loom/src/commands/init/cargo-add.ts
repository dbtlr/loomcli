import { cannotRun } from '../../helpers/messages.js';
import type { RunHost } from '../../helpers/run-host.js';
import { systemErrorCode } from '../../helpers/system-error.js';
import { cargoAddFailed, cargoMissing } from './messages.js';

/**
 * The error a cargo that could not start fails with: the sentence for a missing cargo, else the
 * general one with the system error's code. It carries the runtime's error as its cause.
 */
function unstartedError(error: Error) {
  const code = systemErrorCode(error);
  return new Error(code === 'ENOENT' ? cargoMissing : cannotRun('cargo', code), { cause: error });
}

/**
 * Runs `cargo add` with the flags for the crates in the package directory, through the run's host,
 * and waits for it, so cargo picks each crate's newest version and keeps the manifest's formatting.
 * The run's signal ends cargo once the run is cancelled, and a shutdown that ends while cargo still
 * runs kills it. A cargo that cannot start, or that fails, fails with a sentence that names why,
 * the failure repeating what cargo reported.
 */
export async function cargoAdd(
  run: RunHost,
  directory: string,
  flags: readonly string[],
  crates: readonly string[],
): Promise<void> {
  run.signal.throwIfAborted();
  const child = run.host.spawn('cargo', ['add', ...flags, ...crates], {
    cwd: directory,
    signal: run.signal,
  });
  const removeKill = run.onShutdown(() => {
    child.kill('SIGKILL');
  });
  const exit = await child.exited.finally(removeKill);
  run.signal.throwIfAborted();
  if (exit.kind === 'unstarted') {
    throw unstartedError(exit.error);
  }
  if (exit.kind !== 'exited' || exit.code !== 0) {
    const output = `${exit.stdout.text}${exit.stderr.text}`.trimEnd();
    throw new Error(cargoAddFailed(output));
  }
}
