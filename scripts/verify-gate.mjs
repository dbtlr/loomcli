#!/usr/bin/env node
/**
 * Cross-worktree verification receipt and heavy-gate runner for Loom CLI.
 *
 * Computes the exact working-tree Git tree SHA (HEAD^{tree} when clean; temporary
 * GIT_INDEX_FILE write-tree when dirty so unstaged and untracked non-ignored files
 * invalidate receipts without touching the worktree's real git index).
 *
 * Receipts live under:
 *   ${LOOM_VERIFY_CACHE_DIR:-${XDG_CACHE_HOME:-$HOME/.cache}/loomcli-verify}/<tree-sha>/<gate>.json
 *
 * Disabled on CI by default unless LOOM_VERIFY_CACHE_DIR is explicitly set.
 * Opt-in build concurrency cap uses scripts/gate-slot.sh when LOOM_BUILD_SLOTS >= 1.
 */
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptPath = fileURLToPath(import.meta.url);
const scriptDir = dirname(scriptPath);
const scriptRepoRoot = resolve(scriptDir, '..');
const gateSlotScript = join(scriptDir, 'gate-slot.sh');

const receiptVersion = 1;
const maxReceiptTrees = 64;
const disabledValues = new Set(['0', 'false', 'no', 'off']);

function isDisabledSetting(value) {
  return value !== undefined && disabledValues.has(value.trim().toLowerCase());
}

function isTruthyFlag(value) {
  if (value === undefined) {
    return false;
  }
  const normalized = value.trim().toLowerCase();
  return normalized !== '' && !disabledValues.has(normalized);
}

function isSlotCapRequested(env = process.env) {
  if (env.LOOM_BUILD_SLOT_HELD) {
    return false;
  }
  const raw = env.LOOM_BUILD_SLOTS?.trim().toLowerCase();
  if (!raw || disabledValues.has(raw)) {
    return false;
  }
  const parsed = Number.parseInt(raw, 10);
  return /^\d+$/u.test(raw) && Number.isInteger(parsed) && parsed >= 1;
}

/** Resolves the verification receipt cache directory, or undefined when disabled. */
export function resolveVerifyCacheDir(env = process.env, options = {}) {
  if (options.noReceipts || isDisabledSetting(env.LOOM_VERIFY_RECEIPTS)) {
    return undefined;
  }
  if (env.LOOM_VERIFY_CACHE_DIR !== undefined) {
    const raw = env.LOOM_VERIFY_CACHE_DIR.trim();
    if (raw === '' || isDisabledSetting(raw)) {
      return undefined;
    }
    return resolve(raw);
  }
  if (isTruthyFlag(env.CI)) {
    return undefined;
  }
  const xdgCache = env.XDG_CACHE_HOME?.trim();
  if (xdgCache) {
    return join(resolve(xdgCache), 'loomcli-verify');
  }
  const home = env.HOME?.trim();
  if (home) {
    return join(resolve(home), '.cache', 'loomcli-verify');
  }
  return undefined;
}

function safeGateFilename(gate) {
  return `${gate.replaceAll(/[^A-Za-z0-9._-]/gu, '-')}.json`;
}

function runGit(args, cwd, env = process.env) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function findGitRoot(startDir) {
  try {
    return runGit(['rev-parse', '--show-toplevel'], startDir).trim();
  } catch {
    return undefined;
  }
}

/**
 * Computes the working tree's canonical Git tree SHA without modifying the worktree index.
 * Returns undefined when git is unavailable or the directory is not a Git repository.
 */
