/*
 * Acceptance plan for loom init in a Rust package (docs/toolchain/init.md, A Rust package).
 * Each case runs in-process on a mock process whose `cargo` is a script that records
 * each call and, for `cargo add`, adds the crates to `Cargo.toml` as cargo would. It is proven when
 * those runs produce these results:
 *
 * - The language. In an empty directory `--language rust` writes a new `Cargo.toml` named for the
 *   directory, at version 0.0.0 and the 2024 edition, and no `package.json` or `loom.config.json`;
 *   a directory name cargo refuses fails before anything is written. In a directory that is
 *   neither empty nor in a package, off a terminal it fails and names `cargo init`, and at a
 *   terminal the accepted offer creates a `Cargo.toml`. In a package the manifest decides, and a
 *   `--language` that disagrees fails with code 2 and writes nothing.
 * - TypeScript's pieces. `--linter`, `--test-runner`, and `--only tsconfig` in a Rust package fail
 *   with code 2 and write nothing.
 * - Full init pins the running CLI once in the standalone or workspace manifest, keeping
 *   authored TOML and existing pins. Invalid pins fail before a write. Partial runs never pin.
 * - The piece `package`. Init runs `cargo add loomcli-core` and `cargo add --dev loomcli-testing` for only the crates the package does not declare in any dependency table, a
 *   `[target.<cfg>]` table or a renamed dependency included, and prints one line for each crate it
 *   adds. A run whose pieces leave out `package` runs no cargo. A missing cargo, or a `cargo add`
 *   that fails, fails with code 1 in Loom's words.
 * - The scaffold files sit where cargo finds them: `src/application.rs` beside the library root,
 *   the library root at `[lib] path` or `src/lib.rs`, the entry at each binary target's path or
 *   `src/main.rs`, and the assembly-check test in `tests/`. An existing `src/main.rs` or
 *   `src/lib.rs` is kept, and a package whose only binary is `src/bin/<name>.rs` gets no
 *   `src/main.rs`.
 * - The managed files. `clippy.toml` carries init's header and names each process call core owns
 *   with the host member to use instead; an edited one draws the drift warning, and `--force`
 *   re-renders it. The piece `skill` writes the changelog skill, the one text both adapters
 *   render, and `loom-rust`, the Rust authoring skill, each with its link under `.claude/skills/`,
 *   and never the TypeScript authoring skill. An unedited managed file under
 *   `loom-rust` that the running `loom` does not render is removed, and a drifted one stays with
 *   the warning.
 *   `install.sh` reads the release name from the binary target and the repository from
 *   `Cargo.toml`.
 */
