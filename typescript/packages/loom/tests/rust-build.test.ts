/*
 * Acceptance plan for loom build in a Rust package (docs/toolchain/build.md#loom-build-in-a-rust-package,
 * ADR-0223). Each case runs in-process on a mock process, with a fake `cargo` that answers cargo's
 * JSON messages and writes an executable, and a fake `rustc` that reports a host triple:
 *
 * - The build. `loom build` runs `cargo build --release` for the package's one binary target,
 *   selected by its manifest and `--bin`, so a workspace member builds its own binary alone, with
 *   `LOOM_RELEASE` in cargo's environment, and copies the executable cargo's messages name to
 *   `<out>/<name>`, writing its line to `SHA256SUMS` beside it. A build that is not a release passes
 *   cargo no `--target`, and `--target` passes the triple through.
 * - A release. `--release` names the binary by its asset and bakes the release group from
 *   `Cargo.toml`. Without `--target`, it passes cargo the host triple `rustc -vV` reports, whatever
 *   `CARGO_BUILD_TARGET` holds. A triple outside the six release platforms fails before it builds.
 * - The facts. `--facts` prints the facts JSON and builds nothing.
 * - The options. `--entry`, `--application`, `--watch`, `--define`, and the TypeScript targets fail
 *   with exit 2 and say they apply to a TypeScript package.
 * - Failures. A missing cargo or rustc, a failed cargo build, and a build whose messages name no
 *   executable fail with exit 1 and change no output.
 */
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { Program, ProgramCall } from '@loomcli/testing';
import { afterEach, expect, test, vi } from 'vite-plus/test';

import { put, removeRoots, temporaryRoot } from './fixture.js';
import { run } from './run.js';

// The toolchain's walks up from a fixture stop at the sandbox (see ./ceiling.ts).
vi.mock(import('node:fs'), async (importOriginal) => {
  const { ceiled } = await import('./ceiling.js');
  return ceiled(await importOriginal());
});

afterEach(removeRoots);

const manifest = `[package]
name = "notes"
version = "1.2.0"
edition = "2024"
repository = "https://github.com/acme/notes"

[dependencies]
loomcli-core = "0.4"
`;

/** A Rust package `notes` with one binary target, outside any repository, plus the files given. */
function rustPackage(files: Record<string, string> = {}) {
  const root = temporaryRoot('loom-rust-build-');
  const all = { 'Cargo.toml': manifest, 'src/main.rs': 'fn main() {}\n', ...files };
  for (const [path, body] of Object.entries(all)) {
    put(root, path, body);
  }
  return root;
}

/** The value after an argument, such as the triple after `--target`. */
function valueAfter(args: readonly string[], name: string) {
  const at = args.indexOf(name);
  return at === -1 ? undefined : args[at + 1];
}

/**
 * A fake cargo that records each call, writes an executable for the `--bin` it names under
 * `target/[<triple>/]release/`, holding the `LOOM_RELEASE` it received, and answers the JSON
 * messages cargo prints, a library's artifact before the binary's. `answer` replaces its answer.
 */
function fakeCargo(calls: ProgramCall[], answer?: (call: ProgramCall) => ReturnType<Program>) {
  return (call: ProgramCall) => {
    calls.push(call);
    if (answer !== undefined) {
      return answer(call);
    }
    const bin = valueAfter(call.args, '--bin') ?? 'unnamed';
    const directory = join(call.cwd, 'target', valueAfter(call.args, '--target') ?? '', 'release');
    mkdirSync(directory, { recursive: true });
    const executable = join(directory, bin);
    writeFileSync(executable, `binary ${bin} ${call.env.LOOM_RELEASE ?? 'source'}`);
    chmodSync(executable, 0o755);
    const messages = [
      { executable: null, reason: 'compiler-artifact', target: { kind: ['lib'], name: 'notes' } },
      { executable, reason: 'compiler-artifact', target: { kind: ['bin'], name: bin } },
      { reason: 'build-finished', success: true },
    ];
    return { stdout: `${messages.map((message) => JSON.stringify(message)).join('\n')}\n` };
  };
}

