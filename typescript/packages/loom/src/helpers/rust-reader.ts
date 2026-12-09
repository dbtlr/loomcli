import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { stringify } from 'smol-toml';
import { array, nullable, object, string } from 'valibot';
import type { BaseIssue, BaseSchema, InferOutput } from 'valibot';

import { rustReaderMain } from '../content/rust-reader.js';
import { projectionAnswer } from './application-exports.js';
import { cargoManifestFile, readCargoManifest, tableOf } from './cargo-manifest.js';
import {
  cargoMetadataFailed,
  cargoMissingToRead,
  noLibraryTarget,
  noLoomcliPlugins,
  readerEnded,
  readerNotBuilt,
} from './messages.js';
import { shown } from './modules.js';
import { parseOrThrow } from './parse-or-throw.js';
import type { RunHost } from './run-host.js';
import { builtExecutable, supervise } from './rust-build.js';

/*
 * The Rust adapter's read of an application's command graph, under ADR-0223: `cargo metadata`
 * finds the package's library target, its target directory, and the Loom crates it resolves; loom
 * writes a reader crate under the target directory that depends on the library by path and on those
 * crates at the same versions and sources, with the workspace's patches; cargo builds it, and the
 * reader writes what it read to a result file, which both adapters' answers share in shape.
 */

/** The command that reads, which each sentence names. */
type ReadingCommand = 'loom docs' | 'loom skills export';

/** The projection the reader answers, as the TypeScript reader names it. */
type Projection = 'docs' | 'skills';

/**
 * The reader crate's package, binary, and folder name for the application package in directory:
 * `loom-reader-` and a short hash of the directory. Packages that share a target directory, such
 * as a workspace's members, each get their own manifest and binary, so two reads at once never
 * read each other's application; each run for one package reuses its reader.
 */
function readerNameFor(directory: string): string {
  return `loom-reader-${createHash('sha256').update(directory).digest('hex').slice(0, 12)}`;
}

/** The dependency name the reader calls the application's library by. */
const applicationDependency = 'loom-application';

const metadataTarget = object({ kind: array(string()), name: string(), src_path: string() });

const metadataPackage = object({
  id: string(),
  manifest_path: string(),
  name: string(),
  source: nullable(string()),
  targets: array(metadataTarget),
  version: string(),
});

/** One direct dependency of a package in the resolved graph, by the depended package's id. */
const resolveDependency = object({ pkg: string() });

/** A package in the resolved graph and the ids of the packages it depends on directly. */
const resolveNode = object({ deps: array(resolveDependency), id: string() });

/** The part of `cargo metadata --format-version 1` the reader reads. */
const metadataSchema = object({
  packages: array(metadataPackage),
  resolve: object({ nodes: array(resolveNode) }),
  target_directory: string(),
  workspace_root: string(),
});

type CargoMetadata = InferOutput<typeof metadataSchema>;
type MetadataPackage = InferOutput<typeof metadataPackage>;

/** A dependency's specification in a `Cargo.toml`, as a TOML table. */
type DependencySpec = Readonly<Record<string, unknown>>;

/** What the reader crate needs from the package's metadata. */
interface ReaderFacts {
  /** The application package's name and directory, which the reader depends on by path. */
  readonly application: { readonly directory: string; readonly name: string };
  /** The library target's root source file, which a sentence names as the application's module. */
  readonly library: string;
  /** The `loomcli-core` and `loomcli-plugins` the package resolves, as dependencies. */
  readonly core: DependencySpec;
  readonly plugins: DependencySpec;
  /** The reader crate's package, binary, and folder name, under readerNameFor. */
  readonly reader: string;
  readonly targetDirectory: string;
  readonly workspaceRoot: string;
}

/** The source of crates.io, as cargo names it in metadata, over git and over the sparse index. */
const cratesIo = new Set([
  'registry+https://github.com/rust-lang/crates.io-index',
  'sparse+https://index.crates.io/',
]);

/**
 * The dependency that resolves to the same package as cargo resolved: by path for a path source, by
 * its git address and the reference it named for a git source, and at its exact version for a
 * registry, with the index for a registry other than crates.io.
 */
function dependencySpec(found: MetadataPackage): DependencySpec {
  const { source } = found;
  if (source === null) {
    return { path: dirname(found.manifest_path) };
  }
  if (source.startsWith('git+')) {
    const [located = ''] = source.slice('git+'.length).split('#');
    const [address = '', query = ''] = located.split('?');
    const reference = [...new URLSearchParams(query)].filter(([key]) =>
      ['branch', 'rev', 'tag'].includes(key),
    );
    return { git: address, ...Object.fromEntries(reference) };
  }
  const version = `=${found.version}`;
  if (cratesIo.has(source)) {
    return { version };
  }
  const index = source.startsWith('registry+') ? source.slice('registry+'.length) : source;
  return { 'registry-index': index, version };
}

