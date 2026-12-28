import { isDeepStrictEqual } from 'node:util';

import {
  carriedTagMissing,
  changelogRewritten,
  fileModeChanged,
  librariesChanged,
  lockfileMismatch,
  noCompiledHeading,
  oneCompiledSection,
  onlyVersionField,
  outsideCut,
  sectionNotCompiled,
  skillMissing,
  skillVersionMismatch,
  skillVersionUnset,
  versionOffTitle,
} from '../commands/pr/messages.js';
import { tagExists } from '../commands/release/messages.js';
import { authoringSkillSource } from '../content/authoring-skill.js';
import { placedSection, releaseDate, releaseInsertion } from './changelog.js';
import { requireSafeCharacters } from './fragments.js';
import { prepareLockfile } from './release-files.js';
import { releaseTag } from './release-units.js';
import type { ReleaseUnit } from './release-units.js';
import { prepareRelease, requireReleaseNotes } from './release.js';
import {
  currentVersion,
  git,
  gitLine,
  readPlacement,
  readRegularFile,
  readRegularFileBytes,
  readUnit,
  workspaceAt,
} from './repository.js';
import type { Checkout } from './repository.js';
import { skillVersion } from './skill-version.js';

/** The TypeScript authoring skill `loom init` ships, whose version names a release of the libraries. */
const authoringSkillPath = `${authoringSkillSource}/SKILL.md`;

/**
 * Checks that the authoring skill at the head names the libraries' version as its `metadata.version`.
 * The release diff cannot change the skill, so its review and its version land before the cut.
 */
async function checkSkillVersion(checkout: Checkout, head: string, version: string) {
  let text = '';
  try {
    const location = await workspaceAt(checkout, head);
    text = await readRegularFile(checkout, `${location}${authoringSkillPath}`, head);
  } catch (error) {
    checkout.signal.throwIfAborted();
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(skillMissing(authoringSkillPath, reason), { cause: error });
  }
  const found = skillVersion(text);
  if ('reason' in found) {
    throw new Error(skillVersionUnset(authoringSkillPath, found.reason, version));
  }
  if (found.version !== version) {
    throw new Error(skillVersionMismatch(authoringSkillPath, found.version, version));
  }
}

// How many line feeds the text holds.
function lineFeeds(text: string) {
  return text.split('\n').length - 1;
}

/**
 * Refuses a release PR's narrative, which starts at the offset in the changelog's text, when it
 * holds a byte or character a `--narrative` file refuses, naming its line in the changelog. The scan
 * reads the file's bytes, because decoding has already replaced the bytes that are not UTF-8. A
 * line feed byte decodes alone, so the text and the bytes break into the same lines.
 */
function requireSafeNarrative(
  file: string,
  bytes: Buffer,
  text: string,
  offset: number,
  narrative: string,
) {
  if (narrative === '') {
    return;
  }
  const first = lineFeeds(text.slice(0, offset)) + 1;
  const last = first + lineFeeds(narrative.slice(0, -1));
  requireSafeCharacters(file, bytes, 'narrative', { first, last });
}

/** Whether the local tag exists. */
async function tagged(checkout: Checkout, tag: string) {
  return (await gitLine(checkout, ['tag', '--list', tag])) !== '';
}

/** The unit's changelog at the base, or the title a unit's first own cut starts one with. */
async function earlierChangelog(checkout: Checkout, unit: ReleaseUnit, base: string) {
  const path = `${await workspaceAt(checkout, base)}${unit.changelog}`;
  return (await git(checkout, ['ls-tree', base, '--', path])) === ''
    ? '# Changelog\n'
    : await readRegularFile(checkout, path, base);
}

