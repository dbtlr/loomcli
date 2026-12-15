import { posix } from 'node:path';

import { rewriteLinkTargets } from './markdown-links.js';

/** A target with a scheme, such as `https:` or `mailto:`, which names its own location. */
const withScheme = /^[a-z][a-z\d+.-]*:/iu;

/**
 * Rebases one relative link target from `directory`, a path from the repository root, to the
 * root. A target with a scheme, an anchor, a root-absolute path, and a target that climbs above
 * the root stay as written, as does each target's query and anchor.
 */
function rebasedTarget(directory: string, target: string) {
  if (
    target === '' ||
    target.startsWith('#') ||
    target.startsWith('/') ||
    withScheme.test(target)
  ) {
    return target;
  }
  const suffixAt = target.search(/[?#]/u);
  const path = suffixAt === -1 ? target : target.slice(0, suffixAt);
  const suffix = suffixAt === -1 ? '' : target.slice(suffixAt);
  const rebased = posix.normalize(posix.join(directory, path));
  if (rebased === '..' || rebased.startsWith('../')) {
    return target;
  }
  return `${rebased}${suffix}`;
}

/**
 * Rebases the relative links of release notes, written relative to a changelog in `directory`, a
 * path from the repository root, so they resolve from the root. GitHub resolves a relative link
 * in a Release body against the repository root at the release's tag, so notes from a changelog
 * below the root, such as `typescript/CHANGELOG.md`, link to the files the changelog links to.
 */
export function rootRelativeNotes(notes: string, directory: string) {
  const from = posix.normalize(directory);
  if (from === '.' || from === '') {
    return notes;
  }
  return rewriteLinkTargets(notes, (target) => rebasedTarget(from, target));
}
