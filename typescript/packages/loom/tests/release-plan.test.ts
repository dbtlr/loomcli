import { join } from 'node:path';

import { afterEach, expect, test, vi } from 'vite-plus/test';

import { commit, git, put, removeRoots, repository, temporaryRoot } from './fixture.js';
import {
  baseRepository,
  changelogFile,
  cutRelease,
  earlierSection,
  extraLibrary,
  library,
  manifest,
  notes,
  owner,
  plan,
  planned,
  releaseRepository,
  section,
} from './release-helpers.js';
import { startServices, stopServices } from './services.js';

afterEach(() => {
  vi.restoreAllMocks();
  stopServices();
  removeRoots();
});

test('a published version without a tag plans recording alone', async () => {
  const { root } = releaseRepository();
  const endpoints = await startServices({
    packages: { [library]: { published: true } },
    repository: owner,
    version: '0.2.0',
  });
  const runResult = await plan(root, endpoints);
  expect(runResult.status).toBe(0);
  expect(planned(root)).toMatchObject({ publish: false, record: true });
});

test('a published and tagged version without a Release plans recording', async () => {
  const { cut, root } = releaseRepository();
  const endpoints = await startServices({
    packages: { [library]: { provenanceCommit: cut, published: true } },
    repository: owner,
    tag: { annotated: false, commit: cut },
    version: '0.2.0',
  });
  const runResult = await plan(root, endpoints);
  expect(runResult.status).toBe(0);
  expect(planned(root)).toMatchObject({
    publish: false,
    record: true,
    release: { present: false },
    tag: { commit: cut, present: true },
  });
});

test('an unpublished version whose tag names another commit is abandoned', async () => {
  const { root } = releaseRepository();
  const endpoints = await startServices({
    packages: {},
    repository: owner,
    tag: { annotated: true, commit: '1111111111111111111111111111111111111111' },
    version: '0.2.0',
  });
  const result = await plan(root, endpoints);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('1111111111111111111111111111111111111111');
  expect(result.stderr).toContain('abandoned as unpublished');
});

test('an unpublished version whose tag names the head still publishes', async () => {
  const { cut, root } = releaseRepository();
  const endpoints = await startServices({
    packages: {},
    repository: owner,
    tag: { annotated: true, commit: cut },
    version: '0.2.0',
  });
  const runResult = await plan(root, endpoints);
  expect(runResult.status).toBe(0);
  expect(planned(root)).toMatchObject({ publish: true, record: true, tag: { present: true } });
});

test('the unreleased version 0.0.0 reconciles nothing and needs no changelog section', async () => {
  const root = baseRepository('0.0.0', []);
  const endpoints = await startServices({ packages: {}, repository: owner, version: '0.0.0' });
  const result = await plan(root, endpoints);
  expect(result).toMatchObject({ status: 0, stderr: '' });
  expect(planned(root)).toMatchObject({
    libraries: [{ name: library, published: false }],
    notes: '',
    publish: false,
    record: false,
    release: { present: false },
    tag: { commit: null, present: false },
    version: '0.0.0',
  });
  expect(result.stdout).toContain('nothing to reconcile');
  expect(result.stdout).toContain('Publish: no. Record: no.');
});

test('a missing changelog section fails', async () => {
  const { root } = releaseRepository('0.2.0', []);
  const endpoints = await startServices({ packages: {}, repository: owner, version: '0.2.0' });
  const result = await plan(root, endpoints);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('CHANGELOG.md');
  expect(result.stderr).toContain('v0.2.0');
});

test('an empty changelog section fails', async () => {
  const { root } = releaseRepository('0.2.0', [section('0.2.0', '')]);
  const endpoints = await startServices({ packages: {}, repository: owner, version: '0.2.0' });
  const result = await plan(root, endpoints);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('CHANGELOG.md');
});

test.each([
  ['only a subheading', '### Changes'],
  ['only a thematic break', '---'],
  ['only an HTML comment', '<!-- nothing to say -->'],
])('a changelog section carrying %s fails', async (_label, body) => {
  const { root } = releaseRepository('0.2.0', [section('0.2.0', body)]);
  const endpoints = await startServices({ packages: {}, repository: owner, version: '0.2.0' });
  const result = await plan(root, endpoints);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('CHANGELOG.md');
  expect(result.stderr).toContain('v0.2.0');
});