/** Checks a release PR of one unit, whose title names `version`. */
export async function checkRelease(
  checkout: Checkout,
  unit: ReleaseUnit,
  base: string,
  head: string,
  version: string,
  changed: readonly string[],
) {
  const previous = await readUnit(checkout, unit, base);
  const packages = await readUnit(checkout, unit, head);
  const atHead = await workspaceAt(checkout, head);
  const changelogBytes = await readRegularFileBytes(checkout, `${atHead}${unit.changelog}`, head);
  const changelog = changelogBytes.toString('utf8');
  const { after, before } = releaseInsertion(
    await earlierChangelog(checkout, unit, base),
    version,
    unit,
  );
  if (
    !changelog.startsWith(before) ||
    !changelog.endsWith(after) ||
    changelog.length <= before.length + after.length
  ) {
    throw new Error(changelogRewritten(unit.changelog));
  }
  const placed = changelog.slice(before.length, changelog.length - after.length);
  // A section that ends the file lands with one newline; the compiler's own form ends with a blank line.
  const section = after === '' && !placed.endsWith('\n\n') ? `${placed}\n` : placed;
  const dateInput = /^## v0\.\d+\.\d+ - (?<date>\d{4}-\d{2}-\d{2})\n\n/u.exec(section)?.groups
    ?.date;
  if (dateInput === undefined) {
    throw new Error(noCompiledHeading(unit.changelog));
  }
  const options = {
    date: releaseDate(dateInput),
    initial: currentVersion(previous).text === '0.0.0',
    narrative: undefined,
    since: undefined,
    target: version,
  };
  const release = await prepareRelease(checkout, unit, options, base);
  if (currentVersion(packages).text !== version) {
    throw new Error(versionOffTitle(unit.name, version));
  }
  // A release of the libraries carries the title version, and the tool the one it pins.
  const libraries = unit.carries ?? unit;
  const carried = currentVersion(await readUnit(checkout, libraries, head)).text;
  await checkSkillVersion(checkout, head, carried);
  const tag = releaseTag(unit, version);
  if (await tagged(checkout, tag)) {
    throw new Error(tagExists(tag, unit.cutCommand));
  }
  if (unit.carries !== undefined && !(await tagged(checkout, releaseTag(unit.carries, carried)))) {
    throw new Error(carriedTagMissing(releaseTag(unit.carries, carried)));
  }
  if (
    !isDeepStrictEqual(
      packages.map((each) => each.path).toSorted(),
      previous.map((each) => each.path).toSorted(),
    )
  ) {
    throw new Error(librariesChanged);
  }
  for (const { manifest, path } of packages) {
    const original = previous.find((candidate) => candidate.path === path);
    if (!isDeepStrictEqual(manifest, { ...original?.manifest, version })) {
      throw new Error(onlyVersionField(path));
    }
  }
  const { up } = await readPlacement(checkout);
  const allowed = new Set([
    unit.changelog,
    ...(unit.synchronized ? ['pnpm-lock.yaml'] : []),
    ...packages.map((each) => each.path),
    ...release.fragments.map((fragment) => `${unit.changes}/${fragment.name}`),
    ...unit.versionedBeside.map((path) => `${up}${path}`),
  ]);
  for (const path of changed) {
    if (!allowed.has(path)) {
      throw new Error(outsideCut(path));
    }
    const oldEntry = await git(checkout, ['ls-tree', base, '--', path]);
    const newEntry = await git(checkout, ['ls-tree', head, '--', path]);
    const oldMode = oldEntry.slice(0, 6);
    const newMode = newEntry.slice(0, 6);
    if (oldMode && newMode && oldMode !== newMode) {
      throw new Error(fileModeChanged(path));
    }
  }
  if (
    unit.synchronized &&
    (await readRegularFile(checkout, `${atHead}pnpm-lock.yaml`, head)) !==
      (await prepareLockfile(checkout, release, base))
  ) {
    throw new Error(lockfileMismatch);
  }
  const heading = `## v${release.version} - ${options.date}\n\n`;
  const entries = release.section.slice(heading.length);
  if (!section.startsWith(heading) || !section.endsWith(entries)) {
    throw new Error(sectionNotCompiled(unit.changelog));
  }
  const narrative = section.slice(heading.length, section.length - entries.length);
  requireSafeNarrative(
    unit.changelog,
    changelogBytes,
    changelog,
    before.length + heading.length,
    narrative,
  );
  const compiled = await prepareRelease(
    checkout,
    unit,
    { ...options, narrative: narrative || undefined },
    base,
  );
  if (placed !== placedSection(compiled.section, after)) {
    throw new Error(oneCompiledSection(unit.changelog));
  }
  requireReleaseNotes(compiled);
}
