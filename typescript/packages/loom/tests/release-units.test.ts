/*
 * Acceptance plan for the two release units, the libraries and the loom tool, which one workspace
 * holds and which release apart. Each case runs the commands against a repository of this one's
 * shape. The cases of one unit alone are in the tests of each command.
 */
import { createHash } from 'node:crypto';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, expect, test, vi } from 'vite-plus/test';

import { commit, git, put, removeRoots, temporaryRoot } from './fixture.js';
import {
  binaryAssets,
  cutTool,
  elsewhere,
  extraLibrary,
  library,
  manifest,
  owner,
  plan,
  planned,
  record,
  tool,
  unitsRepository,
} from './release-helpers.js';
import { run } from './run.js';
import { startServices, stopServices } from './services.js';

afterEach(() => {
  vi.restoreAllMocks();
  stopServices();
  removeRoots();
});

/** Services no case may reach. */
const unreachable = { githubApi: 'http://127.0.0.1:9', registry: 'http://127.0.0.1:9' };

const toolTag = 'loom/v0.23.0';

/** The two libraries as the registry carries them at 0.22.0. */
function publishedLibraries(provenanceCommit: string) {
  return {
    [extraLibrary]: { provenanceCommit, published: true, version: '0.22.0' },
    [library]: { provenanceCommit, published: true, version: '0.22.0' },
  };
}

test('a partly published version finishes from the commit it started at and from no later one', async () => {
  const { root, workspace } = unitsRepository({ libraries: '0.23.0' });
  const started = git(root, ['rev-parse', 'HEAD']);
  const endpoints = await startServices({
    packages: { [library]: { provenanceCommit: started, published: true } },
    repository: owner,
    version: '0.23.0',
  });
  const first = await plan(workspace, endpoints);
  expect(first.status).toBe(0);
  expect(planned(workspace)).toMatchObject({ publish: true, version: '0.23.0' });

  put(root, 'docs/guide.md', '# Guide\n');
  const head = commit(root);
  await expect(plan(workspace, endpoints)).resolves.toMatchObject({
    status: 1,
    stderr: `Version 0.23.0 is partly published from ${started}, and this run would publish the rest from ${head}, so npm would attest two commits for good. Re-run the failed job of the release run at ${started}.\n`,
  });
});

test('a library that joins at a released version waits for the next cut, not for an old run', async () => {
  const { root, workspace } = unitsRepository({ libraries: '0.23.0' });
  const released = git(root, ['rev-parse', 'HEAD']);
  const endpoints = await startServices({
    packages: {
      [extraLibrary]: { provenanceCommit: released, published: true },
      [library]: { provenanceCommit: released, published: true },
    },
    repository: owner,
    tag: { annotated: true, commit: released },
    version: '0.23.0',
  });
  put(workspace, 'packages/joined/package.json', manifest('0.23.0', '@sample/joined'));
  commit(root);
  const result = await plan(workspace, endpoints);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('packages/joined/package.json changed between the cut commit');
  expect(result.stderr).toContain('superseded by the next cut');
  expect(result.stderr).not.toContain('partly published');
});

test('a partly published version whose provenance is not reported yet waits for it', async () => {
  const { workspace } = unitsRepository({ libraries: '0.23.0' });
  const endpoints = await startServices({
    packages: { [library]: { published: true } },
    repository: owner,
    version: '0.23.0',
  });
  await expect(plan(workspace, endpoints)).resolves.toMatchObject({
    status: 1,
    stderr:
      'Version 0.23.0 is partly published, and the registry reports no provenance for it yet, so the commit the rest must come from is unknown. Run the command again once the registry reports its provenance.\n',
  });
});

test('--unit is required and takes libraries or loom alone', async () => {
  const { workspace } = unitsRepository();
  const args = ['release', 'plan', '--repository', owner, '--output', 'plan.json'];
  const missing = await run(args, { cwd: workspace });
  expect(missing.status).toBe(2);
  expect(missing.stderr).toContain('--unit');
  await expect(run([...args, '--unit', 'tool'], { cwd: workspace })).resolves.toMatchObject({
    status: 2,
    stderr: expect.stringContaining('Use libraries or loom.'),
  });
});

