/*
 * Acceptance plan for the Cargo manifest reader, which every command in a Rust package reads
 * `Cargo.toml` through (docs/toolchain/build.md#loom-build-in-a-rust-package, ADR-0223):
 *
 * - The binary targets, as cargo finds them: `[[bin]]` entries, `src/main.rs` under `[package]
 *   name` unless `autobins = false`, and `src/bin/<name>.rs` and `src/bin/<name>/main.rs`.
 * - The release name: the option first, else the one binary target; several targets fail, listing
 *   them and saying to keep one, and none fails too.
 * - The version: `[package] version`, or `[workspace.package] version` in the workspace root above
 *   when the package inherits it, found by walking up for a `Cargo.toml` with `[workspace]`.
 * - The repository, the same way, read as `owner/name`.
 * - Whether the package depends on `loomcli-core`, in any dependency table, a `[target.<cfg>]` one
 *   included, under its own name or renamed.
 * - The version edit: the one string that holds the version changes, and no other byte.
 * - A file that is not valid TOML names its path, the line and column, and the fix.
 */
import { join } from 'node:path';

import { afterEach, expect, test, vi } from 'vite-plus/test';

import {
  cargoBinaryTargets,
  cargoRepository,
  cargoReleaseName,
  cargoVersion,
  dependsOnLoomCore,
  parseCargoManifest,
  readCargoManifest,
  withCargoVersion,
} from '../src/helpers/cargo-manifest.js';
import { put, removeRoots, temporaryRoot } from './fixture.js';

// Ceil the walk up to a workspace root at the sandbox (see ./ceiling.ts).
vi.mock(import('node:fs'), async (importOriginal) => {
  const { ceiled } = await import('./ceiling.js');
  return ceiled(await importOriginal());
});

afterEach(() => {
  removeRoots();
});

/** A package directory holding the manifest and the supplied files. */
function crate(manifest: string, files: Record<string, string> = {}) {
  const root = temporaryRoot('loom-cargo-');
  put(root, 'Cargo.toml', manifest);
  for (const [path, body] of Object.entries(files)) {
    put(root, path, body);
  }
  return root;
}

const notes = '[package]\nname = "notes"\nversion = "1.4.0"\nedition = "2024"\n';

test.each([
  ['src/main.rs alone, named by the package', notes, { 'src/main.rs': '' }, ['notes']],
  [
    'a [[bin]] entry, which names its own target',
    `${notes}\n[[bin]]\nname = "notes-cli"\npath = "src/cli.rs"\n`,
    { 'src/cli.rs': '' },
    ['notes-cli'],
  ],
  [
    'src/bin files and folders beside src/main.rs',
    notes,
    { 'src/bin/alpha.rs': '', 'src/bin/beta/main.rs': '', 'src/main.rs': '' },
    ['notes', 'alpha', 'beta'],
  ],
  [
    'a [[bin]] entry that configures a discovered target, counted once',
    `${notes}\n[[bin]]\nname = "notes"\npath = "src/main.rs"\n`,
    { 'src/main.rs': '' },
    ['notes'],
  ],
  [
    'autobins = false, which discovers nothing',
    notes.replace('edition', 'autobins = false\nedition'),
    { 'src/bin/alpha.rs': '', 'src/main.rs': '' },
    [],
  ],
  ['a library alone', notes, { 'src/lib.rs': '' }, []],
  ['a folder in src/bin without main.rs', notes, { 'src/bin/helpers/mod.rs': '' }, []],
])('the binary targets of %s', (_label, manifest, files, targets) => {
  const root = crate(manifest, files);
  expect(cargoBinaryTargets(readCargoManifest(root))).toEqual(targets);
});

test('the release name is the option, else the one binary target', () => {
  const manifest = readCargoManifest(crate(notes, { 'src/main.rs': '' }));
  expect(cargoReleaseName(manifest, undefined)).toBe('notes');
  expect(cargoReleaseName(manifest, 'alternate')).toBe('alternate');
});

