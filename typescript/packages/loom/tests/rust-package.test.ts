/*
 * Acceptance plan for a Rust package (docs/toolchain/build.md#one-package-directory,
 * docs/toolchain/changelog.md, docs/toolchain/install.md, ADR-0223). Each case runs in-process on
 * a mock process:
 *
 * - The package directory is the nearest directory holding a `package.json` or a `Cargo.toml`, and
 *   a run with neither names both.
 * - The language: the manifest that depends on Loom's core decides, a `[target.<cfg>]` dependency
 *   included; a lone manifest decides by its kind; both depending, or both present and neither
 *   depending, fails naming both files unless `language` in `loom.config.json` settles it, and a
 *   rejected `language` fails with code 2. `loom docs` shows which adapter serves the package.
 * - The configuration lookup stops at `Cargo.toml`, as it stops at `package.json`.
 * - `loom changelog write` sets `[package] version`, or the inheriting workspace root's
 *   `[workspace.package] version`, changing nothing else and writing no `Cargo.lock`.
 *   `sharedVersion` lists `Cargo.toml` files: each sets its own `[package] version`, or is a
 *   workspace root whose `[workspace.package] version` the cut sets; a root with both sets its
 *   `[package] version` alone; a member that inherits, a file at another version, and a file with
 *   no version are refused.
 * - `loom changelog check` runs in a Rust package, and `notes` reads the version from `Cargo.toml`.
 * - `loom release formula` reads the name, version, repository, and metadata from `Cargo.toml`.
 * - `loom docs` and `loom skills export` fail and say they cannot read a Rust application yet.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, expect, test, vi } from 'vite-plus/test';

import { put, removeRoots, repository, temporaryRoot } from './fixture.js';
import { run } from './run.js';

// The toolchain's walks up from a fixture stop at the sandbox (see ./ceiling.ts).
vi.mock(import('node:fs'), async (importOriginal) => {
  const { ceiled } = await import('./ceiling.js');
  return ceiled(await importOriginal());
});

afterEach(removeRoots);

/** A `Cargo.toml` for the crate `notes` at the version, with the tables given after it. */
function cargo(version: string, tables = '') {
  return `[package]\nname = "notes"\nversion = "${version}"\nedition = "2024"\n${tables}`;
}

const coreDependency = '\n[dependencies]\nloomcli-core = "0.4"\n';

/** A directory holding the supplied files, outside any repository. */
function directory(files: Record<string, string>) {
  const root = temporaryRoot('loom-rust-');
  for (const [path, body] of Object.entries(files)) {
    put(root, path, body);
  }
  return root;
}

/** The text of a file under a directory. */
function read(root: string, path: string) {
  return readFileSync(join(root, path), 'utf8');
}

const rustDocs =
  'loom docs cannot read a Rust application yet. Update loom to a release that reads Rust applications, then run loom docs again.\n';

const rustSkills =
  'loom skills export cannot read a Rust application yet. Update loom to a release that reads Rust applications, then run loom skills export again.\n';

/** Which adapter serves the package, as `loom docs` shows it. */
async function docsIn(cwd: string) {
  return await run(['docs', 'reference'], { ceiling: cwd, cwd });
}

test('the package directory is the nearest one with a Cargo.toml, so check runs from src', async () => {
  const root = directory({
    '.changes/fix.md': '- Fix output.\n',
    'Cargo.toml': cargo('1.0.0'),
    'src/main.rs': 'fn main() {}\n',
  });
  await expect(
    run(['changelog', 'check'], { ceiling: root, cwd: join(root, 'src') }),
  ).resolves.toEqual({
    status: 0,
    stderr: '',
    stdout: 'Checked 1 fragment.\n',
  });
});

test('a run with neither manifest at or above it names both and says to run inside a package', async () => {
  const root = directory({ 'notes.txt': '' });
  await expect(run(['changelog', 'check'], { ceiling: root, cwd: root })).resolves.toEqual({
    status: 1,
    stderr: `No package.json or Cargo.toml at or above ${root}. Run loom inside a package directory.\n`,
    stdout: '',
  });
});