/** Whether two paths name one directory, links resolved. */
function sameDirectory(first: string, second: string): boolean {
  try {
    return realpathSync(first) === realpathSync(second);
  } catch {
    return false;
  }
}

/** The packages a package depends on directly, by id. */
function dependenciesOf(metadata: CargoMetadata, id: string): MetadataPackage[] {
  const ids = new Set(
    metadata.resolve.nodes.find((node) => node.id === id)?.deps.map((dep) => dep.pkg),
  );
  return metadata.packages.filter((each) => ids.has(each.id));
}

/**
 * The reader's facts from the package's metadata. A package with no library target, or one that
 * resolves no `loomcli-plugins`, fails with a sentence that says what to add.
 */
function readerFacts(
  metadata: CargoMetadata,
  directory: string,
  command: ReadingCommand,
): ReaderFacts {
  const application = metadata.packages.find((each) =>
    sameDirectory(dirname(each.manifest_path), directory),
  );
  const library = application?.targets.find((target) =>
    target.kind.some((kind) => ['dylib', 'lib', 'rlib'].includes(kind)),
  );
  if (application === undefined || library === undefined) {
    throw new Error(noLibraryTarget(join(directory, cargoManifestFile), command));
  }
  const plugins = dependenciesOf(metadata, application.id).find(
    (each) => each.name === 'loomcli-plugins',
  );
  const core =
    plugins === undefined
      ? undefined
      : dependenciesOf(metadata, plugins.id).find((each) => each.name === 'loomcli-core');
  if (plugins === undefined || core === undefined) {
    throw new Error(noLoomcliPlugins(command));
  }
  return {
    application: { directory: dirname(application.manifest_path), name: application.name },
    core: dependencySpec(core),
    library: library.src_path,
    plugins: dependencySpec(plugins),
    reader: readerNameFor(dirname(application.manifest_path)),
    targetDirectory: metadata.target_directory,
    workspaceRoot: metadata.workspace_root,
  };
}

/**
 * The `[patch]` tables of the workspace root's `Cargo.toml`, each relative `path` resolved against
 * the root, so they apply from the reader crate as they apply to the package, or `undefined` when
 * the root patches nothing.
 */
function rebasedPatches(workspaceRoot: string): Record<string, unknown> | undefined {
  const patch = tableOf(readCargoManifest(workspaceRoot).table.patch);
  if (patch === undefined) {
    return undefined;
  }
  return Object.fromEntries(
    Object.entries(patch).map(([source, crates]) => [
      source,
      Object.fromEntries(
        Object.entries(tableOf(crates) ?? {}).map(([name, spec]) => {
          const table = tableOf(spec);
          const path = table?.path;
          return [
            name,
            typeof path === 'string' ? { ...table, path: resolve(workspaceRoot, path) } : spec,
          ];
        }),
      ),
    ]),
  );
}

/**
 * The reader crate's `Cargo.toml`: a workspace of its own, so a workspace above the target
 * directory does not claim it, the application's library by path, Loom's crates as the package
 * resolves them with the skills plugin on, the `serde_json` and `tokio` Loom's core already brings,
 * and the workspace root's patches.
 */
function readerManifest(facts: ReaderFacts): string {
  const patch = rebasedPatches(facts.workspaceRoot);
  const manifest = {
    dependencies: {
      [applicationDependency]: {
        package: facts.application.name,
        path: facts.application.directory,
      },
      'loomcli-core': facts.core,
      'loomcli-plugins': { ...facts.plugins, features: ['skills'] },
      serde_json: '1',
      tokio: { features: ['rt'], version: '1' },
    },
    package: { edition: '2021', name: facts.reader, publish: false, version: '0.0.0' },
    ...(patch === undefined ? {} : { patch }),
    workspace: {},
  };
  return `# loom writes this crate to read the application, and overwrites it on every run.\n${stringify(manifest)}\n`;
}