test('both units at 0.22.0 with a complete libraries Release plan nothing', async () => {
  const { base, workspace } = unitsRepository();
  const endpoints = await startServices({
    packages: publishedLibraries(base),
    release: {
      // The 0.22.0 Release carries the tool's tarball and binaries beside the libraries' tarballs.
      assets: [
        'sample-core-0.22.0.tgz',
        'sample-extra-0.22.0.tgz',
        'sample-loom-0.22.0.tgz',
        'loom-linux-x64',
        'SHA256SUMS',
      ].map((name, index) => ({ id: index + 1, name, size: 40 })),
      id: 900,
    },
    repository: owner,
    tag: { annotated: true, commit: base },
    version: '0.22.0',
  });
  await expect(plan(workspace, endpoints)).resolves.toMatchObject({ status: 0, stderr: '' });
  expect(planned(workspace)).toMatchObject({
    libraries: [
      { directory: 'packages/core', name: library, published: true },
      { directory: 'packages/extra', name: extraLibrary, published: true },
    ],
    publish: false,
    record: false,
    unit: 'libraries',
    version: '0.22.0',
  });
  await expect(plan(workspace, endpoints, '--unit', 'loom')).resolves.toMatchObject({ status: 0 });
  expect(planned(workspace)).toMatchObject({ publish: false, record: false, unit: 'loom' });
});

test.each(['0.21.3', '0.22.0'])(
  'a tool at %s plans nothing and reads no changelog, registry, or GitHub record',
  async (version) => {
    const { base, workspace } = unitsRepository({ loom: version });
    const fetched = vi.spyOn(globalThis, 'fetch');
    const result = await plan(workspace, unreachable, '--unit', 'loom');
    expect(result).toEqual({
      status: 0,
      stderr: '',
      stdout: `The libraries' releases carried the loom tool through 0.22.0, so ${version} at head ${base} has no release of its own and there is nothing to reconcile.\nPublish: no. Record: no.\n`,
    });
    expect(planned(workspace)).toEqual({
      cutCommit: base,
      head: base,
      libraries: [{ directory: 'packages/loom', name: tool, published: false }],
      notes: '',
      provenanceCommit: null,
      publish: false,
      record: false,
      release: { present: false },
      tag: { commit: null, present: false },
      unit: 'loom',
      version,
    });
    expect(fetched).not.toHaveBeenCalled();
  },
);

test('a tool above 0.22.0 plans from its own changelog and tag, with its binaries, once the libraries are published', async () => {
  const units = unitsRepository();
  const { cut } = await cutTool(units, '--target', '0.23.0');
  const absent = await startServices({
    packages: publishedLibraries(cut),
    repository: owner,
    tagName: toolTag,
    version: '0.23.0',
  });
  const result = await plan(units.workspace, absent, '--unit', 'loom');
  expect(result).toMatchObject({ status: 0, stderr: '' });
  expect(result.stdout).toContain(`Plan ${toolTag} at head ${cut}, cut commit ${cut}.`);
  expect(planned(units.workspace)).toEqual({
    cutCommit: cut,
    head: cut,
    libraries: [{ directory: 'packages/loom', name: tool, published: false }],
    notes: '### Fixes\n\n- Pin the [CLI](docs/guide.md).',
    provenanceCommit: null,
    publish: true,
    record: true,
    release: { present: false },
    tag: { commit: null, present: false },
    unit: 'loom',
    version: '0.23.0',
  });
  const tarballOnly = await startServices({
    packages: { [tool]: { provenanceCommit: cut, published: true } },
    release: { assets: [{ id: 1, name: 'sample-loom-0.23.0.tgz', size: 40 }], id: 900 },
    repository: owner,
    tag: { annotated: true, commit: cut },
    tagName: toolTag,
    version: '0.23.0',
  });
  await expect(plan(units.workspace, tarballOnly, '--unit', 'loom')).resolves.toMatchObject({
    status: 0,
  });
  expect(planned(units.workspace)).toMatchObject({ publish: false, record: true });
});

test('a tool whose libraries the registry lacks is refused, naming them and their version', async () => {
  const units = unitsRepository();
  await cutTool(units, '--target', '0.23.0');
  const endpoints = await startServices({
    packages: {
      [extraLibrary]: { published: false },
      [library]: { published: true, version: '0.21.0' },
    },
    repository: owner,
    tagName: toolTag,
    version: '0.23.0',
  });
  await expect(plan(units.workspace, endpoints, '--unit', 'loom')).resolves.toEqual({
    status: 1,
    stderr: `The registry lacks ${library}, ${extraLibrary} at 0.22.0, the version this loom tool carries, so publish the libraries at 0.22.0 first, then run the command again.\n`,
    stdout: '',
  });
});