test.each([
  ['a Cargo.toml alone', { 'Cargo.toml': cargo('1.0.0') }, 'rust'],
  ['a package.json alone', { 'package.json': '{"name":"notes"}' }, 'typescript'],
  [
    'a Cargo.toml whose [target.<cfg>] table depends on core beside a package.json that does not',
    {
      'Cargo.toml': cargo('1.0.0', '\n[target.\'cfg(unix)\'.dependencies]\nloomcli-core = "0.4"\n'),
      'package.json': '{"name":"notes","devDependencies":{"typescript":"^7.0.0"}}',
    },
    'rust',
  ],
  [
    'a package.json that depends on core beside a native addon Cargo.toml',
    {
      'Cargo.toml': '[package]\nname = "addon"\nversion = "0.1.0"\n',
      'package.json': '{"name":"notes","dependencies":{"@loomcli/core":"0.20.0"}}',
    },
    'typescript',
  ],
  [
    'manifests that cannot decide, settled by language',
    {
      'Cargo.toml': cargo('1.0.0'),
      'loom.config.json': '{ "language": "rust" }',
      'package.json': '{"name":"notes"}',
    },
    'rust',
  ],
  [
    'manifests that both depend on core, settled by language',
    {
      'Cargo.toml': cargo('1.0.0', coreDependency),
      'loom.config.json': '{ "language": "typescript" }',
      'package.json': '{"name":"notes","peerDependencies":{"@loomcli/core":"*"}}',
    },
    'typescript',
  ],
  [
    'a lone Cargo.toml, which language does not change',
    { 'Cargo.toml': cargo('1.0.0'), 'loom.config.json': '{ "language": "typescript" }' },
    'rust',
  ],
])('the language of %s is %s', async (_label, files, language) => {
  const result = await docsIn(directory(files));
  expect(result.status).toBe(1);
  // The Rust adapter refuses `loom docs`, and the TypeScript adapter goes on to read the module.
  expect(result.stderr === rustDocs).toBe(language === 'rust');
});

test.each([
  [
    'both depend on core',
    {
      'Cargo.toml': cargo('1.0.0', coreDependency),
      'package.json': '{"name":"notes","dependencies":{"@loomcli/core":"0.20.0"}}',
    },
    (root: string) =>
      `Both ${root}/package.json and ${root}/Cargo.toml depend on Loom's core, so the package's language is unclear. Set language to typescript or rust in loom.config.json, then run loom again.\n`,
  ],
  [
    'neither depends on core',
    { 'Cargo.toml': cargo('1.0.0'), 'package.json': '{"name":"notes"}' },
    (root: string) =>
      `Neither ${root}/package.json nor ${root}/Cargo.toml depends on Loom's core, so the package's language is unclear. Set language to typescript or rust in loom.config.json, then run loom again.\n`,
  ],
])('a package whose two manifests %s fails, naming both files', async (_label, files, sentence) => {
  const root = directory({ ...files, '.changes/README.md': '# Guide\n' });
  for (const words of [
    ['changelog', 'check'],
    ['docs', 'reference'],
  ]) {
    await expect(run(words, { ceiling: root, cwd: root })).resolves.toEqual({
      status: 1,
      stderr: sentence(root),
      stdout: '',
    });
  }
});

test('a language the schema rejects fails the run with code 2', async () => {
  const root = directory({
    'Cargo.toml': cargo('1.0.0'),
    'loom.config.json': '{ "language": "go" }',
  });
  const result = await run(['changelog', 'check'], { ceiling: root, cwd: root });
  expect(result.status).toBe(2);
  expect(result.stderr).toContain('Configuration value language in loom.config.json:');
});