export function computeWorkingTreeSha(startDir = process.cwd()) {
  const repoRoot = findGitRoot(startDir);
  if (!repoRoot) {
    return undefined;
  }
  try {
    const status = runGit(['status', '--porcelain=v1', '--untracked-files=all'], repoRoot);
    let headSha = null;
    try {
      headSha = runGit(['rev-parse', '--verify', 'HEAD'], repoRoot).trim();
    } catch {
      headSha = null;
    }
    if (status === '' && headSha !== null) {
      const treeSha = runGit(['rev-parse', 'HEAD^{tree}'], repoRoot).trim();
      return { dirty: false, headSha, repoRoot, treeSha };
    }
    const tempDir = mkdtempSync(join(tmpdir(), 'loom-verify-tree-'));
    try {
      const tempIndex = join(tempDir, 'index');
      const indexEnv = { ...process.env, GIT_INDEX_FILE: tempIndex };
      if (headSha !== null) {
        runGit(['read-tree', 'HEAD'], repoRoot, indexEnv);
      }
      runGit(['add', '-A'], repoRoot, indexEnv);
      const treeSha = runGit(['write-tree'], repoRoot, indexEnv).trim();
      return { dirty: true, headSha, repoRoot, treeSha };
    } finally {
      rmSync(tempDir, { force: true, recursive: true });
    }
  } catch {
    return undefined;
  }
}

function probeVersion(command, args, options = {}) {
  try {
    return execFileSync(command, args, {
      cwd: options.cwd,
      encoding: 'utf8',
      env: options.env,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return 'missing';
  }
}

function readPackageManager(repoRoot) {
  try {
    const pkg = JSON.parse(readFileSync(join(repoRoot, 'typescript', 'package.json'), 'utf8'));
    if (typeof pkg.packageManager === 'string' && pkg.packageManager !== '') {
      return pkg.packageManager;
    }
  } catch {
    // Fall back to probing pnpm.
  }
  return probeVersion('pnpm', ['--version']);
}

/** Captures the toolchain/runtime fingerprint relevant to a gate. */
export function detectToolchain(gate, repoRoot, env = process.env) {
  const base = {
    arch: process.arch,
    platform: process.platform,
  };
  if (gate.startsWith('ts:')) {
    const bun = probeVersion('bun', ['--version']);
    const pnpm = readPackageManager(repoRoot);
    const tsInfo = {
      ...base,
      bun,
      node: process.version,
      pnpm,
    };
    if (gate === 'ts:verify') {
      tsInfo.testRuntime = 'node';
    } else if (gate === 'ts:verify:bun') {
      tsInfo.testRuntime = 'bun';
    } else if (gate === 'ts:packed') {
      tsInfo.testRuntime = env.LOOM_TEST_RUNTIME?.trim() || 'both';
    }
    return tsInfo;
  }
  if (gate.startsWith('rust:')) {
    const rustDir = existsSync(join(repoRoot, 'rust')) ? join(repoRoot, 'rust') : repoRoot;
    const rustEnv = { ...env };
    delete rustEnv.RUSTUP_TOOLCHAIN;
    const rustInfo = {
      ...base,
      cargo: probeVersion('cargo', ['--version'], { cwd: rustDir, env: rustEnv }),
      rustc: probeVersion('rustc', ['--version'], { cwd: rustDir, env: rustEnv }),
    };
    if (gate === 'rust:clippy' || gate.startsWith('rust:verify')) {
      rustInfo.clippy = probeVersion('cargo', ['clippy', '--version'], {
        cwd: rustDir,
        env: rustEnv,
      });
    }
    return rustInfo;
  }
  return {
    ...base,
    node: process.version,
  };
}

function toolchainMatches(left, right) {
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') {
    return false;
  }
  const leftKeys = Object.keys(left).toSorted();
  const rightKeys = Object.keys(right).toSorted();
  if (leftKeys.length !== rightKeys.length) {
    return false;
  }
  return leftKeys.every((key, index) => key === rightKeys[index] && left[key] === right[key]);
}

function pruneReceiptTrees(cacheDir) {
  try {
    if (!existsSync(cacheDir)) {
      return;
    }
    const entries = readdirSync(cacheDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && /^[0-9a-f]{40}$/u.test(entry.name))
      .map((entry) => {
        const fullPath = join(cacheDir, entry.name);
        try {
          return { mtimeMs: statSync(fullPath).mtimeMs, path: fullPath };
        } catch {
          return undefined;
        }
      })
      .filter((item) => item !== undefined)
      .toSorted((left, right) => right.mtimeMs - left.mtimeMs);
    for (const stale of entries.slice(maxReceiptTrees)) {
      rmSync(stale.path, { force: true, recursive: true });
    }
  } catch {
    // Best-effort pruning.
  }
}

/** Reads a receipt if it exists, matches the tree SHA, and matches the current toolchain. */
export function readValidReceipt(cacheDir, treeSha, gate, toolchain) {
  if (!cacheDir || !treeSha) {
    return undefined;
  }
  const treeDir = join(cacheDir, treeSha);
  const receiptPath = join(treeDir, safeGateFilename(gate));
  if (!existsSync(receiptPath)) {
    return undefined;
  }
  try {
    const parsed = JSON.parse(readFileSync(receiptPath, 'utf8'));
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      parsed.version !== receiptVersion ||
      parsed.status !== 'pass' ||
      parsed.gate !== gate ||
      parsed.treeSha !== treeSha ||
      !toolchainMatches(parsed.toolchain, toolchain)
    ) {
      return undefined;
    }
    try {
      const now = new Date();
      utimesSync(treeDir, now, now);
    } catch {
      // Ignore mtime update failures.
    }
    return parsed;
  } catch {
    return undefined;
  }
}

