import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, expect, test, vi } from 'vite-plus/test';
import { z } from 'zod';

import { commit, git, put, removeRoots, repository, temporaryRoot } from './fixture.js';
import { run } from './run.js';
import { startServices, stopServices } from './services.js';
import type { PackageState } from './services.js';

const owner = 'dbtlr/loomcli';
const library = '@sample/core';
const extraLibrary = '@sample/extra';
const notes = '### Changes\n\n- Fix output.';
const asset = 'sample-core-0.2.0.tgz';
const elsewhere = '1111111111111111111111111111111111111111';

afterEach(() => {
  vi.restoreAllMocks();
  stopServices();
  removeRoots();
});

function manifest(version: string, name = library) {
  return `${JSON.stringify({ name, version }, null, 2)}\n`;
}

function section(version: string, body: string) {
  return `## v${version} - 2026-09-07\n\n${body}\n`;
}

const earlierSection = section('0.1.0', '### Changes\n\n- Add output.');

function changelogFile(sections: string[]) {
  return `---\ndescription: Releases.\n---\n\n# Changelog\n\nExisting introduction.\n\n${sections.join('\n')}`;
}

function baseRepository(version = '0.1.0', sections = [earlierSection]) {
  return repository({
    files: {
      'CHANGELOG.md': changelogFile(sections),
      'package.json': '{"name":"fixture","private":true}\n',
      'packages/core/index.js': 'export const value = 1;\n',
      'packages/core/package.json': manifest(version),
      'pnpm-lock.yaml': 'lockfileVersion: "9.0"\n',
      'pnpm-workspace.yaml': 'packages:\n  - packages/*\n',
      'tsconfig.json': '{}\n',
    },
    prefix: 'loom-release-',
  }).root;
}

// A release cut sets the version in every participating manifest and adds the changelog section.
function cutRelease(root: string, version: string, sections = [section(version, notes)]) {
  put(root, 'packages/core/package.json', manifest(version));
  put(root, 'CHANGELOG.md', changelogFile([...sections, earlierSection]));
  return commit(root);
}

function releaseRepository(version = '0.2.0', sections?: string[]) {
  const root = baseRepository();
  const cut = cutRelease(root, version, sections);
  return { cut, root };
}

const planSchema = z.object({
  cutCommit: z.string(),
  head: z.string(),
  libraries: z.array(z.object({ directory: z.string(), name: z.string(), published: z.boolean() })),
  notes: z.string(),
  provenanceCommit: z.string().nullable(),
  publish: z.boolean(),
  record: z.boolean(),
  release: z.object({ present: z.boolean() }),
  tag: z.object({ commit: z.string().nullable(), present: z.boolean() }),
  version: z.string(),
});

function uploaded(name = asset, id = 11) {
  return { id, name, size: 40, state: 'uploaded' };
}

interface Endpoints {
  githubApi: string;
  registry: string;
}

function planned(root: string) {
  const input: unknown = JSON.parse(readFileSync(join(root, 'plan.json'), 'utf8'));
  return planSchema.parse(input);
}

async function plan(root: string, endpoints: Endpoints, ...args: string[]) {
  return await run(
    [
      'release',
      'plan',
      '--repository',
      owner,
      '--output',
      join(root, 'plan.json'),
      '--registry',
      endpoints.registry,
      '--github-api',
      endpoints.githubApi,
      ...args,
    ],
    { cwd: root },
  );
}

test('a version on the registry, the tag, and a complete Release leaves nothing to do', async () => {
  const { cut, root } = releaseRepository();
  const endpoints = await startServices({
    packages: { [library]: { provenanceCommit: cut, published: true } },
    release: { assets: [uploaded()], id: 900 },
    repository: owner,
    tag: { annotated: true, commit: cut },
    version: '0.2.0',
  });
  const result = await plan(root, endpoints);
  expect(result).toMatchObject({ status: 0, stderr: '' });
  expect(planned(root)).toEqual({
    cutCommit: cut,
    head: cut,
    libraries: [{ directory: 'packages/core', name: library, published: true }],
    notes,
    provenanceCommit: cut,
    publish: false,
    record: false,
    release: { present: true },
    tag: { commit: cut, present: true },
    version: '0.2.0',
  });
  expect(result.stdout).toContain('Publish: no. Record: no.');
});

test.each([
  ['no assets', []],
  ['an empty expected asset', [{ id: 11, name: asset, size: 0, state: 'uploaded' }]],
  ['an unfinished expected asset', [{ id: 11, name: asset, size: 40, state: 'starter' }]],
])('a Release carrying %s is incomplete and plans recording', async (_label, assets) => {
  const { cut, root } = releaseRepository();
  const endpoints = await startServices({
    packages: { [library]: { provenanceCommit: cut, published: true } },
    release: { assets, id: 900 },
    repository: owner,
    tag: { annotated: true, commit: cut },
    version: '0.2.0',
  });
  const runResult = await plan(root, endpoints);
  expect(runResult.status).toBe(0);
  expect(planned(root)).toMatchObject({ publish: false, record: true, release: { present: true } });
});

/** The six `loom` binaries and their `SHA256SUMS`, which a Release after 0.20.0 carries, in upload order. */
const binaryAssets = [
  'loom-darwin-arm64',
  'loom-darwin-x64',
  'loom-linux-arm64',
  'loom-linux-arm64-musl',
  'loom-linux-x64',
  'loom-linux-x64-musl',
  'SHA256SUMS',
];

