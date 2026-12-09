/*
 * Acceptance plan for the compiled `loom` binary's own files (docs/toolchain/install.md#the-loom-binary),
 * as far as a run outside a binary reaches them. The proving checks compile the binary and run it.
 *
 * - A module address inside Bun's embedded file system, `file:///$bunfs/...`, marks a run of the
 *   compiled binary, and any other address a run of the bundle or the source.
 * - The binary carries the built reader scripts and the authoring skill's files: the reader text
 *   is the built `dist` script's, and the skill's files are the folder's, path for path.
 * - Inside the binary, a reader script is written into the run's temporary folder, which the
 *   reader's run removes; outside it, the script beside the bundle or the source runs in place.
 * - Inside the binary, the authoring skill comes from the files it carries.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, expect, test } from 'vite-plus/test';

import { shippedSkillFiles, skillFolderFiles } from '../src/content/authoring-skill.js';
import { readerScript } from '../src/helpers/application-reader.js';
import { insideCompiledBinary } from '../src/helpers/compiled.js';
import { skillFiles, readerScripts } from '../src/helpers/embedded-files.js';
import { removeRoots, temporaryRoot } from './fixture.js';

afterEach(removeRoots);

/** The address every module of a compiled `loom` reports, the binary's own in Bun's file system. */
const compiledAddress = 'file:///$bunfs/root/loom';

/** The built reader script in `dist`, which `pnpm build` writes before the tests run. */
function builtReader(reader: string) {
  return readFileSync(fileURLToPath(new URL(`../dist/${reader}.js`, import.meta.url)), 'utf8');
}

test('an address inside the embedded file system marks a run of the compiled binary', () => {
  expect(insideCompiledBinary(compiledAddress)).toBe(true);
  expect(insideCompiledBinary('file:///$bunfs/root/chunk-1a2b3c4d.js')).toBe(true);
  expect(insideCompiledBinary(import.meta.url)).toBe(false);
  expect(
    insideCompiledBinary('file:///home/me/notes/node_modules/@loomcli/loom/dist/main.js'),
  ).toBe(false);
});

test('the binary carries the built reader scripts, byte for byte', () => {
  const scripts = readerScripts();
  expect(Object.keys(scripts).toSorted()).toEqual(['read-application', 'read-skills']);
  expect(scripts['read-application']).toBe(builtReader('read-application'));
  expect(scripts['read-skills']).toBe(builtReader('read-skills'));
});

test('the binary carries every file of the authoring skill folder', () => {
  const folder = fileURLToPath(new URL('../skills/loom/', import.meta.url));
  const files = skillFiles();
  expect(files).toEqual(skillFolderFiles());
  expect(files.map(({ path }) => path)).toEqual([
    'SKILL.md',
    ...readdirSync(join(folder, 'references'))
      .map((name) => `references/${name}`)
      .toSorted(),
  ]);
  for (const { path, text } of files) {
    expect(text).toBe(readFileSync(join(folder, path), 'utf8'));
  }
});

test("inside the binary a reader script is written into the run's temporary folder", async () => {
  const temporary = temporaryRoot('loom-compiled-');
  const script = await readerScript('read-skills', temporary, compiledAddress);
  expect(script).toBe(join(temporary, 'read-skills.js'));
  expect(readFileSync(script, 'utf8')).toBe(builtReader('read-skills'));
});

test('outside the binary a reader script runs in place and nothing is written', async () => {
  const temporary = temporaryRoot('loom-compiled-');
  const script = await readerScript('read-application', temporary);
  expect(existsSync(script)).toBe(true);
  expect(script.startsWith(temporary)).toBe(false);
  expect(readdirSync(temporary)).toEqual([]);
});

test('inside the binary the authoring skill comes from the files it carries', async () => {
  await expect(shippedSkillFiles(compiledAddress)).resolves.toEqual(skillFiles());
  await expect(shippedSkillFiles()).resolves.toEqual(skillFolderFiles());
});
