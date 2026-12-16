import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vite-plus/test';

import {
  hashOutputsContent,
  resolveBuildCacheDir,
  restoreTargetFromCache,
  storeTargetInCache,
} from './build.mjs';

const temporaryRoots: string[] = [];

function createTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  temporaryRoots.push(dir);
  return dir;
}

afterEach(() => {
  while (temporaryRoots.length > 0) {
    const dir = temporaryRoots.pop();
    if (dir !== undefined) {
      rmSync(dir, { force: true, recursive: true });
    }
  }
});

describe('shared TS build cache', () => {
  it('resolves cache directory from env vars, disables on CI by default, and honors opt-outs', () => {
    expect(resolveBuildCacheDir({ LOOM_BUILD_CACHE_DIR: '/custom/cache' }, new Set())).toBe(
      '/custom/cache',
    );
    expect(resolveBuildCacheDir({ CI: 'true', LOOM_BUILD_CACHE_DIR: '/explicit' }, new Set())).toBe(
      '/explicit',
    );
    expect(resolveBuildCacheDir({ CI: 'true', HOME: '/home/dev' }, new Set())).toBeUndefined();
    expect(resolveBuildCacheDir({ XDG_CACHE_HOME: '/xdg/cache' }, new Set())).toBe(
      '/xdg/cache/loomcli/ts-build',
    );
    expect(resolveBuildCacheDir({ HOME: '/home/dev' }, new Set())).toBe(
      '/home/dev/.cache/loomcli/ts-build',
    );
    expect(resolveBuildCacheDir({}, new Set())).toBeUndefined();
    expect(
      resolveBuildCacheDir({ HOME: '/home/dev', LOOM_BUILD_CACHE: '0' }, new Set()),
    ).toBeUndefined();
    expect(
      resolveBuildCacheDir({ HOME: '/home/dev', LOOM_BUILD_CACHE_DIR: 'off' }, new Set()),
    ).toBeUndefined();
    expect(resolveBuildCacheDir({ HOME: '/home/dev' }, new Set(['--no-cache']))).toBeUndefined();
  });

  it('stores and restores multi-directory outputs across worktrees with identical content hashes', () => {
    const cacheDir = createTempDir('loom-build-cache-');
    const worktreeA = createTempDir('loom-wt-a-');
    const worktreeB = createTempDir('loom-wt-b-');

    mkdirSync(join(worktreeA, 'packages/loom/dist/chunks'), { recursive: true });
    mkdirSync(join(worktreeA, 'packages/loom/skills/loom-rust'), { recursive: true });
    writeFileSync(
      join(worktreeA, 'packages/loom/dist/main.js'),
      '#!/usr/bin/env node\nconsole.log(1);\n',
    );
    chmodSync(join(worktreeA, 'packages/loom/dist/main.js'), 0o755);
    writeFileSync(join(worktreeA, 'packages/loom/dist/chunks/a.js'), 'export const a = 1;\n');
    writeFileSync(join(worktreeA, 'packages/loom/skills/loom-rust/SKILL.md'), '# Skill\n');

    const outDirs = ['packages/loom/dist', 'packages/loom/skills/loom-rust'];
    const originalHash = hashOutputsContent(worktreeA, outDirs);
    expect(originalHash).toBeDefined();

    const stored = storeTargetInCache(
      cacheDir,
      worktreeA,
      'build-loom',
      'key-1',
      outDirs,
      originalHash,
    );
    expect(stored).toBe(true);

    const restoredHash = restoreTargetFromCache(
      cacheDir,
      worktreeB,
      'build-loom',
      'key-1',
      outDirs,
    );
    expect(restoredHash).toBe(originalHash);
    expect(readFileSync(join(worktreeB, 'packages/loom/dist/main.js'), 'utf8')).toBe(
      '#!/usr/bin/env node\nconsole.log(1);\n',
    );
    expect(statSync(join(worktreeB, 'packages/loom/dist/main.js')).mode & 0o111).not.toBe(0);
    expect(readFileSync(join(worktreeB, 'packages/loom/skills/loom-rust/SKILL.md'), 'utf8')).toBe(
      '# Skill\n',
    );
    expect(hashOutputsContent(worktreeB, outDirs)).toBe(originalHash);
  });

  it('stores and restores check-only targets with no output directories', () => {
    const cacheDir = createTempDir('loom-build-cache-empty-');
    const worktreeA = createTempDir('loom-wt-a-');
    const worktreeB = createTempDir('loom-wt-b-');

    const hash = hashOutputsContent(worktreeA, []);
    expect(hash).toBe('empty');
    expect(storeTargetInCache(cacheDir, worktreeA, 'loom-check', 'key-check', [], hash)).toBe(true);
    expect(restoreTargetFromCache(cacheDir, worktreeB, 'loom-check', 'key-check', [])).toBe(
      'empty',
    );
  });

  it('falls back cleanly on corrupt cache entries and cleans partial output directories', () => {
    const cacheDir = createTempDir('loom-build-cache-corrupt-');
    const worktreeA = createTempDir('loom-wt-a-');
    const worktreeB = createTempDir('loom-wt-b-');

    mkdirSync(join(worktreeA, 'packages/core/dist'), { recursive: true });
    writeFileSync(join(worktreeA, 'packages/core/dist/index.js'), 'export const x = 1;\n');
    const outDirs = ['packages/core/dist'];
    const originalHash = hashOutputsContent(worktreeA, outDirs)!;
    storeTargetInCache(cacheDir, worktreeA, 'core', 'key-corrupt', outDirs, originalHash);

    // Tamper with cached file contents so contentHash no longer matches.
    writeFileSync(
      join(cacheDir, 'core', 'key-corrupt', 'files', 'packages/core/dist/index.js'),
      'export const x = 999;\n',
    );

    const restored = restoreTargetFromCache(cacheDir, worktreeB, 'core', 'key-corrupt', outDirs);
    expect(restored).toBeUndefined();
    expect(existsSync(join(worktreeB, 'packages/core/dist'))).toBe(false);
  });

  it('degrades gracefully when the cache path is unwritable (file instead of directory)', () => {
    const parent = createTempDir('loom-build-cache-unwritable-');
    const blockerFile = join(parent, 'not-a-dir');
    writeFileSync(blockerFile, 'block');
    const worktree = createTempDir('loom-wt-');
    mkdirSync(join(worktree, 'packages/json/dist'), { recursive: true });
    writeFileSync(join(worktree, 'packages/json/dist/index.js'), 'export {};\n');

    const outDirs = ['packages/json/dist'];
    const hash = hashOutputsContent(worktree, outDirs)!;
    expect(storeTargetInCache(blockerFile, worktree, 'json', 'key-1', outDirs, hash)).toBe(false);
    expect(restoreTargetFromCache(blockerFile, worktree, 'json', 'key-1', outDirs)).toBeUndefined();
  });
});
