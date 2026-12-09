/*
 * The TypeScript release tag under ADR-0221: v0.1.0 through v0.20.0 keep their bare tags, and
 * every later version takes `typescript/v`.
 */
import { expect, test } from 'vite-plus/test';

import { releaseTag } from '../src/helpers/release-tag.js';

test.each([
  { tag: 'v0.20.0', version: '0.20.0' },
  { tag: 'v0.2.0', version: '0.2.0' },
  { tag: 'v0.20.0-next.1', version: '0.20.0-next.1' },
  { tag: 'typescript/v0.20.1', version: '0.20.1' },
  { tag: 'typescript/v0.21.0', version: '0.21.0' },
  { tag: 'typescript/v1.0.0', version: '1.0.0' },
  { tag: 'typescript/v01.0', version: '01.0' },
])('names the tag of $version $tag', ({ tag, version }) => {
  expect(releaseTag(version)).toBe(tag);
});