/** The plan of a published, tagged version whose Release carries the assets. */
async function planReleaseCarrying(
  version: string,
  assets: { id: number; name: string; size: number }[],
) {
  const { cut, root } = releaseRepository(version);
  const endpoints = await startServices({
    packages: { [library]: { provenanceCommit: cut, published: true } },
    release: { assets, id: 900 },
    repository: owner,
    tag: { annotated: true, commit: cut },
    version,
  });
  await expect(plan(root, endpoints)).resolves.toMatchObject({ status: 0, stderr: '' });
  return planned(root);
}

test('a Release after 0.20.0 that carries the tarballs but not the loom binaries plans recording', async () => {
  const tarballOnly = [uploaded('sample-core-0.21.0.tgz')];
  await expect(planReleaseCarrying('0.21.0', tarballOnly)).resolves.toMatchObject({ record: true });
});

test.each(binaryAssets)('a Release after 0.20.0 that lacks %s plans recording', async (missing) => {
  const assets = ['sample-core-0.21.0.tgz', ...binaryAssets]
    .filter((name) => name !== missing)
    .map((name, index) => uploaded(name, 20 + index));
  await expect(planReleaseCarrying('0.21.0', assets)).resolves.toMatchObject({ record: true });
});

test('a Release after 0.20.0 that carries the tarballs, the six binaries, and SHA256SUMS is complete', async () => {
  const assets = ['sample-core-0.21.0.tgz', ...binaryAssets].map((name, index) =>
    uploaded(name, 20 + index),
  );
  await expect(planReleaseCarrying('0.21.0', assets)).resolves.toMatchObject({ record: false });
});

test('a Release at 0.20.0 expects no loom binaries, so its tarballs complete it', async () => {
  const tarballOnly = [uploaded('sample-core-0.20.0.tgz')];
  await expect(planReleaseCarrying('0.20.0', tarballOnly)).resolves.toMatchObject({
    record: false,
  });
});

test('a Release carrying only foreign assets was recorded elsewhere and is complete', async () => {
  const { cut, root } = releaseRepository();
  const endpoints = await startServices({
    packages: { [library]: { provenanceCommit: cut, published: true } },
    release: { assets: [uploaded('sample-core-0.2.0.zip')], id: 900 },
    repository: owner,
    tag: { annotated: true, commit: cut },
    version: '0.2.0',
  });
  const runResult = await plan(root, endpoints);
  expect(runResult.status).toBe(0);
  expect(planned(root)).toMatchObject({ record: false });
});

test('a published version whose tag names another commit fails', async () => {
  const { cut, root } = releaseRepository();
  const endpoints = await startServices({
    packages: { [library]: { provenanceCommit: cut, published: true } },
    release: { assets: [uploaded()], id: 900 },
    repository: owner,
    tag: { annotated: true, commit: elsewhere },
    version: '0.2.0',
  });
  const result = await plan(root, endpoints);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(elsewhere);
  expect(result.stderr).toContain(cut);
});

test('a tag reference whose tag object the API does not carry fails', async () => {
  const { cut, root } = releaseRepository();
  const endpoints = await startServices({
    packages: { [library]: { provenanceCommit: cut, published: true } },
    release: { assets: [uploaded()], id: 900 },
    repository: owner,
    tag: { annotated: true, commit: cut, missingObject: true },
    version: '0.2.0',
  });
  const result = await plan(root, endpoints);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(`Tag v0.2.0 names tag object tagobject-${cut}`);
  expect(result.stderr).toContain('which the API does not return');
});

test('a version absent from the registry plans publication and recording', async () => {
  const { cut, root } = releaseRepository();
  const endpoints = await startServices({
    packages: {},
    repository: owner,
    version: '0.2.0',
  });
  const runResult = await plan(root, endpoints);
  expect(runResult.status).toBe(0);
  expect(planned(root)).toMatchObject({
    cutCommit: cut,
    libraries: [{ name: library, published: false }],
    publish: true,
    record: true,
    release: { present: false },
    tag: { commit: null, present: false },
  });
});

