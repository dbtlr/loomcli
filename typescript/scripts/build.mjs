#!/usr/bin/env node
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import {
  dirname,
  isAbsolute,
  join,
  normalize,
  relative,
  resolve as resolvePath,
  sep,
} from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('../', import.meta.url));
const typescript = require('typescript/package.json');
const compiler = join(dirname(require.resolve('typescript/package.json')), typescript.bin.tsc);
const stampPath = join(root, 'node_modules/.cache/loom-build/stamps.json');
const stampVersion = 2;
const defaultMaxCacheEntriesPerTarget = 16;
const staleTmpAgeMs = 60 * 60 * 1000;
const disabledValues = new Set(['0', 'false', 'no', 'off']);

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
          `packages/${name}/package.json`,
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
    deps: ['bundle-libraries'],
    inputs: [
      'conformance/apps/agents/package.json',
      'conformance/apps/agents/tsconfig.json',
      'conformance/apps/agents/src',
    ],
    name: 'agents-check',
    outDirs: [],
    sourceMaps: false,
    tsconfig: 'conformance/apps/agents/tsconfig.json',
  },
  {
    deps: ['bundle-libraries'],
    inputs: [
      'conformance/apps/interrupted/package.json',
      'conformance/apps/interrupted/tsconfig.json',
      'conformance/apps/interrupted/src',
    ],
    name: 'interrupted-check',
    outDirs: [],
    sourceMaps: false,
    tsconfig: 'conformance/apps/interrupted/tsconfig.json',
  },
  {
    deps: ['bundle-libraries'],
    inputs: [
      'conformance/apps/sources/package.json',
      'conformance/apps/sources/tsconfig.json',
      'conformance/apps/sources/src',
    ],
    name: 'sources-check',
    outDirs: [],
    sourceMaps: false,
    tsconfig: 'conformance/apps/sources/tsconfig.json',
  },
  {
    deps: ['bundle-libraries'],
    inputs: [
      'conformance/apps/projections/package.json',
      'conformance/apps/projections/tsconfig.json',
      'conformance/apps/projections/src',
    ],
    name: 'projections-check',
    outDirs: [],
    sourceMaps: false,
    tsconfig: 'conformance/apps/projections/tsconfig.json',
  },
  {
    deps: ['bundle-libraries'],
    inputs: [
      'conformance/apps/projections-flat/package.json',
      'conformance/apps/projections-flat/tsconfig.json',
      'conformance/apps/projections-flat/src',
    ],
    name: 'projections-flat-check',
    outDirs: [],
    sourceMaps: false,
    tsconfig: 'conformance/apps/projections-flat/tsconfig.json',
  },
  {
    deps: ['bundle-libraries'],
    inputs: [
      'conformance/apps/outcomes/package.json',
      'conformance/apps/outcomes/tsconfig.json',
      'conformance/apps/outcomes/src',
    ],
    name: 'outcomes-check',
    outDirs: [],
    sourceMaps: false,
    tsconfig: 'conformance/apps/outcomes/tsconfig.json',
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

const workspaceTargetsByName = new Map(workspaceTargets.map((target) => [target.name, target]));

const conformanceTargets = [
  {
    cwd: 'conformance/apps/agents',
    deps: ['build-loom', 'core', 'plugins', 'validators'],
    inputs: ['conformance/apps/agents/package.json', 'conformance/apps/agents/src'],
    name: 'conformance:agents',
    outDirs: ['conformance/apps/agents/dist'],
  },
  {
    cwd: 'conformance/apps/interrupted',
    deps: ['build-loom', 'core', 'plugins'],
    inputs: ['conformance/apps/interrupted/package.json', 'conformance/apps/interrupted/src'],
    name: 'conformance:interrupted',
    outDirs: ['conformance/apps/interrupted/dist'],
  },
  {
    cwd: 'conformance/apps/sources',
    deps: ['build-loom', 'core', 'plugins', 'validators'],
    inputs: ['conformance/apps/sources/package.json', 'conformance/apps/sources/src'],
    name: 'conformance:sources',
    outDirs: ['conformance/apps/sources/dist'],
  },
  {
    cwd: 'conformance/apps/projections',
    deps: ['build-loom', 'core', 'plugins', 'validators'],
    inputs: ['conformance/apps/projections/package.json', 'conformance/apps/projections/src'],
    name: 'conformance:projections',
    outDirs: ['conformance/apps/projections/dist'],
  },
  {
    cwd: 'conformance/apps/projections-flat',
    deps: ['build-loom', 'core', 'plugins', 'validators'],
    inputs: [
      'conformance/apps/projections-flat/package.json',
      'conformance/apps/projections-flat/src',
    ],
    name: 'conformance:projections-flat',
    outDirs: ['conformance/apps/projections-flat/dist'],
  },
  {
    cwd: 'conformance/apps/outcomes',
    deps: ['build-loom', 'core', 'plugins', 'validators'],
    inputs: ['conformance/apps/outcomes/package.json', 'conformance/apps/outcomes/src'],
    name: 'conformance:outcomes',
    outDirs: ['conformance/apps/outcomes/dist'],
  },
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

function compareCodeUnits(left, right) {
  if (left < right) {
    return -1;
  }
  return left > right ? 1 : 0;
}

function isDisabledSetting(value) {
  return value !== undefined && disabledValues.has(value.trim().toLowerCase());
}

function isTruthyCi(env) {
  const value = env.CI?.trim().toLowerCase();
  return value !== undefined && value !== '' && !disabledValues.has(value);
}

/**
 * Resolves the optional shared local cache directory for TS build outputs.
 * Disabled on CI by default unless `LOOM_BUILD_CACHE_DIR` is explicitly set.
 */
function resolveBuildCacheDir(env = process.env, cliArgs = new Set()) {
  if (cliArgs.has('--no-cache') || isDisabledSetting(env.LOOM_BUILD_CACHE)) {
    return undefined;
  }
  if (env.LOOM_BUILD_CACHE_DIR !== undefined) {
    const raw = env.LOOM_BUILD_CACHE_DIR.trim();
    if (raw === '' || isDisabledSetting(raw)) {
      return undefined;
    }
    return resolvePath(raw);
  }
  if (isTruthyCi(env)) {
    return undefined;
  }
  const xdgCache = env.XDG_CACHE_HOME?.trim();
  if (xdgCache) {
    return join(resolvePath(xdgCache), 'loomcli', 'ts-build');
  }
  const home = env.HOME?.trim();
  if (home) {
    return join(resolvePath(home), '.cache', 'loomcli', 'ts-build');
  }
  return undefined;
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
    compareCodeUnits(left.name, right.name),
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
function outputManifest(outDirs, baseDir = root) {
  if (outDirs.length === 0) {
    return '';
  }
  const lines = [];
  for (const rel of outDirs) {
    const abs = join(baseDir, rel);
    const files = collectFiles(abs, false);
    if (files.length === 0) {
      return undefined;
    }
    for (const file of files) {
      const info = statSync(file);
      lines.push(`${portable(relative(baseDir, file))}:${info.size}:${Math.trunc(info.mtimeMs)}`);
    }
  }
  return createHash('sha256').update(lines.join('\n')).digest('hex');
}

/**
 * Computes a deterministic content hash across emitted output directories, independent of mtime
 * and checkout location, so cache keys match across worktrees.
 */
function hashOutputsContent(baseDir, outDirs) {
  if (outDirs.length === 0) {
    return 'empty';
  }
  const digest = createHash('sha256');
  digest.update(`content-v${stampVersion}\0`);
  for (const rel of outDirs) {
    const abs = join(baseDir, rel);
    const files = collectFiles(abs, false);
    if (files.length === 0) {
      return undefined;
    }
    digest.update(`dir:${rel}:${files.length}\0`);
    for (const file of files) {
      const info = statSync(file);
      const data = readFileSync(file);
      const modeTag = (info.mode & 0o111) === 0 ? 'f' : 'x';
      digest.update(`${portable(relative(baseDir, file))}:${modeTag}:${data.length}\0`);
      digest.update(data);
      digest.update('\0');
    }
  }
  return digest.digest('hex');
}

/**
 * Computes a deterministic hash of a bundled library's declaration outputs (`.d.ts`/`.d.ts.map`)
 * and `package.json`, which stay unchanged across `bundle-libraries.mjs`.
 */
function hashDtsAndManifest(baseDir, outDirs, manifestRelPath) {
  const digest = createHash('sha256');
  digest.update(`dts-v${stampVersion}\0`);
  if (manifestRelPath) {
    const manifestAbs = join(baseDir, manifestRelPath);
    if (existsSync(manifestAbs)) {
      digest.update(`manifest:${manifestRelPath}\0`);
      digest.update(readFileSync(manifestAbs));
      digest.update('\0');
    }
  }
  for (const rel of outDirs) {
    const files = collectFiles(join(baseDir, rel), false).filter(
      (file) => file.endsWith('.d.ts') || file.endsWith('.d.ts.map'),
    );
    digest.update(`dts-dir:${rel}:${files.length}\0`);
    for (const file of files) {
      digest.update(`${portable(relative(baseDir, file))}\0`);
      digest.update(readFileSync(file));
      digest.update('\0');
    }
  }
  return digest.digest('hex');
}

function safeCacheSegment(name) {
  return name.replaceAll(/[^A-Za-z0-9._-]/gu, '-');
}

function isWithinOutDirs(relPath, outDirs) {
  if (typeof relPath !== 'string' || relPath === '' || isAbsolute(relPath)) {
    return false;
  }
  const normalized = portable(normalize(relPath));
  if (normalized.startsWith('../') || normalized === '..') {
    return false;
  }
  return outDirs.some((dir) => {
    const prefix = portable(normalize(dir)).replace(/\/+$/u, '');
    return normalized === prefix || normalized.startsWith(`${prefix}/`);
  });
}

function cleanOutputsSync(baseDir, outDirs) {
  for (const rel of outDirs) {
    rmSync(join(baseDir, rel), { force: true, recursive: true });
  }
}

function pruneTargetCache(cacheDir, targetName, maxEntries = defaultMaxCacheEntriesPerTarget) {
  try {
    const targetDir = join(cacheDir, safeCacheSegment(targetName));
    if (!existsSync(targetDir)) {
      return;
    }
    const entries = readdirSync(targetDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => {
        const entryPath = join(targetDir, entry.name);
        try {
          return { mtimeMs: statSync(entryPath).mtimeMs, path: entryPath };
        } catch {
          return undefined;
        }
      })
      .filter((item) => item !== undefined)
      .toSorted((left, right) => right.mtimeMs - left.mtimeMs);
    for (const stale of entries.slice(maxEntries)) {
      rmSync(stale.path, { force: true, recursive: true });
    }
  } catch {
    // Best-effort pruning; ignore concurrent deletion races.
  }
}

function pruneStaleTempEntries(cacheDir) {
  try {
    const tmpRoot = join(cacheDir, '.tmp');
    if (!existsSync(tmpRoot)) {
      return;
    }
    const cutoff = Date.now() - staleTmpAgeMs;
    for (const entry of readdirSync(tmpRoot, { withFileTypes: true })) {
      const fullPath = join(tmpRoot, entry.name);
      try {
        if (statSync(fullPath).mtimeMs < cutoff) {
          rmSync(fullPath, { force: true, recursive: true });
        }
      } catch {
        // Ignore concurrent cleanup.
      }
    }
  } catch {
    // Best-effort cleanup.
  }
}

/**
 * Atomically stores a target's emitted output directories in the shared cache.
 * Returns true if the cache entry is present after storing, false on I/O failure.
 */
function storeTargetInCache(
  cacheDir,
  baseDir,
  targetName,
  key,
  outDirs,
  contentHash,
  options = {},
) {
  if (!cacheDir || !contentHash) {
    return false;
  }
  const segment = safeCacheSegment(targetName);
  const targetDir = join(cacheDir, segment);
  const entryDir = join(targetDir, key);
  const manifestPath = join(entryDir, 'manifest.json');
  if (existsSync(manifestPath)) {
    try {
      const now = new Date();
      utimesSync(entryDir, now, now);
    } catch {
      // Ignore mtime update failures.
    }
    return true;
  }

  let stagingDir = undefined;
  try {
    const tmpRoot = join(cacheDir, '.tmp');
    mkdirSync(tmpRoot, { recursive: true });
    stagingDir = join(
      tmpRoot,
      `${segment}-${key.slice(0, 12)}-${process.pid}-${randomBytes(6).toString('hex')}`,
    );
    mkdirSync(stagingDir, { recursive: true });

    const files = [];
    for (const rel of outDirs) {
      const collected = collectFiles(join(baseDir, rel), false);
      if (collected.length === 0) {
        rmSync(stagingDir, { force: true, recursive: true });
        return false;
      }
      for (const file of collected) {
        const relFile = portable(relative(baseDir, file));
        const info = statSync(file);
        const executable = (info.mode & 0o111) !== 0;
        const dest = join(stagingDir, 'files', relFile);
        mkdirSync(dirname(dest), { recursive: true });
        copyFileSync(file, dest);
        if (executable) {
          chmodSync(dest, 0o755);
        }
        files.push({ executable, path: relFile });
      }
    }

    writeFileSync(
      join(stagingDir, 'manifest.json'),
      `${JSON.stringify({ contentHash, files, key, target: targetName, version: stampVersion })}\n`,
    );

    mkdirSync(targetDir, { recursive: true });
    try {
      renameSync(stagingDir, entryDir);
    } catch {
      rmSync(stagingDir, { force: true, recursive: true });
      return existsSync(manifestPath);
    }
    stagingDir = undefined;
    pruneTargetCache(cacheDir, targetName, options.maxEntries ?? defaultMaxCacheEntriesPerTarget);
    pruneStaleTempEntries(cacheDir);
    return true;
  } catch {
    if (stagingDir !== undefined) {
      try {
        rmSync(stagingDir, { force: true, recursive: true });
      } catch {
        // Ignore cleanup failure.
      }
    }
    return false;
  }
}

/**
 * Restores a target's output directories from the shared cache and verifies their content hash.
 * Returns the verified content hash on hit, or `undefined` on miss or integrity failure.
 */
function restoreTargetFromCache(cacheDir, baseDir, targetName, key, outDirs) {
  if (!cacheDir) {
    return undefined;
  }
  const entryDir = join(cacheDir, safeCacheSegment(targetName), key);
  const manifestPath = join(entryDir, 'manifest.json');
  if (!existsSync(manifestPath)) {
    return undefined;
  }

  let wroteOutputs = false;
  try {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    if (
      !manifest ||
      typeof manifest !== 'object' ||
      manifest.version !== stampVersion ||
      manifest.target !== targetName ||
      manifest.key !== key ||
      typeof manifest.contentHash !== 'string' ||
      !Array.isArray(manifest.files)
    ) {
      return undefined;
    }

    if (outDirs.length === 0) {
      if (manifest.files.length !== 0 || manifest.contentHash !== 'empty') {
        return undefined;
      }
      try {
        const now = new Date();
        utimesSync(entryDir, now, now);
      } catch {
        // Ignore mtime update failures.
      }
      return 'empty';
    }

    if (manifest.files.length === 0) {
      return undefined;
    }
    for (const file of manifest.files) {
      if (
        !file ||
        typeof file !== 'object' ||
        !isWithinOutDirs(file.path, outDirs) ||
        !existsSync(join(entryDir, 'files', file.path))
      ) {
        return undefined;
      }
    }

    cleanOutputsSync(baseDir, outDirs);
    wroteOutputs = true;
    for (const file of manifest.files) {
      const source = join(entryDir, 'files', file.path);
      const destination = join(baseDir, file.path);
      mkdirSync(dirname(destination), { recursive: true });
      copyFileSync(source, destination);
      if (file.executable) {
        chmodSync(destination, 0o755);
      }
    }

    const actualHash = hashOutputsContent(baseDir, outDirs);
    if (actualHash !== manifest.contentHash) {
      cleanOutputsSync(baseDir, outDirs);
      return undefined;
    }
    try {
      const now = new Date();
      utimesSync(entryDir, now, now);
    } catch {
      // Ignore mtime update failures.
    }
    return actualHash;
  } catch {
    if (wroteOutputs) {
      try {
        cleanOutputsSync(baseDir, outDirs);
      } catch {
        // Ignore cleanup failure.
      }
    }
    return undefined;
  }
}

function detectBunVersion() {
  try {
    return execFileSync('bun', ['--version'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return 'missing';
  }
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
  if (!previous || previous.inputHash !== inputHash || typeof previous.contentHash !== 'string') {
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

function buildSharedHash() {
  const bunVersion = detectBunVersion();
  const platformArch = `${process.platform}-${process.arch}`;
  return hashInputs(sharedInputs, [`bun:${bunVersion}`, `platform:${platformArch}`]);
}

async function runWorkspaceBuild(force, cacheDir) {
  const stamps = loadStamps();
  const sharedHash = buildSharedHash();
  const rebuiltBundled = [];
  const tasks = new Map();
  const resolvedResults = new Map();

  const runTarget = async (target) => {
    const depResults = await Promise.all(target.deps.map((dep) => tasks.get(dep)));

    if (target.bundleGate) {
      if (rebuiltBundled.length > 0) {
        await runProcess('bun', [
          join(root, 'scripts/bundle-libraries.mjs'),
          ...rebuiltBundled.map((library) => library.bundled),
        ]);
        for (const library of rebuiltBundled) {
          const contentHash = hashOutputsContent(root, library.outDirs);
          const outputHash = outputManifest(library.outDirs);
          const result = resolvedResults.get(library.name);
          result.contentHash = contentHash;
          const postInputHash = hashInputs(library.inputs, [
            buildSharedHash(),
            library.name,
            ...result.depTokens,
          ]);
          if (postInputHash === result.inputHash) {
            stamps[library.name] = {
              contentHash,
              inputHash: result.inputHash,
              outputHash,
            };
            if (cacheDir) {
              storeTargetInCache(
                cacheDir,
                root,
                library.name,
                result.inputHash,
                library.outDirs,
                contentHash,
              );
            }
          }
        }
        saveStamps(stamps);
      }

      const gateDigest = createHash('sha256');
      gateDigest.update(`bundle-gate-v${stampVersion}\0`);
      for (const dep of target.deps) {
        const depState = resolvedResults.get(dep);
        gateDigest.update(`${dep}:${depState.contentHash}:${depState.dtsHash}\0`);
      }
      const gateHash = gateDigest.digest('hex');
      const gateResult = {
        contentHash: gateHash,
        depTokens: [],
        dtsHash: gateHash,
        inputHash: gateHash,
      };
      resolvedResults.set(target.name, gateResult);
      return gateResult;
    }

    const depTokens = target.deps.map((dep, index) => {
      const depTarget = workspaceTargetsByName.get(dep);
      const depResult = depResults[index];
      if (depTarget?.bundled) {
        return `${dep}:dts:${depResult.dtsHash}`;
      }
      return `${dep}:${depResult.contentHash}:${depResult.inputHash}`;
    });
    const inputHash = hashInputs(target.inputs, [sharedHash, target.name, ...depTokens]);

    if (isFresh(stamps, target.name, inputHash, target.outDirs, force)) {
      const contentHash = stamps[target.name].contentHash;
      const dtsHash = target.bundled
        ? hashDtsAndManifest(root, target.outDirs, target.inputs[0])
        : contentHash;
      const result = { contentHash, depTokens, dtsHash, inputHash };
      resolvedResults.set(target.name, result);
      return result;
    }

    if (!force && cacheDir) {
      const restoredHash = restoreTargetFromCache(
        cacheDir,
        root,
        target.name,
        inputHash,
        target.outDirs,
      );
      if (restoredHash !== undefined) {
        stamps[target.name] = {
          contentHash: restoredHash,
          inputHash,
          outputHash: outputManifest(target.outDirs),
        };
        saveStamps(stamps);
        const dtsHash = target.bundled
          ? hashDtsAndManifest(root, target.outDirs, target.inputs[0])
          : restoredHash;
        const result = { contentHash: restoredHash, depTokens, dtsHash, inputHash };
        resolvedResults.set(target.name, result);
        return result;
      }
    }

    delete stamps[target.name];
    saveStamps(stamps);
    await cleanOutputs(target.outDirs);

    if (target.command) {
      const [command, commandArgs] = target.command;
      await runProcess(command, commandArgs, root);
    } else {
      const tscArgs = [compiler, '-p', target.tsconfig];
      if (target.sourceMaps) {
        tscArgs.push('--sourceMap', '--inlineSources');
      }
      await runProcess(process.execPath, tscArgs, root);
    }

    if (target.bundled) {
      rebuiltBundled.push(target);
      const dtsHash = hashDtsAndManifest(root, target.outDirs, target.inputs[0]);
      const result = { contentHash: '', depTokens, dtsHash, inputHash };
      resolvedResults.set(target.name, result);
      return result;
    }

    const contentHash = hashOutputsContent(root, target.outDirs);
    const postInputHash = hashInputs(target.inputs, [buildSharedHash(), target.name, ...depTokens]);
    if (postInputHash === inputHash) {
      stamps[target.name] = {
        contentHash,
        inputHash,
        outputHash: outputManifest(target.outDirs),
      };
      saveStamps(stamps);
      if (cacheDir) {
        storeTargetInCache(cacheDir, root, target.name, inputHash, target.outDirs, contentHash);
      }
    }
    const result = { contentHash, depTokens, dtsHash: contentHash, inputHash };
    resolvedResults.set(target.name, result);
    return result;
  };

  for (const target of workspaceTargets) {
    tasks.set(target.name, runTarget(target));
  }

  await Promise.all(tasks.values());
}

async function runConformanceBuild(force, cacheDir) {
  const stamps = loadStamps();
  const sharedHash = buildSharedHash();
  const loomBin = join(root, 'packages/loom/dist/main.js');
  const stale = [];
  const hashes = new Map();
  const depTokensByTarget = new Map();
  let restoredAny = false;

  for (const target of conformanceTargets) {
    const depTokens = target.deps.map((dep) => {
      const depTarget = workspaceTargetsByName.get(dep);
      const stamp = stamps[dep];
      const contentHash =
        stamp?.contentHash ?? (depTarget ? hashOutputsContent(root, depTarget.outDirs) : undefined);
      const manifestHash = depTarget?.inputs[0] ? hashInputs([depTarget.inputs[0]], []) : 'none';
      return `${dep}:${contentHash ?? 'missing'}:${manifestHash}`;
    });
    depTokensByTarget.set(target.name, depTokens);
    const inputHash = hashInputs(target.inputs, [sharedHash, target.name, ...depTokens]);
    hashes.set(target.name, inputHash);
    if (!isFresh(stamps, target.name, inputHash, target.outDirs, force)) {
      const restoredHash =
        !force && cacheDir
          ? restoreTargetFromCache(cacheDir, root, target.name, inputHash, target.outDirs)
          : undefined;
      if (restoredHash === undefined) {
        stale.push(target);
        delete stamps[target.name];
      } else {
        stamps[target.name] = {
          contentHash: restoredHash,
          inputHash,
          outputHash: outputManifest(target.outDirs),
        };
        restoredAny = true;
      }
    }
  }

  if (restoredAny && stale.length === 0) {
    saveStamps(stamps);
    return;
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
      const inputHash = hashes.get(target.name);
      const postInputHash = hashInputs(target.inputs, [
        buildSharedHash(),
        target.name,
        ...depTokensByTarget.get(target.name),
      ]);
      if (postInputHash === inputHash) {
        const contentHash = hashOutputsContent(root, target.outDirs);
        stamps[target.name] = {
          contentHash,
          inputHash,
          outputHash: outputManifest(target.outDirs),
        };
        if (cacheDir) {
          storeTargetInCache(cacheDir, root, target.name, inputHash, target.outDirs, contentHash);
        }
      }
    }),
  );
  saveStamps(stamps);
}

function isExecutedDirectly() {
  if (process.argv[1] === undefined) {
    return false;
  }
  try {
    return (
      realpathSync(resolvePath(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))
    );
  } catch {
    return false;
  }
}

if (isExecutedDirectly()) {
  const args = new Set(process.argv.slice(2));
  const force = args.has('--force');
  const conformanceOnly = args.has('--conformance');
  const cacheDir = resolveBuildCacheDir(process.env, args);

  try {
    await (conformanceOnly
      ? runConformanceBuild(force, cacheDir)
      : runWorkspaceBuild(force, cacheDir));
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  }
}

export { hashOutputsContent, resolveBuildCacheDir, restoreTargetFromCache, storeTargetInCache };