test('a cut of each unit in one push plans the libraries for publication and refuses the tool until they are', async () => {
  const units = unitsRepository();
  put(units.workspace, 'packages/core/package.json', manifest('0.23.0'));
  put(units.workspace, 'packages/extra/package.json', manifest('0.23.0', extraLibrary));
  put(units.workspace, 'CHANGELOG.md', '# Changelog\n\n## v0.23.0 - 2026-12-01\n\n- Fix output.\n');
  put(units.loom, 'package.json', manifest('0.23.0', tool));
  put(units.loom, 'CHANGELOG.md', '# Changelog\n\n## v0.23.0 - 2026-12-01\n\n- Pin it.\n');
  commit(units.root);
  const endpoints = await startServices({ packages: {}, repository: owner, version: '0.23.0' });
  await expect(plan(units.workspace, endpoints)).resolves.toMatchObject({ status: 0, stderr: '' });
  const written = planned(units.workspace);
  expect(written).toMatchObject({ publish: true, record: true, unit: 'libraries' });
  await expect(plan(units.workspace, endpoints, '--unit', 'loom')).resolves.toMatchObject({
    status: 1,
    stderr: expect.stringContaining('so publish the libraries at 0.23.0 first'),
  });
  // The refusal writes no plan over the one the libraries have.
  expect(planned(units.workspace)).toEqual(written);
});

test('a tool cut leaves the plan of the libraries as it was, and a libraries cut the plan of the tool', async () => {
  const units = unitsRepository({ loom: '0.23.0' });
  await cutTool(units);
  // A broken tool manifest proves the libraries' plan never reads it.
  put(units.loom, 'package.json', 'not json');
  rmSync(join(units.loom, 'CHANGELOG.md'));
  commit(units.root);
  const libraries = await startServices({
    packages: publishedLibraries(units.base),
    release: { assets: [{ id: 1, name: 'other.zip', size: 40 }], id: 900 },
    repository: owner,
    tag: { annotated: true, commit: units.base },
    version: '0.22.0',
  });
  await expect(plan(units.workspace, libraries)).resolves.toMatchObject({ status: 0, stderr: '' });
  expect(planned(units.workspace)).toMatchObject({
    cutCommit: units.base,
    publish: false,
    record: false,
    version: '0.22.0',
  });

  const other = unitsRepository({ loom: '0.23.0' });
  const { cut } = await cutTool(other);
  put(other.workspace, 'packages/core/package.json', manifest('0.23.0'));
  put(other.workspace, 'packages/extra/package.json', manifest('0.23.0', extraLibrary));
  rmSync(join(other.workspace, 'CHANGELOG.md'));
  commit(other.root);
  const published = await startServices({
    packages: { [tool]: { provenanceCommit: cut, published: true } },
    release: { assets: [{ id: 1, name: 'other.zip', size: 40 }], id: 900 },
    repository: owner,
    tag: { annotated: true, commit: cut },
    tagName: 'loom/v0.23.1',
    version: '0.23.1',
  });
  await expect(plan(other.workspace, published, '--unit', 'loom')).resolves.toMatchObject({
    status: 0,
    stderr: '',
  });
  expect(planned(other.workspace)).toMatchObject({
    cutCommit: cut,
    publish: false,
    record: false,
    version: '0.23.1',
  });
});

test('a library change after the tool cut refuses the tool, whose bundle carries library code', async () => {
  const units = unitsRepository();
  await cutTool(units, '--target', '0.23.0');
  put(units.workspace, 'packages/core/index.js', 'export const value = 2;\n');
  commit(units.root);
  const endpoints = await startServices({
    packages: publishedLibraries(elsewhere),
    repository: owner,
    tagName: toolTag,
    version: '0.23.0',
  });
  const result = await plan(units.workspace, endpoints, '--unit', 'loom');
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('packages/core/index.js changed between the cut commit');
});

