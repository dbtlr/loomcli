import { writeFileSync } from 'node:fs';
import { basename, join, posix, relative } from 'node:path';

import { fragmentGuide } from '../../content/fragment-guide.js';
import { installerScript } from '../../content/installer-script.js';
import {
  cargoManifest,
  clippyConfig,
  rustApplicationModule,
  rustAssemblyTest,
  rustEntry,
  rustLibraryRoot,
} from '../../content/rust-scaffold.js';
import {
  cargoBinaries,
  cargoReleaseName,
  cargoRepository,
  declaresCrate,
  parseCargoManifest,
  readCargoManifest,
  valueAt,
  withCliPin,
  workspaceRoot,
} from '../../helpers/cargo-manifest.js';
import type { CargoManifest } from '../../helpers/cargo-manifest.js';
import type { PostInstall } from '../../helpers/loom-config.js';
import { loomVersion } from '../../helpers/loom-version.js';
import type { RunHost } from '../../helpers/run-host.js';
import type { ScaffoldLayout } from '../../helpers/scaffold.js';
import { systemErrorCode } from '../../helpers/system-error.js';
import { parseSemVer } from '../../helpers/version.js';
import { cargoAdd } from './cargo-add.js';
import type { Piece } from './command.js';
import {
  executableMode,
  isSelected,
  namedPieces,
  writeFailure,
  writeFile,
  writeManaged,
  writeOnce,
} from './files.js';
import type { FileRun } from './files.js';
import {
  addedCargoKey,
  cargoInstallerWithoutRepository,
  cargoManifestAppeared,
  cargoPackageUnnamed,
  invalidCliPin,
  misplacedCliPin,
  wroteFile,
} from './messages.js';
import type { SkillRootPlan } from './skill-root.js';
import { rustSkills, writeSkills } from './skills.js';

/*
 * `loom init` in a Rust package, the Rust language adapter's scaffold. Init writes
 * no `package.json` here, and writes `loom.config.json` only to hold a confirmed
 * `paths.skillRoot`. The scaffold files sit where cargo finds them,
 * because `paths.source`, `paths.application`, and `paths.entry` do not apply in a Rust package;
 * the fragment guide and the installer script follow the configuration as they do in any package.
 */

/** Loom's crates a Rust application depends on. */
const crates = ['loomcli-core'];

/** Loom's crates a Rust application's tests depend on. */
const developmentCrates = ['loomcli-testing'];

/** The integration test that runs the assembly check, which cargo discovers under `tests/`. */
const assemblyTestPath = 'tests/application.rs';

/** The managed clippy configuration, in the package directory, where clippy reads it. */
const clippyPath = 'clippy.toml';

/** An init run in a Rust package: where it writes, how it reports, and the host it runs cargo on. */
type RustRun = FileRun & RunHost;

/**
 * The package a run acts on: whether init starts it, where the configuration puts the fragment
 * guide and the installer script, and the release name, post-install declaration, and tag prefix
 * the installer script renders, and the plan of the skill root, which a run that writes the piece
 * `skill` makes before it writes any file.
 */
interface RustTarget {
  readonly fresh: boolean;
  readonly planSkills: () => Promise<SkillRootPlan | undefined>;
  readonly layout: Pick<ScaffoldLayout, 'guide' | 'guideChangelog' | 'installer'>;
  readonly name: string | undefined;
  readonly postInstall: PostInstall | undefined;
  readonly tagPrefix: string | undefined;
}

/**
 * Where cargo finds a package's scaffold files, each relative to the package directory: the
 * library root, `[lib] path` or `src/lib.rs`; the application module beside it; the root file of
 * each binary target, or `src/main.rs` when the package has none. `crate` is the library crate's
 * name, `[lib] name` or the package name with each `-` as `_`, which the binary and the test import
 * the Application from, and `name` is the application's name, its one binary target's or the
 * package's.
 */
interface RustLayout {
  readonly application: string;
  readonly binaries: readonly string[];
  readonly crate: string;
  readonly library: string;
  readonly name: string;
}

/** A string at the keys of a manifest, or `undefined` for any other value. */
function stringAt(manifest: CargoManifest, keys: readonly string[]) {
  const value = valueAt(manifest.table, keys);
  return typeof value === 'string' ? value : undefined;
}

/** The `[package] name` of a manifest. A manifest that names no package fails with a step. */
function packageName(manifest: CargoManifest): string {
  const name = stringAt(manifest, ['package', 'name']);
  if (name === undefined) {
    throw new Error(cargoPackageUnnamed(manifest.path));
  }
  return name;
}

