/*
 * The operator sentences of `loom pr check` and the helpers that serve it. A launch
 * never loads it. Every value is escaped, except `output`. `tests/message-voice.test.ts` holds this
 * module to the failure message voice.
 */
import { escapeControlCharacters } from '@loomcli/core';

const escaped = escapeControlCharacters;

// Pull request checks.

const prShallow = 'PR checks require full Git history.';

const expectedReleaseTitle =
  'Expected release title: chore(release): Release typescript/v<version> - <description> or chore(release): Release loom/v<version> - <description>';

const releaseBranchBehind =
  'Release branch must include the current base commit. Update the release cut.';

function fragmentsAfterCut(changes: string): string {
  return `No fragments may remain in ${escaped(changes)}/ after a release cut.`;
}

function versionMustStay(path: string, current: string): string {
  return `${escaped(path)}: ordinary PR version must stay ${escaped(current)}.`;
}

function fragmentRequired(path: string, unit: string, changes: string): string {
  return `${escaped(path)} affects the ${escaped(unit)} unit, so the PR requires an added or modified fragment or skip-changelog. Add the fragment to ${escaped(changes)}/ or the label to the PR.`;
}

function skillMissing(path: string, output: string): string {
  return `${escaped(path)} must exist at the head of a release PR as a regular file, so add it in an ordinary PR before the cut: ${output}`;
}

const skillWithoutFrontmatter = 'has no YAML frontmatter';

function skillInvalidYaml(output: string): string {
  return `has frontmatter that is not valid YAML: ${output}`;
}

const skillWithoutVersion = 'has no metadata.version';

const skillVersionNotString = 'has a metadata.version that is not a string, so quote it';

function skillVersionUnset(path: string, output: string, version: string): string {
  return `${escaped(path)} ${output}. Set its metadata.version to "${escaped(version)}" in an ordinary PR before the cut.`;
}

function skillVersionMismatch(path: string, found: string, version: string): string {
  return `${escaped(path)} carries metadata.version ${escaped(found)}, not ${escaped(version)}, the version of the libraries. Review the skill against that release and set its metadata.version to "${escaped(version)}" in an ordinary PR before the cut.`;
}

function changelogRewritten(file: string): string {
  return `${escaped(file)} must preserve its introduction and earlier releases.`;
}

function noCompiledHeading(file: string): string {
  return `${escaped(file)} requires a compiled release heading and date.`;
}

function versionOffTitle(unit: string, version: string): string {
  return `Every package of the ${escaped(unit)} unit must carry title version ${escaped(version)}.`;
}

function carriedTagMissing(tag: string): string {
  return `This clone has no tag ${escaped(tag)}, the version of the libraries the loom tool carries. Run git fetch --tags, and if the tag is still absent, release the libraries first.`;
}

const librariesChanged = 'Release cuts cannot change participating libraries.';

function onlyVersionField(path: string): string {
  return `${escaped(path)}: release cuts change only the version field.`;
}

function outsideCut(path: string): string {
  return `${escaped(path)}: outside the release cut, so make the change in an ordinary PR.`;
}

function fileModeChanged(path: string): string {
  return `${escaped(path)}: release cuts cannot change a file mode.`;
}

const lockfileMismatch =
  'pnpm-lock.yaml must match the version writer; unrelated lockfile changes need an ordinary PR.';

function sectionNotCompiled(file: string): string {
  return `${escaped(file)} must contain the compiler output for the consumed fragments.`;
}

function oneCompiledSection(file: string): string {
  return `${escaped(file)} must contain exactly one compiled release section.`;
}

// Commands: pull requests.

const prChecksPassed = 'PR checks passed.';

export {
  carriedTagMissing,
  changelogRewritten,
  expectedReleaseTitle,
  fileModeChanged,
  fragmentRequired,
  fragmentsAfterCut,
  librariesChanged,
  lockfileMismatch,
  noCompiledHeading,
  oneCompiledSection,
  onlyVersionField,
  outsideCut,
  prChecksPassed,
  prShallow,
  releaseBranchBehind,
  sectionNotCompiled,
  skillInvalidYaml,
  skillMissing,
  skillVersionMismatch,
  skillVersionNotString,
  skillVersionUnset,
  skillWithoutFrontmatter,
  skillWithoutVersion,
  versionMustStay,
  versionOffTitle,
};