test('a cut of the libraries leaves the tool as it was, and tool sources stay out of its material report', async () => {
  const { base, loom, root, workspace } = unitsRepository({ loom: '0.23.0' });
  put(loom, 'CHANGELOG.md', '# Changelog\n');
  put(loom, 'src/main.ts', 'export const changed = true;\n');
  put(loom, '.changes/tool.md', '- Fix the tool.\n');
  put(root, 'rust/skills/loom-rust/SKILL.md', '# Changed\n');
  put(workspace, '.changes/fix.md', '- Fix output.\n');
  commit(root);
  const before = git(root, ['rev-parse', 'HEAD:typescript/packages/loom']);
  const cut = await run(['release', 'cut', '--date', '2026-12-01'], { cwd: workspace });
  expect(cut).toEqual({
    status: 0,
    stderr: '',
    stdout: `## v0.22.1 - 2026-12-01\n\n### Fixes\n\n- Fix output.\n\nNo material changes: ${library}, ${extraLibrary}.\n\n`,
  });
  commit(root);
  expect(git(root, ['rev-parse', 'HEAD:typescript/packages/loom'])).toBe(before);
  expect(git(root, ['diff', '--name-only', base, 'HEAD', '--', 'typescript/packages/core'])).toBe(
    'typescript/packages/core/package.json',
  );
});

test.each(['../install.sh', 'scripts/build-loom.mjs', 'tsconfig.json'])(
  'a change to the shared input %s counts as material to every library',
  async (path) => {
    const { root, workspace } = unitsRepository();
    put(workspace, path, '# changed\n');
    put(workspace, '.changes/fix.md', '- Fix output.\n');
    commit(root);
    const cut = await run(['release', 'cut', '--dry-run'], { cwd: workspace });
    expect(cut.status).toBe(0);
    expect(cut.stdout).not.toContain('No material changes');
  },
);

/** The guard over an ordinary pull request, run from the workspace directory. */
async function guard(workspace: string, base: string, ...args: string[]) {
  return await run(['pr', 'check', '--base', base, '--title', 'Fix output', ...args], {
    cwd: workspace,
  });
}

const passed = { status: 0, stderr: '', stdout: 'PR checks passed.\n' };

const libraryFragment = '.changes/fix.md';
const toolFragment = 'packages/loom/.changes/fix.md';

test.each([
  ['a tool source', ['packages/loom/src/main.ts'], [toolFragment]],
  ['the installer', ['../install.sh'], [toolFragment]],
  ['the build of the tool', ['scripts/build-loom.mjs'], [toolFragment]],
  ['the Rust skill', ['../rust/skills/loom-rust/SKILL.md'], [toolFragment]],
  ['a library source', ['packages/core/index.js'], [libraryFragment]],
  ['a shared build file', ['tsconfig.json'], [libraryFragment]],
  ['a workflow', ['../.github/workflows/ci.yml'], [libraryFragment]],
  [
    'a source of each unit',
    ['packages/core/index.js', 'packages/loom/src/main.ts'],
    [libraryFragment, toolFragment],
  ],
])(
  'a PR that changes %s needs a fragment of each unit it affects',
  async (_label, paths, needed) => {
    const { base, root, workspace } = unitsRepository();
    for (const path of paths) {
      put(workspace, path, '// changed\n');
    }
    // The other unit's fragment satisfies nothing.
    for (const other of [libraryFragment, toolFragment].filter((each) => !needed.includes(each))) {
      put(workspace, other, '- Fix output.\n');
    }
    commit(root);
    const refused = await guard(workspace, base);
    expect(refused.status).toBe(1);
    const folders = needed.map((path) => path.replace('fix.md', ''));
    expect(refused.stderr.trimEnd().split('\n')).toEqual(
      folders.map((folder) => expect.stringContaining(`Add the fragment to ${folder} or`)),
    );
    await expect(guard(workspace, base, '--label', 'skip-changelog')).resolves.toEqual(passed);
    for (const path of needed) {
      put(workspace, path, '- Fix output.\n');
    }
    commit(root);
    await expect(guard(workspace, base)).resolves.toEqual(passed);
  },
);

test('an invalid tool fragment fails a documentation-only PR, even with skip-changelog', async () => {
  const { base, root, workspace } = unitsRepository();
  put(workspace, 'packages/loom/.changes/breaking.pin.md', '- Break the pin.\n');
  commit(root);
  await expect(guard(workspace, base, '--label', 'skip-changelog')).resolves.toMatchObject({
    status: 1,
    stderr: expect.stringContaining('packages/loom/.changes/breaking.pin.md'),
  });
});

