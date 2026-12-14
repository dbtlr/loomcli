/*
 * Acceptance plan for a Cargo workspace root and the requirements a cut sets (ADR-0230,
 * docs/toolchain/build.md#loom-build-in-a-rust-package, docs/toolchain/changelog.md). Each case
 * runs through the public commands in-process on a mock process, in a sandbox with a ceiling:
 *
 * 1. The key wins: a package's `[package] workspace` key names its root, whatever the manifests
 *    between hold, for `loom build --facts`, `loom release formula`, and a cut.
 * 2. An excluding root is passed, unless a `members` entry names the package's directory or one
 *    above it (9), and `exclude` holds paths, not patterns.
 * 3. An ancestor's key names the root of a package below it.
 * 4. A key that names no root fails with exit 1 and names both files, before any file changes.
 * 5. A cut sets the requirement of each path dependency on a package it versions, keeping the
 *    operator, in the root's `[workspace.dependencies]`, and writes a prerelease version too.
 * 6. A requirement in another form, an entry with no version or `workspace = true`, a package the
 *    cut does not version, and a registry dependency stay; the other dependency tables are set.
 * 7. A listed member that inherits its version has its requirements set and no version; a member
 *    whose root the cut does not version, and a requirement with an escape, fail with no change.
 * 9. A literal `members` entry that is the package directory or one above it overrides
 *    `exclude`; a pattern does not.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { Program } from '@loomcli/testing';
import { afterEach, expect, test, vi } from 'vite-plus/test';

import { tableOf } from '../src/helpers/cargo-manifest.js';
import { removeRoots, repository } from './fixture.js';
import { run } from './run.js';

// The toolchain's walks up from a fixture stop at the sandbox (see ./ceiling.ts).
vi.mock(import('node:fs'), async (importOriginal) => {
  const { ceiled } = await import('./ceiling.js');
  return ceiled(await importOriginal());
});

afterEach(removeRoots);

/** A repository holding the files, with the changes guide a cut reads. */
function tree(files: Record<string, string>) {
  return repository({
    files: { '.changes/README.md': '# Guide\n', ...files },
    prefix: 'loom-workspace-',
  }).root;
}

function read(root: string, path: string) {
  return readFileSync(join(root, path), 'utf8');
}

/** A fake rustc whose `-vV` reports the host triple, which a release build asks for. */
function rustc(): ReturnType<Program> {
  return { stdout: `rustc 1.92.0\nhost: x86_64-unknown-linux-musl\nrelease: 1.92.0\n` };
}

/** The version and repository `loom build --release --facts` prints in the directory. */
async function facts(root: string, directory: string) {
  const result = await run(['build', '--release', '--facts'], {
    ceiling: root,
    cwd: join(root, directory),
    programs: { rustc },
  });
  expect(result.status).toBe(0);
  const release = tableOf(tableOf(JSON.parse(result.stdout))?.release);
  return { repository: release?.repository, version: release?.version };
}

/** A workspace root at the version, with the other tables given, naming the repository. */
function workspace(version: string, name: string, tables = '') {
  return `[workspace]\n${tables}\n[workspace.package]\nversion = "${version}"\nrepository = "https://github.com/sample/${name}"\n`;
}

/** A member that inherits its version and repository, with the lines given in `[package]`. */
function member(lines = '') {
  return `[package]\nname = "loom-notes"\n${lines}version.workspace = true\nrepository.workspace = true\n`;
}

const mainFile = { 'src/main.rs': 'fn main() {}\n' };

/** The layout of tests 1 and 2: an outer workspace, a nested one, and a member below both. */
function nested(nestedTables: string, memberLines = '') {
  return tree({
    'outer/Cargo.toml': workspace('0.1.0', 'outer'),
    'outer/nested/Cargo.toml': workspace('3.0.0', 'nested', nestedTables),
    'outer/nested/member/.changes/fix.md': '- Fix output.\n',
    'outer/nested/member/Cargo.toml': member(memberLines),
    'outer/nested/member/src/main.rs': mainFile['src/main.rs'],
  });
}