test('the configuration lookup stops at Cargo.toml, so a file above the package is never read', async () => {
  const root = directory({
    'loom.config.json': '{ "paths": ',
    'notes/.changes/fix.md': '- Fix output.\n',
    'notes/Cargo.toml': cargo('1.0.0'),
  });
  await expect(
    run(['changelog', 'check'], { ceiling: root, cwd: join(root, 'notes/src') }),
  ).resolves.toEqual({ status: 0, stderr: '', stdout: 'Checked 1 fragment.\n' });
});

test('an invalid Cargo.toml fails the command, naming the file, the place, and the fix', async () => {
  const root = directory({ 'Cargo.toml': '[package]\nname = "notes\n' });
  await expect(
    run(['changelog', 'notes', '1.0.0-rc.1'], { ceiling: root, cwd: root }),
  ).resolves.toEqual({
    status: 1,
    stderr: `${root}/Cargo.toml is not valid TOML at line 2, column 14, so fix it there and run loom again.\n`,
    stdout: '',
  });
});

/** A repository whose root is a Rust package with the supplied files committed. */
function rustRepository(files: Record<string, string>) {
  return repository({
    files: { '.changes/README.md': '# Guide\n', ...files },
    prefix: 'loom-rust-',
  }).root;
}

test('write sets [package] version, keeps every other byte, and writes no Cargo.lock', async () => {
  const manifest = cargo(
    '1.4.0',
    '# The version = "1.4.0" above is the release.\n\n[dependencies]\nloomcli-core = "1.4.0"\n',
  );
  const root = rustRepository({ '.changes/fix.md': '- Fix output.\n', 'Cargo.toml': manifest });
  await expect(
    run(['changelog', 'write', '--date', '2026-10-07'], { ceiling: root, cwd: root }),
  ).resolves.toEqual({
    status: 0,
    stderr: '',
    stdout: '## v1.4.1 - 2026-10-07\n\n### Fixes\n\n- Fix output.\n\nNext version: 1.4.1\n',
  });
  expect(read(root, 'Cargo.toml')).toBe(
    manifest.replace('version = "1.4.0"\n', 'version = "1.4.1"\n'),
  );
  expect(existsSync(join(root, 'Cargo.lock'))).toBe(false);
  expect(read(root, 'CHANGELOG.md')).toContain('## v1.4.1 - 2026-10-07');
});

test("write in a member that inherits its version sets the workspace root's [workspace.package] version", async () => {
  const workspace =
    '[workspace]\nmembers = ["crates/*"]\nresolver = "3"\n\n[workspace.package]\nversion = "0.0.0"\nedition = "2024"\n';
  const member = '[package]\nname = "notes"\nversion.workspace = true\nedition.workspace = true\n';
  const root = rustRepository({
    'Cargo.toml': workspace,
    'crates/notes/.changes/feature.tags.md': '- Add tags.\n',
    'crates/notes/Cargo.toml': member,
  });
  const notes = join(root, 'crates/notes');
  const result = await run(['changelog', 'write', '--target', '0.1.0-rc.1'], {
    ceiling: root,
    cwd: notes,
  });
  expect(result).toEqual({
    status: 0,
    stderr: '',
    stdout: 'Next version: 0.1.0-rc.1\n1 fragment stays pending for 0.1.0.\n',
  });
  expect(read(root, 'Cargo.toml')).toBe(workspace.replace('"0.0.0"', '"0.1.0-rc.1"'));
  expect(read(notes, 'Cargo.toml')).toBe(member);
  await expect(
    run(['changelog', 'notes', '0.1.0-rc.1'], { ceiling: root, cwd: notes }),
  ).resolves.toEqual({
    status: 0,
    stderr: '',
    stdout: '### Features\n\n- Add tags.\n',
  });
  const other = await run(['changelog', 'notes', '0.1.0-rc.2'], { ceiling: root, cwd: notes });
  expect(other.status).toBe(1);
  expect(other.stderr).toContain('0.1.0-rc.1');
});