test('an explicit feature-only cut passes admission and plans and records its selected version', async () => {
  const root = baseRepository('0.12.0');
  put(root, '.changes/README.md', '# Change fragments\n');
  put(root, '.changes/feature.input.md', '- Add typed input.\n');
  // The release guard reads the authoring skill, which sits in a private package of its own.
  put(root, 'packages/loom/package.json', '{"name":"@sample/loom","private":true}\n');
  put(
    root,
    'packages/loom/skills/loom-typescript/SKILL.md',
    "---\nname: loom\ndescription: The authoring skill.\nmetadata:\n  version: '0.21.0'\n---\n\n# Author\n",
  );
  const base = commit(root);
  await expect(
    run(['release', 'cut', '--target', '0.21.0', '--date', '2026-10-15'], { cwd: root }),
  ).resolves.toMatchObject({ status: 0, stderr: '' });
  const cut = commit(root);
  await expect(
    run(
      [
        'pr',
        'check',
        '--base',
        base,
        '--title',
        'chore(release): Release typescript/v0.21.0 - Add typed input',
      ],
      { cwd: root },
    ),
  ).resolves.toMatchObject({ status: 0, stderr: '' });
  const absent = await startServices({ packages: {}, repository: owner, version: '0.21.0' });
  await expect(plan(root, absent)).resolves.toMatchObject({ status: 0, stderr: '' });
  expect(planned(root)).toMatchObject({
    cutCommit: cut,
    head: cut,
    publish: true,
    record: true,
    version: '0.21.0',
  });
  const published = await startServices({
    packages: {
      [library]: { provenanceCommit: cut, published: true, tarball: 'typed input bytes' },
    },
    repository: owner,
    version: '0.21.0',
  });
  await expect(plan(root, published)).resolves.toMatchObject({ status: 0, stderr: '' });
  expect(planned(root)).toMatchObject({ provenanceCommit: cut, publish: false, version: '0.21.0' });
  await expect(record(root, published)).resolves.toMatchObject({ status: 0, stderr: '' });
  await expect(published.writes()).resolves.toMatchObject([
    { body: { object: cut, tag: 'typescript/v0.21.0' }, method: 'POST' },
    { body: { ref: 'refs/tags/typescript/v0.21.0' }, method: 'POST' },
    { body: { name: 'typescript/v0.21.0', tag_name: 'typescript/v0.21.0' }, method: 'POST' },
    { name: 'sample-core-0.21.0.tgz', size: 17 },
  ]);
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
  'scripts/clean.mjs',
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
  cutRelease(root, '0.2.0');
  const endpoints = await startServices({
    packages: { [library]: { published: true } },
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

const tarball = 'core tarball bytes';

// Recording checks the provenance commit against the checkout, so its fixture is a repository.
function recordRepository() {
  return repository({
    files: { 'README.md': '# Fixture\n', 'pnpm-workspace.yaml': 'packages:\n  - packages/*\n' },
    prefix: 'loom-record-',
  });
}

const coreLibrary = { directory: 'packages/core', name: library, published: true };

function writePlan(root: string, head: string, libraries = [coreLibrary], version = '0.2.0') {
  writeFileSync(
    join(root, 'plan.json'),
    JSON.stringify({
      cutCommit: head,
      head,
      libraries,
      notes,
      provenanceCommit: head,
      publish: true,
      record: true,
      release: { present: false },
      tag: { commit: null, present: false },
      version,
    }),
  );
}

// A checkout whose own commit is the one the registry attests for the published library.
function recordFixture(overrides: Partial<PackageState> = {}) {
  const { base, root } = recordRepository();
  writePlan(root, base);
  return {
    packages: { [library]: { provenanceCommit: base, published: true, tarball, ...overrides } },
    published: base,
    root,
  };
}

async function record(
  root: string,
  endpoints: Endpoints,
  options: { requestTimeoutMs?: number; token: string | undefined } = { token: 'test-token' },
  ...args: string[]
) {
  return await run(
    [
      'release',
      'record',
      '--repository',
      owner,
      '--plan',
      join(root, 'plan.json'),
      '--registry',
      endpoints.registry,
      '--github-api',
      endpoints.githubApi,
      '--retry-delay-ms',
      '10',
      ...(options.requestTimeoutMs === undefined
        ? []
        : ['--request-timeout-ms', String(options.requestTimeoutMs)]),
      ...args,
    ],
    { cwd: root, env: { GH_TOKEN: options.token } },
  );
}

test('an absent tag and Release are created at the provenance commit with the notes and the asset', async () => {
  const { packages, published, root } = recordFixture();
  const endpoints = await startServices({ packages, repository: owner, version: '0.2.0' });
  await expect(record(root, endpoints)).resolves.toMatchObject({ status: 0, stderr: '' });
  await expect(endpoints.writes()).resolves.toMatchObject([
    {
      body: {
        message: 'v0.2.0',
        object: published,
        tag: 'v0.2.0',
        type: 'commit',
      },
      method: 'POST',
    },
    { body: { ref: 'refs/tags/v0.2.0', sha: `tagobject-${published}` }, method: 'POST' },
    {
      body: {
        body: notes,
        draft: false,
        name: 'v0.2.0',
        prerelease: false,
        tag_name: 'v0.2.0',
      },
      method: 'POST',
    },
    { contentType: 'application/gzip', name: asset, size: tarball.length },
  ]);
  // A version through 0.20.0 keeps the bare tag of its historical release and never gains a typescript/v one.
  const writes = JSON.stringify(await endpoints.writes());
  expect(writes).not.toContain('typescript/v');
});

test('a head past the published commit tags the commit the run published from', async () => {
  const { base, root } = recordRepository();
  put(root, 'docs/guide.md', '# Guide\n');
  const head = commit(root);
  writePlan(root, base);
  const endpoints = await startServices({
    packages: { [library]: { provenanceCommit: base, published: true, tarball } },
    repository: owner,
    version: '0.2.0',
  });
  const runResult = await record(root, endpoints);
  expect(runResult.status).toBe(0);
  const writes = await endpoints.writes();
  expect(writes[0]).toMatchObject({ body: { object: base } });
  expect(JSON.stringify(writes)).not.toContain(head);
});

test('a tag already at the provenance commit is reused without a tag write', async () => {
  const { packages, published, root } = recordFixture();
  const endpoints = await startServices({
    packages,
    repository: owner,
    tag: { annotated: true, commit: published },
    version: '0.2.0',
  });
  const runResult = await record(root, endpoints);
  expect(runResult.status).toBe(0);
  const writes = await endpoints.writes();
  expect(writes.filter((write) => write.path.includes('/git/'))).toEqual([]);
  expect(writes).toHaveLength(2);
});

test('a tag at another commit fails before any write', async () => {
  const { packages, published, root } = recordFixture();
  const endpoints = await startServices({
    packages,
    repository: owner,
    tag: { annotated: true, commit: elsewhere },
    version: '0.2.0',
  });
  const result = await record(root, endpoints);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(elsewhere);
  expect(result.stderr).toContain(published);
  await expect(endpoints.writes()).resolves.toEqual([]);
});

test.each([
  ['an empty', 0, 'uploaded'],
  ['an unfinished', 40, 'starter'],
])('%s asset is deleted and uploaded again', async (_label, size, state) => {
  const { packages, published, root } = recordFixture();
  const endpoints = await startServices({
    packages,
    release: { assets: [{ id: 11, name: asset, size, state }], id: 900 },
    repository: owner,
    tag: { annotated: true, commit: published },
    version: '0.2.0',
  });
  const runResult = await record(root, endpoints);
  expect(runResult.status).toBe(0);
  await expect(endpoints.writes()).resolves.toMatchObject([
    { method: 'DELETE', path: `/repos/${owner}/releases/assets/11` },
    { method: 'POST', name: asset, size: tarball.length },
  ]);
});

test('an uploaded asset is kept and never replaced', async () => {
  const { packages, published, root } = recordFixture();
  const endpoints = await startServices({
    packages,
    release: { assets: [{ id: 11, name: asset, size: 40 }], id: 900 },
    repository: owner,
    tag: { annotated: true, commit: published },
    version: '0.2.0',
  });
  const result = await record(root, endpoints);
  expect(result.status).toBe(0);
  expect(result.stdout).toContain(`Kept the ${asset} asset.`);
  await expect(endpoints.writes()).resolves.toEqual([]);
});

test('an uploaded asset past the first page of the assets list is still kept', async () => {
  const { packages, published, root } = recordFixture();
  const earlier = Array.from({ length: 34 }, (unused, index) =>
    uploaded(`other-${String(index)}.tgz`),
  );
  const endpoints = await startServices({
    packages,
    release: { assets: [...earlier, uploaded()], id: 900 },
    repository: owner,
    tag: { annotated: true, commit: published },
    version: '0.2.0',
  });
  const result = await record(root, endpoints);
  expect(result.status).toBe(0);
  expect(result.stdout).toContain(`Kept the ${asset} asset.`);
  await expect(endpoints.writes()).resolves.toEqual([]);
});

const binaryVersion = '0.21.0';
const binaryTag = 'typescript/v0.21.0';
const binaryTarball = 'sample-core-0.21.0.tgz';
const loomBinaries = binaryAssets.slice(0, -1);

function sha256(text: string) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** The bytes of each compiled binary in the fixture's folder. */
function binaryBytes(name: string) {
  return `${name} program bytes`;
}

/** The `SHA256SUMS` that lists each binary, as `sha256sum` writes it. */
function binarySums(names = loomBinaries) {
  return names.map((name) => `${sha256(binaryBytes(name))}  ${name}\n`).join('');
}

/**
 * A record fixture at 0.21.0 whose checkout holds the `binaries` folder: each binary and the
 * `SHA256SUMS` that lists them, unless the fixture's own files replace them.
 */
function binaryFixture(files: Record<string, string | undefined> = {}) {
  const { base, root } = recordRepository();
  writePlan(root, base, [coreLibrary], binaryVersion);
  const folder: Record<string, string | undefined> = {
    SHA256SUMS: binarySums(),
    ...Object.fromEntries(loomBinaries.map((name) => [name, binaryBytes(name)])),
    ...files,
  };
  mkdirSync(join(root, 'binaries'));
  for (const [name, bytes] of Object.entries(folder)) {
    if (bytes !== undefined) {
      writeFileSync(join(root, 'binaries', name), bytes);
    }
  }
  return {
    packages: { [library]: { provenanceCommit: base, published: true, tarball } },
    published: base,
    root,
  };
}

/** One finished asset a Release already carries, with the digest GitHub reports for its bytes. */
function carried(id: number, name: string, content: string) {
  return { content, digest: `sha256:${sha256(content)}`, id, name, size: content.length };
}

test('--binaries uploads the six loom binaries and then SHA256SUMS after the tarballs', async () => {
  const { packages, published, root } = binaryFixture();
  const endpoints = await startServices({ packages, repository: owner, version: binaryVersion });
  const result = await record(root, endpoints, undefined, '--binaries', 'binaries');
  expect(result).toMatchObject({ status: 0, stderr: '' });
  const writes = await endpoints.writes();
  expect(writes.slice(0, 3)).toMatchObject([
    { body: { object: published, tag: binaryTag }, method: 'POST' },
    { body: { ref: `refs/tags/${binaryTag}` }, method: 'POST' },
    { body: { tag_name: binaryTag }, method: 'POST' },
  ]);
  expect(writes.slice(3)).toEqual([
    expect.objectContaining({ contentType: 'application/gzip', name: binaryTarball }),
    ...loomBinaries.map((name) =>
      expect.objectContaining({
        contentType: 'application/octet-stream',
        name,
        size: binaryBytes(name).length,
      }),
    ),
    expect.objectContaining({
      contentType: 'text/plain',
      name: 'SHA256SUMS',
      size: binarySums().length,
    }),
  ]);
  expect(result.stdout).toContain('Verified the loom binaries in binaries against its SHA256SUMS.');
  expect(result.stdout).toContain('Uploaded the SHA256SUMS asset.');
});

test('without --binaries, a release after 0.20.0 uploads no binary', async () => {
  const { packages, root } = binaryFixture();
  const endpoints = await startServices({ packages, repository: owner, version: binaryVersion });
  await expect(record(root, endpoints)).resolves.toMatchObject({ status: 0, stderr: '' });
  const writes = await endpoints.writes();
  const uploads = writes.filter((write) => write.name !== undefined);
  expect(uploads.map((write) => write.name)).toEqual([binaryTarball]);
});

test('a --binaries folder that lacks a binary fails before any write and names it', async () => {
  const { packages, root } = binaryFixture({ 'loom-linux-arm64': undefined });
  const endpoints = await startServices({ packages, repository: owner, version: binaryVersion });
  const result = await record(root, endpoints, undefined, '--binaries', 'binaries');
  expect(result).toMatchObject({ status: 1, stdout: '' });
  expect(result.stderr).toContain('binaries holds no loom-linux-arm64');
  await expect(endpoints.writes()).resolves.toEqual([]);
});

test('a --binaries folder that holds no SHA256SUMS fails before any write and names it', async () => {
  const { packages, root } = binaryFixture({ SHA256SUMS: undefined });
  const endpoints = await startServices({ packages, repository: owner, version: binaryVersion });
  const result = await record(root, endpoints, undefined, '--binaries', 'binaries');
  expect(result).toMatchObject({ status: 1, stdout: '' });
  expect(result.stderr).toContain('binaries holds no SHA256SUMS');
  await expect(endpoints.writes()).resolves.toEqual([]);
});

test('a SHA256SUMS that lists no line for a binary fails before any write', async () => {
  const listed = loomBinaries.filter((name) => name !== 'loom-darwin-x64');
  const { packages, root } = binaryFixture({ SHA256SUMS: binarySums(listed) });
  const endpoints = await startServices({ packages, repository: owner, version: binaryVersion });
  const result = await record(root, endpoints, undefined, '--binaries', 'binaries');
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('binaries/SHA256SUMS lists no loom-darwin-x64');
  await expect(endpoints.writes()).resolves.toEqual([]);
});

test('a binary whose digest differs from its SHA256SUMS line fails before any write', async () => {
  const { packages, root } = binaryFixture({ 'loom-linux-x64': 'other bytes' });
  const endpoints = await startServices({ packages, repository: owner, version: binaryVersion });
  const result = await record(root, endpoints, undefined, '--binaries', 'binaries');
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(
    `binaries/loom-linux-x64 hashes to sha256:${sha256('other bytes')}`,
  );
  expect(result.stderr).toContain(sha256(binaryBytes('loom-linux-x64')));
  await expect(endpoints.writes()).resolves.toEqual([]);
});

test.each([
  ['a binary', 'loom-linux-x64'],
  ['SHA256SUMS', 'SHA256SUMS'],
])(
  '%s the Release already carries that differs from the folder fails before any write',
  async (_label, name) => {
    const { packages, published, root } = binaryFixture();
    const endpoints = await startServices({
      packages,
      release: { assets: [carried(11, name, 'earlier bytes')], id: 900 },
      repository: owner,
      tag: { annotated: true, commit: published },
      version: binaryVersion,
    });
    const result = await record(root, endpoints, undefined, '--binaries', 'binaries');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(
      `The ${binaryTag} Release already carries ${name} as sha256:${sha256('earlier bytes')}`,
    );
    await expect(endpoints.writes()).resolves.toEqual([]);
  },
);

test('a re-run keeps every finished asset that matches the folder and uploads the rest, SHA256SUMS last', async () => {
  const { packages, published, root } = binaryFixture();
  const kept = 'loom-darwin-arm64';
  const unfinished = 'loom-darwin-x64';
  const missing = loomBinaries.slice(2);
  const endpoints = await startServices({
    packages,
    release: {
      assets: [
        carried(11, binaryTarball, tarball),
        carried(12, kept, binaryBytes(kept)),
        { id: 13, name: unfinished, size: 3, state: 'starter' },
      ],
      id: 900,
    },
    repository: owner,
    tag: { annotated: true, commit: published },
    version: binaryVersion,
  });
  const result = await record(root, endpoints, undefined, '--binaries', 'binaries');
  expect(result).toMatchObject({ status: 0, stderr: '' });
  expect(result.stdout).toContain(`Kept the ${kept} asset.`);
  expect(result.stdout).toContain(`Deleted the unfinished ${unfinished} asset.`);
  await expect(endpoints.writes()).resolves.toEqual([
    expect.objectContaining({ method: 'DELETE', path: `/repos/${owner}/releases/assets/13` }),
    expect.objectContaining({ name: unfinished }),
    ...missing.map((name) => expect.objectContaining({ name })),
    expect.objectContaining({ name: 'SHA256SUMS' }),
  ]);
});

test('a Release that carries every binary and SHA256SUMS as the folder holds them changes nothing', async () => {
  const { packages, published, root } = binaryFixture();
  const assets = [
    carried(11, binaryTarball, tarball),
    ...loomBinaries.map((name, index) => carried(20 + index, name, binaryBytes(name))),
    carried(30, 'SHA256SUMS', binarySums()),
  ];
  const endpoints = await startServices({
    packages,
    release: { assets, id: 900 },
    repository: owner,
    tag: { annotated: true, commit: published },
    version: binaryVersion,
  });
  const result = await record(root, endpoints, undefined, '--binaries', 'binaries');
  expect(result).toMatchObject({ status: 0, stderr: '' });
  expect(result.stdout).toContain('Kept the SHA256SUMS asset.');
  await expect(endpoints.writes()).resolves.toEqual([]);
});

test.each([
  ['matches the folder, it is kept', binaryBytes('loom-linux-x64'), 0],
  ['differs from the folder, the command fails', 'earlier bytes', 1],
])(
  'a carried binary GitHub reports no digest for is downloaded, and when it %s',
  async (_label, content, status) => {
    const { packages, published, root } = binaryFixture();
    const { digest: _digest, ...undigested } = carried(11, 'loom-linux-x64', content);
    const endpoints = await startServices({
      packages,
      release: { assets: [undigested], id: 900 },
      repository: owner,
      tag: { annotated: true, commit: published },
      version: binaryVersion,
    });
    const result = await record(root, endpoints, undefined, '--binaries', 'binaries');
    expect(result.status).toBe(status);
    const writes = await endpoints.writes();
    expect(writes.some((write) => write.name === 'loom-linux-x64')).toBe(false);
    expect(writes.length > 0).toBe(status === 0);
  },
);

test('a Release whose upload endpoint names another origin fails before any upload', async () => {
  const { packages, published, root } = recordFixture();
  const endpoints = await startServices({
    packages,
    release: { assets: [], id: 900, uploadHost: 'uploads.example.invalid' },
    repository: owner,
    tag: { annotated: true, commit: published },
    version: '0.2.0',
  });
  const result = await record(root, endpoints);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('uploads.example.invalid');
  await expect(endpoints.writes()).resolves.toEqual([]);
});

test('a registry that answers 404 twice is read again until the version appears', async () => {
  const { packages, published, root } = recordFixture({ misses: 2 });
  const endpoints = await startServices({
    packages,
    release: { assets: [{ id: 11, name: asset, size: 40 }], id: 900 },
    repository: owner,
    tag: { annotated: true, commit: published },
    version: '0.2.0',
  });
  const runResult = await record(root, endpoints);
  expect(runResult.status).toBe(0);
});

test('a tarball endpoint that answers 503 twice is read again until it serves the bytes', async () => {
  const { packages, published, root } = recordFixture({ tarballMisses: 2 });
  const endpoints = await startServices({
    packages,
    release: { assets: [{ id: 11, name: asset, size: 40 }], id: 900 },
    repository: owner,
    tag: { annotated: true, commit: published },
    version: '0.2.0',
  });
  const runResult = await record(root, endpoints);
  expect(runResult.status).toBe(0);
});

/**
 * Holds the first request whose URL matches until the fake endpoint holds it, then ends it with its
 * deadline, and records the deadline in milliseconds each matching request was given. Each
 * `AbortSignal.timeout` becomes a signal the test aborts, because a real deadline of a few
 * milliseconds would also race the run's other requests against the worker's load. Returns the
 * deadlines, in the order the requests were made.
 */
function expireFirst(matches: (url: string) => boolean, held: () => Promise<boolean>) {
  const deadlines = new Map<AbortSignal, { controller: AbortController; ms: number }>();
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
    const controller = new AbortController();
    deadlines.set(controller.signal, { controller, ms });
    return controller.signal;
  });
  const given: (number | undefined)[] = [];
  const originalFetch = globalThis.fetch;
  let expired = false;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const response = originalFetch(input, init);
    const signal = init?.signal;
    if (!matches(input instanceof Request ? input.url : input.toString()) || !signal) {
      return response;
    }
    const deadline = deadlines.get(signal);
    given.push(deadline?.ms);
    if (!expired) {
      expired = true;
      await vi.waitUntil(held, { timeout: 10_000 });
      deadline?.controller.abort(new DOMException('The operation timed out.', 'TimeoutError'));
    }
    return response;
  });
  return given;
}