/** A fake rustc whose `-vV` reports the host triple. */
function fakeRustc(host: string, calls: ProgramCall[] = []) {
  return (call: ProgramCall) => {
    calls.push(call);
    return {
      stdout: `rustc 1.92.0 (ded5c06cf 2025-12-08)\nbinary: rustc\nhost: ${host}\nrelease: 1.92.0\n`,
    };
  };
}

/** A program that is not on the PATH, which could not start. */
function missing(command: string) {
  return () => {
    throw Object.assign(new Error(`spawn ${command} ENOENT`), {
      code: 'ENOENT',
      path: command,
      syscall: `spawn ${command}`,
    });
  };
}

/** The SHA-256 digest of a file, in lowercase hexadecimal. */
function digestOf(path: string) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/** Runs loom in a package with the programs, its walks ceiled at the package. */
function loomIn(root: string, args: string[], programs: Record<string, Program>, cwd = root) {
  return run(args, { ceiling: root, cwd, programs });
}

test('loom build runs cargo build --release for the one binary with the facts and copies it to dist', async () => {
  const root = rustPackage();
  const calls: ProgramCall[] = [];
  const result = await loomIn(root, ['build'], { cargo: fakeCargo(calls) });
  expect(result).toEqual({ status: 0, stderr: '', stdout: 'Built dist/notes.\n' });
  expect(calls.map((call) => ({ args: call.args, cwd: call.cwd }))).toEqual([
    {
      args: [
        'build',
        '--release',
        '--manifest-path',
        join(root, 'Cargo.toml'),
        '--bin',
        'notes',
        '--message-format=json-render-diagnostics',
      ],
      cwd: root,
    },
  ]);
  expect(calls[0]?.env.LOOM_RELEASE).toBe('{"build":"distributed","compiled":true}');
  const binary = join(root, 'dist/notes');
  expect(readFileSync(binary, 'utf8')).toBe('binary notes {"build":"distributed","compiled":true}');
  expect(readFileSync(join(root, 'dist/SHA256SUMS'), 'utf8')).toBe(`${digestOf(binary)}  notes\n`);
});

test('--target passes the triple to cargo, and --build development bakes development', async () => {
  const root = rustPackage();
  const calls: ProgramCall[] = [];
  const result = await loomIn(
    root,
    ['build', '--target', 'x86_64-unknown-linux-musl', '--build', 'development'],
    { cargo: fakeCargo(calls) },
  );
  expect(result).toEqual({
    status: 0,
    stderr: '',
    stdout: 'Built dist/notes for x86_64-unknown-linux-musl.\n',
  });
  expect(valueAfter(calls[0]?.args ?? [], '--target')).toBe('x86_64-unknown-linux-musl');
  expect(calls[0]?.env.LOOM_RELEASE).toBe('{"build":"development","compiled":true}');
});

test('a release without --target passes cargo the host triple, whatever CARGO_BUILD_TARGET holds', async () => {
  const root = rustPackage();
  const calls: ProgramCall[] = [];
  const rustc: ProgramCall[] = [];
  const result = await run(['build', '--release'], {
    ceiling: root,
    cwd: root,
    env: { CARGO_BUILD_TARGET: 'aarch64-unknown-linux-gnu' },
    programs: { cargo: fakeCargo(calls), rustc: fakeRustc('x86_64-unknown-linux-gnu', rustc) },
  });
  expect(result).toEqual({
    status: 0,
    stderr: '',
    stdout: 'Built dist/notes-linux-x64 for x86_64-unknown-linux-gnu.\n',
  });
  expect(rustc.map((call) => ({ args: call.args, cwd: call.cwd }))).toEqual([
    { args: ['-vV'], cwd: root },
  ]);
  expect(valueAfter(calls[0]?.args ?? [], '--target')).toBe('x86_64-unknown-linux-gnu');
  const facts =
    '{"build":"distributed","compiled":true,"release":{"asset":"notes-linux-x64","repository":"acme/notes","version":"1.2.0"}}';
  expect(calls[0]?.env.LOOM_RELEASE).toBe(facts);
  const binary = join(root, 'dist/notes-linux-x64');
  expect(readFileSync(binary, 'utf8')).toBe(`binary notes ${facts}`);
  expect(readFileSync(join(root, 'dist/SHA256SUMS'), 'utf8')).toBe(
    `${digestOf(binary)}  notes-linux-x64\n`,
  );
});

