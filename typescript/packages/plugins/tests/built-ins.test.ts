/*
 * `src/built-ins.ts` may read the `process` global, which lint bans in most of the package,
 * to load a costly built-in module on first use. These cases pin what it loads and reads.
 * `launch.test.ts` shows that a launch loads none of it.
 */
import { readFileSync } from 'node:fs';

import { expect, test } from 'vite-plus/test';

/** The loader's source with its comments removed, so only code is read. */
const code = readFileSync(new URL('../src/built-ins.ts', import.meta.url), 'utf8')
  .replaceAll(/\/\*[\s\S]*?\*\//gu, '')
  .replaceAll(/\/\/.*$/gmu, '');

test('the built-in loader names node:crypto alone, through a literal specifier', () => {
  const specifiers = [...code.matchAll(/getBuiltinModule\((?<specifier>[^)]*)\)/gu)].map(
    (found) => found.groups?.specifier,
  );
  expect(specifiers).toEqual(["'node:crypto'"]);
});

test('the built-in loader reads nothing from the process but getBuiltinModule', () => {
  const members = [...code.matchAll(/\bprocess\b(?<member>\.\w+)?/gu)].map(
    (found) => found.groups?.member,
  );
  expect(new Set(members)).toEqual(new Set(['.getBuiltinModule']));
});