test('an ordinary PR keeps the version of each unit, which may differ', async () => {
  const { base, root, workspace } = unitsRepository({ loom: '0.23.0' });
  put(workspace, 'packages/loom/package.json', manifest('0.23.1', tool));
  commit(root);
  await expect(guard(workspace, base, '--label', 'skip-changelog')).resolves.toEqual({
    status: 1,
    stderr: 'packages/loom/package.json: ordinary PR version must stay 0.23.0.\n',
    stdout: '',
  });
  put(workspace, 'packages/loom/package.json', manifest('0.23.0', tool));
  put(root, 'docs/guide.md', '# Guide\n');
  commit(root);
  await expect(guard(workspace, base)).resolves.toEqual(passed);
});

/** The guard over a release pull request whose title names the tag. */
async function releaseGuard(workspace: string, base: string, tag: string) {
  return await run(
    ['pr', 'check', '--base', base, '--title', `chore(release): Release ${tag} - Improve output`],
    { cwd: workspace },
  );
}

test('the first tool cut the public command writes passes, with library fragments pending', async () => {
  const units = unitsRepository();
  put(units.workspace, libraryFragment, '- Fix a library.\n');
  const { base } = await cutTool(units, '--target', '0.23.0');
  await expect(releaseGuard(units.workspace, base, toolTag)).resolves.toEqual(passed);
});

test("a tool cut may also change the Cargo launcher's manifest and the Rust lockfile, and nothing beside them", async () => {
  const units = unitsRepository();
  const { base } = await cutTool(units, '--target', '0.23.0');
  put(units.root, 'rust/launcher/Cargo.toml', '[package]\nversion = "0.23.0"\n');
  put(units.root, 'rust/Cargo.lock', 'version = 4\n');
  commit(units.root);
  await expect(releaseGuard(units.workspace, base, toolTag)).resolves.toEqual(passed);

  put(units.root, 'rust/launcher/src/lib.rs', '//! The launcher.\n');
  commit(units.root);
  await expect(releaseGuard(units.workspace, base, toolTag)).resolves.toMatchObject({
    status: 1,
    stderr: expect.stringContaining('../rust/launcher/src/lib.rs'),
  });
});

test('a later tool cut with a narrative passes, and an edit to its section or history does not', async () => {
  const units = unitsRepository({ loom: '0.23.0' });
  const earlier =
    '# Changelog\n\nThe tool.\n\n## v0.23.0 - 2026-11-01\n\n### Fixes\n\n- Earlier.\n';
  put(units.loom, 'CHANGELOG.md', earlier);
  put(units.loom, '.changes/feature.zeta.md', '- Add zeta.\n');
  commit(units.root);
  put(units.loom, '.changes/alpha.md', '- Fix alpha.\n');
  commit(units.root);
  const narrative = join(temporaryRoot('loom-narrative-'), 'narrative.md');
  writeFileSync(narrative, 'The tool pins its libraries.\n');
  const { base } = await cutTool(units, '--narrative', narrative);
  const tag = 'loom/v0.24.0';
  await expect(releaseGuard(units.workspace, base, tag)).resolves.toEqual(passed);
  const written = readFileSync(join(units.loom, 'CHANGELOG.md'), 'utf8');
  for (const [edited, sentence] of [
    [
      written.replace('- Fix alpha.', '- Fix something else.'),
      'must contain the compiler output for the consumed fragments.',
    ],
    [
      written.replace('- Earlier.', '- Rewritten.'),
      'must preserve its introduction and earlier releases.',
    ],
  ] as const) {
    put(units.loom, 'CHANGELOG.md', edited);
    commit(units.root);
    await expect(releaseGuard(units.workspace, base, tag)).resolves.toEqual({
      status: 1,
      stderr: `packages/loom/CHANGELOG.md ${sentence}\n`,
      stdout: '',
    });
  }
});