/** Atomically writes a passing verification receipt. Returns false if unavailable/unwritable. */
export function writeReceipt(cacheDir, receipt) {
  if (!cacheDir || !receipt?.treeSha) {
    return false;
  }
  let tempPath = undefined;
  try {
    const treeDir = join(cacheDir, receipt.treeSha);
    mkdirSync(treeDir, { recursive: true });
    const finalPath = join(treeDir, safeGateFilename(receipt.gate));
    tempPath = join(
      treeDir,
      `.${safeGateFilename(receipt.gate)}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`,
    );
    writeFileSync(tempPath, `${JSON.stringify(receipt, null, 2)}\n`);
    renameSync(tempPath, finalPath);
    tempPath = undefined;
    pruneReceiptTrees(cacheDir);
    return true;
  } catch {
    if (tempPath !== undefined) {
      try {
        rmSync(tempPath, { force: true });
      } catch {
        // Ignore cleanup failure.
      }
    }
    return false;
  }
}

function spawnInherited(command, args, options = {}) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env ?? process.env,
      stdio: 'inherit',
    });
    child.on('error', reject);
    child.on('close', (code, signal) => {
      if (signal) {
        process.stderr.write(`[verify-gate] ${command} terminated by ${signal}\n`);
        resolvePromise(1);
        return;
      }
      resolvePromise(code ?? 1);
    });
  });
}

const builtinGates = new Set(['ts:verify', 'ts:verify:bun', 'ts:conformance', 'ts:packed']);