test('a changelog section carrying one list item is accepted', async () => {
  const { root } = releaseRepository('0.2.0', [section('0.2.0', '- Fix output.')]);
  const endpoints = await startServices({ packages: {}, repository: owner, version: '0.2.0' });
  const runResult = await plan(root, endpoints);
  expect(runResult.status).toBe(0);
  expect(planned(root)).toMatchObject({ notes: '- Fix output.' });
});

test('a workspace below the git root plans notes whose relative links resolve from the root', async () => {
  const linked =
    '- Fix [output](../docs/output.md#lines), described in [the guide](docs/guide.md) and [above](#fixes).';
  const { root } = repository({
    files: {
      'typescript/CHANGELOG.md': changelogFile([earlierSection]),
      'typescript/package.json': '{"name":"fixture","private":true}\n',
      'typescript/packages/core/index.js': 'export const value = 1;\n',
      'typescript/packages/core/package.json': manifest('0.1.0'),
      'typescript/pnpm-lock.yaml': 'lockfileVersion: "9.0"\n',
      'typescript/pnpm-workspace.yaml': 'packages:\n  - packages/*\n',
      'typescript/tsconfig.json': '{}\n',
    },
    prefix: 'loom-release-',
  });
  const workspace = join(root, 'typescript');
  put(workspace, 'packages/core/package.json', manifest('0.2.0'));
  put(workspace, 'CHANGELOG.md', changelogFile([section('0.2.0', linked), earlierSection]));
  commit(root);
  const endpoints = await startServices({ packages: {}, repository: owner, version: '0.2.0' });
  const runResult = await plan(workspace, endpoints);
  expect(runResult.status).toBe(0);
  expect(planned(workspace)).toMatchObject({
    notes:
      '- Fix [output](docs/output.md#lines), described in [the guide](typescript/docs/guide.md) and [above](#fixes).',
  });
});

test('a heading that mentions the version in prose is not the release section', async () => {
  const prose = section('0.2.0', notes).replace('## v0.2.0 - 2026-09-07', '## Upgrading to v0.2.0');
  const { root } = releaseRepository('0.2.0', [prose, section('0.2.0', '- The real notes.')]);
  const endpoints = await startServices({ packages: {}, repository: owner, version: '0.2.0' });
  const runResult = await plan(root, endpoints);
  expect(runResult.status).toBe(0);
  expect(planned(root)).toMatchObject({ notes: '- The real notes.' });
});

test('a library change after the cut commit refuses publication', async () => {
  const { cut, root } = releaseRepository();
  put(root, 'packages/core/index.js', 'export const value = 2;\n');
  const head = commit(root);
  const endpoints = await startServices({ packages: {}, repository: owner, version: '0.2.0' });
  const result = await plan(root, endpoints);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('packages/core/index.js');
  expect(result.stderr).toContain(cut);
  expect(result.stderr).toContain(head);
  expect(result.stderr).toContain('abandoned as unpublished');
});

// The list is written out here, not imported, so a shrunken production set fails a case instead of dropping it.
const buildInputs = [
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'scripts/build-loom.mjs',
  'scripts/build.mjs',
  'scripts/bundle-libraries.mjs',
  'scripts/bundle-notices.mjs',
  'scripts/clean.mjs',
  'scripts/readme-links.mjs',
  'tsconfig.json',
];

test.each(buildInputs)('a change to %s after the cut commit refuses publication', async (path) => {
  const { cut, root } = releaseRepository();
  put(root, path, path.endsWith('.json') ? '{"changed":true}\n' : '# changed\n');
  const head = commit(root);
  const endpoints = await startServices({ packages: {}, repository: owner, version: '0.2.0' });
  const result = await plan(root, endpoints);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(path);
  expect(result.stderr).toContain(cut);
  expect(result.stderr).toContain(head);
  expect(result.stderr).toContain('abandoned as unpublished');
});

test('a change to a private package the libraries bundle refuses publication', async () => {
  const { root } = releaseRepository();
  put(root, 'packages/json/package.json', '{"name":"@loom/json","private":true}\n');
  put(root, 'packages/json/src/index.ts', 'export const value = 1;\n');
  commit(root);
  const endpoints = await startServices({ packages: {}, repository: owner, version: '0.2.0' });
  const result = await plan(root, endpoints);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('packages/json/src/index.ts');
  expect(result.stderr).toContain('abandoned as unpublished');
});

