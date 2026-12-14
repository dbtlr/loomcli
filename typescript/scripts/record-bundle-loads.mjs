import { appendFileSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const marks = process.env.LOOM_FIXTURE_MARKS;

/** A file of the bundle the build writes: the entry, the application module, or a chunk. */
const bundled = /[/\\]dist[/\\][^/\\]+\.js$/u;

/** A loaded module's file path, from the path Bun passes or the URL Node passes. */
function pathOf(location) {
  return location.startsWith('file:') ? fileURLToPath(location) : location;
}

function record(location) {
  const path = pathOf(location);
  if (marks && bundled.test(path)) {
    appendFileSync(marks, `${path}\n`);
  }
}

/**
 * Record the entry and chunks each run loads, one path per line in `LOOM_FIXTURE_MARKS`.
 * Bun writes the path of each input above its code so tests can identify the modules in each file.
 */
export async function recordBundleLoads() {
  const bun = globalThis.Bun;
  if (bun) {
    // Bun answers a module load with the module's own text, so the hook reads the file it records.
    bun.plugin({
      name: 'loom-record-bundle-loads',
      setup(build) {
        build.onLoad({ filter: bundled }, (args) => {
          record(args.path);
          return { contents: readFileSync(args.path, 'utf8'), loader: 'js' };
        });
      },
    });
  } else {
    const { registerHooks } = await import('node:module');
    registerHooks({
      load(url, context, next) {
        record(url);
        return next(url, context);
      },
    });
  }
}