test('several binary targets fail the release name, listing them, whatever the option', () => {
  const root = crate(notes, { 'src/bin/alpha.rs': '', 'src/main.rs': '' });
  const manifest = readCargoManifest(root);
  const sentence = `${join(root, 'Cargo.toml')} has several binary targets, notes and alpha, and a release ships one. Keep one binary target in the package, then run loom again.`;
  expect(() => cargoReleaseName(manifest, undefined)).toThrow(sentence);
  expect(() => cargoReleaseName(manifest, 'alternate')).toThrow(sentence);
});

test('a package with no binary target fails the release name and says to add one', () => {
  const root = crate(notes, { 'src/lib.rs': '' });
  expect(() => cargoReleaseName(readCargoManifest(root), undefined)).toThrow(
    `${join(root, 'Cargo.toml')} has no binary target. Add src/main.rs or a [[bin]] entry, then run loom again.`,
  );
});

test("the version is [package] version, in the package's own manifest", () => {
  const root = crate(notes);
  expect(cargoVersion(readCargoManifest(root))).toMatchObject({
    keys: ['package', 'version'],
    path: join(root, 'Cargo.toml'),
    text: '1.4.0',
  });
});

test('an inherited version is [workspace.package] version in the workspace root above', () => {
  const root = crate(
    '[workspace]\nmembers = ["crates/*"]\n\n[workspace.package]\nversion = "2.1.0"\n',
    {
      'crates/Cargo.toml': '# not a workspace\n[package]\nname = "between"\nversion = "9.9.9"\n',
      'crates/cli/Cargo.toml': '[package]\nname = "cli"\nversion.workspace = true\n',
    },
  );
  expect(cargoVersion(readCargoManifest(join(root, 'crates/cli')))).toMatchObject({
    keys: ['workspace', 'package', 'version'],
    path: join(root, 'Cargo.toml'),
    text: '2.1.0',
  });
});

test('a workspace root that inherits its own [workspace.package] version reads it there', () => {
  const root = crate(
    '[package]\nname = "notes"\nversion = { workspace = true }\n\n[workspace]\n\n[workspace.package]\nversion = "0.3.0"\n',
  );
  expect(cargoVersion(readCargoManifest(root))).toMatchObject({
    keys: ['workspace', 'package', 'version'],
    path: join(root, 'Cargo.toml'),
    text: '0.3.0',
  });
});

test('a package with no version, and an inherited version with no workspace root, fail with a step', () => {
  const versionless = crate('[package]\nname = "notes"\n');
  expect(() => cargoVersion(readCargoManifest(versionless))).toThrow(
    `${join(versionless, 'Cargo.toml')} sets no version in [package]. Set one, such as version = "0.1.0", then run loom again.`,
  );
  const orphan = crate('[package]\nname = "notes"\nversion.workspace = true\n');
  expect(() => cargoVersion(readCargoManifest(orphan))).toThrow(
    `${join(orphan, 'Cargo.toml')} inherits version from its workspace, but no Cargo.toml with [workspace] is at or above it. Set version in [package], or add the workspace root, then run loom again.`,
  );
  const bare = crate('[workspace]\n', {
    'cli/Cargo.toml': '[package]\nname = "cli"\nversion.workspace = true\n',
  });
  expect(() => cargoVersion(readCargoManifest(join(bare, 'cli')))).toThrow(
    `${join(bare, 'Cargo.toml')} sets no version in [workspace.package], which ${join(bare, 'cli/Cargo.toml')} inherits. Set one there, such as version = "0.1.0", then run loom again.`,
  );
});

test.each([
  [
    'a GitHub URL',
    'repository = "https://github.com/acme/notes"',
    { host: 'github.com', kind: 'address', repository: 'acme/notes' },
  ],
  [
    'a git URL',
    'repository = "https://gitlab.com/acme/notes.git"',
    { host: 'gitlab.com', kind: 'address', repository: 'acme/notes' },
  ],
  ['no repository', '', { kind: 'absent' }],
  ['an address with no owner/name', 'repository = "https://example.com/"', { kind: 'unreadable' }],
])('the repository of a package with %s', (_label, line, expected) => {
  const root = crate(`${notes}${line}\n`);
  expect(cargoRepository(readCargoManifest(root))).toEqual(expected);
});