test('a change to the Rust skill beside the workspace refuses publication, and other Rust changes do not', async () => {
  const { root } = repository({
    files: {
      'rust/skills/loom-rust/SKILL.md': '# Skill\n',
      'typescript/CHANGELOG.md': changelogFile([earlierSection]),
      'typescript/package.json': '{"name":"fixture","private":true}\n',
      'typescript/packages/core/package.json': manifest('0.1.0'),
      'typescript/pnpm-lock.yaml': 'lockfileVersion: "9.0"\n',
      'typescript/pnpm-workspace.yaml': 'packages:\n  - packages/*\n',
    },
    prefix: 'loom-release-',
  });
  const workspace = join(root, 'typescript');
  put(workspace, 'packages/core/package.json', manifest('0.2.0'));
  put(workspace, 'CHANGELOG.md', changelogFile([section('0.2.0', notes), earlierSection]));
  commit(root);
  const endpoints = await startServices({ packages: {}, repository: owner, version: '0.2.0' });
  put(root, 'rust/src/lib.rs', '// Changed.\n');
  commit(root);
  const unrelated = await plan(workspace, endpoints);
  expect(unrelated.status).toBe(0);
  put(root, 'rust/skills/loom-rust/SKILL.md', '# Changed\n');
  commit(root);
  const result = await plan(workspace, endpoints);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('../rust/skills/loom-rust/SKILL.md');
});

test('a version set, reverted, and set again takes the newest setter as the cut commit', async () => {
  const root = baseRepository();
  cutRelease(root, '0.2.0');
  cutRelease(root, '0.1.0', []);
  const cut = cutRelease(root, '0.2.0');
  const endpoints = await startServices({ packages: {}, repository: owner, version: '0.2.0' });
  const runResult = await plan(root, endpoints);
  expect(runResult.status).toBe(0);
  expect(planned(root)).toMatchObject({ cutCommit: cut, head: cut });
});

test('documentation changes after the cut commit still publish', async () => {
  const { cut, root } = releaseRepository();
  put(root, 'docs/guide.md', '# Guide\n');
  put(root, 'README.md', '# Fixture\n');
  const head = commit(root);
  const endpoints = await startServices({ packages: {}, repository: owner, version: '0.2.0' });
  const runResult = await plan(root, endpoints);
  expect(runResult.status).toBe(0);
  expect(planned(root)).toMatchObject({ cutCommit: cut, head, publish: true });
});

test('a version set on a merge commit resolves that merge as the cut commit', async () => {
  const root = baseRepository();
  const trunk = git(root, ['rev-parse', '--abbrev-ref', 'HEAD']);
  git(root, ['switch', '-q', '-c', 'cut']);
  cutRelease(root, '0.2.0');
  git(root, ['switch', '-q', trunk]);
  git(root, [
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.com',
    'merge',
    '-q',
    '--no-ff',
    '--no-edit',
    'cut',
  ]);
  const merge = git(root, ['rev-parse', 'HEAD']);
  const endpoints = await startServices({ packages: {}, repository: owner, version: '0.2.0' });
  const runResult = await plan(root, endpoints);
  expect(runResult.status).toBe(0);
  expect(planned(root)).toMatchObject({ cutCommit: merge, head: merge, publish: true });
});

test('one published and one unpublished library still plans publication', async () => {
  const root = baseRepository();
  put(root, 'packages/extra/package.json', manifest('0.1.0', extraLibrary));
  commit(root);
  put(root, 'packages/extra/package.json', manifest('0.2.0', extraLibrary));
  const cut = cutRelease(root, '0.2.0');
  const endpoints = await startServices({
    packages: { [library]: { provenanceCommit: cut, published: true } },
    repository: owner,
    version: '0.2.0',
  });
  const runResult = await plan(root, endpoints);
  expect(runResult.status).toBe(0);
  expect(planned(root)).toMatchObject({
    libraries: [
      { name: library, published: true },
      { name: extraLibrary, published: false },
    ],
    publish: true,
  });
});

test('a shallow checkout refuses to plan', async () => {
  const { root } = releaseRepository();
  const shallow = join(temporaryRoot('loom-shallow-'), 'clone');
  git(root, ['clone', '-q', '--depth', '1', `file://${root}`, shallow]);
  const endpoints = await startServices({ packages: {}, repository: owner, version: '0.2.0' });
  const result = await plan(shallow, endpoints);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('Release preparation requires full Git history.');
});

test('an explicit head plans the version that commit carries', async () => {
  const { cut, root } = releaseRepository();
  cutRelease(root, '0.3.0');
  const endpoints = await startServices({ packages: {}, repository: owner, version: '0.2.0' });
  const runResult = await plan(root, endpoints, '--head', cut);
  expect(runResult.status).toBe(0);
  expect(planned(root)).toMatchObject({ cutCommit: cut, head: cut, version: '0.2.0' });
});