import { existsSync, mkdirSync, readFileSync, readlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { mockProcess } from '@loomcli/testing';
import type { Program, ProgramCall } from '@loomcli/testing';
import { afterEach, expect, test, vi } from 'vite-plus/test';

import { loom } from '../src/application.js';
import { rustAuthoringSkill, rustSkillFolderFiles } from '../src/content/authoring-skill.js';
import { changelogSkill } from '../src/content/changelog-skill.js';
import { fragmentGuide } from '../src/content/fragment-guide.js';
import { installerScript } from '../src/content/installer-script.js';
import {
  cargoManifest,
  clippyConfig,
  rustApplicationModule,
  rustAssemblyTest,
  rustEntry,
  rustLibraryRoot,
} from '../src/content/rust-scaffold.js';
import { loomVersion } from '../src/helpers/loom-version.js';
import { renderManaged } from '../src/helpers/managed.js';
import { put, removeRoots, temporaryRoot } from './fixture.js';
import { snapshot } from './package.js';

// Ceil the toolchain's walks up from a fixture at the sandbox (see ./ceiling.ts).
vi.mock(import('node:fs'), async (importOriginal) => {
  const { ceiled } = await import('./ceiling.js');
  return ceiled(await importOriginal());
});

afterEach(removeRoots);

/** A `cargo` script that adds each crate `cargo add` names to `Cargo.toml`, recording each call. */
function fakeCargo(calls: string[][]): Program {
  return (call: ProgramCall) => {
    calls.push([...call.args]);
    const [verb, ...rest] = call.args;
    if (verb !== 'add') {
      return { code: 101, stderr: `error: no such command: \`${String(verb)}\`\n` };
    }
    const table = rest.includes('--dev') ? 'dev-dependencies' : 'dependencies';
    const crates = rest.filter((arg) => !arg.startsWith('-'));
    const path = join(call.cwd, 'Cargo.toml');
    const lines = crates.map((crate) => `${crate} = "0.1.0"\n`).join('');
    const text = readFileSync(path, 'utf8');
    // As cargo does, refuse a manifest that has no target to build.
    const targets = ['src/lib.rs', 'src/main.rs'].some((file) => existsSync(join(call.cwd, file)));
    if (!targets && !/^\[(?:lib|\[bin\])\]/mu.test(text)) {
      return { code: 101, stderr: 'error: no targets specified in the manifest\n' };
    }
    const heading = `[${table}]\n`;
    writeFileSync(
      path,
      text.includes(heading)
        ? text.replace(heading, `${heading}${lines}`)
        : `${text}\n${heading}${lines}`,
    );
    const adding = crates.map((crate) => `      Adding ${crate} v0.1.0 to ${table}\n`);
    return { stderr: adding.join('') };
  };
}

/** One `loom` run in the directory with the cargo script, off a terminal unless keys are given. */
async function runLoom(
  cwd: string,
  argv: string[],
  options: { cargo?: Program; keys?: string[] } = {},
) {
  const calls: string[][] = [];
  const cargo = options.cargo ?? fakeCargo(calls);
  const mock = mockProcess({
    argv,
    ceiling: cwd,
    cwd,
    programs: { cargo },
    ...(options.keys === undefined
      ? {}
      : { terminal: { columns: 80, keys: options.keys, rows: 24 } }),
  });
  const status = await loom.run({ process: mock });
  return { calls, status, stderr: mock.stderr.text, stdout: mock.stdout.text };
}

/** An empty directory with the supplied name. */
function emptyDirectory(name = 'notes') {
  const directory = join(temporaryRoot('loom-init-rust-'), name);
  mkdirSync(directory);
  return directory;
}

/** A directory holding the supplied files. */
function directoryWith(files: Record<string, string>, name = 'notes') {
  const directory = emptyDirectory(name);
  for (const [path, body] of Object.entries(files)) {
    put(directory, path, body);
  }
  return directory;
}

/** The text of a file under a directory. */
function read(directory: string, path: string) {
  return readFileSync(join(directory, path), 'utf8');
}

/** A `Cargo.toml` for the crate `notes`, with the tables given after its `[package]`. */
function cargoToml(tables = '') {
  return `[package]\nname = "notes"\nversion = "0.1.0"\nedition = "2024"\n${tables}`;
}

/** Every Loom crate declared, so a run calls no cargo. */
const allCrates =
  '\n[dependencies]\nloomcli-core = "0.1"\n\n[dev-dependencies]\nloomcli-testing = "0.1"\n';

/** A Rust package that declares every Loom crate, so init runs no cargo, with the files given. */
function rustPackage(files: Record<string, string> = {}, tables = allCrates) {
  return directoryWith({ 'Cargo.toml': cargoToml(tables), ...files });
}

const guidePath = '.changes/README.md';
const skillPath = '.agents/skills/loom-changelog/SKILL.md';
const skillLink = 'Linked .claude/skills/loom-changelog to ../../.agents/skills/loom-changelog.';
const rustFolder = '.agents/skills/loom-rust';
const rustLink = 'Linked .claude/skills/loom-rust to ../../.agents/skills/loom-rust.';

/** The Rust authoring skill's files as the running `loom` renders them, read from the source folder. */
const rustFiles = rustAuthoringSkill();

/** The lines init prints when it writes the whole Rust authoring skill and links it. */
const rustSkillLines = [...rustFiles.map(({ path }) => `Wrote ${rustFolder}/${path}.`), rustLink];
const testPath = 'tests/application.rs';

/** The warning a package that names no GitHub repository draws for the installer script. */
const noRepository =
  'warning: install.sh was not written because Cargo.toml names no GitHub repository. Set repository in its [package] table to a GitHub address such as https://github.com/owner/name, then run loom init again.\n';

test('in an empty directory --language rust scaffolds a new Rust application and its managed files, writing the targets before cargo add', async () => {
  const directory = emptyDirectory();
  const result = await runLoom(directory, ['init', '--language', 'rust']);
  expect(result).toEqual({
    calls: [
      ['add', 'loomcli-core'],
      ['add', '--dev', 'loomcli-testing'],
    ],
    status: 0,
    stderr: noRepository,
    stdout: [
      'Wrote Cargo.toml.',
      'Added package.metadata.loom.cli-version to Cargo.toml.',
      'Wrote src/application.rs.',
      'Wrote src/lib.rs.',
      'Wrote src/main.rs.',
      `Wrote ${testPath}.`,
      'Added dependencies.loomcli-core to Cargo.toml.',
      'Added dev-dependencies.loomcli-testing to Cargo.toml.',
      'Wrote clippy.toml.',
      `Wrote ${guidePath}.`,
      `Wrote ${skillPath}.`,
      skillLink,
      ...rustSkillLines,
      '',
    ].join('\n'),
  });
  expect(read(directory, 'Cargo.toml')).toContain(cargoManifest('notes'));
  expect(read(directory, 'Cargo.toml')).toContain(
    `[package.metadata.loom]\ncli-version = "${loomVersion}"\n`,
  );
  expect(read(directory, 'src/application.rs')).toBe(rustApplicationModule('notes'));
  expect(read(directory, 'src/lib.rs')).toBe(rustLibraryRoot);
  expect(read(directory, 'src/main.rs')).toBe(rustEntry('notes'));
  expect(read(directory, testPath)).toBe(rustAssemblyTest('notes'));
  expect(read(directory, 'clippy.toml')).toBe(renderManaged(clippyConfig, 'toml'));
  expect(read(directory, guidePath)).toBe(renderManaged(fragmentGuide('../CHANGELOG.md', 'rust')));
  expect(read(directory, skillPath)).toBe(renderManaged(changelogSkill, 'markdown', loomVersion));
  const absent = [
    'package.json',
    'loom.config.json',
    '.agents/skills/loom',
    '.agents/skills/loom-typescript',
    'install.sh',
  ];
  for (const path of absent) {
    expect(existsSync(join(directory, path))).toBe(false);
  }
});

test('the fragment guide names cargo and Cargo.toml in a Rust package, not the TypeScript tools', async () => {
  const directory = emptyDirectory();
  await runLoom(directory, ['init', '--language', 'rust']);
  const guide = read(directory, guidePath);
  expect(guide).toContain(
    "sets the version in the package's `Cargo.toml`, or in the workspace root's when the package inherits it,",
  );
  expect(guide).not.toMatch(/package\.json|pnpm|npx|tsc/u);
});

test('the new Cargo.toml names the directory at version 0.0.0 on the 2024 edition', () => {
  expect(cargoManifest('notes')).toBe(
    '[package]\nname = "notes"\nversion = "0.0.0"\nedition = "2024"\n',
  );
});

test('the scaffold files name the library crate, which turns each - of the package name into _', async () => {
  const directory = emptyDirectory('my-notes');
  const result = await runLoom(directory, ['init', '--language', 'rust']);
  expect(result.status).toBe(0);
  expect(read(directory, 'src/main.rs')).toBe(rustEntry('my_notes'));
  expect(read(directory, testPath)).toBe(rustAssemblyTest('my_notes'));
  expect(read(directory, 'src/application.rs')).toBe(rustApplicationModule('my-notes'));
  expect(rustEntry('my_notes')).toContain('my_notes::application().main()');
  expect(rustAssemblyTest('my_notes')).toContain(
    'loomcli_testing::assert_assembles(&my_notes::application());',
  );
  expect(rustApplicationModule('my-notes')).toContain('pub fn application() -> Application {');
  expect(rustApplicationModule('my-notes')).toContain('Application::new("my-notes")');
});

test.each(['my.notes', '1notes', 'test', 'match', 'async', 'self', 'std', 'proc-macro'])(
  'in an empty directory named %s, a name cargo refuses, --language rust fails and writes nothing',
  async (name) => {
    const directory = emptyDirectory(name);
    const result = await runLoom(directory, ['init', '--language', 'rust']);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(
      `The directory name "${name}" is not a valid crate name, so rename the directory or write a Cargo.toml with the name to use.`,
    );
    expect(result.calls).toEqual([]);
    expect(snapshot(directory).size).toBe(0);
  },
);

/** The sentence a loose directory fails with under `--language rust`. */
function missingCargoManifest(directory: string) {
  return `${directory} is not empty and no Cargo.toml is at or above it, so create one with cargo init and run loom init again.`;
}

const cargoQuestion =
  'No Cargo.toml or package.json is here or above it. Create a Cargo.toml in this directory?';

test('off a terminal --language rust in a loose directory names cargo init and writes nothing', async () => {
  const directory = directoryWith({ 'notes.txt': 'hello\n' });
  const before = snapshot(directory);
  const result = await runLoom(directory, ['init', '--language', 'rust']);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(missingCargoManifest(directory));
  expect(snapshot(directory)).toEqual(before);
});

test('at a terminal --language rust offers a Cargo.toml, and an accepted answer scaffolds the directory', async () => {
  const directory = directoryWith({ 'notes.txt': 'hello\n' });
  const result = await runLoom(directory, ['init', '--language', 'rust', '--only', 'changes'], {
    keys: ['y\r'],
  });
  expect(result.status).toBe(0);
  expect(result.stderr).toContain(cargoQuestion);
  expect(result.stdout).toBe(`Wrote Cargo.toml.\nWrote ${guidePath}.\n`);
  expect(read(directory, 'Cargo.toml')).toBe(cargoManifest('notes'));
  expect(existsSync(join(directory, 'package.json'))).toBe(false);
});

test('at a terminal a declined Cargo.toml writes nothing and names cargo init', async () => {
  const directory = directoryWith({ 'notes.txt': 'hello\n' });
  const before = snapshot(directory);
  const result = await runLoom(directory, ['init', '--language', 'rust'], { keys: ['n\r'] });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(missingCargoManifest(directory));
  expect(snapshot(directory)).toEqual(before);
});

test.each([
  [
    'a Rust package',
    { 'Cargo.toml': cargoToml(allCrates) },
    'typescript',
    'This package is Rust, as Cargo.toml decides, so --language typescript does not apply. Run loom init without --language.',
  ],
  [
    'a TypeScript package',
    { 'package.json': '{ "name": "notes" }\n' },
    'rust',
    'This package is TypeScript, as package.json decides, so --language rust does not apply. Run loom init without --language.',
  ],
])(
  'in %s a --language that disagrees fails with code 2 and writes nothing',
  async (_case, files, language, sentence) => {
    const directory = directoryWith(files);
    const before = snapshot(directory);
    const result = await runLoom(directory, ['init', '--language', language]);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain(sentence);
    expect(result.calls).toEqual([]);
    expect(snapshot(directory)).toEqual(before);
  },
);

test('in a Rust package --language rust agrees with the manifest and runs', async () => {
  const directory = rustPackage();
  const result = await runLoom(directory, ['init', '--language', 'rust', '--only', 'changes']);
  expect(result).toMatchObject({ status: 0, stdout: `Wrote ${guidePath}.\n` });
});

test.each([
  [
    ['--linter', 'eslint'],
    '--linter applies to a TypeScript package, and this package is Rust. Run loom init without --linter.',
  ],
  [
    ['--test-runner', 'vitest'],
    '--test-runner applies to a TypeScript package, and this package is Rust. Run loom init without --test-runner.',
  ],
  [
    ['--only', 'tsconfig'],
    'The piece tsconfig applies to a TypeScript package, and this package is Rust. Use application, entry, test, lint, package, changes, skill, or install.',
  ],
])('in a Rust package %j fails with code 2 and writes nothing', async (args, sentence) => {
  const directory = rustPackage();
  const before = snapshot(directory);
  const result = await runLoom(directory, ['init', ...args]);
  expect(result.status).toBe(2);
  expect(result.stderr).toContain(sentence);
  expect(snapshot(directory)).toEqual(before);
});

test('in an empty directory --language rust with --linter fails with code 2 and writes nothing', async () => {
  const directory = emptyDirectory();
  const result = await runLoom(directory, ['init', '--language', 'rust', '--linter', 'oxlint']);
  expect(result.status).toBe(2);
  expect(result.stderr).toContain('--linter applies to a TypeScript package');
  expect(snapshot(directory).size).toBe(0);
});

test.each([
  ['each crate under its own name', allCrates],
  [
    'a renamed core in a [target] table, and testing as a build dependency',
    [
      '',
      "[target.'cfg(unix)'.dependencies]",
      'core = { package = "loomcli-core", version = "0.1" }',
      '',
      '[build-dependencies]',
      'loomcli-testing = "0.1"',
      '',
    ].join('\n'),
  ],
])('a package that declares %s runs no cargo add', async (_case, tables) => {
  const directory = rustPackage({}, tables);
  const before = read(directory, 'Cargo.toml');
  const result = await runLoom(directory, ['init', '--only', 'package']);
  expect(result).toEqual({ calls: [], status: 0, stderr: '', stdout: '' });
  expect(read(directory, 'Cargo.toml')).toBe(before);
});

test('cargo add runs for only the crates the package lacks', async () => {
  const directory = rustPackage(
    { 'src/main.rs': 'fn main() {}\n' },
    '\n[dependencies]\nloomcli-core = "0.1"\n',
  );
  const result = await runLoom(directory, ['init', '--only', 'package']);
  expect(result).toEqual({
    calls: [['add', '--dev', 'loomcli-testing']],
    status: 0,
    stderr: '',
    stdout: 'Added dev-dependencies.loomcli-testing to Cargo.toml.\n',
  });
});

test('a [workspace.dependencies] entry declares nothing for the package, so cargo add still runs', async () => {
  const directory = rustPackage(
    { 'src/main.rs': 'fn main() {}\n' },
    '\n[workspace]\n\n[workspace.dependencies]\nloomcli-core = "0.1"\nloomcli-testing = "0.1"\n',
  );
  const result = await runLoom(directory, ['init', '--only', 'package']);
  expect(result.calls).toEqual([
    ['add', 'loomcli-core'],
    ['add', '--dev', 'loomcli-testing'],
  ]);
});

test('a run whose pieces leave out package runs no cargo', async () => {
  const directory = rustPackage({}, '');
  const result = await runLoom(directory, [
    'init',
    '--only',
    'application',
    '--only',
    'entry',
    '--only',
    'test',
    '--only',
    'lint',
    '--only',
    'changes',
    '--only',
    'skill',
  ]);
  expect(result.status).toBe(0);
  expect(result.calls).toEqual([]);
});

/** A cargo that is not on the PATH. */
function missing(): never {
  throw Object.assign(new Error('spawn cargo ENOENT'), { code: 'ENOENT' });
}

/** A cargo whose `cargo add` fails, as it does for a crate the registry does not hold. */
function failing() {
  return {
    code: 101,
    stderr: 'error: the crate `loomcli-core` could not be found in registry index.\n',
  };
}

test('a missing cargo fails init with code 1 and says to install Rust', async () => {
  const directory = rustPackage({}, '');
  const result = await runLoom(directory, ['init', '--only', 'package'], { cargo: missing });
  expect(result.status).toBe(1);
  expect(result.stderr).toBe(
    "cargo is not on the PATH, and loom init adds Loom's crates to Cargo.toml with it. Install Rust from https://rustup.rs, then run loom init again.\n",
  );
});

test('a cargo add that fails fails init with code 1, repeating what cargo reported', async () => {
  const directory = rustPackage({}, '');
  const result = await runLoom(directory, ['init', '--only', 'package'], { cargo: failing });
  expect(result.status).toBe(1);
  expect(result.stderr).toBe(
    [
      'error: the crate `loomcli-core` could not be found in registry index.',
      '',
      "cargo add could not add Loom's crates to Cargo.toml. Fix what cargo reported, or declare the crates in Cargo.toml yourself, then run loom init again.",
      '',
    ].join('\n'),
  );
});

test('in a package cargo new made, init keeps src/main.rs and an existing src/lib.rs', async () => {
  const main = 'fn main() {\n    println!("Hello, world!");\n}\n';
  const lib = 'pub mod application;\npub use application::application;\n';
  const directory = rustPackage({ 'src/lib.rs': lib, 'src/main.rs': main });
  const result = await runLoom(directory, ['init']);
  expect(result.status).toBe(0);
  expect(result.stdout).not.toContain('src/main.rs');
  expect(result.stdout).not.toContain('src/lib.rs');
  expect(read(directory, 'src/main.rs')).toBe(main);
  expect(read(directory, 'src/lib.rs')).toBe(lib);
  expect(read(directory, 'src/application.rs')).toBe(rustApplicationModule('notes'));
});

test('a package whose only binary is src/bin/<name>.rs gets no src/main.rs', async () => {
  const bin = 'fn main() {}\n';
  const directory = rustPackage({ 'src/bin/jot.rs': bin });
  const result = await runLoom(directory, ['init']);
  expect(result.status).toBe(0);
  expect(existsSync(join(directory, 'src/main.rs'))).toBe(false);
  expect(read(directory, 'src/bin/jot.rs')).toBe(bin);
  // The Application is named for the one binary, which is the release name.
  expect(read(directory, 'src/application.rs')).toBe(rustApplicationModule('jot'));
});

test('the scaffold files sit at the paths Cargo.toml gives the library and the binary', async () => {
  const directory = rustPackage(
    {},
    `${allCrates}\n[lib]\nname = "notes_core"\npath = "lib/root.rs"\n\n[[bin]]\nname = "jot"\npath = "cli/run.rs"\n`,
  );
  const result = await runLoom(directory, [
    'init',
    '--only',
    'application',
    '--only',
    'entry',
    '--only',
    'test',
  ]);
  expect(result).toMatchObject({
    status: 0,
    stdout: `Wrote lib/application.rs.\nWrote lib/root.rs.\nWrote cli/run.rs.\nWrote ${testPath}.\n`,
  });
  expect(read(directory, 'lib/application.rs')).toBe(rustApplicationModule('jot'));
  expect(read(directory, 'cli/run.rs')).toBe(rustEntry('notes_core'));
  expect(read(directory, testPath)).toBe(rustAssemblyTest('notes_core'));
  expect(existsSync(join(directory, 'src'))).toBe(false);
});

test('a [[bin]] with no path gets cargo’s inferred path for its name', async () => {
  const directory = rustPackage({}, `${allCrates}\n[[bin]]\nname = "jot"\n`);
  const result = await runLoom(directory, ['init', '--only', 'entry']);
  expect(result).toMatchObject({ status: 0, stdout: 'Wrote src/bin/jot.rs.\n' });
  expect(read(directory, 'src/bin/jot.rs')).toBe(rustEntry('notes'));
});

test('an existing assembly test is kept', async () => {
  const kept = '#[test]\nfn mine() {}\n';
  const directory = rustPackage({ [testPath]: kept });
  const result = await runLoom(directory, ['init', '--only', 'test']);
  expect(result).toMatchObject({ status: 0, stdout: '' });
  expect(read(directory, testPath)).toBe(kept);
});

/** Orders names as `localeCompare` does. */
function byName(left: string, right: string) {
  return left.localeCompare(right);
}

test('clippy.toml disallows each process call core owns and names the host member to use instead', () => {
  const expected = new Map([
    ['std::env::args', 'context.host.argv'],
    ['std::env::args_os', 'context.host.argv'],
    ['std::env::current_dir', 'context.host.cwd'],
    ['std::env::home_dir', 'context.host.home'],
    ['std::env::temp_dir', 'context.host.tmpdir'],
    ['std::env::var', 'context.host.env'],
    ['std::env::var_os', 'context.host.env_os'],
    ['std::env::vars', 'context.host.env'],
    ['std::env::vars_os', 'List names from context.host.env;'],
    ['std::io::stderr', 'context.out'],
    ['std::io::stdin', 'context.host.stdin()'],
    ['std::io::stdout', 'context.out'],
    ['std::process::Command::new', 'context.host.spawn'],
    ['std::process::exit', 'Return from the action'],
    ['tokio::process::Command::new', 'context.host.spawn'],
    ['tokio::signal::ctrl_c', 'context.signal'],
    ['tokio::signal::unix::signal', 'context.signal'],
  ]);
  const entries = [
    ...clippyConfig.matchAll(/\{ path = "(?<path>[^"]+)", reason = "(?<reason>[^"]+)"/gu),
  ].map((match) => [match.groups?.path, match.groups?.reason]);
  expect(entries.map(([path]) => String(path)).toSorted(byName)).toEqual(
    [...expected.keys()].toSorted(byName),
  );
  for (const [path, reason] of entries) {
    expect(reason).toContain(expected.get(String(path)));
  }
});

test('clippy.toml is managed: an edited one draws the drift warning, and --force re-renders it', async () => {
  const directory = rustPackage();
  await runLoom(directory, ['init', '--only', 'lint']);
  const rendered = renderManaged(clippyConfig, 'toml');
  expect(read(directory, 'clippy.toml')).toBe(rendered);
  expect(rendered.startsWith('# Managed by loom init. sha256:')).toBe(true);
  const edited = `${rendered}too-many-arguments-threshold = 9\n`;
  writeFileSync(join(directory, 'clippy.toml'), edited);
  const drifted = await runLoom(directory, ['init', '--only', 'lint']);
  expect(drifted).toMatchObject({
    status: 0,
    stderr:
      'warning: clippy.toml differs from what loom init wrote. Run loom init --force to restore it, or delete its header to keep your edits.\n',
    stdout: '',
  });
  expect(read(directory, 'clippy.toml')).toBe(edited);
  const forced = await runLoom(directory, ['init', '--only', 'lint', '--force']);
  expect(forced).toMatchObject({ status: 0, stdout: 'Wrote clippy.toml.\n' });
  expect(read(directory, 'clippy.toml')).toBe(rendered);
});

test('a clippy.toml without init’s header is the author’s, and init never writes it', async () => {
  const own = 'msrv = "1.86"\n';
  const directory = rustPackage({ 'clippy.toml': own });
  const result = await runLoom(directory, ['init', '--only', 'lint', '--force']);
  expect(result).toMatchObject({ status: 0, stderr: '', stdout: '' });
  expect(read(directory, 'clippy.toml')).toBe(own);
});

/** The managed header init writes into a skill file, which names the running `loom`. */
const rustHeader = new RegExp(
  String.raw`<!-- Managed by loom init ${loomVersion.replaceAll('.', String.raw`\.`)}\. sha256:[\da-f]{64} -->`,
  'u',
);

test('the piece skill writes the changelog skill and loom-rust in a Rust package', async () => {
  const directory = rustPackage();
  const result = await runLoom(directory, ['init', '--only', 'skill']);
  expect(result).toEqual({
    calls: [],
    status: 0,
    stderr: '',
    stdout: [`Wrote ${skillPath}.`, skillLink, ...rustSkillLines, ''].join('\n'),
  });
  // The files are every one the source folder holds, which the renderer read from the same place.
  expect(rustFiles.map(({ path }) => path)).toEqual(rustSkillFolderFiles().map(({ path }) => path));
  expect(rustFiles.length).toBeGreaterThan(1);
  for (const { content, path } of rustFiles) {
    expect(read(directory, `${rustFolder}/${path}`)).toBe(
      renderManaged(content, 'markdown', loomVersion),
    );
    expect(read(directory, `${rustFolder}/${path}`)).toMatch(rustHeader);
  }
  expect(read(directory, `${rustFolder}/SKILL.md`)).toMatch(
    /^---\n(?:[^\n]*\n)*?name: loom-rust\n/u,
  );
  expect(readlinkSync(join(directory, '.claude/skills/loom-rust'))).toBe(
    '../../.agents/skills/loom-rust',
  );
  expect(existsSync(join(directory, '.agents/skills/loom'))).toBe(false);
  expect(existsSync(join(directory, '.agents/skills/loom-typescript'))).toBe(false);
});

const retiredRust = `${rustFolder}/references/retired.md`;
const retiredRustUnedited = renderManaged('\n# Retired\n', 'markdown');

test('an unedited loom-rust file the running loom does not render is removed, and a drifted one stays with a warning', async () => {
  const directory = rustPackage({
    [retiredRust]: retiredRustUnedited,
    [`${rustFolder}/references/edited.md`]: `${retiredRustUnedited}An edit.\n`,
  });
  const result = await runLoom(directory, ['init', '--only', 'skill']);
  expect(result.status).toBe(0);
  expect(result.stdout).toContain(`Removed ${retiredRust}.`);
  expect(result.stderr).toBe(
    `warning: ${rustFolder}/references/edited.md differs from what loom init wrote, and the running loom no longer ships it. Run loom init --force to remove it, or delete its header to keep it.\n`,
  );
  expect(existsSync(join(directory, retiredRust))).toBe(false);
  expect(existsSync(join(directory, rustFolder, 'references/edited.md'))).toBe(true);
});

test('install.sh reads the release name from the binary target and the repository from Cargo.toml', async () => {
  const directory = directoryWith({
    'Cargo.toml': `[package]\nname = "notes"\nversion = "0.1.0"\nedition = "2024"\nrepository = "https://github.com/me/notes"\n${allCrates}\n[[bin]]\nname = "jot"\npath = "src/main.rs"\n`,
    'src/main.rs': 'fn main() {}\n',
  });
  const result = await runLoom(directory, ['init', '--only', 'install']);
  expect(result).toMatchObject({ status: 0, stderr: '', stdout: 'Wrote install.sh.\n' });
  expect(read(directory, 'install.sh')).toBe(renderManaged(installerScript('jot', 'me/notes')));
});

test('install.sh in a Rust package renders the tagPrefix key into the tag a version names', async () => {
  const directory = directoryWith({
    'Cargo.toml': `[package]\nname = "notes"\nversion = "0.1.0"\nedition = "2024"\nrepository = "https://github.com/me/notes"\n${allCrates}`,
    'loom.config.json': '{ "tagPrefix": "rust/" }\n',
    'src/main.rs': 'fn main() {}\n',
  });
  const result = await runLoom(directory, ['init', '--only', 'install']);
  expect(result).toMatchObject({ status: 0, stderr: '', stdout: 'Wrote install.sh.\n' });
  expect(read(directory, 'install.sh')).toBe(
    renderManaged(installerScript('notes', 'me/notes', { tagPrefix: 'rust/' })),
  );
});

test('install.sh reads a repository the package inherits from its workspace root', async () => {
  const root = temporaryRoot('loom-init-rust-');
  put(
    root,
    'Cargo.toml',
    '[workspace]\nmembers = ["notes"]\n\n[workspace.package]\nrepository = "https://github.com/me/notes"\n',
  );
  put(
    root,
    'notes/Cargo.toml',
    `[package]\nname = "notes"\nversion = "0.1.0"\nrepository.workspace = true\n${allCrates}`,
  );
  put(root, 'notes/src/main.rs', 'fn main() {}\n');
  const directory = join(root, 'notes');
  const mock = mockProcess({
    argv: ['init', '--only', 'install'],
    ceiling: root,
    cwd: directory,
    programs: { cargo: fakeCargo([]) },
  });
  await loom.run({ process: mock });
  expect(mock.stdout.text).toBe('Wrote install.sh.\n');
  expect(read(directory, 'install.sh')).toBe(renderManaged(installerScript('notes', 'me/notes')));
});

test('a Cargo.toml that names no package fails before anything is written when a piece needs the name', async () => {
  const directory = directoryWith({
    'Cargo.toml': '[workspace]\nmembers = []\n\n[dependencies]\nloomcli-core = "0.1"\n',
  });
  const before = snapshot(directory);
  const result = await runLoom(directory, ['init', '--language', 'rust']);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(
    `${join(directory, 'Cargo.toml')} names no package, so add a [package] table with a name, or run loom init in a member package's directory.`,
  );
  expect(result.calls).toEqual([]);
  expect(snapshot(directory)).toEqual(before);
});

test('a Cargo.toml that is not TOML fails before anything is written', async () => {
  const directory = directoryWith({ 'Cargo.toml': '[package\nname = "notes"\n' });
  const before = snapshot(directory);
  const result = await runLoom(directory, ['init']);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(`${join(directory, 'Cargo.toml')} is not valid TOML`);
  expect(snapshot(directory)).toEqual(before);
});

test('full init pins the workspace once from a member and leaves both manifests intact on a repeat', async () => {
  const root = directoryWith({
    'Cargo.toml': '[workspace]\nmembers = ["notes"]\n',
    'notes/Cargo.toml': cargoToml(allCrates),
  });
  const member = join(root, 'notes');
  const first = await runLoom(member, ['init']);
  expect(first.status).toBe(0);
  expect(first.stdout).toContain('Added workspace.metadata.loom.cli-version to ../Cargo.toml.\n');
  const pinned = `[workspace]\nmembers = ["notes"]\n\n[workspace.metadata.loom]\ncli-version = "${loomVersion}"\n`;
  expect(read(root, 'Cargo.toml')).toBe(pinned);
  expect(read(member, 'Cargo.toml')).toBe(cargoToml(allCrates));
  const second = await runLoom(member, ['init']);
  expect(second).toMatchObject({ status: 0, stdout: '' });
  expect(read(root, 'Cargo.toml')).toBe(pinned);
  expect(read(member, 'Cargo.toml')).toBe(cargoToml(allCrates));
});

test('a partial init never adds a pin and full init preserves an existing pin even with --force', async () => {
  const dir = rustPackage();
  for (const piece of ['skill', 'package']) {
    const again = await runLoom(dir, ['init', '--only', piece]);
    expect(again.status).toBe(0);
    expect(read(dir, 'Cargo.toml')).toBe(cargoToml(allCrates));
  }
  const custom = cargoToml(`[package.metadata.loom]\ncli-version = '0.21.0' # keep${allCrates}`);
  put(dir, 'Cargo.toml', custom);
  for (const args of [['--only', 'skill'], ['--force']]) {
    const again = await runLoom(dir, ['init', ...args]);
    expect(again.status).toBe(0);
    expect(read(dir, 'Cargo.toml')).toBe(custom);
  }
});

test.each(['notes', 'empty'])(
  'an invalid workspace pin stops full init in %s before the first write',
  async (name) => {
    const root = directoryWith({
      'Cargo.toml': '[workspace]\n[workspace.metadata.loom]\ncli-version = "^0.22"\n',
      'notes/Cargo.toml': cargoToml(),
    });
    mkdirSync(join(root, 'empty'));
    const before = snapshot(root);
    const result = await runLoom(join(root, name), ['init', '--language', 'rust']);
    expect(result).toEqual({
      calls: [],
      status: 1,
      stderr: `Set workspace.metadata.loom.cli-version in ${join(root, 'Cargo.toml')} to an exact CLI version such as "0.22.0".\n`,
      stdout: '',
    });
    expect(snapshot(root)).toEqual(before);
  },
);

test('adding a workspace never silently replaces the old package pin with the running version', async () => {
  const dir = rustPackage(
    {},
    `[package.metadata.loom]\ncli-version = "0.21.0"\n[workspace]\n${allCrates}`,
  );
  const before = snapshot(dir);
  const result = await runLoom(dir, ['init']);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(
    'Move package.metadata.loom.cli-version to [workspace.metadata.loom]',
  );
  expect(snapshot(dir)).toEqual(before);
});

test.each([
  [
    '[package.metadata.loom] # keep\r\ncolor = true\r\n',
    '[package.metadata.loom] # keep\r\ncli-version = "VERSION"\r\ncolor = true\r\n',
  ],
  [
    'metadata = { loom = { color = true } } # keep\n',
    'metadata = { loom = { cli-version = "VERSION", color = true } } # keep\n',
  ],
  ['metadata.loom.color = true\n', 'metadata.loom.color = true\n'],
])(
  'full init inserts a pin beside existing metadata without rewriting other keys in %s',
  async (source, expected) => {
    const dir = rustPackage({}, source + allCrates);
    const result = await runLoom(dir, ['init']);
    expect(result.status).toBe(0);
    const edited = read(dir, 'Cargo.toml');
    expect(edited).toContain(expected.replace('VERSION', loomVersion));
    expect(edited).toContain(`cli-version = "${loomVersion}"`);
    const again = await runLoom(dir, ['init']);
    expect(again.status).toBe(0);
    expect(read(dir, 'Cargo.toml')).toBe(edited);
  },
);

test.each([
  'metadata.loom = false',
  'metadata.loom.cli-version = 42',
  'metadata.loom.cli-version = "latest"',
])('full init stops before editing invalid package metadata %s', async (setting) => {
  const dir = rustPackage({}, `${setting}\n${allCrates}`);
  const before = snapshot(dir);
  const result = await runLoom(dir, ['init']);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('Set package.metadata.loom.cli-version');
  expect(snapshot(dir)).toEqual(before);
});

test('fresh init stops before writing the workspace pin if a manifest appears during the skill prompt', async () => {
  const workspace = '[workspace]\nmembers = ["notes"]\n';
  const root = directoryWith({ 'Cargo.toml': workspace });
  const cwd = join(root, 'notes');
  mkdirSync(cwd);
  const edited = cargoToml('metadata.loom.cli-version = "0.21.0" # keep\n');
  const calls: string[][] = [];
  const mock = mockProcess({
    argv: ['init', '--language', 'rust'],
    ceiling: root,
    cwd,
    programs: { cargo: fakeCargo(calls) },
    terminal: { background: 'dark', columns: 100, keys: ['\r'], rows: 30 },
  });
  // Simulate the editor saving the file just before the terminal delivers Enter.
  const push = mock.stdin.push.bind(mock.stdin);
  vi.spyOn(mock.stdin, 'push').mockImplementationOnce((chunk) => {
    put(cwd, 'Cargo.toml', edited);
    return push(chunk);
  });
  const status = await loom.run({ process: mock });
  expect(read(cwd, 'Cargo.toml')).toBe(edited);
  expect(read(root, 'Cargo.toml')).toBe(workspace);
  expect(calls).toEqual([]);
  expect(status).toBe(1);
  expect(mock.stderr.text).toContain(
    'Cargo.toml appeared during setup. Run loom init again to use it.',
  );
});