/** Writes a file unless it already holds the text, so cargo does not rebuild an unchanged crate. */
function writeChanged(path: string, text: string): void {
  if (existsSync(path) && readFileSync(path, 'utf8') === text) {
    return;
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

/**
 * Writes the reader crate under the target directory and copies the workspace's `Cargo.lock`
 * beside it, so the reader resolves every crate the package locks to the same version. It answers
 * the crate's folder.
 */
function writeReaderCrate(facts: ReaderFacts): string {
  const folder = join(facts.targetDirectory, facts.reader);
  writeChanged(join(folder, cargoManifestFile), readerManifest(facts));
  writeChanged(join(folder, 'src', 'main.rs'), rustReaderMain);
  const lock = join(facts.workspaceRoot, 'Cargo.lock');
  if (existsSync(lock)) {
    copyFileSync(lock, join(folder, 'Cargo.lock'));
  }
  return folder;
}

/** A Rust read: the package directory, the projection, and the command that reads. */
interface RustReadRequest {
  readonly command: ReadingCommand;
  /** The working directory, which a sentence shows the library target's source file from. */
  readonly cwd: string;
  readonly directory: string;
  readonly projection: Projection;
}

/** Runs `cargo metadata` in the package directory and reads its answer. */
async function cargoMetadata(run: RunHost, request: RustReadRequest): Promise<CargoMetadata> {
  const args = [
    'metadata',
    '--format-version',
    '1',
    '--manifest-path',
    join(request.directory, cargoManifestFile),
  ];
  const missing = cargoMissingToRead(request.command);
  const call = { args, command: 'cargo', cwd: request.directory, env: run.host.env, missing };
  const result = await supervise(run, call);
  if (result === undefined) {
    run.signal.throwIfAborted();
    throw new Error(cargoMetadataFailed(request.command));
  }
  if (result.code !== 0) {
    throw new Error(cargoMetadataFailed(request.command));
  }
  return parseOrThrow(metadataSchema, JSON.parse(result.stdout));
}

/**
 * Builds the reader crate into the package's target directory, so it reuses what the package's
 * own builds compiled, as a `source` build whatever `LOOM_RELEASE` holds, and answers its
 * executable.
 */
async function buildReader(
  run: RunHost,
  request: RustReadRequest,
  facts: ReaderFacts,
  folder: string,
): Promise<string | undefined> {
  const args = [
    'build',
    '--manifest-path',
    join(folder, cargoManifestFile),
    '--target-dir',
    facts.targetDirectory,
    '--message-format=json-render-diagnostics',
  ];
  const env = { ...run.host.env, LOOM_RELEASE: undefined };
  const missing = cargoMissingToRead(request.command);
  const result = await supervise(run, {
    args,
    command: 'cargo',
    cwd: request.directory,
    env,
    missing,
  });
  if (result === undefined) {
    return undefined;
  }
  const executable = result.code === 0 ? builtExecutable(result.stdout, facts.reader) : undefined;
  if (executable === undefined) {
    throw new Error(readerNotBuilt(request.command));
  }
  return executable;
}

/**
 * Runs the reader in the package directory and answers what it wrote to its result file, which
 * lives in a folder of its own under the reader crate's, removed once it is read or when a shutdown
 * ends before the run has unwound. A reader that ends without a result fails with its exit code.
 */
async function runReaderCrate(
  run: RunHost,
  request: RustReadRequest,
  folder: string,
  executable: string,
): Promise<unknown> {
  const temporary = mkdtempSync(join(folder, 'result-'));
  const removeTemporary = () => {
    rmSync(temporary, { force: true, recursive: true });
  };
  const removeCleanup = run.onShutdown(removeTemporary);
  try {
    const resultFile = join(temporary, 'result.json');
    const args = [resultFile, request.projection];
    const missing = readerNotBuilt(request.command);
    const call = { args, command: executable, cwd: request.directory, env: run.host.env, missing };
    const result = await supervise(run, call);
    if (result === undefined) {
      run.signal.throwIfAborted();
      return undefined;
    }
    if (!existsSync(resultFile)) {
      throw new Error(readerEnded(result.code, request.command));
    }
    return JSON.parse(readFileSync(resultFile, 'utf8'));
  } finally {
    removeCleanup();
    removeTemporary();
  }
}

/**
 * Reads a Rust package's application through its reader crate and answers the projection,
 * validated against schema, or throws the failure the read reports, worded for the library
 * target's source file as the working directory shows it.
 */
async function readRustProjection<Schema extends BaseSchema<unknown, unknown, BaseIssue<unknown>>>(
  run: RunHost,
  request: RustReadRequest,
  schema: Schema,
): Promise<InferOutput<Schema>> {
  const facts = readerFacts(await cargoMetadata(run, request), request.directory, request.command);
  const folder = writeReaderCrate(facts);
  const executable = await buildReader(run, request, facts, folder);
  run.signal.throwIfAborted();
  if (executable === undefined) {
    throw new Error(readerNotBuilt(request.command));
  }
  const value = await runReaderCrate(run, request, folder, executable);
  run.signal.throwIfAborted();
  const module = shown(request.cwd, facts.library);
  return projectionAnswer({ language: 'rust', module, schema, value });
}

export { readRustProjection };
export type { ReadingCommand, RustReadRequest };
