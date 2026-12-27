import { object, string } from 'valibot';

import {
  expectedReleaseTitle,
  fragmentRequired,
  fragmentsAfterCut,
  prShallow,
  releaseBranchBehind,
  versionMustStay,
} from '../commands/pr/messages.js';
import { readFragments } from './fragments.js';
import { parseManifest } from './manifest.js';
import { affectedUnit, changedWithoutMove, isBuildAffectingPath } from './material.js';
import { parseOrThrow } from './parse-or-throw.js';
import { checkRelease } from './release-check.js';
import { releaseUnits } from './release-units.js';
import type { ReleaseUnit } from './release-units.js';
import {
  currentVersion,
  git,
  gitLine,
  gitPaths,
  readPlacement,
  readRegularFile,
  readUnit,
  workspaceAt,
} from './repository.js';
import type { Checkout } from './repository.js';

/** A revision named for the check, resolved to the commit it names. */
function commitOf(checkout: Checkout, revision: string) {
  return gitLine(checkout, ['rev-parse', '--verify', '--end-of-options', `${revision}^{commit}`]);
}

/** The two units, in the order each check reports them. */
const units = Object.values(releaseUnits);

/** The unit a release title releases and the version it names, or undefined for any other form. */
function releaseOf(title: string) {
  const named =
    /^chore\(release\): Release (?<prefix>[a-z]+\/v)(?<version>0\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)) - (?:\S[^\r\n]*)$/u.exec(
      title,
    )?.groups;
  const unit = units.find(({ tagPrefix }) => tagPrefix === named?.prefix);
  return unit === undefined || named?.version === undefined
    ? undefined
    : { unit, version: named.version };
}

/** Checks that each package of the unit keeps the version the merge base holds. */
async function requireVersionKept(
  checkout: Checkout,
  unit: ReleaseUnit,
  ancestor: string,
  head: string,
) {
  const packages = await readUnit(checkout, unit, head);
  const previous = await readUnit(checkout, unit, ancestor);
  const current = currentVersion(previous);
  currentVersion(packages);
  for (const { manifest, path } of packages) {
    if (manifest.version !== current.text) {
      throw new Error(versionMustStay(path, current.text));
    }
  }
  const location = await workspaceAt(checkout, head);
  for (const { manifest, path } of previous) {
    if (await git(checkout, ['ls-tree', head, '--', `${location}${path}`])) {
      const kept = parseOrThrow(
        object({ version: string() }),
        parseManifest(await readRegularFile(checkout, `${location}${path}`, head), path),
      );
      if (kept.version !== manifest.version) {
        throw new Error(versionMustStay(path, current.text));
      }
    }
  }
}

export async function checkPullRequest(
  checkout: Checkout,
  options: { base: string; head: string; title: string; labels: string[] },
) {
  if ((await gitLine(checkout, ['rev-parse', '--is-shallow-repository'])) === 'true') {
    throw new Error(prShallow);
  }
  const base = await commitOf(checkout, options.base);
  const head = await commitOf(checkout, options.head);
  const ancestor = await gitLine(checkout, ['merge-base', base, head]);
  const pending = [];
  for (const unit of units) {
    pending.push({ fragments: await readFragments(checkout, head, unit.changes), unit });
  }
  const placement = await readPlacement(checkout);
  const changed = await gitPaths(checkout, placement, [
    'diff',
    '--no-renames',
    '--name-only',
    '-z',
    ancestor,
    head,
    '--',
  ]);
  if (options.title.startsWith('chore(release)')) {
    const release = releaseOf(options.title);
    if (release === undefined) {
      throw new Error(expectedReleaseTitle);
    }
    if (ancestor !== base) {
      throw new Error(releaseBranchBehind);
    }
    const { unit, version } = release;
    if (pending.some((each) => each.unit === unit && each.fragments.length > 0)) {
      throw new Error(fragmentsAfterCut(unit.changes));
    }
    await checkRelease(checkout, unit, base, head, version, changed);
    return;
  }
  for (const unit of units) {
    await requireVersionKept(checkout, unit, ancestor, head);
  }
  if (options.labels.includes('skip-changelog')) {
    return;
  }
  const location = await workspaceAt(checkout, head);
  const affecting = changed.filter((path) =>
    isBuildAffectingPath(path, placement, location === ''),
  );
  /*
   * A fragment counts when the head's own path changed, and not only because the move of the
   * workspace carried it unchanged or a copy of it at the old path went away.
   */
  const own = await changedWithoutMove(checkout, placement, ancestor, head);
  const counts = (path: string) => changed.includes(path) && own.includes(path);
  const missing: string[] = [];
  for (const { fragments, unit } of pending) {
    const path = affecting.find((each) => affectedUnit(each, placement) === unit.name);
    if (
      path !== undefined &&
      !fragments.some(({ name }) => counts(`${location}${unit.changes}/${name}`))
    ) {
      missing.push(fragmentRequired(path, unit.name, unit.changes));
    }
  }
  if (missing.length > 0) {
    throw new Error(missing.join('\n'));
  }
}
