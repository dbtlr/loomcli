#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('../', import.meta.url));
const typescript = require('typescript/package.json');
const compiler = join(dirname(require.resolve('typescript/package.json')), typescript.bin.tsc);
const stampPath = join(root, 'node_modules/.cache/loom-build/stamps.json');
const stampVersion = 1;

const sharedInputs = [
  'tsconfig.json',
  'package.json',
  'pnpm-lock.yaml',
  'scripts/build.mjs',
  'scripts/bundle-libraries.mjs',
  'scripts/bundle-notices.mjs',
  'scripts/build-loom.mjs',
];

/**
 * Workspace build targets in topological order. Each target runs as soon as its `deps` finish.
 * Bundled libraries (`core`, `validators`, `plugins`, `prompts`, `eslint-plugin`) run `tsc` in
 * their own target and then run `bundle-libraries.mjs` together in `bundle-libraries` so Bun starts
 * once and bundles every rebuilt library in parallel.
 */
const workspaceTargets = [
  {
    deps: [],
    inputs: ['packages/mcp/package.json', 'packages/mcp/tsconfig.json', 'packages/mcp/src'],
    name: 'mcp',
    outDirs: ['packages/mcp/dist'],
    sourceMaps: true,
    tsconfig: 'packages/mcp/tsconfig.json',
  },
  {
    deps: [],
    inputs: ['packages/json/package.json', 'packages/json/tsconfig.json', 'packages/json/src'],
    name: 'json',
    outDirs: ['packages/json/dist'],
    sourceMaps: true,
    tsconfig: 'packages/json/tsconfig.json',
  },
  {
    bundled: 'core',
    deps: [],
    inputs: ['packages/core/package.json', 'packages/core/tsconfig.json', 'packages/core/src'],
    name: 'core',
    outDirs: ['packages/core/dist'],
    sourceMaps: true,
    tsconfig: 'packages/core/tsconfig.json',
  },
  {
    deps: ['core'],
    inputs: [
      'packages/testing/package.json',
      'packages/testing/tsconfig.json',
      'packages/testing/src',
    ],
    name: 'testing',
    outDirs: ['packages/testing/dist'],
    sourceMaps: false,
    tsconfig: 'packages/testing/tsconfig.json',
  },
  {
    bundled: 'eslint-plugin',
    deps: ['core'],
    inputs: [
      'packages/eslint-plugin/package.json',
      'packages/eslint-plugin/tsconfig.json',
      'packages/eslint-plugin/src',
    ],
    name: 'eslint-plugin',
    outDirs: ['packages/eslint-plugin/dist'],
    sourceMaps: true,
    tsconfig: 'packages/eslint-plugin/tsconfig.json',
  },
  {
    bundled: 'validators',
    deps: ['core'],
    inputs: [
      'packages/validators/package.json',
      'packages/validators/tsconfig.json',
      'packages/validators/src',
    ],
    name: 'validators',
    outDirs: ['packages/validators/dist'],
    sourceMaps: true,
    tsconfig: 'packages/validators/tsconfig.json',
  },
  {
    bundled: 'prompts',
    deps: ['core'],
    inputs: [
      'packages/prompts/package.json',
      'packages/prompts/tsconfig.json',
      'packages/prompts/src',
    ],
    name: 'prompts',
    outDirs: ['packages/prompts/dist'],
    sourceMaps: true,
    tsconfig: 'packages/prompts/tsconfig.json',
  },
  {
    bundled: 'plugins',
    deps: ['core', 'validators', 'mcp', 'json'],
    inputs: [
      'packages/plugins/package.json',
      'packages/plugins/tsconfig.json',
      'packages/plugins/src',
    ],
    name: 'plugins',
    outDirs: ['packages/plugins/dist'],
    sourceMaps: true,
    tsconfig: 'packages/plugins/tsconfig.json',
  },
  {
    bundleGate: true,
    deps: ['core', 'eslint-plugin', 'validators', 'prompts', 'plugins'],
    inputs: [],
    name: 'bundle-libraries',
    outDirs: [],
  },
  {
    deps: ['bundle-libraries'],
    inputs: [
      'conformance/apps/explain/package.json',
      'conformance/apps/explain/tsconfig.json',
      'conformance/apps/explain/src',
    ],
    name: 'explain',
    outDirs: ['conformance/apps/explain/dist'],
    sourceMaps: false,
    tsconfig: 'conformance/apps/explain/tsconfig.json',
  },
  {
    deps: ['bundle-libraries'],
    inputs: [
      'conformance/apps/doctor/package.json',
      'conformance/apps/doctor/tsconfig.json',
      'conformance/apps/doctor/src',
    ],
    name: 'doctor',
    outDirs: ['conformance/apps/doctor/dist'],
    sourceMaps: false,
    tsconfig: 'conformance/apps/doctor/tsconfig.json',
  },
  {
    deps: ['bundle-libraries', 'json'],
    inputs: ['packages/loom/package.json', 'packages/loom/tsconfig.json', 'packages/loom/src'],
    name: 'loom-check',
    outDirs: [],
    sourceMaps: false,
    tsconfig: 'packages/loom/tsconfig.json',
  },
  {
    deps: ['bundle-libraries'],
    inputs: ['packages/core/tests/type-consumer/library'],
    name: 'core-type-consumer',
    outDirs: ['packages/core/tests/type-consumer/library/dist'],
    sourceMaps: false,
    tsconfig: 'packages/core/tests/type-consumer/library/tsconfig.json',
  },
  {
    deps: ['bundle-libraries'],
    inputs: ['packages/core/tests/runtime-consumer/library'],
    name: 'core-runtime-consumer',
    outDirs: ['packages/core/tests/runtime-consumer/library/dist'],
    sourceMaps: false,
    tsconfig: 'packages/core/tests/runtime-consumer/library/tsconfig.json',
  },
  {
    deps: ['bundle-libraries'],
    inputs: ['packages/validators/tests/type-consumer'],
    name: 'validators-type-consumer',
    outDirs: ['packages/validators/tests/type-consumer/dist'],
    sourceMaps: false,
    tsconfig: 'packages/validators/tests/type-consumer/tsconfig.json',
  },
  {
    deps: ['bundle-libraries'],
    inputs: ['packages/prompts/tests/type-consumer'],
    name: 'prompts-type-consumer',
    outDirs: ['packages/prompts/tests/type-consumer/dist'],
    sourceMaps: false,
    tsconfig: 'packages/prompts/tests/type-consumer/tsconfig.json',
  },
  {
    command: [process.execPath, [join(root, 'scripts/build-loom.mjs')]],
    deps: ['loom-check'],
    inputs: [
      'packages/loom/package.json',
      'packages/loom/loom.config.json',
      'packages/loom/LICENSE',
      'packages/loom/NOTICE',
      'packages/loom/licenses',
      'packages/loom/src',
      'packages/loom/skills/loom-typescript',
      '../rust/skills/loom-rust',
      '../install.sh',
      ...['core', 'eslint-plugin', 'json', 'mcp', 'plugins', 'prompts', 'validators'].flatMap(
        (name) => [
          `packages/${name}/LICENSE`,
          `packages/${name}/NOTICE`,
          `packages/${name}/licenses`,
        ],
      ),
    ],
    name: 'build-loom',
    outDirs: ['packages/loom/dist', 'packages/loom/skills/loom-rust'],
  },
  {
    deps: ['bundle-libraries', 'explain'],
    inputs: [
      'conformance/apps/textstat/package.json',
      'conformance/apps/textstat/tsconfig.json',
      'conformance/apps/textstat/src',
    ],
    name: 'textstat-check',
    outDirs: [],
    sourceMaps: false,
    tsconfig: 'conformance/apps/textstat/tsconfig.json',
  },
  {
    deps: ['bundle-libraries', 'explain', 'doctor'],
    inputs: [
      'conformance/apps/jsonkit/package.json',
      'conformance/apps/jsonkit/tsconfig.json',
      'conformance/apps/jsonkit/src',
    ],
    name: 'jsonkit-check',
    outDirs: [],
    sourceMaps: false,
    tsconfig: 'conformance/apps/jsonkit/tsconfig.json',
  },
];

