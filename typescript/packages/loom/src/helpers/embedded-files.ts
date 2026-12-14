import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { rustSkillFolderFiles, skillFolderFiles } from '../content/authoring-skill.js';
import type { SkillSource } from '../content/authoring-skill.js';

/*
 * What a compiled `loom` binary carries, read when the binary is bundled: `embedded.ts` calls each
 * function here as a Bun macro, so its answer is written into the bundle as a literal. Outside a
 * bundle, as under the tests, each is an ordinary call that reads the same files.
 */

/**
 * The child programs that load an application module under Bun: `loom init`'s read of its exports
 * and `loom build`'s read of its skills folder.
 */
const readers = ['read-application', 'read-skills'] as const;

/** One reader script. */
type Reader = (typeof readers)[number];

/**
 * The text of each built reader script, which the build writes into `dist` before it bundles the
 * bin. A bundle made before the readers were built fails on the missing file.
 */
function readerScripts(): Record<Reader, string> {
  const script = (reader: Reader) =>
    readFileSync(fileURLToPath(new URL(`../../dist/${reader}.js`, import.meta.url)), 'utf8');
  return { 'read-application': script('read-application'), 'read-skills': script('read-skills') };
}

/** The TypeScript authoring skill's files, as the package's `skills` folder holds them. */
function skillFiles(): SkillSource[] {
  return skillFolderFiles();
}

/** The Rust authoring skill's files, as the repository's `rust/skills/loom-rust/` holds them. */
function rustSkillFiles(): SkillSource[] {
  return rustSkillFolderFiles();
}

export { rustSkillFiles, skillFiles, readerScripts };
export type { Reader };