function resolveBuiltinGateSteps(gate, repoRoot, extraArgs) {
  const tsDir = existsSync(join(repoRoot, 'typescript', 'package.json'))
    ? join(repoRoot, 'typescript')
    : join(scriptRepoRoot, 'typescript');
  const vpBin = join(tsDir, 'node_modules/vite-plus/bin/vp');
  const pnpmCommand = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';

  switch (gate) {
    case 'ts:verify':
      return {
        bypassReceipts: extraArgs.length > 0,
        commandLabel: 'pnpm run check && vp test --run',
        steps: [
          { args: ['run', 'check'], command: pnpmCommand, cwd: tsDir },
          { args: ['exec', 'vp', 'test', '--run', ...extraArgs], command: pnpmCommand, cwd: tsDir },
        ],
      };
    case 'ts:verify:bun':
      return {
        bypassReceipts: extraArgs.length > 0,
        commandLabel:
          'pnpm run check && LOOM_TEST_RUNTIME=bun bun --bun node_modules/vite-plus/bin/vp test --run',
        steps: [
          { args: ['run', 'check'], command: pnpmCommand, cwd: tsDir },
          {
            args: ['--bun', vpBin, 'test', '--run', ...extraArgs],
            command: 'bun',
            cwd: tsDir,
            env: { ...process.env, LOOM_TEST_RUNTIME: 'bun' },
          },
        ],
      };
    case 'ts:conformance':
      return {
        bypassReceipts: extraArgs.length > 0,
        commandLabel: 'pnpm run build && pnpm run build:conformance && node scripts/check-conformance.mjs',
        steps: [
          { args: ['run', 'build'], command: pnpmCommand, cwd: tsDir },
          { args: ['run', 'build:conformance'], command: pnpmCommand, cwd: tsDir },
          {
            args: [join(tsDir, 'scripts/check-conformance.mjs'), ...extraArgs],
            command: process.execPath,
            cwd: tsDir,
          },
        ],
      };
    case 'ts:packed':
      return {
        bypassReceipts: extraArgs.length > 0,
        commandLabel: 'pnpm run build && node packages/core/tests/check-packed.mjs',
        steps: [
          { args: ['run', 'build'], command: pnpmCommand, cwd: tsDir },
          {
            args: [join(tsDir, 'packages/core/tests/check-packed.mjs'), ...extraArgs],
            command: process.execPath,
            cwd: tsDir,
          },
        ],
      };
    default:
      return undefined;
  }
}

function formatDuration(durationMs) {
  if (typeof durationMs !== 'number' || !Number.isFinite(durationMs)) {
    return '?s';
  }
  return `${(durationMs / 1000).toFixed(1)}s`;
}

function printCachedPass(gate, receipt) {
  const shortSha = receipt.treeSha.slice(0, 12);
  const when = receipt.passedAt ?? 'unknown time';
  const duration = formatDuration(receipt.durationMs);
  process.stderr.write(
    `[verify-gate] ${gate}: cached PASS (tree ${shortSha}, passed ${when} in ${duration}; pass --force or LOOM_VERIFY_FORCE=1 to re-run)\n`,
  );
}