const conformanceTargets = [
  {
    cwd: 'conformance/apps/textstat',
    deps: ['build-loom', 'core', 'plugins', 'validators', 'explain'],
    inputs: ['conformance/apps/textstat/package.json', 'conformance/apps/textstat/src'],
    name: 'conformance:textstat',
    outDirs: ['conformance/apps/textstat/dist'],
  },
  {
    cwd: 'conformance/apps/jsonkit',
    deps: ['build-loom', 'core', 'plugins', 'validators', 'explain', 'doctor'],
    inputs: ['conformance/apps/jsonkit/package.json', 'conformance/apps/jsonkit/src'],
    name: 'conformance:jsonkit',
    outDirs: ['conformance/apps/jsonkit/dist'],
  },
];

function portable(path) {
  return path.split(sep).join('/');
}

/** Lists all files under a path, optionally skipping nested `dist` and `node_modules` folders. */
function collectFiles(absolutePath, skipOutputs) {
  if (!existsSync(absolutePath)) {
    return [];
  }
  const info = statSync(absolutePath);
  if (info.isFile()) {
    return [absolutePath];
  }
  const found = [];
  const entries = readdirSync(absolutePath, { withFileTypes: true }).toSorted((left, right) =>
    left.name.localeCompare(right.name),
  );
  for (const entry of entries) {
    if (!(skipOutputs && (entry.name === 'dist' || entry.name === 'node_modules'))) {
      const next = join(absolutePath, entry.name);
      if (entry.isDirectory()) {
        found.push(...collectFiles(next, skipOutputs));
      } else if (entry.isFile()) {
        found.push(next);
      }
    }
  }
  return found;
}