const virtualRoot = '[workspace]\nmembers = ["*"]\n\n[workspace.package]\nversion = "1.4.0"\n';

const bothVersions = `${cargo('1.4.0')}\n[workspace]\n\n[workspace.package]\nversion = "1.4.0"\n`;

/** A repository whose collector crate lists the supplied `sharedVersion` value. */
function sharedRepository(sharedVersion: unknown, files: Record<string, string> = {}) {
  const root = rustRepository({
    'collector/.changes/fix.md': '- Fix output.\n',
    'collector/Cargo.toml': cargo('1.4.0'),
    'collector/loom.config.json': `${JSON.stringify({ sharedVersion })}\n`,
    'hub/Cargo.toml': cargo('1.4.0', '\n[dependencies]\nserde = "1.4.0"\n'),
    'inheriting/Cargo.toml': '[package]\nname = "member"\nversion.workspace = true\n',
    'stale/Cargo.toml': cargo('1.3.0'),
    'tools/Cargo.toml': virtualRoot,
    'versionless/Cargo.toml': '[package]\nname = "versionless"\n',
    ...files,
  });
  return { collector: join(root, 'collector'), root };
}

test('a cut sets each listed [package] version and a listed workspace root its [workspace.package] version', async () => {
  const { collector, root } = sharedRepository([
    '../hub/Cargo.toml',
    '../tools/Cargo.toml',
    'Cargo.toml',
  ]);
  const hub = read(root, 'hub/Cargo.toml');
  const result = await run(['changelog', 'write'], { ceiling: root, cwd: collector });
  expect(result.status).toBe(0);
  expect(read(collector, 'Cargo.toml')).toBe(cargo('1.4.1'));
  expect(read(root, 'hub/Cargo.toml')).toBe(hub.replace('version = "1.4.0"', 'version = "1.4.1"'));
  expect(read(root, 'hub/Cargo.toml')).toContain('serde = "1.4.0"');
  expect(read(root, 'tools/Cargo.toml')).toBe(virtualRoot.replace('"1.4.0"', '"1.4.1"'));
});

test('a listed workspace root with its own [package] version sets that version and leaves [workspace.package] alone', async () => {
  const { collector, root } = sharedRepository(['../both/Cargo.toml'], {
    'both/Cargo.toml': bothVersions,
  });
  const result = await run(['changelog', 'write'], { ceiling: root, cwd: collector });
  expect(result.status).toBe(0);
  expect(read(root, 'both/Cargo.toml')).toBe(
    `${cargo('1.4.1')}\n[workspace]\n\n[workspace.package]\nversion = "1.4.0"\n`,
  );
});

test('a member that inherits from a root with both versions, listing that root, sets both in one file', async () => {
  const root = rustRepository({
    'Cargo.toml': bothVersions,
    'notes/.changes/fix.md': '- Fix output.\n',
    'notes/Cargo.toml': '[package]\nname = "member"\nversion.workspace = true\n',
    'notes/loom.config.json': '{ "sharedVersion": ["../Cargo.toml"] }\n',
  });
  const result = await run(['changelog', 'write'], { ceiling: root, cwd: join(root, 'notes') });
  expect(result.status).toBe(0);
  expect(read(root, 'Cargo.toml')).toBe(bothVersions.replaceAll('"1.4.0"', '"1.4.1"'));
});

test('a member that inherits, listing its own workspace root and itself, sets the root once', async () => {
  const root = rustRepository({
    'Cargo.toml': virtualRoot,
    'notes/.changes/fix.md': '- Fix output.\n',
    'notes/Cargo.toml': '[package]\nname = "member"\nversion.workspace = true\n',
    'notes/loom.config.json': '{ "sharedVersion": ["../Cargo.toml", "Cargo.toml"] }\n',
  });
  const result = await run(['changelog', 'write'], { ceiling: root, cwd: join(root, 'notes') });
  expect(result.status).toBe(0);
  expect(read(root, 'Cargo.toml')).toBe(virtualRoot.replace('"1.4.0"', '"1.4.1"'));
});

