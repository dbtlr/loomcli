import { dirname, resolve } from 'node:path';

import {
  packageVersionKeys,
  readCargoManifest,
  siteKey,
  tableOf,
  valueAt,
  withCargoString,
  workspaceRoot,
  workspaceVersionKeys,
} from './cargo-manifest.js';
import type { CargoManifest } from './cargo-manifest.js';
import { cargoRequirementUnwritable } from './messages.js';

/*
 * The version requirements a cut sets under ADR-0230. Crates.io accepts a path dependency only with
 * a `version` beside it, so a cut that sets a package's version also sets the requirement of each
 * path dependency on that package, in the manifests the cut already reads.
 */

/** The dependency tables of a manifest, and of each `[target.<name>]` table. */
const dependencyKinds = ['dependencies', 'dev-dependencies', 'build-dependencies'];

/**
 * A requirement written as one version, with a leading `=`, `^`, or `~` or none: the forms a cut
 * sets. A comparison operator, a comma, or a wildcard leaves a requirement as the author wrote it.
 */
const settableRequirement =
  /^(?<prefix>[=^~]\s*)?\d+(?:\.\d+){0,2}(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/u;

/** A path dependency's requirement a cut sets: where it is, what it names, and what it holds. */
interface CargoRequirement {
  /** The directory its `path` names, resolved against the directory of the manifest that holds it. */
  readonly directory: string;
  readonly keys: readonly string[];
  readonly name: string;
  /** The operator and the space after it, as written, kept when the version is set. */
  readonly prefix: string;
  readonly text: string;
}

/** The places in a manifest that hold dependency entries, each as the keys that lead to it. */
function dependencyScopes(table: Readonly<Record<string, unknown>>): string[][] {
  const targets = Object.keys(tableOf(table.target) ?? {}).map((name) => ['target', name]);
  return [
    ...[[], ...targets].flatMap((scope) => dependencyKinds.flatMap((kind) => [[...scope, kind]])),
    ['workspace', 'dependencies'],
  ];
}

/**
 * Every path dependency in the manifest that holds a string `path` and a string `version` in a
 * form a cut can set, in a dependency table, a target's, or `[workspace.dependencies]`.
 */
function pathRequirements(manifest: CargoManifest): CargoRequirement[] {
  return dependencyScopes(manifest.table).flatMap((scope) =>
    Object.entries(tableOf(valueAt(manifest.table, scope)) ?? {}).flatMap(([name, entry]) => {
      const { path, version } = tableOf(entry) ?? {};
      if (typeof path !== 'string' || typeof version !== 'string') {
        return [];
      }
      const prefix = settableRequirement.exec(version)?.groups?.prefix;
      return settableRequirement.test(version)
        ? [
            {
              directory: resolve(dirname(manifest.path), path),
              keys: [...scope, name, 'version'],
              name,
              prefix: prefix ?? '',
              text: version,
            },
          ]
        : [];
    }),
  );
}

/**
 * Whether the package in the directory is one the cut versions: it sets its own `[package] version`
 * at a site the cut sets, or inherits it from a workspace root whose version the cut sets. A
 * directory with no `Cargo.toml` the tool can read holds no such package.
 */
function isVersioned(directory: string, sites: ReadonlySet<string>) {
  try {
    const manifest = readCargoManifest(directory);
    const version = tableOf(manifest.table.package)?.version;
    if (typeof version === 'string') {
      return sites.has(siteKey(manifest.path, packageVersionKeys));
    }
    const root = tableOf(version)?.workspace === true ? workspaceRoot(manifest) : undefined;
    return root !== undefined && sites.has(siteKey(root.path, workspaceVersionKeys));
  } catch {
    return false;
  }
}

/**
 * The requirements in the manifest a cut sets: each path dependency in a settable form on a
 * package the cut versions, `sites` naming the places where the cut sets a version.
 */
function cargoRequirements(manifest: CargoManifest, sites: ReadonlySet<string>) {
  return pathRequirements(manifest).filter(({ directory }) => isVersioned(directory, sites));
}

/**
 * The manifest with the requirement set to the version, keeping its operator, and every other byte.
 * A requirement written in a form with no one-string replacement, such as with an escape, fails.
 */
function withCargoRequirement(
  source: string,
  path: string,
  requirement: CargoRequirement,
  version: string,
): string {
  const edited = withCargoString(source, requirement.keys, `${requirement.prefix}${version}`);
  if (edited === undefined) {
    throw new Error(cargoRequirementUnwritable(path, requirement.name));
  }
  return edited;
}

export { cargoRequirements, withCargoRequirement };
export type { CargoRequirement };