test('a tarball endpoint that stalls past the deadline is read again until it serves the bytes', async () => {
  const { packages, published, root } = recordFixture({ tarballStalls: 1 });
  const endpoints = await startServices({
    packages,
    release: { assets: [{ id: 11, name: asset, size: 40 }], id: 900 },
    repository: owner,
    tag: { annotated: true, commit: published },
    version: '0.2.0',
  });
  const deadlines = expireFirst(
    (url) => url.includes('/tarballs/'),
    async () => (await endpoints.tarballRequests()) === 1,
  );
  const runResult = await record(root, endpoints, { requestTimeoutMs: 50, token: 'test-token' });
  expect(runResult.status).toBe(0);
  await expect(endpoints.tarballRequests()).resolves.toBe(2);
  // A tarball read waits four times the request deadline.
  expect(deadlines).toEqual([50 * 4, 50 * 4]);
});

test('a stalled registry read under plan fails with the url it waited on', async () => {
  const { root } = releaseRepository();
  const endpoints = await startServices({
    packages: { [library]: { published: true, stalls: 1 } },
    repository: owner,
    version: '0.2.0',
  });
  const deadlines = expireFirst(
    (url) => decodeURIComponent(url) === `${endpoints.registry}/${library}`,
    async () => (await endpoints.heldPackumentRequests()) === 1,
  );
  const result = await plan(root, endpoints, '--request-timeout-ms', '50');
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(`${endpoints.registry}/${library}`);
  expect(result.stderr).toContain('did not answer within 50 ms');
  expect(deadlines).toEqual([50]);
});

