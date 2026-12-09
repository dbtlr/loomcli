import { compareSemVer, parseSemVer } from './version.js';

const lastBareTag = parseSemVer('0.20.0');

/**
 * The git tag and GitHub Release name of a TypeScript release. ADR-0221 kept the tags v0.1.0
 * through v0.20.0 as the historical TypeScript releases, so 0.20.0 is the last bare tag, and every
 * later version, and any version that does not parse, takes `typescript/v<version>`.
 */
export function releaseTag(version: string) {
  const parsed = parseSemVer(version);
  if (
    parsed !== undefined &&
    lastBareTag !== undefined &&
    compareSemVer(parsed, lastBareTag) <= 0
  ) {
    return `v${version}`;
  }
  return `typescript/v${version}`;
}
