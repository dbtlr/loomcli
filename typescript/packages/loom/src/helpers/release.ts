import {
  initialNeedsZero,
  noFragments,
  releaseWithoutEntries,
  stableTargetOnly,
  targetBelowRelease,
} from '../commands/release/messages.js';
import { highestKind, landedWorkspaceFragments, renderSection } from './changelog.js';
import { findCutCommit, unchangedLibraries } from './material.js';
import type { ReleaseUnit } from './release-units.js';
import { currentVersion, readUnit } from './repository.js';
import type { Checkout } from './repository.js';
import { compareReleases, nextVersion, parseVersion } from './version.js';

/** One prepared release: its fragments, the head, the unit's packages, the section, and the version. */
export type Release = Awaited<ReturnType<typeof prepareRelease>>;

/**
 * A unit's next release, from the fragments, manifests, and history at `ref`, or in the working tree
 * without one. The guard prepares a release of either unit through it, so the section it expects is
 * what the unit's own cut writes.
 */
export async function prepareRelease(
  checkout: Checkout,
  unit: ReleaseUnit,
  options: {
    date: string;
    initial: boolean;
    since: string | undefined;
    narrative: string | undefined;
    target?: string | undefined;
  },
  ref?: string,
) {
  const { fragments, head } = await landedWorkspaceFragments(checkout, ref, unit.changes);
  const packages = await readUnit(checkout, unit, ref);
  const current = currentVersion(packages);
  if (options.initial && current.text !== '0.0.0') {
    throw new Error(initialNeedsZero);
  }
  if (fragments.length === 0 && !options.initial) {
    throw new Error(noFragments(unit.changes));
  }
  const minimum = nextVersion(current, highestKind(fragments));
  const version = options.target ?? minimum;
  if (options.target !== undefined) {
    const target = parseVersion(options.target);
    if (target?.major !== 0) {
      throw new Error(stableTargetOnly);
    }
    const required = parseVersion(minimum);
    if (required === undefined || compareReleases(target, required) < 0) {
      throw new Error(targetBelowRelease(minimum, current.text));
    }
  }
  let section = renderSection({
    date: options.date,
    fragments,
    narrative: options.narrative,
    version,
  });
  const unchanged =
    !unit.synchronized || current.text === '0.0.0'
      ? []
      : await unchangedLibraries(
          checkout,
          packages,
          options.since ?? (await findCutCommit(checkout, unit, packages, current.text, head)),
          ref,
        );
  if (unchanged.length > 0) {
    section += `No material changes: ${unchanged.join(', ')}.\n\n`;
  }
  return { fragments, head, packages, section, version };
}

// A release must carry notes, because the release plan refuses a changelog section that says nothing.
// Only an initial cut can reach that state: every other cut consumes at least one fragment.
export function requireReleaseNotes(release: Release) {
  const body = release.section.slice(release.section.indexOf('\n') + 1);
  if (body.trim() === '') {
    throw new Error(releaseWithoutEntries(release.version));
  }
}