test("a registry that cannot be reached fails plan in the bin's words, with no runtime text", async () => {
  const { root } = releaseRepository();
  const endpoints = await startServices({
    packages: { [library]: { published: true } },
    repository: owner,
    version: '0.2.0',
  });
  const unreachable = `${endpoints.registry}/${library}`;
  const originalFetch = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    if (
      decodeURIComponent(input instanceof Request ? input.url : input.toString()) === unreachable
    ) {
      throw new TypeError('fetch failed', {
        cause: Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:9'), {
          code: 'ECONNREFUSED',
        }),
      });
    }
    return originalFetch(input, init);
  });
  await expect(plan(root, endpoints)).resolves.toEqual({
    status: 1,
    stderr: `GET ${unreachable} could not be reached. Check your network connection, then run the command again.\n`,
    stdout: '',
  });
});

test("an answer whose body breaks off fails plan in the bin's words, with no runtime text", async () => {
  const { root } = releaseRepository();
  const endpoints = await startServices({
    packages: { [library]: { published: true } },
    repository: owner,
    version: '0.2.0',
  });
  const broken = `${endpoints.registry}/${library}`;
  const originalFetch = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    if (decodeURIComponent(input instanceof Request ? input.url : input.toString()) === broken) {
      const body = new ReadableStream({
        start(controller) {
          controller.error(new TypeError('terminated'));
        },
      });
      return new Response(body, { status: 200 });
    }
    return originalFetch(input, init);
  });
  await expect(plan(root, endpoints)).resolves.toEqual({
    status: 1,
    stderr: `GET ${broken} stopped before its answer ended. Check your network connection, then run the command again.\n`,
    stdout: '',
  });
});