test('a package key names the root: build, formula, and a cut read it, and the nested manifest stays', async () => {
  const root = nested(
    '',
    'workspace = "../.."\ndescription = "Notes"\nhomepage = "https://github.com/sample/outer"\nlicense = "MIT"\n',
  );
  const nestedManifest = read(root, 'outer/nested/Cargo.toml');
  await expect(facts(root, 'outer/nested/member')).resolves.toEqual({
    repository: 'sample/outer',
    version: '0.1.0',
  });
  const checksums = readFileSync(
    new URL('fixtures/release-formula/SHA256SUMS', import.meta.url),
    'utf8',
  );
  const sums = join(root, 'outer/nested/member/SHA256SUMS');
  writeFileSync(sums, checksums);
  const formula = await run(
    ['release', 'formula', '--checksums', 'SHA256SUMS', '--output', 'loom-notes.rb'],
    { ceiling: root, cwd: join(root, 'outer/nested/member') },
  );
  expect(formula).toMatchObject({ status: 0, stderr: '' });
  expect(read(root, 'outer/nested/member/loom-notes.rb')).toContain(
    'https://github.com/sample/outer/releases/download/v0.1.0/',
  );
  const cut = await run(['changelog', 'write', '--date', '2026-10-07'], {
    ceiling: root,
    cwd: join(root, 'outer/nested/member'),
  });
  expect(cut.status).toBe(0);
  expect(read(root, 'outer/Cargo.toml')).toBe(workspace('0.1.1', 'outer'));
  expect(read(root, 'outer/nested/Cargo.toml')).toBe(nestedManifest);
});

test.each([
  ['an exclude that holds the package', 'exclude = ["member"]\n', 'sample/outer', '0.1.0'],
  ['an exclude that holds a directory above it', 'exclude = ["."]\n', 'sample/outer', '0.1.0'],
  ['an exclude pattern, which is no path', 'exclude = ["mem*"]\n', 'sample/nested', '3.0.0'],
  ['no exclude', '', 'sample/nested', '3.0.0'],
])('a root with %s is read as cargo reads it', async (_label, tables, repositoryName, version) => {
  const root = nested(tables);
  await expect(facts(root, 'outer/nested/member')).resolves.toEqual({
    repository: repositoryName,
    version,
  });
});

test("a key on a package above the package names the package's root", async () => {
  const root = tree({
    'outer/Cargo.toml': workspace('0.1.0', 'outer'),
    'outer/nested/Cargo.toml': '[package]\nname = "nested"\nworkspace = ".."\nversion = "9.9.9"\n',
    'outer/nested/deep/Cargo.toml': member(),
    'outer/nested/deep/src/main.rs': mainFile['src/main.rs'],
  });
  await expect(facts(root, 'outer/nested/deep')).resolves.toEqual({
    repository: 'sample/outer',
    version: '0.1.0',
  });
});

test.each([
  ['a directory with no Cargo.toml', { 'plain/.keep': '' }, '../plain'],
  [
    'a manifest with no [workspace] table',
    { 'plain/Cargo.toml': '[package]\nname = "p"\n' },
    '../plain',
  ],
])(
  'a key that names %s fails in build and in a cut and changes no file',
  async (_label, files, key) => {
    const root = tree({
      ...files,
      'pkg/.changes/fix.md': '- Fix output.\n',
      'pkg/Cargo.toml': member(`workspace = "${key}"\n`),
      'pkg/src/main.rs': mainFile['src/main.rs'],
    });
    const manifest = read(root, 'pkg/Cargo.toml');
    const sentence = `${join(root, 'pkg/Cargo.toml')} sets workspace to a directory whose ${join(root, 'plain/Cargo.toml')} is missing or holds no [workspace] table. Point workspace at the workspace root's directory, then run loom again.\n`;
    const programs = { rustc };
    for (const args of [
      ['build', '--release', '--facts'],
      ['changelog', 'write'],
    ]) {
      await expect(run(args, { ceiling: root, cwd: join(root, 'pkg'), programs })).resolves.toEqual(
        { status: 1, stderr: sentence, stdout: '' },
      );
    }
    expect(read(root, 'pkg/Cargo.toml')).toBe(manifest);
    expect(read(root, 'pkg/.changes/fix.md')).toBe('- Fix output.\n');
  },
);