async function handleRun(rawArgs) {
  const separatorIndex = rawArgs.indexOf('--');
  const preSeparatorArgs = separatorIndex === -1 ? rawArgs : rawArgs.slice(0, separatorIndex);

  let gate = undefined;
  let force =
    isTruthyFlag(process.env.LOOM_VERIFY_FORCE) &&
    !isDisabledSetting(process.env.LOOM_VERIFY_FORCE);
  let noReceipts = false;
  const passthroughArgs = [];

  for (const arg of preSeparatorArgs) {
    if (arg === '--force') {
      force = true;
    } else if (arg === '--no-receipts') {
      noReceipts = true;
    } else if (gate === undefined && !arg.startsWith('-')) {
      gate = arg;
    } else {
      passthroughArgs.push(arg);
    }
  }

  const isBuiltin = gate !== undefined && builtinGates.has(gate);
  let explicitCommand = [];
  if (separatorIndex !== -1) {
    const postSeparatorArgs = rawArgs.slice(separatorIndex + 1);
    if (isBuiltin) {
      // Built-in gates treat pnpm's `--` as a flag separator, never as a custom command override.
      for (const arg of postSeparatorArgs) {
        if (arg === '--force') {
          force = true;
        } else if (arg === '--no-receipts') {
          noReceipts = true;
        } else {
          passthroughArgs.push(arg);
        }
      }
    } else {
      explicitCommand = postSeparatorArgs;
    }
  }

  if (!gate) {
    process.stderr.write(
      'Usage: scripts/verify-gate.mjs run <gate> [--force] [--no-receipts] [-- <cmd...>]\n',
    );
    return 2;
  }

  const treeInfo = computeWorkingTreeSha(process.cwd());
  const repoRoot = treeInfo?.repoRoot ?? scriptRepoRoot;
  const builtin = isBuiltin ? resolveBuiltinGateSteps(gate, repoRoot, passthroughArgs) : undefined;

  if (explicitCommand.length === 0 && builtin === undefined) {
    process.stderr.write(
      `[verify-gate] unknown built-in gate "${gate}"; pass "-- <command> [args...]" for custom gates\n`,
    );
    return 2;
  }

  const steps =
    builtin?.steps ?? [
      {
        args: [...explicitCommand.slice(1), ...passthroughArgs],
        command: explicitCommand[0],
        cwd: process.cwd(),
      },
    ];
  const commandLabel = builtin?.commandLabel ?? explicitCommand.join(' ');
  const bypassReceipts = Boolean(builtin?.bypassReceipts);

  const cacheDir = bypassReceipts
    ? undefined
    : resolveVerifyCacheDir(process.env, { noReceipts });
  const toolchain =
    cacheDir && treeInfo ? detectToolchain(gate, repoRoot, process.env) : undefined;

  if (cacheDir && treeInfo && toolchain && !force) {
    const cached = readValidReceipt(cacheDir, treeInfo.treeSha, gate, toolchain);
    if (cached) {
      printCachedPass(gate, cached);
      return 0;
    }
  }

  if (isSlotCapRequested(process.env) && existsSync(gateSlotScript)) {
    return spawnInherited('bash', [gateSlotScript, process.execPath, scriptPath, 'run', ...rawArgs], {
      cwd: process.cwd(),
      env: process.env,
    });
  }

  const startedAt = Date.now();
  for (const step of steps) {
    const code = await spawnInherited(step.command, step.args, {
      cwd: step.cwd,
      env: step.env ?? process.env,
    });
    if (code !== 0) {
      return code;
    }
  }
  const durationMs = Date.now() - startedAt;

  if (cacheDir && treeInfo && toolchain) {
    const afterTree = computeWorkingTreeSha(process.cwd());
    if (afterTree && afterTree.treeSha === treeInfo.treeSha) {
      writeReceipt(cacheDir, {
        command: commandLabel,
        dirty: treeInfo.dirty,
        durationMs,
        gate,
        headSha: treeInfo.headSha,
        passedAt: new Date().toISOString(),
        status: 'pass',
        toolchain,
        treeSha: treeInfo.treeSha,
        version: receiptVersion,
      });
    }
  }
  return 0;
}

function handleCheck(rawArgs) {
  let gate = undefined;
  let asJson = false;
  let quiet = false;
  for (const arg of rawArgs) {
    if (arg === '--json') {
      asJson = true;
    } else if (arg === '--quiet' || arg === '-q') {
      quiet = true;
    } else if (gate === undefined && !arg.startsWith('-')) {
      gate = arg;
    }
  }
  if (!gate) {
    process.stderr.write('Usage: scripts/verify-gate.mjs check <gate> [--json] [--quiet]\n');
    return 2;
  }
  const cacheDir = resolveVerifyCacheDir(process.env);
  const treeInfo = computeWorkingTreeSha(process.cwd());
  if (!cacheDir || !treeInfo) {
    return 1;
  }
  const toolchain = detectToolchain(gate, treeInfo.repoRoot, process.env);
  const receipt = readValidReceipt(cacheDir, treeInfo.treeSha, gate, toolchain);
  if (!receipt) {
    return 1;
  }
  if (!quiet) {
    if (asJson) {
      process.stdout.write(`${JSON.stringify(receipt, null, 2)}\n`);
    } else {
      printCachedPass(gate, receipt);
    }
  }
  return 0;
}