test('a provenance statement that is not JSON names the request it came from', async () => {
  const { cut, root } = releaseRepository();
  const endpoints = await startServices({
    packages: { [library]: { provenanceCommit: cut, published: true } },
    repository: owner,
    version: '0.2.0',
  });
  const attestations = `${endpoints.registry}/-/npm/v1/attestations/${library}@0.2.0`;
  const originalFetch = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    if (
      decodeURIComponent(input instanceof Request ? input.url : input.toString()) === attestations
    ) {
      const payload = Buffer.from('not json', 'utf8').toString('base64');
      return Response.json({
        attestations: [
          {
            bundle: { dsseEnvelope: { payload } },
            predicateType: 'https://slsa.dev/provenance/v1',
          },
        ],
      });
    }
    return originalFetch(input, init);
  });
  await expect(plan(root, endpoints)).resolves.toEqual({
    status: 1,
    stderr: `GET ${attestations} answered with a provenance statement that is not JSON, so check that --registry names an npm registry, then run the command again.\n`,
    stdout: '',
  });
});

test('a tarball that does not match its integrity fails before any write', async () => {
  const { packages, root } = recordFixture({ integrity: 'sha512-Ym9ndXM=' });
  const endpoints = await startServices({ packages, repository: owner, version: '0.2.0' });
  const result = await record(root, endpoints);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('sha512-Ym9ndXM=');
  await expect(endpoints.writes()).resolves.toEqual([]);
});