/** Computes a content hash across the given workspace-relative input files and directories. */
function hashInputs(relativePaths, extraStrings) {
  const digest = createHash('sha256');
  digest.update(`v${stampVersion}\0ts:${typescript.version}\0`);
  for (const item of extraStrings) {
    digest.update(`${item}\0`);
  }
  for (const rel of relativePaths) {
    const abs = join(root, rel);
    const files = collectFiles(abs, true);
    digest.update(`input:${rel}:${files.length}\0`);
    for (const file of files) {
      digest.update(`${portable(relative(root, file))}\0`);
      digest.update(readFileSync(file));
      digest.update('\0');
    }
  }
  return digest.digest('hex');
}

/** Captures size and mtime metadata for every emitted file so manual edits or deletes invalidate. */
function outputManifest(outDirs) {
  if (outDirs.length === 0) {
    return '';
  }
  const lines = [];
  for (const rel of outDirs) {
    const abs = join(root, rel);
    const files = collectFiles(abs, false);
    if (files.length === 0) {
      return undefined;
    }
    for (const file of files) {
      const info = statSync(file);
      lines.push(`${portable(relative(root, file))}:${info.size}:${Math.trunc(info.mtimeMs)}`);
    }
  }
  return createHash('sha256').update(lines.join('\n')).digest('hex');
}

