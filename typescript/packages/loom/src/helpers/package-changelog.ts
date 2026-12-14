import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';

import { object, safeParse, string } from 'valibot';

import {
  invalidCargoVersion,
  invalidPackageVersion,
  noFragmentsToCut,
  notInRepository,
  restoreFailed,
  shallowHistory,
} from '../commands/changelog/messages.js';
import {
  cargoVersion,
  parseCargoManifest,
  readCargoManifest,
  siteKey,
  withCargoVersion,
  workspaceRoot,
} from './cargo-manifest.js';
import type { CargoVersion } from './cargo-manifest.js';
import { cargoRequirements, withCargoRequirement } from './cargo-requirements.js';
import type { CargoRequirement } from './cargo-requirements.js';
import {
  highestKind,
  insertSection,
  landedFragments,
  renderSection,
  requireNarrative,
} from './changelog.js';
import type { ChangelogFiles } from './changelog.js';
import {
  chooseVersion,
  fragmentMinimum,
  lastRelease,
  requireReleaseSection,
} from './cut-version.js';
import type { PackageLanguage } from './loom-config.js';
import { parseManifest, withVersion } from './manifest.js';
import { expectedVersionString } from './messages.js';
import { isRepository, isShallow, readWorkingFile } from './repository.js';
import type { Checkout } from './repository.js';
import { checkInheritedRoots, sharedCargoSites, sharedManifests } from './shared-version.js';
import { parseSemVer } from './version.js';
import type { SemVer } from './version.js';

/** One file a cut replaces: its absolute path and its new contents. */
interface Replacement {
  readonly contents: string;
  readonly path: string;
}

function manifestVersion(source: string, path: string) {
  const parsed = safeParse(object({ version: string() }), parseManifest(source, path));
  if (!parsed.success) {
    throw new Error(expectedVersionString);
  }
  return parsed.output.version;
}

/** The package's version as `package.json` holds it, or the failure for a form a cut cannot read. */
function packageVersion(source: string, path: string) {
  const text = manifestVersion(source, path);
  const version = parseSemVer(text);
  if (version === undefined) {
    throw new Error(invalidPackageVersion(text));
  }
  return version;
}

/** The version a Rust package's `Cargo.toml` holds, or the failure for a form a cut cannot read. */
function cargoPackageVersion(site: CargoVersion) {
  const version = parseSemVer(site.text);
  if (version === undefined) {
    throw new Error(invalidCargoVersion(site.path, site.text));
  }
  return version;
}

/**
 * A package's version files: the version the cut starts from, and the new contents of every file
 * that carries the version, the manifest and each `sharedVersion` file, for the version it cuts. A
 * file that fails to read fails here, before history or fragments are read.
 */
interface VersionFiles {
  readonly current: SemVer;
  readonly replace: (version: string) => Replacement[];
}

// A TypeScript package's version files: `package.json` and each listed `package.json`.
function npmVersionFiles(directory: string, sharedVersion: unknown): VersionFiles {
  const manifestPath = join(directory, 'package.json');
  const manifest = readWorkingFile(directory, 'package.json');
  const current = packageVersion(manifest, manifestPath);
  const shared = sharedManifests(directory, sharedVersion, manifestPath, current.text);
  return {
    current,
    replace: (version) => [
      { contents: withVersion(manifest, version), path: manifestPath },
      ...shared.map(({ path, source }) => ({ contents: withVersion(source, version), path })),
    ],
  };
}

/** One edit of a `Cargo.toml` a cut makes: the version at the keys, or a requirement. */
interface CargoEdit {
  readonly keys: readonly string[];
  readonly requirement?: CargoRequirement;
}

/** A `Cargo.toml` a cut reads: its source, and the edits the cut makes in it. */
interface CargoFile {
  readonly edits: CargoEdit[];
  readonly source: string;
}

/**
 * A Rust package's version files, under ADR-0230. The cut reads the package's `Cargo.toml`, its
 * workspace root's, and each listed `Cargo.toml`. It sets the version at each site that holds one,
 * the package's own or its root's and each listed file's, and the requirement of each path
 * dependency on a package it versions in any of them. Every edit to one file is made in one
 * replacement of that file.
 */
function cargoVersionFiles(directory: string, sharedVersion: unknown): VersionFiles {
  const manifest = readCargoManifest(directory);
  const own = cargoVersion(manifest);
  const current = cargoPackageVersion(own);
  const root = workspaceRoot(manifest);
  const shared = sharedCargoSites(directory, sharedVersion, own);
  const sites = [own, ...shared.sites];
  const siteKeys = new Set(sites.map(({ keys, path }) => siteKey(path, keys)));
  checkInheritedRoots(directory, shared.inheriting, siteKeys);
  const files = new Map<string, CargoFile>();
  for (const site of sites) {
    const file = files.get(site.path) ?? { edits: [], source: site.source };
    file.edits.push({ keys: site.keys });
    files.set(site.path, file);
  }
  const read = [manifest, ...(root === undefined ? [] : [root])];
  for (const { path, source } of [...read, ...shared.manifests]) {
    const file = files.get(path) ?? { edits: [], source };
    const parsed = read.find((each) => each.path === path) ?? parseCargoManifest(source, path);
    for (const requirement of cargoRequirements(parsed, siteKeys)) {
      file.edits.push({ keys: requirement.keys, requirement });
    }
    files.set(path, file);
  }
  return {
    current,
    replace: (version) =>
      [...files]
        .filter(([, { edits }]) => edits.length > 0)
        .map(([path, { edits, source }]) => ({
          contents: edits.reduce(
            (text, { keys, requirement }) =>
              requirement === undefined
                ? withCargoVersion(text, path, keys, version)
                : withCargoRequirement(text, path, requirement, version),
            source,
          ),
          path,
        })),
  };
}