test('provenance that names another repository fails before any write', async () => {
  const { packages, root } = recordFixture({ provenanceRepository: 'other/project' });
  const endpoints = await startServices({ packages, repository: owner, version: '0.2.0' });
  const result = await record(root, endpoints);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('other/project');
  await expect(endpoints.writes()).resolves.toEqual([]);
});

test('provenance that names another branch fails before any write', async () => {
  const { packages, root } = recordFixture({ provenanceRef: 'refs/heads/other' });
  const endpoints = await startServices({ packages, repository: owner, version: '0.2.0' });
  const result = await record(root, endpoints);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('refs/heads/other');
  await expect(endpoints.writes()).resolves.toEqual([]);
});

test('provenance that attests another package fails before any write', async () => {
  const subject = 'pkg:npm/%40other/core@0.2.0';
  const { packages, root } = recordFixture({ provenanceSubject: subject });
  const endpoints = await startServices({ packages, repository: owner, version: '0.2.0' });
  const result = await record(root, endpoints);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(subject);
  await expect(endpoints.writes()).resolves.toEqual([]);
});

test('a provenance commit the checkout does not carry fails before any write', async () => {
  const { packages, root } = recordFixture({ provenanceCommit: elsewhere });
  const endpoints = await startServices({ packages, repository: owner, version: '0.2.0' });
  const result = await record(root, endpoints);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(elsewhere);
  await expect(endpoints.writes()).resolves.toEqual([]);
});