test('a release names each triple of the table by its platform', async () => {
  const root = rustPackage();
  const table = [
    ['x86_64-unknown-linux-gnu', 'linux-x64'],
    ['aarch64-unknown-linux-gnu', 'linux-arm64'],
    ['x86_64-unknown-linux-musl', 'linux-x64-musl'],
    ['aarch64-unknown-linux-musl', 'linux-arm64-musl'],
    ['x86_64-apple-darwin', 'darwin-x64'],
    ['aarch64-apple-darwin', 'darwin-arm64'],
  ];
  for (const [triple = '', platform] of table) {
    const result = await loomIn(root, ['build', '--release', '--target', triple, '--facts'], {});
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ release: { asset: `notes-${platform}` } });
  }
});

test('SHA256SUMS keeps the lines of other assets and replaces the line of the one it builds', async () => {
  const other = `${'a'.repeat(64)}  notes-darwin-arm64\n`;
  const root = rustPackage({ 'dist/SHA256SUMS': `${other}${'b'.repeat(64)}  notes-linux-x64\n` });
  const result = await loomIn(
    root,
    ['build', '--release', '--target', 'x86_64-unknown-linux-gnu'],
    {
      cargo: fakeCargo([]),
    },
  );
  expect(result.status).toBe(0);
  expect(readFileSync(join(root, 'dist/SHA256SUMS'), 'utf8')).toBe(
    `${other}${digestOf(join(root, 'dist/notes-linux-x64'))}  notes-linux-x64\n`,
  );
});

test('--out names the binary file, and its SHA256SUMS is written beside it', async () => {
  const root = rustPackage();
  const result = await loomIn(root, ['build', '--out', 'out/bin/notes-dev'], {
    cargo: fakeCargo([]),
  });
  expect(result).toEqual({ status: 0, stderr: '', stdout: 'Built out/bin/notes-dev.\n' });
  const binary = join(root, 'out/bin/notes-dev');
  expect(readFileSync(join(root, 'out/bin/SHA256SUMS'), 'utf8')).toBe(
    `${digestOf(binary)}  notes-dev\n`,
  );
});

test('a workspace member builds its own binary and reads the version and repository it inherits', async () => {
  const root = temporaryRoot('loom-rust-workspace-');
  put(
    root,
    'Cargo.toml',
    '[workspace]\nmembers = ["cli", "other"]\n\n[workspace.package]\nversion = "2.0.0-next.1"\nrepository = "git+ssh://git@github.com:acme/tools.git"\n',
  );
  put(
    root,
    'cli/Cargo.toml',
    '[package]\nname = "notes-cli"\nversion.workspace = true\nrepository.workspace = true\n\n[[bin]]\nname = "notes"\npath = "src/main.rs"\n\n[dependencies]\nloomcli-core = "0.4"\n',
  );
  put(root, 'cli/src/main.rs', 'fn main() {}\n');
  put(root, 'other/Cargo.toml', '[package]\nname = "other"\nversion = "0.1.0"\n');
  put(root, 'other/src/main.rs', 'fn main() {}\n');
  const calls: ProgramCall[] = [];
  const result = await loomIn(
    root,
    ['build', '--release', '--target', 'aarch64-apple-darwin'],
    { cargo: fakeCargo(calls) },
    join(root, 'cli/src'),
  );
  expect(result).toEqual({
    status: 0,
    stderr: '',
    stdout: `Built ${join('..', 'dist/notes-darwin-arm64')} for aarch64-apple-darwin.\n`,
  });
  expect(calls[0]?.args).toEqual([
    'build',
    '--release',
    '--manifest-path',
    join(root, 'cli/Cargo.toml'),
    '--bin',
    'notes',
    '--message-format=json-render-diagnostics',
    '--target',
    'aarch64-apple-darwin',
  ]);
  expect(calls[0]?.cwd).toBe(join(root, 'cli'));
  expect(JSON.parse(calls[0]?.env.LOOM_RELEASE ?? '')).toEqual({
    build: 'distributed',
    compiled: true,
    release: { asset: 'notes-darwin-arm64', repository: 'acme/tools', version: '2.0.0-next.1' },
  });
  expect(existsSync(join(root, 'cli/dist/notes-darwin-arm64'))).toBe(true);
});

