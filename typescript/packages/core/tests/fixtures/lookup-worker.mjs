import { statSync } from 'node:fs';
import { workerData } from 'node:worker_threads';

/** Looks up one path until the parent thread sets the shared flag. */
const { done, path } = workerData;
while (Atomics.load(done, 0) === 0) {
  try {
    statSync(path);
  } catch {
    // The parent's own lookups disturb this one too, and its answer is not read.
  }
}