test.each([
  [
    'a source file',
    'packages/loom/src/main.ts',
    'export const changed = true;\n',
    'packages/loom/src/main.ts: outside the release cut',
  ],
  [
    "a library's version",
    'packages/core/package.json',
    manifest('0.23.0'),
    'Publishable library versions must match.',
  ],
  ['the lockfile', 'pnpm-lock.yaml', 'lockfileVersion: "9.1"\n', 'pnpm-lock.yaml: outside'],
  ["the libraries' changelog", 'CHANGELOG.md', '# Changelog\n', 'CHANGELOG.md: outside'],
  [
    'another manifest field',
    'packages/loom/package.json',
    JSON.stringify({ name: tool, private: false, version: '0.23.0' }),
    'packages/loom/package.json: release cuts change only the version field.',
  ],
  [
    'a pending tool fragment',
    'packages/loom/.changes/left.md',
    '- Left behind.\n',
    'No fragments may remain in packages/loom/.changes/',
  ],
  [
    'another title version',
    'packages/loom/package.json',
    manifest('0.24.0', tool),
    'must carry title version 0.23.0',
  ],
])('a tool release PR that also changes %s fails', async (_label, path, body, sentence) => {
  const units = unitsRepository();
  const { base } = await cutTool(units, '--target', '0.23.0');
  put(units.workspace, path, body);
  commit(units.root);
  await expect(releaseGuard(units.workspace, base, toolTag)).resolves.toMatchObject({
    status: 1,
    stderr: expect.stringContaining(sentence),
  });
});

test('a tool release PR requires the tag of the libraries it carries, a skill at their version, and its own tag absent', async () => {
  const untagged = unitsRepository();
  const first = await cutTool(untagged, '--target', '0.23.0');
  git(untagged.root, ['tag', '-d', 'typescript/v0.22.0']);
  await expect(releaseGuard(untagged.workspace, first.base, toolTag)).resolves.toEqual({
    status: 1,
    stderr:
      'This clone has no tag typescript/v0.22.0, the version of the libraries the loom tool carries. Run git fetch --tags, and if the tag is still absent, release the libraries first.\n',
    stdout: '',
  });

  const stale = unitsRepository({ skill: '0.21.0' });
  const second = await cutTool(stale, '--target', '0.23.0');
  await expect(releaseGuard(stale.workspace, second.base, toolTag)).resolves.toMatchObject({
    status: 1,
    stderr: expect.stringContaining('carries metadata.version 0.21.0, not 0.22.0'),
  });

  const tagged = unitsRepository();
  const third = await cutTool(tagged, '--target', '0.23.0');
  git(tagged.root, ['tag', toolTag]);
  await expect(releaseGuard(tagged.workspace, third.base, toolTag)).resolves.toEqual({
    status: 1,
    stderr: `Tag ${toolTag} already exists, so cut a version no tag names with loom changelog write --target <version>.\n`,
    stdout: '',
  });
});

test('a tool release PR below the minimum of its fragments fails', async () => {
  const units = unitsRepository({ loom: '0.23.0' });
  put(units.loom, '.changes/feature.pin.md', '- Add a pin.\n');
  const { base } = await cutTool(units);
  put(units.workspace, 'packages/loom/package.json', manifest('0.23.1', tool));
  const written = readFileSync(join(units.loom, 'CHANGELOG.md'), 'utf8');
  put(units.loom, 'CHANGELOG.md', written.replace('v0.24.0', 'v0.23.1'));
  commit(units.root);
  await expect(releaseGuard(units.workspace, base, 'loom/v0.23.1')).resolves.toMatchObject({
    status: 1,
    stderr: expect.stringContaining('at least 0.24.0'),
  });
});

test('a libraries release PR passes with tool fragments pending, and cannot consume one', async () => {
  const { loom, root, workspace } = unitsRepository({ loom: '0.23.0', skill: '0.22.1' });
  put(loom, '.changes/tool.md', '- Fix the tool.\n');
  put(workspace, libraryFragment, '- Fix output.\n');
  const base = commit(root);
  await expect(run(['release', 'cut'], { cwd: workspace })).resolves.toMatchObject({ status: 0 });
  commit(root);
  await expect(releaseGuard(workspace, base, 'typescript/v0.22.1')).resolves.toEqual(passed);
  rmSync(join(loom, '.changes/tool.md'));
  commit(root);
  await expect(releaseGuard(workspace, base, 'typescript/v0.22.1')).resolves.toMatchObject({
    status: 1,
    stderr: expect.stringContaining('packages/loom/.changes/tool.md: outside the release cut'),
  });
});

test('a release title names one of the two tags in full', async () => {
  const { base, workspace } = unitsRepository();
  for (const tag of ['v0.23.0', 'rust/v0.23.0', 'loom/0.23.0', 'loom/v1.0.0']) {
    await expect(releaseGuard(workspace, base, tag)).resolves.toMatchObject({
      status: 1,
      stderr: expect.stringContaining('Expected release title'),
    });
  }
});

