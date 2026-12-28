import { conventionalChangelog, conventionalFragments } from './conventions.js';
import { compareSemVer, parseSemVer } from './version.js';

/** The names `--unit` takes, in the order the units release. */
const unitNames = ['libraries', 'loom'] as const;

/** The name of one release unit. */
type UnitName = (typeof unitNames)[number];

/**
 * One release unit: a set of packages that share one version, changelog, set of fragments, and tag.
 * Every release command and the PR guard read what differs between the units from here. Each path is
 * relative to the workspace directory, except those of `versionedBeside`.
 */
interface ReleaseUnit {
  readonly name: UnitName;
  /** Whether the unit holds the public package in a directory such as `packages/core`. */
  readonly holds: (directory: string) => boolean;
  /** Where the unit's packages sit, as a sentence names it. */
  readonly packages: string;
  readonly changelog: string;
  readonly changes: string;
  /** The command that cuts the unit. */
  readonly cutCommand: string;
  /** Whether that cut writes the lockfile and reports the packages with no material change. */
  readonly synchronized: boolean;
  /** The last version with no release of the unit's own, so nothing reconciles through it. */
  readonly unreleasedThrough: string;
  readonly tagPrefix: string;
  /** The last version another tag names, and that tag. */
  readonly earlierTags: { readonly through: string; readonly tag: (version: string) => string };
  /** The unit whose published version this one's build carries, which must be released first. */
  readonly carries: ReleaseUnit | undefined;
  /** Whether the unit's Release carries the `loom` binaries and their `SHA256SUMS`. */
  readonly binaries: boolean;
  /** GitHub's `make_latest`, which its API types as a string. A later version that is the latest stays so. */
  readonly makeLatest: 'false' | 'true';
  /** The files outside the workspace, from the git root, that its cut also sets the version in. */
  readonly versionedBeside: readonly string[];
}

/** The directory of the `@loomcli/loom` package, which makes a package the tool. */
const toolDirectory = 'packages/loom';

const libraries: ReleaseUnit = {
  binaries: false,
  carries: undefined,
  changelog: conventionalChangelog,
  changes: conventionalFragments,
  cutCommand: 'loom release cut',
  earlierTags: { tag: (version) => `v${version}`, through: '0.20.0' },
  holds: (directory) => directory !== toolDirectory,
  makeLatest: 'false',
  name: 'libraries',
  packages: 'packages/*',
  synchronized: true,
  tagPrefix: 'typescript/v',
  // The manifests carry 0.0.0 until the initial cut, and it is never published, tagged, or released.
  unreleasedThrough: '0.0.0',
  versionedBeside: [],
};

// The tool shared the libraries' version, tag, changelog, and Release through 0.22.0.
const lastSharedVersion = '0.22.0';

const loom: ReleaseUnit = {
  binaries: true,
  carries: libraries,
  changelog: `${toolDirectory}/${conventionalChangelog}`,
  changes: `${toolDirectory}/${conventionalFragments}`,
  cutCommand: 'loom changelog write',
  earlierTags: { tag: (version) => releaseTag(libraries, version), through: lastSharedVersion },
  holds: (directory) => directory === toolDirectory,
  // The root `install.sh` installs `loom` from the repository's latest Release.
  makeLatest: 'true',
  name: 'loom',
  packages: toolDirectory,
  synchronized: false,
  tagPrefix: 'loom/v',
  unreleasedThrough: lastSharedVersion,
  // The Cargo launcher runs the tool at its own version. `rust/scripts/release.mjs guard` checks what changes in them.
  versionedBeside: ['rust/Cargo.lock', 'rust/launcher/Cargo.toml'],
};

/** The two release units of the workspace, by name. */
const releaseUnits: Readonly<Record<UnitName, ReleaseUnit>> = { libraries, loom };

/** Whether a version follows another. A version that does not parse counts as following it. */
function follows(version: string, last: string) {
  const [parsed, bound] = [parseSemVer(version), parseSemVer(last)];
  return parsed === undefined || bound === undefined || compareSemVer(parsed, bound) > 0;
}

/** Whether a version of the unit has a release of its own to publish and record. */
function hasOwnRelease(unit: ReleaseUnit, version: string) {
  return follows(version, unit.unreleasedThrough);
}

/** The git tag and GitHub Release name of a unit's version. */
function releaseTag(unit: ReleaseUnit, version: string): string {
  return follows(version, unit.earlierTags.through)
    ? `${unit.tagPrefix}${version}`
    : unit.earlierTags.tag(version);
}

/** Whether a tag names a version of the unit, under its own prefix, that follows the given one. */
function tagsLaterVersion(unit: ReleaseUnit, tag: string, version: string) {
  const tagged = tag.startsWith(unit.tagPrefix) ? tag.slice(unit.tagPrefix.length) : undefined;
  return tagged !== undefined && parseSemVer(tagged) !== undefined && follows(tagged, version);
}

export { hasOwnRelease, releaseTag, releaseUnits, tagsLaterVersion, toolDirectory, unitNames };
export type { ReleaseUnit, UnitName };
