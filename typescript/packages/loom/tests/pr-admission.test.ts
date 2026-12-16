// Acceptance plan: see packages/loom/tests/pr.test.ts.
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, expect, test } from 'vite-plus/test';

import { commit, git, put, removeRoots } from './fixture.js';
import {
  acceptedFirst,
  acceptedFirstIndex,
  check,
  decisionCut,
  decisionIndex,
  narrativeProse,
  proposedRecord,
  releaseCheck,
  repository,
  writeInitialRelease,
} from './pr-helpers.js';
import { run } from './run.js';

afterEach(() => {
  removeRoots();
});

test('a release cut replaces the whole Status section, subsections included', async () => {
  const evidence = '\n### Evidence\n\nThe acceptance run.\n';
  const { base, root } = await decisionCut(
    proposedRecord('0001').replace('ships it.\n', `ships it.\n${evidence}`),
  );
  put(
    root,
    'docs/decisions/0001-first.md',
    acceptedFirst.replace('Accepted in 0.4.8.\n', `Accepted in 0.4.8.\n${evidence}`),
  );
  put(root, 'docs/decisions/README.md', acceptedFirstIndex);
  commit(root);
  const runResult = await releaseCheck(root, base, '0.4.8');
  expect(runResult.stderr).toContain(
    'docs/decisions/0001-first.md: a release cut changes a decision record only',
  );
  put(root, 'docs/decisions/0001-first.md', acceptedFirst);
  commit(root);
  const runResult2 = await releaseCheck(root, base, '0.4.8');
  expect(runResult2.status).toBe(0);
});

test('a record with two Status sections cannot be accepted', async () => {
  const { base, root } = await decisionCut(
    proposedRecord('0001').replace('## Changelog', '## Status\n\nAgain.\n\n## Changelog'),
  );
  put(
    root,
    'docs/decisions/0001-first.md',
    acceptedFirst.replace('## Changelog', '## Status\n\nAgain.\n\n## Changelog'),
  );
  put(root, 'docs/decisions/README.md', acceptedFirstIndex);
  commit(root);
  const runResult = await releaseCheck(root, base, '0.4.8');
  expect(runResult.stderr).toContain(
    'docs/decisions/0001-first.md: a release cut changes a decision record only',
  );
});

test.each([
  {
    index: decisionIndex.replace(
      '| [ADR-0002]',
      '| [ADR-0001](0001-first.md)    | The first one. | proposed |\n| [ADR-0002]',
    ),
    shape: 'two rows',
  },
  { index: acceptedFirstIndex, shape: 'a row that already reads accepted' },
])('a record whose index has $shape cannot be accepted', async ({ index }) => {
  const { base, root } = await decisionCut(proposedRecord('0001'), index);
  put(root, 'docs/decisions/0001-first.md', acceptedFirst);
  put(
    root,
    'docs/decisions/README.md',
    index.replace('| The first one. | proposed |', '| The first one. | accepted |'),
  );
  commit(root);
  const runResult = await releaseCheck(root, base, '0.4.8');
  expect(runResult.stderr).toContain(
    'docs/decisions/README.md: a release cut changes the decision index only',
  );
});

test('a release cut that deletes a record fails naming the record', async () => {
  const { base, root } = await decisionCut();
  rmSync(join(root, 'docs/decisions/0002-second.md'));
  commit(root);
  const runResult = await releaseCheck(root, base, '0.4.8');
  expect(runResult.stderr).toContain(
    'docs/decisions/0002-second.md: a release cut changes a decision record only',
  );
});

test.each([
  { edit: 'leaves the accepted row proposed', index: decisionIndex },
  {
    edit: 'marks a row it does not accept',
    index: acceptedFirstIndex.replace(
      '| The second.    | proposed |',
      '| The second.    | accepted |',
    ),
  },
  {
    edit: 'edits the index prose',
    index: acceptedFirstIndex.replace('ADR-0002 narrows', 'ADR-0002, proposed, narrows'),
  },
])('a release cut that $edit fails naming the index', async ({ index }) => {
  const { base, root } = await decisionCut();
  put(root, 'docs/decisions/0001-first.md', acceptedFirst);
  put(root, 'docs/decisions/README.md', index);
  commit(root);
  await expect(releaseCheck(root, base, '0.4.8')).resolves.toMatchObject({
    status: 1,
    stderr: expect.stringContaining(
      'docs/decisions/README.md: a release cut changes the decision index only',
    ),
  });
});