test.each([
  [
    'a member that inherits its version',
    '../inheriting/Cargo.toml',
    "sharedVersion lists ../inheriting/Cargo.toml, which inherits its version, so list its workspace root's Cargo.toml in its place and cut again.",
  ],
  [
    'a file at another version',
    '../stale/Cargo.toml',
    'sharedVersion lists ../stale/Cargo.toml, which holds version 1.3.0, not 1.4.0, so correct the entry or the file and cut again.',
  ],
  [
    'a file with no version',
    '../versionless/Cargo.toml',
    'sharedVersion lists ../versionless/Cargo.toml, which sets no version in [package] or [workspace.package], so correct the entry or the file and cut again.',
  ],
  [
    'a missing file',
    '../absent/Cargo.toml',
    'sharedVersion lists ../absent/Cargo.toml, which does not exist, so correct the entry or the file and cut again.',
  ],
])(
  'a cut refuses a sharedVersion entry that is %s and changes no file',
  async (_label, entry, sentence) => {
    const { collector, root } = sharedRepository(['../hub/Cargo.toml', entry]);
    const hub = read(root, 'hub/Cargo.toml');
    for (const flags of [[], ['--dry-run']]) {
      await expect(
        run(['changelog', 'write', ...flags], { ceiling: root, cwd: collector }),
      ).resolves.toEqual({ status: 1, stderr: `${sentence}\n`, stdout: '' });
    }
    expect(read(collector, 'Cargo.toml')).toBe(cargo('1.4.0'));
    expect(read(root, 'hub/Cargo.toml')).toBe(hub);
  },
);

test('a cut refuses a sharedVersion file that is not TOML, naming the entry', async () => {
  const { collector, root } = sharedRepository(['../broken/Cargo.toml'], {
    'broken/Cargo.toml': '[package\n',
  });
  const result = await run(['changelog', 'write'], { ceiling: root, cwd: collector });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(
    'sharedVersion lists ../broken/Cargo.toml, which does not parse:',
  );
  expect(read(collector, 'Cargo.toml')).toBe(cargo('1.4.0'));
});

/** A Rust package ready for a formula: a binary target and its release metadata. */
function formulaPackage(tables = '', files: Record<string, string> = {}) {
  const root = directory({
    'Cargo.toml': [
      '[package]',
      'name = "loom-notes"',
      'version = "1.4.0"',
      'description = "Manage release notes"',
      'homepage = "https://github.com/fixture/loom-notes"',
      'license = "MIT"',
      'repository = "https://github.com/fixture/loom-notes"',
      tables,
    ].join('\n'),
    'release/SHA256SUMS': readFileSync(
      new URL('fixtures/release-formula/SHA256SUMS', import.meta.url),
      'utf8',
    ),
    'src/main.rs': 'fn main() {}\n',
    ...files,
  });
  return root;
}

async function formula(root: string, ...flags: string[]) {
  return await run(
    ['release', 'formula', '--checksums', 'SHA256SUMS', '--output', '../loom-notes.rb', ...flags],
    { ceiling: root, cwd: join(root, 'release') },
  );
}

test("release formula reads the binary target's name, the version, and the repository from Cargo.toml", async () => {
  const root = formulaPackage();
  await expect(formula(root)).resolves.toEqual({
    status: 0,
    stderr: '',
    stdout: 'Wrote the Homebrew formula to ../loom-notes.rb.\n',
  });
  expect(read(root, 'loom-notes.rb')).toBe(
    readFileSync(new URL('fixtures/release-formula/loom-notes.rb', import.meta.url), 'utf8'),
  );
});

