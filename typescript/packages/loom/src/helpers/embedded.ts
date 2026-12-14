import {
  rustSkillFiles,
  skillFiles,
  readerScripts,
} from './embedded-files.js' with { type: 'macro' };

/*
 * The files a compiled `loom` binary carries, which Bun writes into the bundle when it bundles this
 * module. Only a run inside the binary imports it, through `carriedFiles`, so a run of the bundle
 * or the source reads the files beside it instead.
 */

/** The built reader scripts and the authoring skills' files. */
const carried = { readers: readerScripts(), rustSkill: rustSkillFiles(), skill: skillFiles() };

export { carried };
