import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, expect, test } from 'vite-plus/test';

import { commit, migration, put, removeRoots, repository as fixtureRepository } from './fixture.js';
import { releaseCheck, repository, skillFile } from './pr-helpers.js';
import { run } from './run.js';

afterEach(() => {
  removeRoots();
});

test('a compiler-written release passes and unrelated code cannot enter the release cut', async () => {
  const { root } = repository();
  put(root, '.changes/fix.md', '- Fix output.\n');
  const base = commit(root);
  const runResult = await run(['release', 'cut', '--date', '2026-09-07'], { cwd: root });
  expect(runResult.status).toBe(0);
  commit(root);
  await expect(releaseCheck(root, base, '0.4.8')).resolves.toEqual({
    status: 0,
    stderr: '',
    stdout: 'PR checks passed.\n',
  });
  put(root, 'packages/core/index.js', 'export const value = 2;\n');
  commit(root);
  await expect(releaseCheck(root, base, '0.4.8')).resolves.toMatchObject({
    status: 1,
    stderr: expect.stringContaining('outside the release cut'),
  });
});

// The lockfile check copies every tracked file at the base, and a reference document can pass 1 MiB.
test('a release cut can read a large reference file but cannot change it', async () => {
  const { root } = repository();
  put(root, 'docs/reference.md', 'A line of reference prose.\n'.repeat(80_000));
  put(root, '.changes/fix.md', '- Fix output.\n');
  const base = commit(root);
  const runResult = await run(['release', 'cut', '--date', '2026-09-07'], { cwd: root });
  expect(runResult.status).toBe(0);
  commit(root);
  await expect(releaseCheck(root, base, '0.4.8')).resolves.toEqual({
    status: 0,
    stderr: '',
    stdout: 'PR checks passed.\n',
  });
  put(root, 'docs/reference.md', 'Revised reference.\n');
  commit(root);
  await expect(releaseCheck(root, base, '0.4.8')).resolves.toMatchObject({
    status: 1,
    stderr: expect.stringContaining('docs/reference.md: outside the release cut'),
  });
});

test('a feature-only explicit target passes admission with synchronized manifests and lockfile', async () => {
  const { root } = repository('0.12.0', { skill: '0.13.0' });
  put(root, '.changes/feature.input.md', '- Add typed input.\n');
  put(
    root,
    'packages/adapter/package.json',
    JSON.stringify({
      dependencies: { '@sample/core': 'workspace:*' },
      name: '@sample/adapter',
      version: '0.12.0',
    }),
  );
  const base = commit(root);
  await expect(
    run(['release', 'cut', '--target', '0.13.0', '--date', '2026-10-15'], { cwd: root }),
  ).resolves.toMatchObject({ status: 0, stderr: '' });
  commit(root);
  await expect(releaseCheck(root, base, '0.13.0')).resolves.toEqual({
    status: 0,
    stderr: '',
    stdout: 'PR checks passed.\n',
  });
  expect(readFileSync(join(root, 'packages/adapter/package.json'), 'utf8')).toContain(
    '"version":"0.13.0"',
  );
  expect(readFileSync(join(root, 'pnpm-lock.yaml'), 'utf8')).toContain('specifier: workspace:*');
  await expect(releaseCheck(root, base, '0.14.0')).resolves.toMatchObject({
    status: 1,
    stderr: expect.stringContaining(
      'Every package of the libraries unit must carry title version 0.14.0.',
    ),
  });
});

test('release admission rejects a target below the breaking-fragment minimum', async () => {
  const { root } = repository('0.12.0');
  put(root, '.changes/breaking.input.md', migration);
  const base = commit(root);
  const runResult = await run(['release', 'cut', '--target', '0.13.0'], { cwd: root });
  expect(runResult.status).toBe(0);
  put(
    root,
    'packages/core/package.json',
    JSON.stringify({ name: '@sample/core', version: '0.12.1' }),
  );
  put(
    root,
    'CHANGELOG.md',
    readFileSync(join(root, 'CHANGELOG.md'), 'utf8').replace('v0.13.0', 'v0.12.1'),
  );
  commit(root);
  await expect(releaseCheck(root, base, '0.12.1')).resolves.toMatchObject({
    status: 1,
    stderr: expect.stringContaining('at least 0.13.0'),
  });
});

