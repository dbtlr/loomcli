import { existsSync, readdirSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import { positionAt } from '@loom/json';
import { parse, TomlError } from 'smol-toml';

import { repositoryAddress } from './build-facts.js';
import {
  cargoManifestNotToml,
  cargoVersionUnwritable,
  noBinaryTarget,
  noCargoVersion,
  noWorkspaceRoot,
  workspaceKeyNamesNoRoot,
  noWorkspaceVersion,
  severalBinaryTargets,
} from './messages.js';
import { readWorkingFile } from './repository.js';

/*
 * The reader of a Rust package's `Cargo.toml`. Every command in a Rust package reads
 * the manifest through it: the binary targets as cargo finds them, the version and the repository,
 * each in `[package]` or inherited from the workspace root's `[workspace.package]`, and whether the
 * package depends on Loom's core. A cut sets the version through `withCargoVersion`, which changes
 * the one string that holds it.
 */

/** The file name of a Rust package's manifest. */
const cargoManifestFile = 'Cargo.toml';

/** The crate whose dependency makes a package Rust. */
const coreCrate = 'loomcli-core';

/** A `Cargo.toml` read: its absolute path, its source, and the table it holds. */
interface CargoManifest {
  readonly path: string;
  readonly source: string;
  readonly table: Readonly<Record<string, unknown>>;
}

/** Where a field's value lives: the manifest that holds it and the keys that lead to it there. */
interface CargoSite {
  readonly keys: readonly string[];
  readonly path: string;
}

/** Where the package's version lives, the source of the manifest that holds it, and the version. */
interface CargoVersion extends CargoSite {
  readonly source: string;
  readonly text: string;
}

/** The repository a package names, read as a host and `owner/name`. */
type CargoRepository =
  | { readonly kind: 'absent' }
  | { readonly kind: 'unreadable' }
  | { readonly host: string; readonly kind: 'address'; readonly repository: string };

/** A value as a TOML table, or `undefined` for any other value. */
function tableOf(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : undefined;
}

/** The value the keys lead to in a table, or `undefined` when a key on the way is missing. */
function valueAt(table: unknown, keys: readonly string[]): unknown {
  let value: unknown = table;
  for (const key of keys) {
    value = tableOf(value)?.[key];
  }
  return value;
}

/**
 * The offset of the place `smol-toml` names by its line and its UTF-16 column, where its lines end
 * at LF or CRLF.
 */
function offsetOf(text: string, line: number, column: number) {
  const before = text.split('\n').slice(0, line - 1);
  return before.reduce((offset, each) => offset + each.length + 1, 0) + column - 1;
}

/**
 * Parses a `Cargo.toml` source. A source that is not TOML fails with the file's path, the line and
 * column where it breaks, as an editor counts them, and the fix.
 */
function parseCargoManifest(source: string, path: string): CargoManifest {
  try {
    return { path, source, table: parse(source) };
  } catch (error) {
    if (!(error instanceof TomlError)) {
      throw error;
    }
    const place = positionAt(source, offsetOf(source, error.line, error.column));
    throw new Error(cargoManifestNotToml(path, place), { cause: error });
  }
}

/** Reads the `Cargo.toml` in a directory. */
function readCargoManifest(directory: string): CargoManifest {
  return parseCargoManifest(
    readWorkingFile(directory, cargoManifestFile),
    join(directory, cargoManifestFile),
  );
}

/** Whether the directory is the ancestor or lies below it. */
function isAtOrBelow(directory: string, ancestor: string) {
  const path = relative(ancestor, directory);
  return path === '' || !(path === '..' || path.startsWith(`..${sep}`) || isAbsolute(path));
}

/** The strings of a TOML array, or none for any other value. */
function stringsOf(value: unknown) {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string')
    : [];
}

/**
 * Whether a manifest with a `[workspace]` table leaves the package out, as cargo does: a path in
 * its `exclude`, resolved against its directory, is the package directory or one above it, and no
 * `members` entry, read as a literal path with no pattern expansion, is the package directory or
 * one above it.
 */
function leavesOut(manifest: CargoManifest, packageDirectory: string) {
  const directory = dirname(manifest.path);
  const workspace = tableOf(manifest.table.workspace);
  return (
    stringsOf(workspace?.exclude).some((entry) =>
      isAtOrBelow(packageDirectory, resolve(directory, entry)),
    ) &&
    !stringsOf(workspace?.members).some((entry) =>
      isAtOrBelow(packageDirectory, resolve(directory, entry)),
    )
  );
}

/**
 * The root a manifest's `[package] workspace` key names, `undefined` when it sets no key. A key
 * that names a directory with no `Cargo.toml`, or one with no `[workspace]` table, fails.
 */
function rootNamedByKey(manifest: CargoManifest): CargoManifest | undefined {
  const key = tableOf(manifest.table.package)?.workspace;
  if (typeof key !== 'string') {
    return undefined;
  }
  const directory = resolve(dirname(manifest.path), key);
  const root = existsSync(join(directory, cargoManifestFile))
    ? readCargoManifest(directory)
    : undefined;
  if (root === undefined || tableOf(root.table.workspace) === undefined) {
    throw new Error(workspaceKeyNamesNoRoot(manifest.path, join(directory, cargoManifestFile)));
  }
  return root;
}

/** The root a manifest on the walk names for the package, or `undefined` when it names none. */
function rootOf(manifest: CargoManifest, packageDirectory: string) {
  const named = rootNamedByKey(manifest);
  if (named !== undefined) {
    return named;
  }
  return tableOf(manifest.table.workspace) !== undefined && !leavesOut(manifest, packageDirectory)
    ? manifest
    : undefined;
}

/**
 * The workspace root of the package whose manifest this is, the one cargo finds: the
 * walk reads the package's manifest and then the `Cargo.toml` in each directory above it, nearest
 * first, and stops at the first that names a root, through a `[package] workspace` key or a
 * `[workspace]` table that does not leave the package out. It is `undefined` when none does.
 */
function workspaceRoot(manifest: CargoManifest): CargoManifest | undefined {
  const packageDirectory = dirname(manifest.path);
  let directory = packageDirectory;
  let root = rootOf(manifest, packageDirectory);
  while (root === undefined && dirname(directory) !== directory) {
    directory = dirname(directory);
    root = existsSync(join(directory, cargoManifestFile))
      ? rootOf(readCargoManifest(directory), packageDirectory)
      : undefined;
  }
  return root;
}

/**
 * Where a `[package]` field lives and its value: the package's own `[package]`, or, when it sets
 * `<field>.workspace = true`, the workspace root's `[workspace.package]`. A field the package does
 * not set reads `undefined`, and an inherited one with no workspace root above fails.
 */
function packageField(manifest: CargoManifest, field: string) {
  const own = tableOf(manifest.table.package)?.[field];
  if (tableOf(own)?.workspace !== true) {
    return { keys: ['package', field], manifest, value: own };
  }
  const root = workspaceRoot(manifest);
  if (root === undefined) {
    throw new Error(noWorkspaceRoot(manifest.path, field));
  }
  const keys = ['workspace', 'package', field];
  return { keys, manifest: root, value: valueAt(root.table, keys) };
}

/**
 * The value of a `[package]` field, read through the workspace root when the package inherits it,
 * or `undefined` when it is not set, such as `description` or `license` for a formula.
 */
function cargoPackageField(manifest: CargoManifest, field: string): unknown {
  return packageField(manifest, field).value;
}

/**
 * The package's version and where it lives: `[package] version`, or `[workspace.package] version`
 * in the workspace root when the package inherits it. A version that is missing fails with a step.
 */
function cargoVersion(manifest: CargoManifest): CargoVersion {
  const site = packageField(manifest, 'version');
  if (typeof site.value === 'string') {
    const { path, source } = site.manifest;
    return { keys: site.keys, path, source, text: site.value };
  }
  throw new Error(
    site.keys[0] === 'package'
      ? noCargoVersion(manifest.path)
      : noWorkspaceVersion(site.manifest.path, manifest.path),
  );
}

/**
 * The repository the package names, `[package] repository` or the workspace root's when the
 * package inherits it, read as a host and `owner/name` the way a `package.json` `repository` is.
 */
function cargoRepository(manifest: CargoManifest): CargoRepository {
  const { value } = packageField(manifest, 'repository');
  if (value === undefined) {
    return { kind: 'absent' };
  }
  const address = repositoryAddress(value);
  return address === undefined ? { kind: 'unreadable' } : { kind: 'address', ...address };
}

/** The file names in a directory, or none when it is missing or is not a directory. */
function entries(directory: string) {
  return existsSync(directory) ? readdirSync(directory, { withFileTypes: true }) : [];
}

/**
 * The binary targets cargo discovers under `src`: `src/main.rs`, named by the package, and each
 * `src/bin/<name>.rs` and `src/bin/<name>/main.rs`, in name order.
 */
function discoveredTargets(directory: string, name: unknown) {
  const targets: { name: string; path: string }[] = [];
  if (typeof name === 'string' && existsSync(join(directory, 'src/main.rs'))) {
    targets.push({ name, path: 'src/main.rs' });
  }
  const bin = join(directory, 'src/bin');
  const found = entries(bin).flatMap((entry) => {
    if (entry.isFile() && entry.name.endsWith('.rs')) {
      return [{ name: entry.name.slice(0, -'.rs'.length), path: `src/bin/${entry.name}` }];
    }
    return entry.isDirectory() && existsSync(join(bin, entry.name, 'main.rs'))
      ? [{ name: entry.name, path: `src/bin/${entry.name}/main.rs` }]
      : [];
  });
  return [...targets, ...found.toSorted((left, right) => left.name.localeCompare(right.name))];
}

/** A binary target: its name, and the path of its root file from the package directory. */
interface CargoBinary {
  readonly name: string;
  readonly path: string;
}

/**
 * The root file of a `[[bin]]` entry that gives no path, as cargo infers it: the discovered file
 * of that name, else where cargo looks for it, `src/main.rs` for the package's own name and
 * `src/bin/<name>.rs` for any other.
 */
function inferredBinaryPath(found: readonly CargoBinary[], name: string, packageName: unknown) {
  return (
    found.find((target) => target.name === name)?.path ??
    (name === packageName ? 'src/main.rs' : `src/bin/${name}.rs`)
  );
}

/**
 * The package's binary targets as cargo finds them, with the path of each one's root file, which
 * may not exist yet: each `[[bin]]` entry, then each target cargo discovers unless `[package]
 * autobins` is `false`. A discovered target that a `[[bin]]` entry names or points at is that
 * entry, counted once.
 */
function cargoBinaries(manifest: CargoManifest): CargoBinary[] {
  const packageTable = tableOf(manifest.table.package);
  const found = discoveredTargets(dirname(manifest.path), packageTable?.name);
  const declared = (Array.isArray(manifest.table.bin) ? manifest.table.bin : []).flatMap(
    (entry: unknown) => {
      const target = tableOf(entry);
      if (typeof target?.name !== 'string') {
        return [];
      }
      const path =
        typeof target.path === 'string'
          ? target.path.replace(/^\.\//u, '')
          : inferredBinaryPath(found, target.name, packageTable?.name);
      return [{ name: target.name, path }];
    },
  );
  const discovered =
    packageTable?.autobins === false
      ? []
      : found.filter(
          (target) =>
            !declared.some((entry) => entry.name === target.name || entry.path === target.path),
        );
  return [...declared, ...discovered];
}

/** The names of the package's binary targets as cargo finds them, under `cargoBinaries`. */
function cargoBinaryTargets(manifest: CargoManifest): string[] {
  return cargoBinaries(manifest).map((target) => target.name);
}

/**
 * The release name of a Rust package: the option, which is `--name` or the configuration file's
 * `name`, else the name of its one binary target. A package with several binary targets fails
 * whatever the option, listing them, because a release ships one binary, and one with none fails.
 */
function cargoReleaseName(manifest: CargoManifest, option: string | undefined): string {
  const targets = cargoBinaryTargets(manifest);
  const [only] = targets;
  if (targets.length > 1) {
    throw new Error(severalBinaryTargets(manifest.path, targets));
  }
  if (only === undefined) {
    throw new Error(noBinaryTarget(manifest.path));
  }
  return option ?? only;
}

/** The dependency tables of a manifest that make a package depend on a crate. */
const dependencyTables = [
  'dependencies',
  'dev-dependencies',
  'build-dependencies',
  'dev_dependencies',
  'build_dependencies',
];

/** Whether a dependency table declares the crate, under its own name or renamed to it. */
function declares(table: unknown, crate: string) {
  return Object.entries(tableOf(table) ?? {}).some(([key, specification]) => {
    const renamed = tableOf(specification)?.package;
    return (typeof renamed === 'string' ? renamed : key) === crate;
  });
}

/**
 * Whether the package declares the crate in any dependency table, a `[target.<cfg>]` one included,
 * under its own name or renamed to it. `[workspace.dependencies]` declares versions for members and
 * is no dependency itself.
 */
function declaresCrate(manifest: CargoManifest, crate: string): boolean {
  const scopes = [manifest.table, ...Object.values(tableOf(manifest.table.target) ?? {})];
  return scopes.some((scope) =>
    dependencyTables.some((name) => declares(tableOf(scope)?.[name], crate)),
  );
}

/** Whether the package depends on `loomcli-core`, under `declaresCrate`. */
function dependsOnLoomCore(manifest: CargoManifest): boolean {
  return declaresCrate(manifest, coreCrate);
}

/** Where each `"<text>"` and `'<text>'` string starts in a source, in order. */
function stringOffsets(source: string, text: string) {
  const offsets: number[] = [];
  for (const quote of ['"', "'"]) {
    const token = `${quote}${text}${quote}`;
    for (let at = source.indexOf(token); at !== -1; at = source.indexOf(token, at + 1)) {
      offsets.push(at);
    }
  }
  return offsets.toSorted((left, right) => left - right);
}

/** The source parsed, or `undefined` when it does not parse. */
function parsedOrUndefined(source: string) {
  try {
    return parse(source);
  } catch {
    return undefined;
  }
}

/** A table with the value at the keys replaced, its other values shared. */
function withValue(table: unknown, keys: readonly string[], value: unknown): unknown {
  const [key, ...rest] = keys;
  if (key === undefined) {
    return value;
  }
  const current = tableOf(table) ?? {};
  return { ...current, [key]: withValue(current[key], rest, value) };
}

/**
 * Whether a candidate source holds the version at the keys and is otherwise the same document as
 * the original: both read alike once the value at the keys is set aside.
 */
function changesOnly(
  candidate: string,
  original: unknown,
  keys: readonly string[],
  version: string,
) {
  const parsed = parsedOrUndefined(candidate);
  return (
    parsed !== undefined &&
    valueAt(parsed, keys) === version &&
    isDeepStrictEqual(withValue(parsed, keys, undefined), withValue(original, keys, undefined))
  );
}

/**
 * The manifest with the string at the keys set to the value and every other byte kept, or
 * `undefined` when no replacement of one string does that. It replaces the string that holds the
 * current value as written, in either quote, and proves the edit by parsing the result: the one
 * string whose replacement changes that value and no other is the edit, so a comment, another entry
 * at the same text, or a multi-line string that repeats it never changes. A string written in
 * another form, such as with an escape, has no edit.
 */
function withCargoString(source: string, keys: readonly string[], value: string) {
  const original = parse(source);
  const current = valueAt(original, keys);
  const text = typeof current === 'string' ? current : '';
  for (const offset of stringOffsets(source, text)) {
    const quote = source.charAt(offset);
    const candidate = `${source.slice(0, offset)}${quote}${value}${quote}${source.slice(offset + text.length + 2)}`;
    if (changesOnly(candidate, original, keys, value)) {
      return candidate;
    }
  }
  return undefined;
}

/**
 * Add a missing CLI pin without serializing the author's TOML. Usually a new table suffices.
 * For an existing table, try inserting the remaining dotted key after its header or opening
 * brace. As with a version cut, reparse each edit to prove it changes only the intended key.
 */
function withCliPin(manifest: CargoManifest, keys: readonly string[], version: string) {
  const { source, table } = manifest;
  const newline = source.includes('\r\n') ? '\r\n' : '\n';
  const entry = (start: number) => `${keys.slice(start).join('.')} = "${version}"`;
  const header = `[${keys.slice(0, -1).join('.')}]`;
  const appended = `${source}${newline}${header}${newline}${entry(3)}${newline}`;
  if (changesOnly(appended, table, keys, version)) {
    return appended;
  }
  for (const match of source.matchAll(/^[ \t]*\[[^\n]*\n?|\{[ \t]*/gmu)) {
    const at = match.index + match[0].length;
    const inline = match[0].startsWith('{');
    for (const start of [3, 2, 1]) {
      const insertion = inline
        ? entry(start) + (source.slice(at).trimStart().startsWith('}') ? '' : ', ')
        : `${match[0].endsWith('\n') ? '' : newline}${entry(start)}${newline}`;
      const candidate = source.slice(0, at) + insertion + source.slice(at);
      if (changesOnly(candidate, table, keys, version)) {
        return candidate;
      }
    }
  }
  const dotted = `${entry(0)}${newline}${source}`;
  return changesOnly(dotted, table, keys, version) ? dotted : undefined;
}

/** The manifest with the version at the keys set, a cut's edit of a version; see `withCargoString`. */
function withCargoVersion(
  source: string,
  path: string,
  keys: readonly string[],
  version: string,
): string {
  const edited = withCargoString(source, keys, version);
  if (edited === undefined) {
    const current = valueAt(parse(source), keys);
    throw new Error(cargoVersionUnwritable(path, typeof current === 'string' ? current : ''));
  }
  return edited;
}

/** The keys of a package's own version. */
const packageVersionKeys = ['package', 'version'];

/** The keys of a workspace root's version. */
const workspaceVersionKeys = ['workspace', 'package', 'version'];

/** One key per place a version lives: the file and the keys that lead to it there. */
function siteKey(path: string, keys: readonly string[]) {
  return [path, ...keys].join('\0');
}

export {
  cargoBinaries,
  cargoBinaryTargets,
  cargoManifestFile,
  cargoPackageField,
  cargoReleaseName,
  cargoRepository,
  cargoVersion,
  declaresCrate,
  dependsOnLoomCore,
  packageVersionKeys,
  parseCargoManifest,
  readCargoManifest,
  siteKey,
  tableOf,
  valueAt,
  withCargoString,
  withCargoVersion,
  withCliPin,
  workspaceRoot,
  workspaceVersionKeys,
};
export type { CargoBinary, CargoManifest, CargoRepository, CargoSite, CargoVersion };