/** The files of a folder `--binaries` names: the six binaries and their `SHA256SUMS`. */
function binaryFolder(folder: string) {
  const names = binaryAssets.slice(0, -1);
  const sums = names.map((name) => {
    put(folder, name, `${name} bytes`);
    return `${createHash('sha256').update(`${name} bytes`).digest('hex')}  ${name}\n`;
  });
  put(folder, 'SHA256SUMS', sums.join(''));
}

test("the tool's record needs --binaries and creates the latest Release at its own tag", async () => {
  const units = unitsRepository();
  const { cut } = await cutTool(units, '--target', '0.23.0');
  const endpoints = await startServices({
    packages: { [tool]: { provenanceCommit: cut, published: true } },
    repository: owner,
    tagName: toolTag,
    version: '0.23.0',
  });
  await expect(plan(units.workspace, endpoints, '--unit', 'loom')).resolves.toMatchObject({
    status: 0,
  });
  await expect(record(units.workspace, endpoints)).resolves.toEqual({
    status: 1,
    stderr:
      'The Release of the loom unit carries the loom binaries, so name the folder that holds them and their SHA256SUMS with --binaries.\n',
    stdout: '',
  });
  await expect(endpoints.writes()).resolves.toEqual([]);
  binaryFolder(join(units.workspace, 'binaries'));
  await expect(
    record(units.workspace, endpoints, undefined, '--binaries', 'binaries'),
  ).resolves.toMatchObject({ status: 0, stderr: '' });
  const writes = await endpoints.writes();
  expect(writes.slice(0, 3)).toMatchObject([
    { body: { object: cut, tag: toolTag } },
    { body: { ref: `refs/tags/${toolTag}` } },
    { body: { draft: true, name: toolTag, tag_name: toolTag } },
  ]);
  expect(writes.slice(3, -1).map(({ name }) => name)).toEqual([
    'sample-loom-0.23.0.tgz',
    ...binaryAssets,
  ]);
  expect(writes.at(-1)).toMatchObject({
    body: { draft: false, make_latest: 'true' },
    method: 'PATCH',
  });
});

test('a plan reads a complete draft as an absent Release, and as recorded once it is published', async () => {
  const units = unitsRepository();
  const { cut } = await cutTool(units, '--target', '0.23.0');
  const endpoints = await startServices({
    packages: { [tool]: { provenanceCommit: cut, published: true } },
    refuseWrite: 12,
    repository: owner,
    tagName: toolTag,
    version: '0.23.0',
  });
  binaryFolder(join(units.workspace, 'binaries'));
  await plan(units.workspace, endpoints, '--unit', 'loom');
  await record(units.workspace, endpoints, undefined, '--binaries', 'binaries');
  await expect(endpoints.published()).resolves.toMatchObject({ release: { draft: true } });
  await plan(units.workspace, endpoints, '--unit', 'loom');
  expect(planned(units.workspace)).toMatchObject({ record: true, release: { present: false } });
  await record(units.workspace, endpoints, undefined, '--binaries', 'binaries');
  await plan(units.workspace, endpoints, '--unit', 'loom');
  expect(planned(units.workspace)).toMatchObject({ record: false, release: { present: true } });
});

test("the libraries' record refuses --binaries and never creates the latest Release", async () => {
  const { base, workspace } = unitsRepository();
  const endpoints = await startServices({
    packages: publishedLibraries(base),
    repository: owner,
    version: '0.22.0',
  });
  await expect(plan(workspace, endpoints)).resolves.toMatchObject({ status: 0 });
  binaryFolder(join(workspace, 'binaries'));
  await expect(record(workspace, endpoints, undefined, '--binaries', 'binaries')).resolves.toEqual({
    status: 1,
    stderr:
      'The Release of the libraries unit carries no loom binaries, so run the command again without --binaries.\n',
    stdout: '',
  });
  await expect(endpoints.writes()).resolves.toEqual([]);
  await expect(record(workspace, endpoints)).resolves.toMatchObject({ status: 0, stderr: '' });
  const writes = await endpoints.writes();
  expect(writes[2]).toMatchObject({ body: { draft: true, name: 'typescript/v0.22.0' } });
  expect(writes.at(-1)).toMatchObject({ body: { draft: false, make_latest: 'false' } });
  expect(writes.slice(3, -1).map(({ name }) => name)).toEqual([
    'sample-core-0.22.0.tgz',
    'sample-extra-0.22.0.tgz',
  ]);
});