test('a release check derives the material baseline at the base without a tag', async () => {
  const { root } = repository('0.4.7', { skill: '0.5.1', tag: false });
  put(
    root,
    'packages/core/package.json',
    JSON.stringify({ name: '@sample/core', version: '0.5.0' }),
  );
  put(root, 'packages/other/package.json', JSON.stringify({ name: 'other', version: '0.5.0' }));
  commit(root);
  put(root, 'packages/core/index.js', 'export const value = 2;\n');
  put(root, '.changes/fix.md', '- Fix output.\n');
  const base = commit(root);
  const written = await run(['release', 'cut', '--date', '2026-09-07'], { cwd: root });
  expect(written.status).toBe(0);
  expect(written.stdout).toContain('No material changes: other.\n');
  commit(root);
  await expect(releaseCheck(root, base, '0.5.1')).resolves.toEqual({
    status: 0,
    stderr: '',
    stdout: 'PR checks passed.\n',
  });
});

/** A path in the workspace of a layered repository, from the top of its work tree. */
const inside = (path: string) => `typescript/${path}`;

/**
 * A repository that holds its workspace in `typescript/` below the top, as this one does, beside a
 * Rust root with its authoring skill and another file. Its authoring skill is at the next patch.
 */
function layeredRepository() {
  return fixtureRepository({
    files: {
      [inside('.changes/README.md')]: '# Guide\n',
      [inside('CHANGELOG.md')]: '# Changelog\n\n',
      [inside('package.json')]: '{"name":"fixture","private":true}',
      [inside('packages/core/index.js')]: 'export const value = 1;\n',
      [inside('packages/core/package.json')]: JSON.stringify({
        name: '@sample/core',
        version: '0.4.7',
      }),
      [inside('packages/loom/.changes/README.md')]: '# Guide\n',
      [inside('packages/loom/package.json')]: JSON.stringify({
        name: '@sample/loom',
        version: '0.23.0',
      }),
      [inside('packages/loom/skills/loom-typescript/SKILL.md')]: skillFile("'0.4.8'"),
      [inside('pnpm-workspace.yaml')]: 'packages:\n  - packages/*\n',
      'rust/skills/loom-rust/SKILL.md': skillFile("'0.21.0'"),
      'rust/skills/loom-rust/references/shipping.md': '# Shipping\n',
      'rust/src/lib.rs': '// A library.\n',
    },
    prefix: 'loom-pr-layered-',
    tag: 'typescript/v0.4.7',
  });
}

/** The check, run from the workspace below the top of a layered repository. */
async function checkLayered(root: string, base: string, ...args: string[]) {
  return await run(['pr', 'check', '--base', base, '--title', 'Fix output', ...args], {
    cwd: join(root, 'typescript'),
  });
}

test('a PR that changes a file under rust/skills/ requires a tool fragment or skip-changelog', async () => {
  const { base, root } = layeredRepository();
  put(root, 'rust/skills/loom-rust/references/shipping.md', '# Shipping, revised\n');
  commit(root);
  await expect(checkLayered(root, base)).resolves.toMatchObject({
    status: 1,
    stderr: expect.stringContaining('fragment or skip-changelog'),
  });
  await expect(checkLayered(root, base, '--label', 'skip-changelog')).resolves.toEqual({
    status: 0,
    stderr: '',
    stdout: 'PR checks passed.\n',
  });
  put(root, 'typescript/packages/loom/.changes/skill.md', '- Revise the Rust authoring skill.\n');
  commit(root);
  await expect(checkLayered(root, base)).resolves.toEqual({
    status: 0,
    stderr: '',
    stdout: 'PR checks passed.\n',
  });
});

test('a PR that changes only another path under rust/ needs no fragment', async () => {
  const { base, root } = layeredRepository();
  put(root, 'rust/src/lib.rs', '// A changed library.\n');
  commit(root);
  await expect(checkLayered(root, base)).resolves.toEqual({
    status: 0,
    stderr: '',
    stdout: 'PR checks passed.\n',
  });
});

test('a TypeScript release PR passes whatever version rust/skills/loom-rust/SKILL.md holds', async () => {
  const { root } = layeredRepository();
  put(root, 'typescript/.changes/fix.md', '- Fix output.\n');
  const base = commit(root);
  const cut = await run(['release', 'cut', '--date', '2026-09-07'], {
    cwd: join(root, 'typescript'),
  });
  expect(cut.status).toBe(0);
  commit(root);
  await expect(
    run(
      [
        'pr',
        'check',
        '--base',
        base,
        '--title',
        'chore(release): Release typescript/v0.4.8 - Improve output',
      ],
      { cwd: join(root, 'typescript') },
    ),
  ).resolves.toEqual({ status: 0, stderr: '', stdout: 'PR checks passed.\n' });
});