/** The layout of test 9: an inner workspace whose exclude holds `examples`, with the members given. */
function examples(members: string) {
  return tree({
    'outer/Cargo.toml': workspace('0.1.0', 'outer'),
    'outer/inner/Cargo.toml': workspace('3.0.0', 'inner', `${members}exclude = ["examples"]\n`),
    'outer/inner/examples/app/Cargo.toml': member(),
    'outer/inner/examples/app/src/main.rs': mainFile['src/main.rs'],
  });
}

test('a package below a root that excludes it, with no root above, says no root takes it in', async () => {
  const root = tree({
    'ws/Cargo.toml': workspace('0.1.0', 'ws', 'exclude = ["examples"]\n'),
    'ws/examples/demo/Cargo.toml': member(),
    'ws/examples/demo/src/main.rs': 'fn main() {}\n',
  });
  const manifest = join(root, 'ws/examples/demo/Cargo.toml');
  const result = await run(['build', '--release', '--facts'], {
    ceiling: root,
    cwd: join(root, 'ws/examples/demo'),
    programs: { rustc },
  });
  expect(result.status).toBe(1);
  expect(result.stderr).toBe(
    `${manifest} inherits repository from its workspace, but no Cargo.toml at or above it holds a [workspace] table that takes it in. Set repository in [package], add the workspace root, or take the package out of a root's exclude, then run loom again.\n`,
  );
});

test('a literal members entry at or above the package overrides exclude, and a pattern does not', async () => {
  await expect(
    facts(examples('members = ["examples/app"]\n'), 'outer/inner/examples/app'),
  ).resolves.toEqual({ repository: 'sample/inner', version: '3.0.0' });
  const memberAbove = tree({
    'outer/Cargo.toml': workspace('0.1.0', 'outer'),
    'outer/inner/Cargo.toml': workspace(
      '3.0.0',
      'inner',
      'members = ["crates/app"]\nexclude = ["crates/app/sub"]\n',
    ),
    'outer/inner/crates/app/Cargo.toml': `${member()}\n[dependencies]\nsub = { path = "sub" }\n`,
    'outer/inner/crates/app/sub/Cargo.toml': member(),
    'outer/inner/crates/app/sub/src/main.rs': mainFile['src/main.rs'],
  });
  await expect(facts(memberAbove, 'outer/inner/crates/app/sub')).resolves.toEqual({
    repository: 'sample/inner',
    version: '3.0.0',
  });
  await expect(
    facts(examples('members = ["examples/*"]\n'), 'outer/inner/examples/app'),
  ).resolves.toEqual({ repository: 'sample/outer', version: '0.1.0' });
});

/** A requirement on `crates/<name>`, the crate that inherits its version. */
function dependency(name: string, requirement: string) {
  return `${name} = { path = "crates/${name}", version = "${requirement}" }\n`;
}

/** A workspace root at the version whose `[workspace.dependencies]` hold the requirements. */
function requirementRoot(version: string, requirements: Record<string, string>) {
  const dependencies = Object.entries(requirements)
    .map(([name, requirement]) => dependency(name, requirement))
    .join('');
  return `[workspace]\nmembers = ["crates/*"]\n\n[workspace.package]\nversion = "${version}"\n\n[workspace.dependencies]\n${dependencies}serde = { version = "0.1.0" }\n`;
}

const forms = {
  'lib-bare': '0.1.0',
  'lib-caret': '^0.1.0',
  'lib-equals': '=0.1.0',
  'lib-short': '0.1',
  'lib-tilde': '~0.1.0',
};

/** A workspace of the crates `app` and each `forms` library, each inheriting its version. */
function requirementWorkspace(rootManifest: string, files: Record<string, string> = {}) {
  const libraries = Object.fromEntries(
    Object.keys(forms).map((name) => [
      `crates/${name}/Cargo.toml`,
      `[package]\nname = "${name}"\nversion.workspace = true\n`,
    ]),
  );
  return tree({
    'Cargo.toml': rootManifest,
    'crates/app/.changes/feature.tags.md': '- Add tags.\n',
    'crates/app/CHANGELOG.md':
      '# Changelog\n\n## v0.1.0 - 2026-01-01\n\n### Features\n\n- Add output.\n',
    'crates/app/Cargo.toml': '[package]\nname = "app"\nversion.workspace = true\n',
    ...libraries,
    ...files,
  });
}

