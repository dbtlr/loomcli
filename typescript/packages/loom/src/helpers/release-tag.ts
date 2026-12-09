import { compareSemVer, parseSemVer } from './version.js';

const lastBareTag = parseSemVer('0.20.0');

/**
 * Whether a TypeScript release follows 0.20.0, the last release ADR-0221 kept under a bare tag. A
 * version that does not parse counts as following it. A release that follows it takes the tag
 * `typescript/v<version>` and, under ADR-0223, carries the `loom` binaries.
 */
export function followsBareTags(version: string): boolean {
  const parsed = parseSemVer(version);
  return (
    parsed === undefined || lastBareTag === undefined || compareSemVer(parsed, lastBareTag) > 0
  );
}

/**
 * The git tag and GitHub Release name of a TypeScript release. ADR-0221 kept the tags v0.1.0
 * through v0.20.0 as the historical TypeScript releases, so 0.20.0 is the last bare tag, and every
 * later version, and any version that does not parse, takes `typescript/v<version>`.
 */
export function releaseTag(version: string) {
  return followsBareTags(version) ? `typescript/v${version}` : `v${version}`;
}
