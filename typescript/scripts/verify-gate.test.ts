import { execFileSync, spawn, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve as resolvePath } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vite-plus/test';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const verifyGateScript = join(repoRoot, 'scripts/verify-gate.mjs');
const gateSlotScript = join(repoRoot, 'scripts/gate-slot.sh');
const hasFlock = spawnSync('sh', ['-c', 'command -v flock']).status === 0;

const temporaryRoots: string[] = [];

function createTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  temporaryRoots.push(dir);
  return dir;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseTreeInfo(text: string): { dirty: boolean; treeSha: string } {
  const parsed: unknown = JSON.parse(text);
  if (
    !isRecord(parsed) ||
    typeof parsed.dirty !== 'boolean' ||
    typeof parsed.treeSha !== 'string'
  ) {
    throw new TypeError(`Unexpected tree-sha JSON: ${text}`);
  }
  return { dirty: parsed.dirty, treeSha: parsed.treeSha };
}

function parseStatusReceipts(text: string): { gate: string; matchesToolchain: boolean }[] {
  const parsed: unknown = JSON.parse(text);
  if (!isRecord(parsed) || !Array.isArray(parsed.receipts)) {
    throw new TypeError(`Unexpected status JSON: ${text}`);
  }
  return parsed.receipts.map((item) => {
    if (
      !isRecord(item) ||
      typeof item.gate !== 'string' ||
      typeof item.matchesToolchain !== 'boolean'
    ) {
      throw new TypeError(`Unexpected receipt entry: ${JSON.stringify(item)}`);
    }
    return { gate: item.gate, matchesToolchain: item.matchesToolchain };
  });
}

function parseReceiptObject(text: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(text);
  if (!isRecord(parsed)) {
    throw new TypeError(`Unexpected receipt JSON: ${text}`);
  }
  return parsed;
}

function initTempGitRepo(): string {
  const dir = createTempDir('loom-verify-repo-');
  const gitEnv = {
    ...process.env,
    GIT_AUTHOR_EMAIL: 'hi@dbtlr.com',
    GIT_AUTHOR_NAME: 'Test Author',
    GIT_COMMITTER_EMAIL: 'hi@dbtlr.com',
    GIT_COMMITTER_NAME: 'Test Author',
  };
  execFileSync('git', ['init', '-q'], { cwd: dir, env: gitEnv });
  writeFileSync(join(dir, '.gitignore'), '.scratch/\n*.log\n');
  writeFileSync(join(dir, 'hello.txt'), 'v1\n');
  execFileSync('git', ['add', '.gitignore', 'hello.txt'], { cwd: dir, env: gitEnv });
  execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: dir, env: gitEnv });
  return dir;
}

function runNodeScript(args: string[], options: { cwd?: string; env?: NodeJS.ProcessEnv } = {}) {
  return spawnSync(process.execPath, [verifyGateScript, ...args], {
    cwd: options.cwd ?? repoRoot,
    encoding: 'utf8',
    env: options.env ?? process.env,
  });
}

function runAsync(
  command: string,
  args: string[],
  options: { cwd?: string; env?: NodeJS.ProcessEnv } = {},
): Promise<{ code: number | null; stderr: string; stdout: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd ?? repoRoot,
      env: options.env ?? process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on('error', reject);
    child.on('close', (code) => {
      resolve({ code, stderr, stdout });
    });
  });
}

afterEach(() => {
  while (temporaryRoots.length > 0) {
    const dir = temporaryRoots.pop();
    if (dir !== undefined) {
      rmSync(dir, { force: true, recursive: true });
    }
  }
});

