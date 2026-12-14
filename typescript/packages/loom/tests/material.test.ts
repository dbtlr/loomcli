/*
 * Acceptance plan for the paths that enter the `@loomcli/loom` build (ADR-0232). In a checkout
 * whose workspace sits below the top of the work tree, a path outside it is build-affecting only
 * under `.github/`, under `rust/skills/`, or as a top-level file that is not Markdown.
 */
import { expect, test } from 'vite-plus/test';

import { isBuildAffectingPath } from '../src/helpers/material.js';

const below = { prefix: 'typescript/', up: '../' };

test.each([
  ['../rust/skills/loom-rust/SKILL.md', true],
  ['../rust/skills/loom-rust/references/shipping.md', true],
  ['../rust/src/lib.rs', false],
  ['../rust/docs/guide/application.md', false],
  ['../rust/skills-notes/readme.txt', false],
  ['../.github/workflows/ci.yml', true],
  ['../docs/principles.md', false],
  ['../README.md', false],
  ['../LICENSE', true],
  ['packages/core/index.ts', true],
])('below the top, %s is build-affecting: %s', (path, expected) => {
  expect(isBuildAffectingPath(path, below, true)).toBe(expected);
});

test('a revision that holds its workspace at the top judges every path as the workspace’s own', () => {
  expect(isBuildAffectingPath('../rust/src/lib.rs', below, false)).toBe(true);
});