/**
 * The package's current version, from its manifest: `package.json` `version` in a TypeScript
 * package, and in a Rust package `[package] version` or the workspace root's version it inherits.
 */
export function currentVersion(directory: string, language: PackageLanguage) {
  if (language === 'rust') {
    return cargoPackageVersion(cargoVersion(readCargoManifest(directory)));
  }
  return packageVersion(
    readWorkingFile(directory, 'package.json'),
    join(directory, 'package.json'),
  );
}

/**
 * Notes and write order fragments by the commits that added them, so both read the full history of
 * a repository. `command` names the one that needs it.
 */
export async function requireHistory(checkout: Checkout, command: string) {
  if (!(await isRepository(checkout))) {
    throw new Error(notInRepository(command));
  }
  if (await isShallow(checkout)) {
    throw new Error(shallowHistory(command));
  }
}

/** What a package cut is given beyond its fragments. */
export interface CutOptions {
  date: string;
  narrative: string | undefined;
  /** The raw `sharedVersion` value of the configuration file, checked by the cut. */
  sharedVersion: unknown;
  /** The version `--target` names, in the form the cut checks. */
  target: string | undefined;
}

/**
 * A package's next cut, prepared without writing. `replacements` holds the new contents of the
 * changelog, when the cut writes one, `package.json`, and each `sharedVersion` manifest; `consumed`
 * holds the fragments a stable cut deletes. A prerelease cut writes no section and leaves its
 * `pending` fragments in place. `files` names the changelog and the fragment folder relative to
 * the package directory, and either may leave it.
 */
export async function preparePackageCut(
  checkout: Checkout,
  options: CutOptions,
  files: ChangelogFiles,
  language: PackageLanguage,
) {
  const directory = checkout.root;
  const { current, replace } =
    language === 'rust'
      ? cargoVersionFiles(directory, options.sharedVersion)
      : npmVersionFiles(directory, options.sharedVersion);
  await requireHistory(checkout, 'write');
  const { fragments } = await landedFragments(checkout, undefined, files.changes);
  if (fragments.length === 0) {
    throw new Error(noFragmentsToCut(files.changes));
  }
  const existing = existsSync(join(directory, files.changelog))
    ? readWorkingFile(directory, files.changelog)
    : undefined;
  const minimum = fragmentMinimum(lastRelease(current, existing), highestKind(fragments));
  const next = chooseVersion(current, minimum, options.target);
  const version = next.text;
  const replacements = replace(version);
  if (next.prerelease.length > 0) {
    if (options.narrative !== undefined) {
      requireNarrative(options.narrative);
    }
    requireReleaseSection(current, existing, files.changelog);
    return {
      consumed: [],
      files,
      kind: 'prerelease' as const,
      pending: fragments.length,
      release: next.release.text,
      replacements,
      section: undefined,
      version,
    };
  }
  const section = renderSection({
    date: options.date,
    fragments,
    narrative: options.narrative,
    version,
  });
  const changelog = insertSection(existing ?? '# Changelog\n', section, version, files);
  return {
    consumed: fragments,
    files,
    kind: 'release' as const,
    pending: 0,
    release: version,
    replacements: [
      { contents: changelog, path: join(directory, files.changelog) },
      ...replacements,
    ],
    section,
    version,
  };
}

/** A package's next cut, prepared without writing. */
export type PackageCut = Awaited<ReturnType<typeof preparePackageCut>>;

/**
 * Installs a prepared cut. The new files are staged in a temporary directory in the package
 * directory, so a failure while staging changes nothing. The replacement then moves each original and each
 * consumed fragment into that directory and the staged files into place, and a failure undoes every
 * move made so far. Only when the undo itself fails does the directory stay, holding the originals.
 */
export function writePackageCut(directory: string, cut: PackageCut) {
  const stage = mkdtempSync(join(directory, '.loom-changelog-'));
  const moves: { from: string; to: string }[] = [];
  const move = (from: string, to: string) => {
    renameSync(from, to);
    moves.push({ from, to });
  };
  // The first folder made for a changelog whose folder is missing, which a failed cut removes again.
  let created: string | undefined = undefined;
  let keep = false;
  try {
    // Each file is staged under its own name behind its position, so two manifests never collide.
    const staged = cut.replacements.map(({ contents, path }, index) => ({
      contents,
      old: join(stage, `old.${index}.${basename(path)}`),
      path,
      staged: join(stage, `new.${index}.${basename(path)}`),
    }));
    for (const { contents, path, staged: file } of staged) {
      writeFileSync(file, contents);
      if (existsSync(path)) {
        chmodSync(file, statSync(path).mode);
      }
    }
    for (const { old, path, staged: file } of staged) {
      if (existsSync(path)) {
        move(path, old);
      }
      created ??= mkdirSync(dirname(path), { recursive: true });
      move(file, path);
    }
    for (const fragment of cut.consumed) {
      move(
        join(directory, cut.files.changes, fragment.name),
        join(stage, `fragment.${fragment.name}`),
      );
    }
  } catch (error) {
    const failed: string[] = [];
    for (const { from, to } of moves.toReversed()) {
      try {
        renameSync(to, from);
      } catch {
        failed.push(from);
      }
    }
    if (failed.length > 0) {
      keep = true;
      throw new Error(restoreFailed(failed, stage), { cause: error });
    }
    if (created !== undefined) {
      rmSync(created, { force: true, recursive: true });
    }
    throw error;
  } finally {
    if (!keep) {
      rmSync(stage, { force: true, recursive: true });
    }
  }
}