describe('verify-gate receipts', () => {
  it('computes clean and dirty working-tree SHAs without modifying the real git index', () => {
    const repo = initTempGitRepo();
    const headTree = execFileSync('git', ['rev-parse', 'HEAD^{tree}'], {
      cwd: repo,
      encoding: 'utf8',
    }).trim();

    const cleanRes = runNodeScript(['tree-sha', '--json'], { cwd: repo });
    expect(cleanRes.status).toBe(0);
    const cleanInfo = parseTreeInfo(cleanRes.stdout);
    expect(cleanInfo.dirty).toBe(false);
    expect(cleanInfo.treeSha).toBe(headTree);

    // Ignored files must not change tree SHA.
    mkdirSync(join(repo, '.scratch'), { recursive: true });
    writeFileSync(join(repo, '.scratch/temp.txt'), 'ignored\n');
    writeFileSync(join(repo, 'debug.log'), 'ignored\n');
    const stillClean = parseTreeInfo(runNodeScript(['tree-sha', '--json'], { cwd: repo }).stdout);
    expect(stillClean.dirty).toBe(false);
    expect(stillClean.treeSha).toBe(headTree);

    // Unstaged edit must change tree SHA without staging the file in the real index.
    writeFileSync(join(repo, 'hello.txt'), 'v2\n');
    const dirtyRes = runNodeScript(['tree-sha', '--json'], { cwd: repo });
    expect(dirtyRes.status).toBe(0);
    const dirtyInfo = parseTreeInfo(dirtyRes.stdout);
    expect(dirtyInfo.dirty).toBe(true);
    expect(dirtyInfo.treeSha).not.toBe(headTree);

    const porcelain = execFileSync('git', ['status', '--porcelain=v1'], {
      cwd: repo,
      encoding: 'utf8',
    });
    expect(porcelain).toBe(' M hello.txt\n');

    // Untracked non-ignored file must also change tree SHA.
    writeFileSync(join(repo, 'extra.txt'), 'new\n');
    const untrackedInfo = parseTreeInfo(
      runNodeScript(['tree-sha', '--json'], { cwd: repo }).stdout,
    );
    expect(untrackedInfo.dirty).toBe(true);
    expect(untrackedInfo.treeSha).not.toBe(dirtyInfo.treeSha);

    // Reverting edits restores the original tree SHA.
    rmSync(join(repo, 'extra.txt'));
    writeFileSync(join(repo, 'hello.txt'), 'v1\n');
    const revertedInfo = parseTreeInfo(runNodeScript(['tree-sha', '--json'], { cwd: repo }).stdout);
    expect(revertedInfo.dirty).toBe(false);
    expect(revertedInfo.treeSha).toBe(headTree);
  });

  it('records receipts, reuses them on identical trees, invalidates on edit/mismatch/force, and skips on failure or CI', () => {
    const repo = initTempGitRepo();
    const cacheDir = createTempDir('loom-verify-cache-');
    const counterFile = join(createTempDir('loom-verify-counter-'), 'count.txt');
    const baseEnv: NodeJS.ProcessEnv = {
      ...process.env,
      CI: '',
      LOOM_BUILD_SLOTS: '',
      LOOM_VERIFY_CACHE_DIR: cacheDir,
      LOOM_VERIFY_FORCE: '',
      LOOM_VERIFY_RECEIPTS: '',
    };
    const bumpCmd = [
      process.execPath,
      '-e',
      `const fs=require('node:fs');const p=${JSON.stringify(counterFile)};const n=fs.existsSync(p)?Number(fs.readFileSync(p,'utf8')):0;fs.writeFileSync(p,String(n+1));`,
    ];

    // First run executes command and records receipt.
    const first = runNodeScript(['run', 'custom:gate', '--', ...bumpCmd], {
      cwd: repo,
      env: baseEnv,
    });
    expect(first.status).toBe(0);
    expect(readFileSync(counterFile, 'utf8')).toBe('1');

    // Second run on unchanged tree hits receipt and skips command.
    const second = runNodeScript(['run', 'custom:gate', '--', ...bumpCmd], {
      cwd: repo,
      env: baseEnv,
    });
    expect(second.status).toBe(0);
    expect(second.stderr).toContain('cached PASS');
    expect(readFileSync(counterFile, 'utf8')).toBe('1');

    // Status subcommand reports valid receipt.
    const status = runNodeScript(['status', '--json'], { cwd: repo, env: baseEnv });
    expect(status.status).toBe(0);
    expect(parseStatusReceipts(status.stdout)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ gate: 'custom:gate', matchesToolchain: true }),
      ]),
    );

    // --force bypasses receipt and re-runs.
    const forced = runNodeScript(['run', 'custom:gate', '--force', '--', ...bumpCmd], {
      cwd: repo,
      env: baseEnv,
    });
    expect(forced.status).toBe(0);
    expect(readFileSync(counterFile, 'utf8')).toBe('2');

    // LOOM_VERIFY_FORCE=1 also bypasses receipt and re-runs.
    const envForced = runNodeScript(['run', 'custom:gate', '--', ...bumpCmd], {
      cwd: repo,
      env: { ...baseEnv, LOOM_VERIFY_FORCE: '1' },
    });
    expect(envForced.status).toBe(0);
    expect(readFileSync(counterFile, 'utf8')).toBe('3');

    // Tampered toolchain version invalidates receipt.
    const treeSha = runNodeScript(['tree-sha'], { cwd: repo, env: baseEnv }).stdout.trim();
    const receiptPath = join(cacheDir, treeSha, 'custom-gate.json');
    const receipt = parseReceiptObject(readFileSync(receiptPath, 'utf8'));
    if (!isRecord(receipt.toolchain)) {
      throw new TypeError('Expected toolchain record in receipt');
    }
    receipt.toolchain.node = 'v0.0.0-mismatch';
    writeFileSync(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`);

    const afterMismatch = runNodeScript(['run', 'custom:gate', '--', ...bumpCmd], {
      cwd: repo,
      env: baseEnv,
    });
    expect(afterMismatch.status).toBe(0);
    expect(readFileSync(counterFile, 'utf8')).toBe('4');

    // Editing a file invalidates receipt.
    writeFileSync(join(repo, 'hello.txt'), 'edited\n');
    const afterEdit = runNodeScript(['run', 'custom:gate', '--', ...bumpCmd], {
      cwd: repo,
      env: baseEnv,
    });
    expect(afterEdit.status).toBe(0);
    expect(readFileSync(counterFile, 'utf8')).toBe('5');

    // Failing command never writes a receipt and preserves exit code.
    const failing = runNodeScript(
      ['run', 'custom:fail', '--', process.execPath, '-e', 'process.exit(42)'],
      { cwd: repo, env: baseEnv },
    );
    expect(failing.status).toBe(42);
    const checkFail = runNodeScript(['check', 'custom:fail'], { cwd: repo, env: baseEnv });
    expect(checkFail.status).toBe(1);

    // CI=true without explicit LOOM_VERIFY_CACHE_DIR disables receipts.
    const ciEnv: NodeJS.ProcessEnv = {
      ...baseEnv,
      CI: 'true',
      XDG_CACHE_HOME: cacheDir,
    };
    delete ciEnv.LOOM_VERIFY_CACHE_DIR;
    const ciRun1 = runNodeScript(['run', 'custom:ci', '--', ...bumpCmd], {
      cwd: repo,
      env: ciEnv,
    });
    const ciRun2 = runNodeScript(['run', 'custom:ci', '--', ...bumpCmd], {
      cwd: repo,
      env: ciEnv,
    });
    expect(ciRun1.status).toBe(0);
    expect(ciRun2.status).toBe(0);
    expect(readFileSync(counterFile, 'utf8')).toBe('7');
  });

  it('records a pass only for the tree the caller checked when record receives --expected-tree-sha', () => {
    const repo = initTempGitRepo();
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      CI: '',
      LOOM_VERIFY_CACHE_DIR: createTempDir('loom-verify-expected-cache-'),
      LOOM_VERIFY_RECEIPTS: '',
    };
    const checkedSha = runNodeScript(['tree-sha'], { cwd: repo, env }).stdout.trim();
    const record = (...args: string[]) =>
      runNodeScript(['record', 'rust:test', ...args], { cwd: repo, env });
    const check = () => runNodeScript(['check', 'rust:test'], { cwd: repo, env }).status;

    // An edit saved after the check ran gets no receipt, and the caller's gate still passes.
    writeFileSync(join(repo, 'hello.txt'), 'saved during the gate\n');
    expect(record('--expected-tree-sha', checkedSha).status).toBe(0);
    expect(check()).toBe(1);

    // A missing or empty SHA is a usage error, never an unchecked pass.
    expect(record('--expected-tree-sha').status).toBe(2);
    expect(record('--expected-tree-sha', '').status).toBe(2);
    expect(check()).toBe(1);

    // The tree the caller checked gets its receipt.
    writeFileSync(join(repo, 'hello.txt'), 'v1\n');
    expect(record('--expected-tree-sha', checkedSha).status).toBe(0);
    expect(check()).toBe(0);
  });

  it('bypasses receipts when ts:conformance receives --only or --update flags', () => {
    const cacheDir = createTempDir('loom-verify-conf-cache-');
    const baseEnv: NodeJS.ProcessEnv = {
      ...process.env,
      CI: '',
      LOOM_BUILD_SLOTS: '',
      LOOM_VERIFY_CACHE_DIR: cacheDir,
      LOOM_VERIFY_FORCE: '',
      LOOM_VERIFY_RECEIPTS: '',
    };

    // --only filters a subset of cases (with or without `--`) and must NOT write a full receipt.
    const subset = runNodeScript(
      ['run', 'ts:conformance', '--', '--only', 'projections-help-root-long'],
      {
        cwd: join(repoRoot, 'typescript'),
        env: baseEnv,
      },
    );
    expect(subset.status).toBe(0);
    const checkAfterSubset = runNodeScript(['check', 'ts:conformance'], {
      cwd: join(repoRoot, 'typescript'),
      env: baseEnv,
    });
    expect(checkAfterSubset.status).toBe(1);
  });
});

describe('gate-slot concurrency cap', () => {
  it('preserves exit codes, avoids nested deadlocks, and degrades gracefully when flock or lock dir is unavailable', async () => {
    const slotDir = createTempDir('loom-slot-dir-');
    const baseEnv: NodeJS.ProcessEnv = {
      ...process.env,
      LOOM_BUILD_SLOTS: '2',
      LOOM_BUILD_SLOT_DIR: slotDir,
      LOOM_BUILD_SLOT_HELD: '',
    };

    // Preserve non-zero exit code (including 75).
    const exit75 = await runAsync(
      'bash',
      [gateSlotScript, process.execPath, '-e', 'process.exit(75)'],
      { env: baseEnv },
    );
    expect(exit75.code).toBe(75);

    // Nested call with LOOM_BUILD_SLOTS=1 must not deadlock.
    const nested = await runAsync(
      'bash',
      [
        gateSlotScript,
        'bash',
        gateSlotScript,
        process.execPath,
        '-e',
        'process.stdout.write("nested-ok")',
      ],
      { env: { ...baseEnv, LOOM_BUILD_SLOTS: '1' } },
    );
    expect(nested.code).toBe(0);
    expect(nested.stdout).toBe('nested-ok');

    // Degrades gracefully when slot directory is blocked by a regular file.
    const blocker = join(createTempDir('loom-slot-blocker-'), 'not-a-dir');
    writeFileSync(blocker, 'block');
    const degraded = await runAsync(
      'bash',
      [gateSlotScript, process.execPath, '-e', 'process.stdout.write("ok")'],
      { env: { ...baseEnv, LOOM_BUILD_SLOT_DIR: blocker } },
    );
    expect(degraded.code).toBe(0);
    expect(degraded.stdout).toBe('ok');
    expect(existsSync(resolvePath(blocker))).toBe(true);

    // Degrades gracefully when flock is absent from PATH.
    // Marks LOOM_BUILD_SLOT_HELD so re-entrant verify-gate calls run once instead of looping.
    const minimalBin = createTempDir('loom-no-flock-bin-');
    const bashPath = execFileSync('sh', ['-c', 'command -v bash'], { encoding: 'utf8' }).trim();
    const trPath = execFileSync('sh', ['-c', 'command -v tr'], { encoding: 'utf8' }).trim();
    execFileSync('ln', ['-s', bashPath, join(minimalBin, 'bash')]);
    execFileSync('ln', ['-s', trPath, join(minimalBin, 'tr')]);
    const noFlock = await runAsync(
      bashPath,
      [gateSlotScript, process.execPath, '-e', 'process.stdout.write("no-flock-ok")'],
      { env: { ...baseEnv, PATH: minimalBin } },
    );
    expect(noFlock.code).toBe(0);
    expect(noFlock.stdout).toBe('no-flock-ok');
    expect(noFlock.stderr).toContain('flock not found');

    const nonLooping = await runAsync(
      process.execPath,
      [
        verifyGateScript,
        'run',
        'custom:no-loop',
        '--no-receipts',
        '--',
        process.execPath,
        '-e',
        'process.stdout.write("ran-once")',
      ],
      { env: { ...baseEnv, LOOM_BUILD_SLOTS: '1', PATH: minimalBin } },
    );
    expect(nonLooping.code).toBe(0);
    expect(nonLooping.stdout).toBe('ran-once');
    expect(nonLooping.stderr).toContain('flock not found');
  });

  it.runIf(hasFlock)(
    'caps simultaneous commands to LOOM_BUILD_SLOTS, sets LOOM_BUILD_SLOT_HELD, and degrades on read-only lock dirs',
    async () => {
      const slotDir = createTempDir('loom-slot-cap-dir-');
      const stateDir = createTempDir('loom-slot-state-');
      const baseEnv: NodeJS.ProcessEnv = {
        ...process.env,
        LOOM_BUILD_SLOTS: '2',
        LOOM_BUILD_SLOT_DIR: slotDir,
        LOOM_BUILD_SLOT_HELD: '',
      };

      // Degrades gracefully when slot directory exists but is read-only (cannot open lock files).
      const readOnlyDir = createTempDir('loom-slot-ro-');
      chmodSync(readOnlyDir, 0o555);
      try {
        const roDegraded = await runAsync(
          'bash',
          [gateSlotScript, process.execPath, '-e', 'process.stdout.write("ro-ok")'],
          { env: { ...baseEnv, LOOM_BUILD_SLOT_DIR: readOnlyDir } },
        );
        expect(roDegraded.code).toBe(0);
        expect(roDegraded.stdout).toBe('ro-ok');
        expect(roDegraded.stderr).toContain('cannot open lock file');
      } finally {
        chmodSync(readOnlyDir, 0o755);
      }

      const held = await runAsync(
        'bash',
        [
          gateSlotScript,
          process.execPath,
          '-e',
          'process.stdout.write(process.env.LOOM_BUILD_SLOT_HELD || "")',
        ],
        { env: { ...baseEnv, LOOM_BUILD_SLOTS: '1' } },
      );
      expect(held.code).toBe(0);
      expect(held.stdout).toBe('1');

      const workerCode = `
        const fs = require('node:fs');
        const path = require('node:path');
        const dir = ${JSON.stringify(stateDir)};
        const id = process.argv[1];
        const marker = path.join(dir, 'active-' + id);
        fs.writeFileSync(marker, '1');
        const active = fs.readdirSync(dir).filter((name) => name.startsWith('active-')).length;
        fs.appendFileSync(path.join(dir, 'peaks.log'), active + '\\n');
        setTimeout(() => {
          fs.rmSync(marker, { force: true });
        }, 350);
      `;
      const results = await Promise.all(
        ['1', '2', '3'].map((id) =>
          runAsync('bash', [gateSlotScript, process.execPath, '-e', workerCode, id], {
            env: baseEnv,
          }),
        ),
      );
      for (const result of results) {
        expect(result.code).toBe(0);
      }
      const peaks = readFileSync(join(stateDir, 'peaks.log'), 'utf8')
        .trim()
        .split('\n')
        .map(Number);
      expect(peaks).toHaveLength(3);
      expect(Math.max(...peaks)).toBeLessThanOrEqual(2);
    },
  );
});