test('--facts prints the facts and builds nothing', async () => {
  const root = rustPackage();
  await expect(loomIn(root, ['build', '--facts'], {})).resolves.toEqual({
    status: 0,
    stderr: '',
    stdout: '{"build":"distributed","compiled":true}\n',
  });
  await expect(
    loomIn(root, ['build', '--release', '--facts', '--repository', 'acme/other', '--name', 'nb'], {
      rustc: fakeRustc('aarch64-unknown-linux-musl'),
    }),
  ).resolves.toEqual({
    status: 0,
    stderr: '',
    stdout:
      '{"build":"distributed","compiled":true,"release":{"asset":"nb-linux-arm64-musl","repository":"acme/other","version":"1.2.0"}}\n',
  });
  expect(existsSync(join(root, 'dist'))).toBe(false);
});

test('a release bakes the tagPrefix key of loom.config.json into LOOM_RELEASE, and --facts prints it', async () => {
  const root = rustPackage({ 'loom.config.json': '{ "tagPrefix": "sync/" }' });
  const facts =
    '{"build":"distributed","compiled":true,"release":{"asset":"notes-linux-x64","repository":"acme/notes","tagPrefix":"sync/","version":"1.2.0"}}';
  await expect(
    loomIn(root, ['build', '--release', '--facts'], {
      rustc: fakeRustc('x86_64-unknown-linux-gnu'),
    }),
  ).resolves.toEqual({ status: 0, stderr: '', stdout: `${facts}\n` });
  const calls: ProgramCall[] = [];
  const built = await loomIn(root, ['build', '--release'], {
    cargo: fakeCargo(calls),
    rustc: fakeRustc('x86_64-unknown-linux-gnu'),
  });
  expect(built.status).toBe(0);
  expect(calls[0]?.env.LOOM_RELEASE).toBe(facts);
  await expect(loomIn(root, ['build', '--facts'], {})).resolves.toMatchObject({
    stdout: '{"build":"distributed","compiled":true}\n',
  });
});

test('the name key of loom.config.json names the binary', async () => {
  const root = rustPackage({ 'loom.config.json': '{ "name": "jot" }' });
  const result = await loomIn(root, ['build'], { cargo: fakeCargo([]) });
  expect(result.stdout).toBe('Built dist/jot.\n');
  expect(existsSync(join(root, 'dist/jot'))).toBe(true);
});

test('a release for a triple outside the release platforms fails before it builds', async () => {
  const root = rustPackage();
  const calls: ProgramCall[] = [];
  for (const programs of [
    { cargo: fakeCargo(calls), rustc: fakeRustc('x86_64-pc-windows-msvc') },
    { cargo: fakeCargo(calls) },
  ]) {
    const args =
      'rustc' in programs
        ? ['build', '--release']
        : ['build', '--release', '--target', 'x86_64-pc-windows-msvc'];
    const result = await loomIn(root, args, programs);
    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('x86_64-pc-windows-msvc');
    expect(result.stderr).toContain('aarch64-apple-darwin');
  }
  expect(calls).toEqual([]);
  expect(existsSync(join(root, 'dist'))).toBe(false);
});

test.each([
  [['--entry', 'src/main.ts'], '--entry'],
  [['--application', 'src/application.ts'], '--application'],
  [['--watch'], '--watch'],
  [['--define'], '--define'],
  [['--target', 'node'], '--target node'],
  [['--target', 'bun'], '--target bun'],
  [['--target', 'bun-linux-x64'], '--target bun-linux-x64'],
  [['--target', 'npm'], '--target npm'],
])('%j applies to a TypeScript package and fails with exit 2', async (args, named) => {
  const root = rustPackage();
  const calls: ProgramCall[] = [];
  const result = await loomIn(root, ['build', ...args], { cargo: fakeCargo(calls) });
  expect(result.status).toBe(2);
  expect(result.stdout).toBe('');
  expect(result.stderr).toContain(`${named} applies to a TypeScript package`);
  expect(calls).toEqual([]);
});

