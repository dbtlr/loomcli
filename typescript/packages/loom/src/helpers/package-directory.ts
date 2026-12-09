import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { cargoManifestFile, dependsOnLoomCore, readCargoManifest } from './cargo-manifest.js';
import type { LoomConfig, PackageLanguage } from './loom-config.js';
import { parseManifest } from './manifest.js';
import {
  bothManifestsDependOnCore,
  neitherManifestDependsOnCore,
  noPackageManifest,
} from './messages.js';
import { readWorkingFile } from './repository.js';

/** The file name of a TypeScript package's manifest. */
const npmManifestFile = 'package.json';

/** Whether a directory holds a manifest of either language. */
function holdsManifest(directory: string) {
  return (
    existsSync(join(directory, npmManifestFile)) || existsSync(join(directory, cargoManifestFile))
  );
}

/**
 * The nearest directory at or above the working directory that holds a `package.json` or a
 * `Cargo.toml`, or `undefined` when none is at or above it.
 */
function nearestPackageDirectory(cwd: string): string | undefined {
  let directory = resolve(cwd);
  while (!holdsManifest(directory)) {
    const parent = dirname(directory);
    if (parent === directory) {
      return undefined;
    }
    directory = parent;
  }
  return directory;
}

/**
 * The package a `loom` command acts on: the nearest directory at or above the working directory
 * that holds a `package.json` or a `Cargo.toml`. A monorepo root is its own package, never the set
 * of its members.
 */
function packageDirectory(cwd: string) {
  const directory = nearestPackageDirectory(cwd);
  if (directory === undefined) {
    throw new Error(noPackageManifest(cwd));
  }
  return directory;
}

/** The `package.json` dependency fields, any of which makes a package depend on core. */
const npmDependencyFields = [
  'dependencies',
  'devDependencies',
  'optionalDependencies',
  'peerDependencies',
];

/** Whether the `package.json` in a directory depends on `@loomcli/core` in any dependency field. */
function npmDependsOnCore(directory: string) {
  const path = join(directory, npmManifestFile);
  const manifest = parseManifest(readWorkingFile(directory, npmManifestFile), path);
  return npmDependencyFields.some((field) => {
    const dependencies = manifest[field];
    return (
      typeof dependencies === 'object' && dependencies !== null && '@loomcli/core' in dependencies
    );
  });
}

/**
 * The language of the package in a directory, under ADR-0223: the manifest that depends on Loom's
 * core decides, and a directory with one manifest takes that manifest's language. When both
 * manifests depend on core, or neither does, `language` from the configuration file decides, and
 * without it the command fails, naming both files.
 */
function packageLanguage(
  directory: string,
  configured: PackageLanguage | undefined,
): PackageLanguage {
  const npm = existsSync(join(directory, npmManifestFile));
  const cargo = existsSync(join(directory, cargoManifestFile));
  if (!npm || !cargo) {
    return cargo ? 'rust' : 'typescript';
  }
  const typescript = npmDependsOnCore(directory);
  const rust = dependsOnLoomCore(readCargoManifest(directory));
  if (typescript !== rust) {
    return rust ? 'rust' : 'typescript';
  }
  if (configured !== undefined) {
    return configured;
  }
  const files = [join(directory, npmManifestFile), join(directory, cargoManifestFile)] as const;
  throw new Error(
    rust ? bothManifestsDependOnCore(...files) : neitherManifestDependsOnCore(...files),
  );
}

/** The package a command acts on: its directory and the language whose adapter serves it. */
interface LoomPackage {
  readonly directory: string;
  readonly language: PackageLanguage;
}

/** The package directory at or above the working directory, and the package's language. */
function loomPackage(cwd: string, config: LoomConfig): LoomPackage {
  const directory = packageDirectory(cwd);
  return { directory, language: packageLanguage(directory, config.language) };
}

export { loomPackage, nearestPackageDirectory, packageDirectory, packageLanguage };
export type { LoomPackage };