function handleRecord(rawArgs) {
  let gate = undefined;
  let durationMs = 0;
  let command = '';
  let expectedTreeSha = undefined;
  for (let index = 0; index < rawArgs.length; index += 1) {
    const arg = rawArgs[index];
    if (arg === '--duration-ms' && index + 1 < rawArgs.length) {
      durationMs = Number.parseInt(rawArgs[index + 1], 10) || 0;
      index += 1;
    } else if (arg === '--command' && index + 1 < rawArgs.length) {
      command = rawArgs[index + 1];
      index += 1;
    } else if (arg === '--expected-tree-sha') {
      expectedTreeSha = rawArgs[index + 1] ?? '';
      index += 1;
    } else if (gate === undefined && !arg.startsWith('-')) {
      gate = arg;
    }
  }
  if (!gate || expectedTreeSha === '') {
    process.stderr.write(
      'Usage: scripts/verify-gate.mjs record <gate> [--expected-tree-sha <sha>] [--duration-ms <ms>] [--command <cmd>]\n',
    );
    return 2;
  }
  const cacheDir = resolveVerifyCacheDir(process.env);
  const treeInfo = computeWorkingTreeSha(process.cwd());
  if (!cacheDir || !treeInfo) {
    return 0;
  }
  // The receipt is written under this same snapshot, so an edit saved during the gate gets no pass.
  if (expectedTreeSha !== undefined && treeInfo.treeSha !== expectedTreeSha) {
    return 0;
  }
  const toolchain = detectToolchain(gate, treeInfo.repoRoot, process.env);
  writeReceipt(cacheDir, {
    command,
    dirty: treeInfo.dirty,
    durationMs,
    gate,
    headSha: treeInfo.headSha,
    passedAt: new Date().toISOString(),
    status: 'pass',
    toolchain,
    treeSha: treeInfo.treeSha,
    version: receiptVersion,
  });
  return 0;
}

function handleStatus(rawArgs) {
  const asJson = rawArgs.includes('--json');
  const cacheDir = resolveVerifyCacheDir(process.env);
  const treeInfo = computeWorkingTreeSha(process.cwd());
  const receipts = [];

  if (cacheDir && treeInfo) {
    const treeDir = join(cacheDir, treeInfo.treeSha);
    if (existsSync(treeDir)) {
      const files = readdirSync(treeDir)
        .filter((name) => name.endsWith('.json') && !name.startsWith('.'))
        .toSorted();
      for (const file of files) {
        try {
          const parsed = JSON.parse(readFileSync(join(treeDir, file), 'utf8'));
          if (parsed && typeof parsed === 'object' && typeof parsed.gate === 'string') {
            const currentToolchain = detectToolchain(parsed.gate, treeInfo.repoRoot, process.env);
            const matches =
              parsed.version === receiptVersion &&
              parsed.status === 'pass' &&
              parsed.treeSha === treeInfo.treeSha &&
              toolchainMatches(parsed.toolchain, currentToolchain);
            receipts.push({
              command: parsed.command ?? '',
              durationMs: parsed.durationMs ?? 0,
              gate: parsed.gate,
              matchesToolchain: matches,
              passedAt: parsed.passedAt ?? null,
              status: parsed.status ?? 'unknown',
            });
          }
        } catch {
          // Ignore corrupt receipt files.
        }
      }
    }
  }

  const payload = {
    cacheDir: cacheDir ?? null,
    dirty: treeInfo?.dirty ?? null,
    headSha: treeInfo?.headSha ?? null,
    receipts,
    treeSha: treeInfo?.treeSha ?? null,
  };
  if (asJson) {
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    return 0;
  }
  if (!treeInfo) {
    process.stdout.write('verify-gate: not inside a git repository\n');
    return 0;
  }
  process.stdout.write(
    `tree ${treeInfo.treeSha.slice(0, 12)} (${treeInfo.dirty ? 'dirty' : 'clean'}) · cache ${cacheDir ?? 'disabled'}\n`,
  );
  if (receipts.length === 0) {
    process.stdout.write('  no verification receipts for this tree\n');
    return 0;
  }
  for (const item of receipts) {
    const badge = item.matchesToolchain ? 'PASS' : 'STALE-TOOLCHAIN';
    process.stdout.write(
      `  ${item.gate.padEnd(24)} ${badge.padEnd(16)} ${formatDuration(item.durationMs).padStart(7)}  ${item.passedAt ?? ''}\n`,
    );
  }
  return 0;
}