test('a feature cut sets the version and each path requirement in the root, keeping the operator', async () => {
  const root = requirementWorkspace(requirementRoot('0.1.0', forms));
  const result = await run(['changelog', 'write', '--date', '2026-10-07'], {
    ceiling: root,
    cwd: join(root, 'crates/app'),
  });
  expect(result.status).toBe(0);
  expect(read(root, 'Cargo.toml')).toBe(
    requirementRoot('0.2.0', {
      'lib-bare': '0.2.0',
      'lib-caret': '^0.2.0',
      'lib-equals': '=0.2.0',
      'lib-short': '0.2.0',
      'lib-tilde': '~0.2.0',
    }),
  );
});

test('a prerelease cut writes the prerelease version in the version and the requirements', async () => {
  const root = requirementWorkspace(requirementRoot('0.1.0', forms));
  const result = await run(['changelog', 'write', '--target', '0.3.0-rc.1'], {
    ceiling: root,
    cwd: join(root, 'crates/app'),
  });
  expect(result).toMatchObject({ status: 0, stderr: '' });
  expect(read(root, 'Cargo.toml')).toBe(
    requirementRoot('0.3.0-rc.1', {
      'lib-bare': '0.3.0-rc.1',
      'lib-caret': '^0.3.0-rc.1',
      'lib-equals': '=0.3.0-rc.1',
      'lib-short': '0.3.0-rc.1',
      'lib-tilde': '~0.3.0-rc.1',
    }),
  );
});

test('a dry run writes no requirement', async () => {
  const root = requirementWorkspace(requirementRoot('0.1.0', forms));
  const before = read(root, 'Cargo.toml');
  const result = await run(['changelog', 'write', '--dry-run'], {
    ceiling: root,
    cwd: join(root, 'crates/app'),
  });
  expect(result.status).toBe(0);
  expect(read(root, 'Cargo.toml')).toBe(before);
});

const staysAndSets = `[package]
name = "app"
version.workspace = true

[dependencies]
stays-range = { path = "../lib", version = ">=0.1, <0.3" }
stays-wild = { path = "../lib", version = "0.*" }
stays-inherited = { workspace = true }
stays-pathless = { path = "../lib" }
stays-unversioned = { path = "../other", version = "0.1.0" }
serde = { version = "0.1.0" }
sets-table = { path = "../lib", version = "0.1.0" }

[dependencies.sets-header]
path = "../lib"
version = "0.1.0"

[dev-dependencies]
sets-dev = { path = "../lib", version = "0.1.0" }

[target.'cfg(unix)'.dependencies]
sets-target = { path = "../lib", version = "0.1.0" }
`;

