import { afterEach, expect, test, vi } from 'vite-plus/test';

import { commit, put, removeRoots } from './fixture.js';
import {
  asset,
  baseRepository,
  binaryAssets,
  cutTool,
  elsewhere,
  library,
  manifest,
  notes,
  owner,
  plan,
  planned,
  record,
  releaseRepository,
  tool,
  unitsRepository,
  uploaded,
} from './release-helpers.js';
import { run } from './run.js';
import { startServices, stopServices } from './services.js';

afterEach(() => {
  vi.restoreAllMocks();
  stopServices();
  removeRoots();
});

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
    unit: 'libraries',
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

/** The plan of a published, tagged version of the libraries whose Release carries the assets. */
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

/** The plan of the published, tagged tool at 0.23.0 whose Release carries the named assets. */
async function planToolReleaseCarrying(names: string[]) {
  const units = unitsRepository();
  const { cut } = await cutTool(units, '--target', '0.23.0');
  const endpoints = await startServices({
    packages: { [tool]: { provenanceCommit: cut, published: true } },
    release: { assets: names.map((name, index) => uploaded(name, 20 + index)), id: 900 },
    repository: owner,
    tag: { annotated: true, commit: cut },
    tagName: 'loom/v0.23.0',
    version: '0.23.0',
  });
  await expect(plan(units.workspace, endpoints, '--unit', 'loom')).resolves.toMatchObject({
    status: 0,
    stderr: '',
  });
  return planned(units.workspace);
}

const toolAssets = ['sample-loom-0.23.0.tgz', ...binaryAssets];

test.each(toolAssets)("a tool's Release that lacks %s plans recording", async (missing) => {
  const assets = toolAssets.filter((name) => name !== missing);
  await expect(planToolReleaseCarrying(assets)).resolves.toMatchObject({ record: true });
});

test("a tool's Release that carries the tarball, the six binaries, and SHA256SUMS is complete", async () => {
  await expect(planToolReleaseCarrying(toolAssets)).resolves.toMatchObject({ record: false });
});

test.each(['0.20.0', '0.21.0'])(
  "the libraries' Release at %s expects no loom binaries, so its tarballs complete it",
  async (version) => {
    const tarballOnly = [uploaded(`sample-core-${version}.tgz`)];
    await expect(planReleaseCarrying(version, tarballOnly)).resolves.toMatchObject({
      record: false,
    });
  },
);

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
  // The release guard reads the authoring skill, which sits in the loom tool's package.
  put(root, 'packages/loom/.changes/README.md', '# Change fragments\n');
  put(root, 'packages/loom/package.json', manifest('0.12.0', tool));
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
    { body: { draft: false, make_latest: 'false' }, method: 'PATCH' },
  ]);
});