function handleTreeSha(rawArgs) {
  const asJson = rawArgs.includes('--json');
  const treeInfo = computeWorkingTreeSha(process.cwd());
  if (!treeInfo) {
    process.stderr.write('[verify-gate] failed to compute git tree SHA\n');
    return 1;
  }
  if (asJson) {
    process.stdout.write(
      `${JSON.stringify({ dirty: treeInfo.dirty, headSha: treeInfo.headSha, treeSha: treeInfo.treeSha })}\n`,
    );
  } else {
    process.stdout.write(`${treeInfo.treeSha}\n`);
  }
  return 0;
}

async function handleSlot(rawArgs) {
  const cmdArgs = rawArgs[0] === '--' ? rawArgs.slice(1) : rawArgs;
  if (cmdArgs.length === 0) {
    process.stderr.write('Usage: scripts/verify-gate.mjs slot -- <command> [args...]\n');
    return 2;
  }
  if (isSlotCapRequested(process.env) && existsSync(gateSlotScript)) {
    return spawnInherited('bash', [gateSlotScript, '--', ...cmdArgs], {
      cwd: process.cwd(),
      env: process.env,
    });
  }
  return spawnInherited(cmdArgs[0], cmdArgs.slice(1), {
    cwd: process.cwd(),
    env: process.env,
  });
}

function printHelp() {
  process.stdout.write(
    [
      'Usage: scripts/verify-gate.mjs <subcommand> [options]',
      '',
      'Subcommands:',
      '  run <gate> [--force] [--no-receipts] [-- <cmd...>]   Run gate with receipt + slot support',
      '  check <gate> [--json] [--quiet]                      Exit 0 if a valid receipt exists',
      '  record <gate> [--expected-tree-sha <sha>]            Record a passing receipt, only for that tree when given',
      '         [--duration-ms <n>] [--command <str>]',
      '  status [--json]                                      List receipts for the current tree',
      '  tree-sha [--json]                                    Print the working-tree git tree SHA',
      '  slot -- <cmd...>                                     Run command inside LOOM_BUILD_SLOTS cap',
      '',
      'Environment variables:',
      '  LOOM_VERIFY_CACHE_DIR   Receipt cache directory (default: ${XDG_CACHE_HOME:-$HOME/.cache}/loomcli-verify)',
      '  LOOM_VERIFY_RECEIPTS    Set 0/false/off to disable receipts',
      '  LOOM_VERIFY_FORCE       Set 1/true to bypass cached receipts',
      '  LOOM_BUILD_SLOTS        Opt-in concurrent heavy-gate cap (e.g. 2)',
      '  LOOM_BUILD_SLOT_DIR     Lock directory (default: ${XDG_RUNTIME_DIR:-${XDG_CACHE_HOME:-$HOME/.cache}}/loomcli-slots)',
      '',
    ].join('\n'),
  );
}

function isExecutedDirectly() {
  if (process.argv[1] === undefined) {
    return false;
  }
  try {
    return realpathSync(resolve(process.argv[1])) === realpathSync(scriptPath);
  } catch {
    return false;
  }
}

if (isExecutedDirectly()) {
  const [subcommand, ...rest] = process.argv.slice(2);
  let exitCode = 0;
  try {
    switch (subcommand) {
      case 'run':
        exitCode = await handleRun(rest);
        break;
      case 'check':
        exitCode = handleCheck(rest);
        break;
      case 'record':
        exitCode = handleRecord(rest);
        break;
      case 'status':
        exitCode = handleStatus(rest);
        break;
      case 'tree-sha':
        exitCode = handleTreeSha(rest);
        break;
      case 'slot':
        exitCode = await handleSlot(rest);
        break;
      case '-h':
      case '--help':
      case undefined:
        printHelp();
        exitCode = subcommand === undefined ? 2 : 0;
        break;
      default:
        process.stderr.write(`[verify-gate] unknown subcommand "${subcommand}"\n`);
        printHelp();
        exitCode = 2;
        break;
    }
  } catch (error) {
    process.stderr.write(
      `[verify-gate] ${error instanceof Error ? error.message : String(error)}\n`,
    );
    exitCode = 1;
  }
  process.exit(exitCode);
}