/** Where cargo finds the package's scaffold files, from its manifest. */
function rustLayout(manifest: CargoManifest): RustLayout {
  const name = packageName(manifest);
  const library = (stringAt(manifest, ['lib', 'path']) ?? 'src/lib.rs').replace(/^\.\//u, '');
  const targets = cargoBinaries(manifest);
  const [only] = targets;
  return {
    application: posix.join(posix.dirname(library), 'application.rs'),
    binaries: targets.length === 0 ? ['src/main.rs'] : targets.map((target) => target.path),
    crate: stringAt(manifest, ['lib', 'name']) ?? name.replaceAll('-', '_'),
    library,
    name: targets.length === 1 && only !== undefined ? only.name : name,
  };
}

/** Plan a full run before the skill-root question, even for a member with no manifest yet. */
function cliPin(manifest: CargoManifest) {
  const root = workspaceRoot(manifest);
  const target = root ?? manifest;
  const scope = root === undefined ? 'package' : 'workspace';
  const keys = [scope, 'metadata', 'loom', 'cli-version'];
  const key = keys.join('.');
  const current = valueAt(target.table, keys);
  if (current !== undefined) {
    if (typeof current !== 'string' || parseSemVer(current) === undefined) {
      throw new Error(invalidCliPin(key, target.path));
    }
    return undefined;
  }
  const packageKeys = ['package', 'metadata', 'loom', 'cli-version'];
  if (
    root !== undefined &&
    [manifest, root].some((file) => valueAt(file.table, packageKeys) !== undefined)
  ) {
    throw new Error(misplacedCliPin(root.path));
  }
  const source = withCliPin(target, keys, loomVersion);
  if (source === undefined) {
    throw new Error(invalidCliPin(key, target.path));
  }
  return { key, path: target.path, source };
}

/**
 * Adds Loom's crates the package does not declare in any dependency table through `cargo add`, the
 * development crate with `--dev`, and prints one line for each crate added. A declared crate is
 * left where it is, and a package that declares every crate runs no cargo.
 */
async function addCrates(run: RustRun) {
  const manifest = readCargoManifest(run.directory);
  const groups = [
    { crates, flags: [], table: 'dependencies' },
    { crates: developmentCrates, flags: ['--dev'], table: 'dev-dependencies' },
  ];
  for (const { crates: group, flags, table } of groups) {
    const missing = group.filter((crate) => !declaresCrate(manifest, crate));
    if (missing.length > 0) {
      await cargoAdd(run, run.directory, flags, missing);
      for (const crate of missing) {
        run.line(addedCargoKey(`${table}.${crate}`));
      }
    }
  }
}

/**
 * Keeps the installer script current for the release name, the one binary target's or the
 * configuration's, and the GitHub repository `Cargo.toml` names, read through the workspace root
 * when the package inherits it. A package that names no GitHub repository gets no script and a
 * warning.
 */
function writeInstaller(run: RustRun, target: RustTarget) {
  const manifest = readCargoManifest(run.directory);
  const repository = cargoRepository(manifest);
  if (repository.kind !== 'address' || repository.host !== 'github.com') {
    run.warn(cargoInstallerWithoutRepository(target.layout.installer));
    return;
  }
  const script = installerScript(cargoReleaseName(manifest, undefined), repository.repository, {
    postInstall: target.postInstall,
    releaseName: target.name,
    tagPrefix: target.tagPrefix,
  });
  writeManaged(run, target.layout.installer, script, { mode: executableMode });
}

/** An editor may have created the manifest while init waited for an answer. */
function createManifest(run: RustRun, source: string) {
  const path = 'Cargo.toml';
  try {
    writeFileSync(join(run.directory, path), source, { flag: 'wx' });
  } catch (error) {
    const message =
      systemErrorCode(error) === 'EEXIST' ? cargoManifestAppeared : writeFailure(run, path, error);
    throw new Error(message, { cause: error });
  }
  run.line(wroteFile(path));
}

/**
 * One init run in a Rust package over the pieces it is limited to, all of them by default. A new
 * package starts with its `Cargo.toml`, named for the directory. The scaffold files come before
 * `cargo add`, because cargo refuses a manifest that has no target to build, and each piece reads
 * the manifest as the pieces before it left it.
 */
export async function initRust(run: RustRun, target: RustTarget, only: readonly Piece[]) {
  const selected = (piece: Piece) => isSelected(only, piece);
  const manifest = target.fresh
    ? parseCargoManifest(cargoManifest(basename(run.directory)), join(run.directory, 'Cargo.toml'))
    : readCargoManifest(run.directory);
  if (namedPieces.some(selected)) {
    packageName(manifest);
  }
  if (only.length === 0) {
    cliPin(manifest);
  }
  const skills = await target.planSkills();
  // A prompt may have been open while the author edited either manifest.
  const pin =
    only.length === 0
      ? cliPin(target.fresh ? manifest : readCargoManifest(run.directory))
      : undefined;
  if (target.fresh) {
    createManifest(run, pin?.path === manifest.path ? pin.source : manifest.source);
  }
  if (pin !== undefined) {
    const path = relative(run.directory, pin.path);
    if (!target.fresh || pin.path !== manifest.path) {
      writeFile(run, path, pin.source);
    }
    run.line(addedCargoKey(pin.key, path));
  }
  const layout = () => rustLayout(readCargoManifest(run.directory));
  if (selected('application')) {
    const { application, library, name } = layout();
    writeOnce(run, application, rustApplicationModule(name));
    writeOnce(run, library, rustLibraryRoot);
  }
  if (selected('entry')) {
    const { binaries, crate } = layout();
    for (const binary of binaries) {
      writeOnce(run, binary, rustEntry(crate));
    }
  }
  if (selected('test')) {
    writeOnce(run, assemblyTestPath, rustAssemblyTest(layout().crate));
  }
  if (selected('package')) {
    await addCrates(run);
  }
  if (selected('lint')) {
    writeManaged(run, clippyPath, clippyConfig, { syntax: 'toml' });
  }
  if (selected('changes')) {
    writeManaged(run, target.layout.guide, fragmentGuide(target.layout.guideChangelog, 'rust'));
  }
  if (skills !== undefined) {
    writeSkills(run, skills, await rustSkills());
  }
  if (selected('install')) {
    writeInstaller(run, target);
  }
}