test('a release cut that changes only the index fails naming the index', async () => {
  const { base, root } = await decisionCut();
  put(root, 'docs/decisions/README.md', acceptedFirstIndex);
  commit(root);
  const runResult = await releaseCheck(root, base, '0.4.8');
  expect(runResult.stderr).toContain(
    'docs/decisions/README.md: a release cut changes the decision index only',
  );
});

test('build-affecting PRs require a changed fragment or skip label', async () => {
  const { base, root } = repository();
  put(root, 'packages/core/index.js', 'export const value = 2;\n');
  commit(root);
  await expect(check(root, base)).resolves.toMatchObject({
    status: 1,
    stderr: expect.stringContaining('fragment or skip-changelog'),
  });
  await expect(check(root, base, '--label', 'skip-changelog')).resolves.toEqual({
    status: 0,
    stderr: '',
    stdout: 'PR checks passed.\n',
  });
  put(root, '.changes/fix.md', '- Fix output.\n');
  commit(root);
  await expect(check(root, base)).resolves.toEqual({
    status: 0,
    stderr: '',
    stdout: 'PR checks passed.\n',
  });
});

test('ordinary PRs cannot bump a library, even with skip-changelog or by making it private', async () => {
  const { base, root } = repository();
  put(root, 'packages/core/package.json', '{"name":"@sample/core","version":"0.4.8"}');
  commit(root);
  await expect(check(root, base, '--label', 'skip-changelog')).resolves.toMatchObject({
    status: 1,
    stderr: expect.stringContaining('version must stay 0.4.7'),
  });
  put(root, 'packages/other/package.json', '{"name":"other","version":"0.4.7"}');
  put(
    root,
    'packages/core/package.json',
    '{"name":"@sample/core","private":true,"version":"0.4.8"}',
  );
  commit(root);
  await expect(check(root, base, '--label', 'skip-changelog')).resolves.toMatchObject({
    status: 1,
    stderr: expect.stringContaining('version must stay 0.4.7'),
  });
});

test('release validation checks generated entries and preserves earlier changelog history', async () => {
  const { root } = repository();
  put(
    root,
    'CHANGELOG.md',
    '# Changelog\n\n## v0.4.7 - 2026-01-01\n\n### Changes\n\n- Earlier result.\n\n',
  );
  put(root, '.changes/fix.md', '- Fix output.\n');
  const base = commit(root);
  const runResult = await run(['release', 'cut', '--date', '2026-09-07'], { cwd: root });
  expect(runResult.status).toBe(0);
  const expected = readFileSync(join(root, 'CHANGELOG.md'), 'utf8');
  put(root, 'CHANGELOG.md', expected.replace('- Fix output.', '- Something else.'));
  commit(root);
  await expect(releaseCheck(root, base, '0.4.8')).resolves.toMatchObject({
    status: 1,
    stderr: expect.stringContaining('CHANGELOG.md'),
  });
  put(root, 'CHANGELOG.md', expected.replace('- Earlier result.', '- Rewritten history.'));
  commit(root);
  await expect(releaseCheck(root, base, '0.4.8')).resolves.toMatchObject({
    status: 1,
    stderr: expect.stringContaining('CHANGELOG.md'),
  });
  put(root, 'CHANGELOG.md', expected);
  commit(root);
  const runResult2 = await releaseCheck(root, base, '0.4.8');
  expect(runResult2.status).toBe(0);
});

test('a release cannot delete its lockfile or change a manifest file mode', async () => {
  const { root } = repository('0.0.0', { skill: '0.1.0' });
  const base = git(root, ['rev-parse', 'HEAD']);
  const runResult = await writeInitialRelease(root);
  expect(runResult.status).toBe(0);
  const cut = commit(root);
  rmSync(join(root, 'pnpm-lock.yaml'));
  commit(root);
  await expect(releaseCheck(root, base, '0.1.0')).resolves.toMatchObject({
    status: 1,
    stderr: expect.stringContaining('pnpm-lock.yaml'),
  });
  git(root, ['reset', '--hard', cut]);
  git(root, ['update-index', '--chmod=+x', 'packages/core/package.json']);
  git(root, ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'mode']);
  await expect(releaseCheck(root, base, '0.1.0')).resolves.toMatchObject({
    status: 1,
    stderr: expect.stringContaining('file mode'),
  });
});

test('PR checks refuse shallow history', async () => {
  const { base, root } = repository();
  put(root, 'docs/guide.md', '# Guide\n');
  commit(root);
  const clone = join(root, 'shallow');
  git(root, ['clone', '--depth=1', '--no-local', root, clone]);
  await expect(check(clone, base)).resolves.toMatchObject({
    status: 1,
    stderr: expect.stringContaining('full Git history'),
  });
});