test('an inherited repository is [workspace.package] repository in the workspace root', () => {
  const root = crate(
    '[workspace]\n\n[workspace.package]\nrepository = "https://github.com/acme/tools"\n',
    { 'notes/Cargo.toml': '[package]\nname = "notes"\nrepository.workspace = true\n' },
  );
  expect(cargoRepository(readCargoManifest(join(root, 'notes')))).toEqual({
    host: 'github.com',
    kind: 'address',
    repository: 'acme/tools',
  });
});

test.each([
  ['[dependencies]', '[dependencies]\nloomcli-core = "0.4"\n', true],
  ['[dev-dependencies]', '[dev-dependencies]\nloomcli-core = { version = "0.4" }\n', true],
  ['[build-dependencies]', '[build-dependencies]\nloomcli-core = "0.4"\n', true],
  ['a [target.<cfg>] table', '[target.\'cfg(unix)\'.dependencies]\nloomcli-core = "0.4"\n', true],
  [
    'a renamed dependency',
    '[dependencies]\ncore = { package = "loomcli-core", version = "0.4" }\n',
    true,
  ],
  ['another crate alone', '[dependencies]\nloomcli-plugins = "0.4"\n', false],
  [
    'a key renamed to another crate',
    '[dependencies]\nloomcli-core = { package = "other", version = "1" }\n',
    false,
  ],
  ['[workspace.dependencies] alone', '[workspace.dependencies]\nloomcli-core = "0.4"\n', false],
])(
  'loomcli-core declared in %s decides whether the package depends on core',
  (_label, tables, depends) => {
    const manifest = parseCargoManifest(`${notes}\n${tables}`, '/work/notes/Cargo.toml');
    expect(dependsOnLoomCore(manifest)).toBe(depends);
  },
);

test('a manifest that is not valid TOML names its path, the line and column, and the fix', () => {
  expect(() =>
    parseCargoManifest('[package]\nname = "notes"\nversion = \n', '/work/notes/Cargo.toml'),
  ).toThrow(
    '/work/notes/Cargo.toml is not valid TOML at line 3, column 11, so fix it there and run loom again.',
  );
});

test('the version edit changes the one string that holds the version and keeps every other byte', () => {
  const source = [
    '# version = "1.4.0" in a comment stays',
    '[package]',
    'name = "notes"',
    "version   =   '1.4.0' # the release",
    'description = """',
    'version = "1.4.0"',
    '"""',
    '',
    '[dependencies]',
    'serde = "1.4.0"',
    'other = { version = "1.4.0" }',
    '',
  ].join('\r\n');
  expect(withCargoVersion(source, '/work/notes/Cargo.toml', ['package', 'version'], '1.5.0')).toBe(
    source.replace("'1.4.0' # the", "'1.5.0' # the"),
  );
});

test('the version edit reaches a dotted key and a [workspace.package] version', () => {
  const dotted = 'package.name = "notes"\npackage.version = "0.1.0"\n';
  expect(withCargoVersion(dotted, '/w/Cargo.toml', ['package', 'version'], '0.2.0')).toBe(
    'package.name = "notes"\npackage.version = "0.2.0"\n',
  );
  const root = '[package]\nversion = "0.1.0"\n\n[workspace.package]\nversion = "0.1.0"\n';
  expect(
    withCargoVersion(root, '/w/Cargo.toml', ['workspace', 'package', 'version'], '0.2.0'),
  ).toBe('[package]\nversion = "0.1.0"\n\n[workspace.package]\nversion = "0.2.0"\n');
});

test('a version written in a form the edit cannot reach fails and names the file', () => {
  const escaped = '[package]\nname = "notes"\nversion = "1\\u002E4.0"\n';
  expect(() =>
    withCargoVersion(escaped, '/work/notes/Cargo.toml', ['package', 'version'], '1.5.0'),
  ).toThrow(
    '/work/notes/Cargo.toml writes its version in a form loom cannot set. Write it as a plain string, such as version = "1.4.0", then cut again.',
  );
});
