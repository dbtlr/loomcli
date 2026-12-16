import { spawn } from 'node:child_process';
import { cpSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { writeNotices } from './bundle-notices.mjs';

/*
 * Builds the published `loom` bin with `loom build` itself, run from source under Bun, so the
 * toolchain ships as the distributed bundle every author's application ships as.
 * `loom build` bundles the entry and the application module. The processes `loom init` and
 * `loom build` start to read an application module each run one more module, which a plain Bun
 * build writes beside them. The readers are built first, because the bundle also carries their
 * text for a compiled `loom` binary, in a chunk only a run inside the binary loads.
 *
 * The bundle carries other packages' code, so their license notices must travel with it:
 * bundle-notices.mjs writes them and checks the loom package's license field against them.
 */

const repositoryRoot = fileURLToPath(new URL('../', import.meta.url));
const directory = join(repositoryRoot, 'packages/loom');

/*
 * The Rust authoring skill's source is under the Rust root, so the package's `skills` folder gets a
 * copy of it, which `files` publishes and the compiled binary carries (ADR-0232). The copy is not
 * committed, and an earlier one goes first so a file the source dropped does not stay.
 */
const rustSkillSource = join(repositoryRoot, '../rust/skills/loom-rust');
const rustSkillCopy = join(directory, 'skills/loom-rust');
rmSync(rustSkillCopy, { force: true, recursive: true });
cpSync(rustSkillSource, rustSkillCopy, { recursive: true });

/** Runs Bun in the toolchain's package directory and stops the build when Bun fails. */
function bun(args) {
  return new Promise((resolve, reject) => {
    const child = spawn('bun', args, { cwd: directory, stdio: 'inherit' });
    child.on('error', (error) => {
      if ('code' in error && error.code === 'ENOENT') {
        console.error(
          'Building the loom bin needs Bun on the PATH. Install it from https://bun.sh.',
        );
        process.exit(1);
      }
      reject(error);
    });
    child.on('close', (status, signal) => {
      if (signal) {
        reject(new Error(`bun ${args.join(' ')} terminated by ${signal}`));
        return;
      }
      if (status !== 0) {
        process.exit(status ?? 1);
      }
      resolve();
    });
  });
}

await Promise.all(
  ['read-application', 'read-skills'].map((reader) =>
    bun(['build', `src/${reader}.ts`, '--target', 'bun', '--outfile', `dist/${reader}.js`]),
  ),
);
await bun(['src/main.ts', 'build', '--target', 'node']);

try {
  writeNotices(repositoryRoot);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