function loadStamps() {
  if (!existsSync(stampPath)) {
    return {};
  }
  try {
    const parsed = JSON.parse(readFileSync(stampPath, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveStamps(stamps) {
  mkdirSync(dirname(stampPath), { recursive: true });
  writeFileSync(stampPath, `${JSON.stringify(stamps, null, 2)}\n`);
}

function runProcess(command, args, cwd = root) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('error', reject);
    child.on('close', (status, signal) => {
      if (signal) {
        reject(new Error(`${command} ${args.join(' ')} terminated by ${signal}`));
        return;
      }
      if (status !== 0) {
        const output = [stdout, stderr].filter(Boolean).join('');
        reject(new Error(`${command} ${args.join(' ')} failed (${status})\n${output}`));
        return;
      }
      resolve(stdout);
    });
  });
}

function isFresh(stamps, name, inputHash, outDirs, force) {
  if (force) {
    return false;
  }
  const previous = stamps[name];
  if (!previous || previous.inputHash !== inputHash) {
    return false;
  }
  if (outDirs.length === 0) {
    return true;
  }
  const currentOutput = outputManifest(outDirs);
  return currentOutput !== undefined && currentOutput === previous.outputHash;
}

async function cleanOutputs(outDirs) {
  await Promise.all(outDirs.map((rel) => rm(join(root, rel), { force: true, recursive: true })));
}

async function runWorkspaceBuild(force) {
  const stamps = loadStamps();
  const sharedHash = hashInputs(sharedInputs, []);
  const targetHashes = new Map();

  for (const target of workspaceTargets) {
    const depHashes = target.deps.map((dep) => `${dep}:${targetHashes.get(dep)}`);
    targetHashes.set(target.name, hashInputs(target.inputs, [sharedHash, ...depHashes]));
  }

  const rebuiltBundled = [];
  const tasks = new Map();

  const runTarget = async (target) => {
    await Promise.all(target.deps.map((dep) => tasks.get(dep)));
    if (target.bundleGate) {
      if (rebuiltBundled.length === 0) {
        return;
      }
      await runProcess('bun', [
        join(root, 'scripts/bundle-libraries.mjs'),
        ...rebuiltBundled.map((library) => library.bundled),
      ]);
      for (const library of rebuiltBundled) {
        stamps[library.name] = {
          inputHash: targetHashes.get(library.name),
          outputHash: outputManifest(library.outDirs),
        };
      }
      saveStamps(stamps);
      return;
    }

    const inputHash = targetHashes.get(target.name);
    if (isFresh(stamps, target.name, inputHash, target.outDirs, force)) {
      return;
    }

    delete stamps[target.name];
    saveStamps(stamps);
    await cleanOutputs(target.outDirs);

    if (target.command) {
      const [command, args] = target.command;
      await runProcess(command, args, root);
    } else {
      const args = [compiler, '-p', target.tsconfig];
      if (target.sourceMaps) {
        args.push('--sourceMap', '--inlineSources');
      }
      await runProcess(process.execPath, args, root);
    }

    if (target.bundled) {
      rebuiltBundled.push(target);
    } else {
      stamps[target.name] = {
        inputHash,
        outputHash: outputManifest(target.outDirs),
      };
      saveStamps(stamps);
    }
  };

  for (const target of workspaceTargets) {
    tasks.set(target.name, runTarget(target));
  }

  await Promise.all(tasks.values());
}

async function runConformanceBuild(force) {
  const stamps = loadStamps();
  const loomBin = join(root, 'packages/loom/dist/main.js');
  const stale = [];
  const hashes = new Map();

  for (const target of conformanceTargets) {
    const depTokens = target.deps.map((dep) => {
      const stamp = stamps[dep];
      return stamp ? `${dep}:${stamp.inputHash}:${stamp.outputHash}` : `${dep}:missing`;
    });
    const inputHash = hashInputs(target.inputs, [target.name, ...depTokens]);
    hashes.set(target.name, inputHash);
    if (!isFresh(stamps, target.name, inputHash, target.outDirs, force)) {
      stale.push(target);
      delete stamps[target.name];
    }
  }

  if (stale.length === 0) {
    return;
  }

  saveStamps(stamps);
  await Promise.all(
    stale.map(async (target) => {
      await cleanOutputs(target.outDirs);
      const output = await runProcess(
        process.execPath,
        [loomBin, 'build', '--target', 'node'],
        join(root, target.cwd),
      );
      if (output) {
        process.stdout.write(output);
      }
      stamps[target.name] = {
        inputHash: hashes.get(target.name),
        outputHash: outputManifest(target.outDirs),
      };
    }),
  );
  saveStamps(stamps);
}

const args = new Set(process.argv.slice(2));
const force = args.has('--force');
const conformanceOnly = args.has('--conformance');

try {
  await (conformanceOnly ? runConformanceBuild(force) : runWorkspaceBuild(force));
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
}