test('a cut leaves what it cannot or need not set and sets the other dependency tables', async () => {
  const root = tree({
    'Cargo.toml': '[workspace]\nmembers = ["crates/*"]\n\n[workspace.package]\nversion = "0.1.0"\n',
    'crates/app/.changes/fix.md': '- Fix output.\n',
    'crates/app/Cargo.toml': staysAndSets,
    'crates/lib/Cargo.toml': '[package]\nname = "lib"\nversion.workspace = true\n',
    'crates/other/Cargo.toml': '[package]\nname = "other"\nversion = "0.1.0"\n',
  });
  const result = await run(['changelog', 'write'], {
    ceiling: root,
    cwd: join(root, 'crates/app'),
  });
  expect(result.status).toBe(0);
  const expected = staysAndSets
    .replace(/(?<head>sets-[a-z]+ = \{ path = "\.\.\/lib", version = ")0\.1\.0/gu, '$<head>0.1.1')
    .replace('version = "0.1.0"\n\n[dev', 'version = "0.1.1"\n\n[dev');
  expect(read(root, 'crates/app/Cargo.toml')).toBe(expected);
  expect(read(root, 'Cargo.toml')).toBe(
    '[workspace]\nmembers = ["crates/*"]\n\n[workspace.package]\nversion = "0.1.1"\n',
  );
});

/** A workspace whose package `crates/tool` lists `../app/Cargo.toml` for its requirements. */
function listedWorkspace(listed: string, appManifest: string, files: Record<string, string> = {}) {
  return tree({
    'Cargo.toml': '[workspace]\nmembers = ["crates/*"]\n\n[workspace.package]\nversion = "0.1.0"\n',
    'crates/app/Cargo.toml': appManifest,
    'crates/lib/Cargo.toml': '[package]\nname = "lib"\nversion.workspace = true\n',
    'crates/tool/.changes/fix.md': '- Fix output.\n',
    'crates/tool/Cargo.toml': '[package]\nname = "tool"\nversion.workspace = true\n',
    'crates/tool/loom.config.json': `${JSON.stringify({ sharedVersion: [listed] })}\n`,
    ...files,
  });
}

const appManifest = (requirement: string) =>
  `[package]\nname = "app"\nversion.workspace = true\n\n[dependencies]\nlib = { path = "../lib", version = ${requirement} }\n`;

test('a listed member that inherits its version has its requirements set and no version', async () => {
  const root = listedWorkspace('../app/Cargo.toml', appManifest('"0.1.0"'));
  const result = await run(['changelog', 'write'], {
    ceiling: root,
    cwd: join(root, 'crates/tool'),
  });
  expect(result.status).toBe(0);
  expect(read(root, 'crates/app/Cargo.toml')).toBe(appManifest('"0.1.1"'));
  expect(read(root, 'Cargo.toml')).toContain('version = "0.1.1"');
});

test('a listed member that inherits from a root the cut does not version is refused before any change', async () => {
  const root = listedWorkspace('../../other/app/Cargo.toml', appManifest('"0.1.0"'), {
    'other/Cargo.toml': '[workspace]\n\n[workspace.package]\nversion = "0.1.0"\n',
    'other/app/Cargo.toml': appManifest('"0.1.0"'),
    'other/lib/Cargo.toml': '[package]\nname = "lib"\nversion.workspace = true\n',
  });
  const before = read(root, 'Cargo.toml');
  await expect(
    run(['changelog', 'write'], { ceiling: root, cwd: join(root, 'crates/tool') }),
  ).resolves.toEqual({
    status: 1,
    stderr:
      'sharedVersion lists ../../other/app/Cargo.toml, which inherits its version from ../../other/Cargo.toml, a root this cut does not version, so list ../../other/Cargo.toml in sharedVersion beside it and cut again.\n',
    stdout: '',
  });
  expect(read(root, 'Cargo.toml')).toBe(before);
  expect(read(root, 'other/app/Cargo.toml')).toBe(appManifest('"0.1.0"'));
});

test('a listed member whose root is listed too is accepted, and one with no root is refused', async () => {
  const other = '[workspace]\n\n[workspace.package]\nversion = "0.1.0"\n';
  const files = {
    'other/Cargo.toml': other,
    'other/app/Cargo.toml': appManifest('"0.1.0"'),
    'other/lib/Cargo.toml': '[package]\nname = "lib"\nversion.workspace = true\n',
  };
  const root = listedWorkspace('../../other/app/Cargo.toml', appManifest('"0.1.0"'), {
    ...files,
    'crates/tool/loom.config.json':
      '{ "sharedVersion": ["../../other/app/Cargo.toml", "../../other/Cargo.toml"] }\n',
  });
  const result = await run(['changelog', 'write'], {
    ceiling: root,
    cwd: join(root, 'crates/tool'),
  });
  expect(result.status).toBe(0);
  expect(read(root, 'other/Cargo.toml')).toBe(other.replace('"0.1.0"', '"0.1.1"'));
  expect(read(root, 'other/app/Cargo.toml')).toBe(appManifest('"0.1.1"'));
});

test('a requirement written with an escape fails the cut, names the manifest and the entry, and changes no file', async () => {
  const root = listedWorkspace('../app/Cargo.toml', appManifest(String.raw`"0\u002e1.0"`));
  const before = read(root, 'Cargo.toml');
  const result = await run(['changelog', 'write'], {
    ceiling: root,
    cwd: join(root, 'crates/tool'),
  });
  expect(result).toEqual({
    status: 1,
    stderr: `${join(root, 'crates/app/Cargo.toml')} writes the version requirement of lib in a form loom cannot set. Write it as a plain string, such as version = "0.1.0", then cut again.\n`,
    stdout: '',
  });
  expect(read(root, 'Cargo.toml')).toBe(before);
  expect(read(root, 'crates/app/Cargo.toml')).toBe(appManifest(String.raw`"0\u002e1.0"`));
  expect(read(root, 'crates/tool/.changes/fix.md')).toBe('- Fix output.\n');
});
