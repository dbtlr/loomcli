import { lstatSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

import { array, minLength, pipe, safeParse, string } from 'valibot';

import {
  sharedCargoRootNotVersioned,
  sharedCargoWithoutRoot,
  sharedCargoWithoutVersion,
  sharedFileDenied,
  sharedFileIrregular,
  sharedFileMissing,
  sharedFileOtherVersion,
  sharedFileUnparsed,
  sharedFileUnreadable,
  sharedFileWithoutVersion,
  sharedVersionNotList,
  sharedVersionRefused,
} from '../commands/changelog/messages.js';
import {
  cargoManifestFile,
  packageVersionKeys,
  parseCargoManifest,
  siteKey,
  tableOf,
  valueAt,
  workspaceRoot,
  workspaceVersionKeys,
} from './cargo-manifest.js';
import type { CargoManifest, CargoVersion } from './cargo-manifest.js';
import { parseManifest } from './manifest.js';
import { systemErrorCode } from './system-error.js';

/** The value of `sharedVersion`, checked as one value: a list of nonempty strings. */
const entryList = array(pipe(string(), minLength(1)));

function refuse(entry: string, problem: string): never {
  throw new Error(sharedVersionRefused(entry, problem));
}

function describe(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The failure of a listed file that could not be read, named from the system error's code: a file
 * gone by the time it is read reads as missing.
 */
function unreadable(entry: string, error: unknown): Error {
  const code = systemErrorCode(error);
  if (code === 'ENOENT' || code === 'ENOTDIR') {
    return new Error(sharedVersionRefused(entry, sharedFileMissing), { cause: error });
  }
  const sentence =
    code === 'EACCES' || code === 'EPERM'
      ? sharedFileDenied(entry, code)
      : sharedFileUnreadable(entry, code);
  return new Error(sentence, { cause: error });
}

/** What a listed file is, or `undefined` when it is missing. A failure names the entry and the cause. */
function entryStats(entry: string, path: string) {
  try {
    return lstatSync(path, { throwIfNoEntry: false });
  } catch (error) {
    throw unreadable(entry, error);
  }
}

/**
 * The source of a listed file, or the failure naming why the entry cannot carry the version. The
 * entry's own file type tells a directory or a symbolic link from a regular file.
 */
function sharedSource(entry: string, path: string) {
  const stats = entryStats(entry, path);
  if (stats === undefined) {
    return refuse(entry, sharedFileMissing);
  }
  if (!stats.isFile()) {
    return refuse(entry, sharedFileIrregular);
  }
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    throw unreadable(entry, error);
  }
}

// The `version` string of a listed file, or the failure naming why it has none.
function sharedVersion(entry: string, source: string, path: string) {
  let parsed: Record<string, unknown> = {};
  try {
    parsed = parseManifest(source, path);
  } catch (error) {
    return refuse(entry, sharedFileUnparsed(describe(error)));
  }
  const { version } = parsed;
  return typeof version === 'string' ? version : refuse(entry, sharedFileWithoutVersion);
}

/** Where a listed `Cargo.toml` holds the version a cut sets, or that it inherits its version. */
type CargoSite =
  | { readonly inherits: true; readonly manifest: CargoManifest }
  | { readonly inherits: false; readonly keys: readonly string[]; readonly text: string };

/**
 * Where a listed `Cargo.toml` holds the version a cut sets, under ADR-0230: its own
 * `[package] version` when it sets one, else, as a workspace root, its `[workspace.package]
 * version`. A root that sets both has its `[package] version` set alone. A member that inherits its
 * version sets none and is judged against the roots the cut versions.
 */
function cargoSite(entry: string, source: string, path: string): CargoSite {
  let manifest: CargoManifest | undefined = undefined;
  try {
    manifest = parseCargoManifest(source, path);
  } catch (error) {
    return refuse(entry, sharedFileUnparsed(describe(error)));
  }
  const own = valueAt(manifest.table, packageVersionKeys);
  if (typeof own === 'string') {
    return { inherits: false, keys: packageVersionKeys, text: own };
  }
  const root = valueAt(manifest.table, workspaceVersionKeys);
  if (typeof root === 'string') {
    return { inherits: false, keys: workspaceVersionKeys, text: root };
  }
  if (tableOf(own)?.workspace === true) {
    return { inherits: true, manifest };
  }
  return refuse(entry, sharedCargoWithoutVersion);
}

/** A listed `Cargo.toml` that inherits its version. */
interface InheritingMember {
  readonly entry: string;
  /** The `Cargo.toml` of the workspace root whose version it inherits. */
  readonly root: string;
}

/** The root a listed member inherits its version from, or the failure when none is above it. */
function inheritedSite(entry: string, manifest: CargoManifest): InheritingMember {
  const root = workspaceRoot(manifest);
  if (root === undefined) {
    throw new Error(sharedCargoWithoutRoot(entry));
  }
  return { entry, root: root.path };
}

/** A listed manifest, a `package.json` or a `Cargo.toml`: its absolute path and its source. */
export interface SharedManifest {
  readonly path: string;
  readonly source: string;
}

/** The `Cargo.toml` files `sharedVersion` lists in a Rust package, read by a cut. */
export interface SharedCargo {
  /** Each listed member that inherits its version, with the root it inherits it from. */
  readonly inheriting: InheritingMember[];
  /** Each listed file as its path and source, whether or not the cut sets a version in it. */
  readonly manifests: SharedManifest[];
  /** Each place a listed file holds a version the cut sets. */
  readonly sites: CargoVersion[];
}

/**
 * The entries `sharedVersion` holds, or the failure for a value that is not a list of nonempty
 * strings. The configuration file's schema passes the value through as written, so this is the
 * one place it is checked, and a rejected value fails the cut instead of dropping.
 */
export function sharedEntries(value: unknown): string[] {
  if (value === undefined) {
    return [];
  }
  const parsed = safeParse(entryList, value);
  if (!parsed.success) {
    throw new Error(sharedVersionNotList);
  }
  return parsed.output;
}

/**
 * Reads each manifest `sharedVersion` lists, resolved against the package directory. The package's
 * own `package.json` and a repeated file count once. A file that is missing, is not a regular file,
 * cannot be read, does not parse, has no `version` string, or holds a version other than the
 * package's current one fails the cut, naming the key and the file, before anything changes.
 */
export function sharedManifests(
  directory: string,
  value: unknown,
  own: string,
  current: string,
): SharedManifest[] {
  const seen = new Set([own]);
  const manifests: SharedManifest[] = [];
  for (const entry of sharedEntries(value)) {
    const path = resolve(directory, entry);
    if (!seen.has(path)) {
      seen.add(path);
      const source = sharedSource(entry, path);
      const version = sharedVersion(entry, source, path);
      if (version !== current) {
        refuse(entry, sharedFileOtherVersion(version, current));
      }
      manifests.push({ path, source });
    }
  }
  return manifests;
}

/**
 * Reads each `Cargo.toml` `sharedVersion` lists in a Rust package, resolved against the package
 * directory, and where it holds the version. The package's own `Cargo.toml`, the site of its own
 * version, and a repeated site count once, so a member listing the workspace root it inherits from
 * sets the root once. A file is refused as a `package.json` is. A member that inherits its version
 * sets none, and `checkInheritedRoots` judges the root it inherits from.
 */
export function sharedCargoSites(
  directory: string,
  value: unknown,
  own: CargoVersion,
): SharedCargo {
  const seen = new Set([siteKey(own.path, own.keys)]);
  const shared: SharedCargo = { inheriting: [], manifests: [], sites: [] };
  const listed = sharedEntries(value).filter(
    (entry) => resolve(directory, entry) !== join(directory, cargoManifestFile),
  );
  for (const entry of listed) {
    const path = resolve(directory, entry);
    const source = sharedSource(entry, path);
    const site = cargoSite(entry, source, path);
    if (!shared.manifests.some((listedFile) => listedFile.path === path)) {
      shared.manifests.push({ path, source });
    }
    if (site.inherits) {
      shared.inheriting.push(inheritedSite(entry, site.manifest));
    } else {
      if (site.text !== own.text) {
        refuse(entry, sharedFileOtherVersion(site.text, own.text));
      }
      if (!seen.has(siteKey(path, site.keys))) {
        seen.add(siteKey(path, site.keys));
        shared.sites.push({ keys: site.keys, path, source, text: site.text });
      }
    }
  }
  return shared;
}

/**
 * Refuses a listed member whose inherited version the cut does not set: `sites` holds each place
 * the cut sets a version, and the failure names the entry and the root to list beside it.
 */
export function checkInheritedRoots(
  directory: string,
  inheriting: readonly InheritingMember[],
  sites: ReadonlySet<string>,
) {
  for (const { entry, root } of inheriting) {
    if (!sites.has(siteKey(root, workspaceVersionKeys))) {
      throw new Error(sharedCargoRootNotVersioned(entry, relative(directory, root)));
    }
  }
}