test('two libraries published from different commits fail before any write', async () => {
  const { base, root } = recordRepository();
  writePlan(root, base, [
    coreLibrary,
    { directory: 'packages/extra', name: extraLibrary, published: true },
  ]);
  const endpoints = await startServices({
    packages: {
      [extraLibrary]: { provenanceCommit: elsewhere, published: true, tarball: 'extra bytes' },
      [library]: { provenanceCommit: base, published: true, tarball },
    },
    repository: owner,
    version: '0.2.0',
  });
  const result = await record(root, endpoints);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(elsewhere);
  expect(result.stderr).toContain(base);
  await expect(endpoints.writes()).resolves.toEqual([]);
});

test('a missing token fails before any read', async () => {
  const { packages, root } = recordFixture();
  const endpoints = await startServices({ packages, repository: owner, version: '0.2.0' });
  const result = await record(root, endpoints, { token: undefined });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('GH_TOKEN');
  await expect(endpoints.writes()).resolves.toEqual([]);
});

/** The plan file's own fields, so a test can overwrite some of them. */
function planRecord(value: unknown) {
  return z.record(z.string(), z.unknown()).parse(value);
}

test('a release plan with wrong values names each key and prints each problem on its own line', async () => {
  const { base, root } = recordRepository();
  writePlan(root, base);
  const written: unknown = JSON.parse(readFileSync(join(root, 'plan.json'), 'utf8'));
  writeFileSync(
    join(root, 'plan.json'),
    JSON.stringify({ ...planRecord(written), publish: 'yes', tag: { commit: null, present: 3 } }),
  );
  const unreachable = { githubApi: 'http://127.0.0.1:9', registry: 'http://127.0.0.1:9' };
  const result = await record(root, unreachable);
  expect(result.status).not.toBe(0);
  expect(result.stderr.split('\n')).toEqual(
    expect.arrayContaining([
      'publish: Invalid type: Expected boolean but received "yes"',
      'tag.present: Invalid type: Expected boolean but received 3',
    ]),
  );
});

/** One `loom release record` run whose `--plan` is the path as typed, against services no case reaches. */
async function recordPlanAt(root: string, path: string) {
  return await run(
    [
      'release',
      'record',
      '--repository',
      owner,
      '--plan',
      path,
      '--registry',
      'http://127.0.0.1:9',
      '--github-api',
      'http://127.0.0.1:9',
    ],
    { cwd: root, env: { GH_TOKEN: 'test-token' } },
  );
}

test.each([
  [
    'missing',
    () => undefined,
    'Cannot read plan.json, because it does not exist. Check the path and each folder on the way to it, then run the command again.',
  ],
  [
    'a folder',
    (root: string) => {
      mkdirSync(join(root, 'plan.json'));
    },
    'Cannot read plan.json, because it is a folder. Name a file, not a folder, then run the command again.',
  ],
  [
    'empty',
    (root: string) => {
      writeFileSync(join(root, 'plan.json'), '');
    },
    'plan.json is not valid JSON: line 1, column 1 needs a value, so write the plan again with loom release plan, then run loom release record again.',
  ],
  [
    'not JSON',
    (root: string) => {
      writeFileSync(join(root, 'plan.json'), 'not json\n');
    },
    'plan.json is not valid JSON: line 1, column 1 needs a value, so write the plan again with loom release plan, then run loom release record again.',
  ],
])(
  'a --plan that is %s names the file as typed, the cause, and a step',
  async (_shape, setup, sentence) => {
    const { root } = recordRepository();
    setup(root);
    await expect(recordPlanAt(root, 'plan.json')).resolves.toEqual({
      status: 1,
      stderr: `${sentence}\n`,
      stdout: '',
    });
  },
);

test('an --output whose folder is missing names the path and the cause', async () => {
  const { root } = releaseRepository();
  const endpoints = await startServices({
    packages: { [library]: { published: false } },
    repository: owner,
    version: '0.2.0',
  });
  const output = join(root, 'out/plan.json');
  await expect(
    run(
      [
        'release',
        'plan',
        '--repository',
        owner,
        '--output',
        output,
        '--registry',
        endpoints.registry,
        '--github-api',
        endpoints.githubApi,
      ],
      { cwd: root },
    ),
  ).resolves.toEqual({
    status: 1,
    stderr: `Cannot write ${output}, because its folder does not exist. Create the folder, then run the command again.\n`,
    stdout: '',
  });
});

test.each([
  ['plan', '--registry', ['--output', 'plan.json']],
  ['plan', '--github-api', ['--output', 'plan.json']],
  ['record', '--registry', ['--plan', 'plan.json']],
  ['record', '--github-api', ['--plan', 'plan.json']],
])(
  'release %s refuses a %s that is not an http or https URL before any request',
  async (command, option, rest) => {
    const { root } = releaseRepository();
    const fetched = vi.spyOn(globalThis, 'fetch');
    await expect(
      run(['release', command, '--repository', owner, ...rest, option, 'registry.npmjs.org'], {
        cwd: root,
        env: { GH_TOKEN: 'test-token' },
      }),
    ).resolves.toEqual({
      status: 2,
      stderr: `loom: Option "${option}": Use an http or https URL.\nRun "loom release ${command} --help" to see the usage.\n`,
      stdout: '',
    });
    expect(fetched).not.toHaveBeenCalled();
  },
);