test.each(['docs/guide.md', 'README.md'])(
  'documentation path %s needs no fragment',
  async (path) => {
    const { base, root } = repository();
    put(root, path, '# Guide\n');
    commit(root);
    const runResult = await check(root, base);
    expect(runResult.status).toBe(0);
  },
);

test('an old untouched fragment and a guide edit do not satisfy admission; a correction does', async () => {
  const { root } = repository();
  put(root, '.changes/old.md', '- Add old output.\n');
  const base = commit(root);
  put(root, '.changes/README.md', '# Revised guide\n');
  put(root, 'packages/core/index.js', 'export const value = 2;\n');
  commit(root);
  const runResult = await check(root, base);
  expect(runResult.stderr).toContain('fragment or skip-changelog');
  put(root, '.changes/old.md', '- Add corrected output.\n');
  commit(root);
  const runResult2 = await check(root, base);
  expect(runResult2.status).toBe(0);
});

test('skip never excuses an invalid fragment already at head', async () => {
  const { root } = repository();
  put(root, '.changes/breaking.invalid.md', '- Break output without migration.\n');
  const base = commit(root);
  put(root, 'docs/guide.md', '# Guide\n');
  commit(root);
  await expect(check(root, base, '--label', 'skip-changelog')).resolves.toMatchObject({
    status: 1,
    stderr: expect.stringContaining('Migration'),
  });
});

test('comparison uses committed head content and excludes changes from the base branch', async () => {
  const { base, root } = repository();
  put(root, 'packages/core/index.js', 'export const value = 2;\n');
  const feature = commit(root);
  put(root, '.changes/local.md', '- Uncommitted output.\n');
  const runResult = await check(root, base, '--head', feature);
  expect(runResult.stderr).toContain('fragment or skip-changelog');
  rmSync(join(root, '.changes/local.md'));
  git(root, ['checkout', '--detach', base]);
  put(root, '.changes/base.md', '- A different feature.\n');
  const advanced = commit(root);
  const runResult2 = await check(root, advanced, '--head', feature);
  expect(runResult2.stderr).toContain('fragment or skip-changelog');
  git(root, ['checkout', '--detach', base]);
  put(root, 'docs/guide.md', '# Guide\n');
  const docs = commit(root);
  const runResult3 = await check(root, advanced, '--head', docs);
  expect(runResult3.status).toBe(0);
});

test('ordinary PRs allow private version edits and require new libraries to join the current version', async () => {
  const { base, root } = repository();
  put(root, 'packages/private/package.json', '{"name":"private","private":true,"version":"9.0.0"}');
  commit(root);
  const runResult = await check(root, base, '--label', 'skip-changelog');
  expect(runResult.status).toBe(0);
  put(root, 'packages/next/package.json', '{"name":"next","version":"0.4.8"}');
  commit(root);
  const runResult2 = await check(root, base, '--label', 'skip-changelog');
  expect(runResult2.stderr).toContain('versions must match');
  put(root, 'packages/next/package.json', '{"name":"next","version":"0.4.7"}');
  commit(root);
  const runResult3 = await check(root, base, '--label', 'skip-changelog');
  expect(runResult3.status).toBe(0);
});

test('the initial empty cut and a narrative round-trip through the compiler', async () => {
  const { base, root } = repository('0.0.0', { skill: '0.1.0' });
  const runResult = await writeInitialRelease(root);
  expect(runResult.status).toBe(0);
  commit(root);
  const runResult2 = await releaseCheck(root, base, '0.1.0');
  expect(runResult2.status).toBe(0);
  git(root, ['tag', 'v0.1.0']);
  const runResult3 = await releaseCheck(root, base, '0.1.0');
  expect(runResult3.stderr).toContain('Tag v0.1.0 already exists');
});

test('an initial cut whose section lost its narrative carries no notes and fails', async () => {
  const { base, root } = repository('0.0.0', { skill: '0.1.0' });
  const runResult = await writeInitialRelease(root);
  expect(runResult.status).toBe(0);
  const changelog = readFileSync(join(root, 'CHANGELOG.md'), 'utf8');
  put(root, 'CHANGELOG.md', changelog.replace(`\n${narrativeProse}\n`, ''));
  commit(root);
  const runResult2 = await releaseCheck(root, base, '0.1.0');
  expect(runResult2.stderr).toContain('requires a narrative');
});

/**
 * Builds a release PR whose cut wrote a one-line narrative, which CHANGELOG.md holds at line 5 when
 * it starts with only its title, and whose author then replaced that narrative by hand with the
 * given bytes. The blank line after the narrative stays. `earlier` is the base's CHANGELOG.md,
 * whose introduction and earlier releases the cut keeps.
 */