test('release formula reads the version, repository, description, homepage, and license a package inherits from its workspace root', async () => {
  const root = directory({
    'Cargo.toml':
      '[workspace]\n\n[workspace.package]\nversion = "1.4.0"\ndescription = "Manage release notes"\nhomepage = "https://github.com/fixture/loom-notes"\nlicense = "MIT"\nrepository = "https://github.com/fixture/loom-notes"\n',
    'notes/Cargo.toml':
      '[package]\nname = "loom-notes"\nversion.workspace = true\ndescription.workspace = true\nhomepage.workspace = true\nlicense.workspace = true\nrepository.workspace = true\n',
    'notes/release/SHA256SUMS': readFileSync(
      new URL('fixtures/release-formula/SHA256SUMS', import.meta.url),
      'utf8',
    ),
    'notes/src/main.rs': 'fn main() {}\n',
  });
  await expect(formula(join(root, 'notes'))).resolves.toMatchObject({ status: 0, stderr: '' });
  expect(read(root, 'notes/loom-notes.rb')).toBe(
    readFileSync(new URL('fixtures/release-formula/loom-notes.rb', import.meta.url), 'utf8'),
  );
});

test('release formula takes --name, then the name key, before the binary target', async () => {
  const sums = readFileSync(
    new URL('fixtures/release-formula/SHA256SUMS', import.meta.url),
    'utf8',
  );
  const root = formulaPackage('', {
    'loom.config.json': '{ "name": "alternate" }',
    'release/SHA256SUMS': sums.replaceAll('loom-notes-', 'alternate-'),
  });
  await expect(formula(root)).resolves.toMatchObject({ status: 0, stderr: '' });
  expect(read(root, 'loom-notes.rb')).toContain('bin.install asset => "alternate"');
  put(root, 'release/SHA256SUMS', sums.replaceAll('loom-notes-', 'other-'));
  await expect(formula(root, '--name', 'other')).resolves.toMatchObject({ status: 0, stderr: '' });
  expect(read(root, 'loom-notes.rb')).toContain('bin.install asset => "other"');
});

test('release formula fails for several binary targets, listing them', async () => {
  const root = formulaPackage('', { 'src/bin/helper.rs': 'fn main() {}\n' });
  await expect(formula(root)).resolves.toEqual({
    status: 1,
    stderr: `${root}/Cargo.toml has several binary targets, loom-notes and helper, and a release ships one. Keep one binary target in the package, then run loom again.\n`,
    stdout: '',
  });
});

test('release formula names Cargo.toml when it names no GitHub repository', async () => {
  const root = directory({
    'Cargo.toml': '[package]\nname = "loom-notes"\nversion = "1.4.0"\n',
    'release/SHA256SUMS': '',
    'src/main.rs': '',
  });
  await expect(formula(root)).resolves.toEqual({
    status: 1,
    stderr:
      'Cargo.toml names no GitHub repository. Set repository in [package] to a GitHub address such as https://github.com/owner/name, then run loom release formula again.\n',
    stdout: '',
  });
});

test('docs and skills export in a Rust package fail and say they cannot read a Rust application yet', async () => {
  const root = directory({ 'Cargo.toml': cargo('1.0.0', coreDependency), 'src/lib.rs': '' });
  await expect(run(['docs', 'reference'], { ceiling: root, cwd: root })).resolves.toEqual({
    status: 1,
    stderr: rustDocs,
    stdout: '',
  });
  await expect(run(['skills', 'export', 'skills'], { ceiling: root, cwd: root })).resolves.toEqual({
    status: 1,
    stderr: rustSkills,
    stdout: '',
  });
  expect(existsSync(join(root, 'reference'))).toBe(false);
});

test('release formula names Cargo.toml when a metadata field is missing', async () => {
  const root = directory({
    'Cargo.toml':
      '[package]\nname = "loom-notes"\nversion = "1.4.0"\nrepository = "https://github.com/fixture/loom-notes"\n',
    'release/SHA256SUMS': '',
    'src/main.rs': '',
  });
  await expect(formula(root)).resolves.toEqual({
    status: 1,
    stderr:
      'Cargo.toml has no text for description. Set that field, then run loom release formula again.\n',
    stdout: '',
  });
});