test('a missing cargo fails with exit 1 and says to install Rust', async () => {
  const root = rustPackage();
  const result = await loomIn(root, ['build'], { cargo: missing('cargo') });
  expect(result).toEqual({
    status: 1,
    stderr:
      'cargo is not on the PATH, and loom build builds a Rust package with it. Install Rust from https://rustup.rs and run loom build again.\n',
    stdout: '',
  });
  expect(existsSync(join(root, 'dist'))).toBe(false);
});

test('a missing rustc fails a release with no --target with exit 1 and says to install Rust', async () => {
  const root = rustPackage();
  const result = await loomIn(root, ['build', '--release'], { rustc: missing('rustc') });
  expect(result).toEqual({
    status: 1,
    stderr:
      'rustc is not on the PATH, and loom build reads the host target triple from it. Install Rust from https://rustup.rs and run loom build again.\n',
    stdout: '',
  });
});

test('a failed cargo build fails with exit 1, its diagnostics reach the operator, and no output changes', async () => {
  const root = rustPackage({ 'dist/notes': 'earlier build' });
  const result = await loomIn(root, ['build'], {
    cargo: fakeCargo([], () => ({
      code: 101,
      stderr: 'error[E0425]: cannot find value `x` in this scope\n',
      stdout: '{"reason":"build-finished","success":false}\n',
    })),
  });
  expect(result.status).toBe(1);
  expect(result.stdout).toBe('');
  expect(result.stderr).toBe(
    'error[E0425]: cannot find value `x` in this scope\ncargo could not build the application, so no output changed. Fix what cargo reported, then run loom build again.\n',
  );
  expect(readFileSync(join(root, 'dist/notes'), 'utf8')).toBe('earlier build');
  expect(existsSync(join(root, 'dist/SHA256SUMS'))).toBe(false);
});

test('a cargo build whose messages name no executable fails with exit 1', async () => {
  const root = rustPackage();
  const result = await loomIn(root, ['build'], {
    cargo: fakeCargo([], () => ({
      stdout: 'not json\n{"reason":"build-finished","success":true}\n',
    })),
  });
  expect(result).toEqual({
    status: 1,
    stderr:
      'cargo built the package but reported no executable for the binary target notes, so loom build has nothing to copy. Check that cargo builds notes with cargo build --release --bin notes, then run loom build again.\n',
    stdout: '',
  });
  expect(existsSync(join(root, 'dist'))).toBe(false);
});

test('a package with several binary targets fails before it builds and lists them', async () => {
  const root = rustPackage({ 'src/bin/sync.rs': 'fn main() {}\n' });
  const calls: ProgramCall[] = [];
  const result = await loomIn(root, ['build'], { cargo: fakeCargo(calls) });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('several binary targets, notes and sync');
  expect(calls).toEqual([]);
});

test('a release of a package that names no repository says to pass --repository', async () => {
  const root = rustPackage({ 'Cargo.toml': manifest.replace(/^repository.*\n/mu, '') });
  const result = await loomIn(root, ['build', '--release', '--target', 'x86_64-apple-darwin'], {});
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('--repository <owner/name>');
});

test('a directory whose manifests cannot decide the language fails the build and names both', async () => {
  const root = rustPackage({
    'Cargo.toml': '[package]\nname = "notes"\nversion = "1.2.0"\n',
    'package.json': '{"name":"notes","bin":{"notes":"dist/main.js"}}',
  });
  const result = await loomIn(root, ['build', '--facts'], {});
  expect(result).toEqual({
    status: 1,
    stderr: `Neither ${join(root, 'package.json')} nor ${join(root, 'Cargo.toml')} depends on Loom's core, so the package's language is unclear. Set language to typescript or rust in loom.config.json, then run loom again.\n`,
    stdout: '',
  });
});
