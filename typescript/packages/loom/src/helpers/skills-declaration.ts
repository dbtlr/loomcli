import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { array, boolean, literal, strictObject, string, union } from 'valibot';
import type { InferOutput } from 'valibot';

import {
  skillsFolderJudged,
  twoSkillsFolders,
  unreadableSkillsRegistry,
} from '../commands/build/messages.js';
import { loadFailure, threw } from './application-load-failure.js';
import type { Threw } from './application-load-failure.js';
import { runReader } from './application-reader.js';
import type { RunHost } from './run-host.js';

/** One file of a judged skill: its path relative to the skill's folder, and its executable bit. */
const judgedFile = strictObject({ executable: boolean(), path: string() });

/** One skill the plugin read from the folder and judged. */
const judgedSkill = strictObject({ files: array(judgedFile), name: string() });

/** Which side of a registry this `loom` cannot read is older, so the package to update. */
const olderPackage = union([literal('loom'), literal('plugins')]);

/**
 * What the reading process found: no `skills()` call while the module loaded; calls that name no
 * folder; the folder, absolute, with the skills the plugin judged there; the Developer Diagnostic
 * of a declaration fault the module threw; a problem the build stops with, as a fact this process
 * words; or the reason the module threw while it loaded.
 */
const readResult = union([
  strictObject({ kind: literal('uncalled') }),
  strictObject({ kind: literal('none') }),
  strictObject({ folder: string(), kind: literal('read'), skills: array(judgedSkill) }),
  strictObject({ failure: string() }),
  strictObject({ older: olderPackage, problem: literal('registry-format') }),
  strictObject({ first: string(), problem: literal('two-folders'), second: string() }),
  strictObject({ folder: string(), problem: literal('judged'), reason: string() }),
  threw,
]);

/**
 * One read as the reading process writes it, before the build checks its shape. A problem is a
 * registry this `loom` cannot read, two folders, or the fault the plugin's judging of the folder
 * raised, with its reason.
 */
type SkillsRead =
  | { readonly kind: 'uncalled' }
  | { readonly kind: 'none' }
  | { readonly kind: 'read'; readonly folder: string; readonly skills: unknown }
  | { readonly failure: string }
  | { readonly problem: 'registry-format'; readonly older: 'loom' | 'plugins' }
  | { readonly problem: 'two-folders'; readonly first: string; readonly second: string }
  | { readonly problem: 'judged'; readonly folder: string; readonly reason: string }
  | Threw;

/** A skill the build carries: its name and its files' paths and executable bits. */
type JudgedSkill = InferOutput<typeof judgedSkill>;

/**
 * What the build learned of the skills folder: nothing, because it did not load the module; that
 * `skills()` did not run while the module loaded, as when a function the entry calls makes the
 * Application; that the module's calls named no folder; or the folder and its judged skills.
 */
type SkillsCarry =
  | { readonly kind: 'unread' }
  | { readonly kind: 'uncalled' }
  | { readonly kind: 'none' }
  | { readonly kind: 'read'; readonly folder: string; readonly skills: readonly JudgedSkill[] };

/**
 * Whether the package resolves `@loomcli/plugins`: a `node_modules/@loomcli/plugins` at or above
 * its directory, where a bare specifier's lookup finds it.
 */
function resolvesPlugins(directory: string): boolean {
  for (let current = directory; ; current = dirname(current)) {
    if (existsSync(join(current, 'node_modules', '@loomcli', 'plugins', 'package.json'))) {
      return true;
    }
    if (dirname(current) === current) {
      return false;
    }
  }
}

/** The module to load and the entry it must not be, each absolute, and the module as shown. */
interface SkillsModule {
  readonly directory: string;
  readonly entry: string;
  readonly module: string | undefined;
  readonly shown: string;
}

/**
 * Reads the skills folder the application module's `skills()` call names, under Bun, in a process
 * of its own in the package directory, as `loom init` reads the module's exports. A package that
 * does not resolve `@loomcli/plugins`, that has no application module, or whose application module
 * is the entry, which would run the application, is not loaded and reads `unread`. A module that
 * throws while it loads, a registry this `loom` cannot read, two folders, and any fault the
 * plugin's judging raises fail the build with the failure's text, before anything is bundled.
 */
/** The sentence a build stops with for a problem the read found, naming the module as shown. */
function problemSentence(
  module: string,
  read: Extract<SkillsRead, { readonly problem: string }>,
): string {
  if (read.problem === 'registry-format') {
    return unreadableSkillsRegistry(read.older);
  }
  return read.problem === 'two-folders'
    ? twoSkillsFolders(module, read.first, read.second)
    : skillsFolderJudged(read.reason, read.folder);
}

async function readSkillsDeclaration(run: RunHost, options: SkillsModule): Promise<SkillsCarry> {
  const { directory, entry, module } = options;
  if (module === undefined || module === entry || !resolvesPlugins(directory)) {
    return { kind: 'unread' };
  }
  const result = await runReader(
    run,
    { directory, module: options.shown, path: module, reader: 'read-skills' },
    readResult,
  );
  if ('threw' in result) {
    throw new Error(loadFailure(options.shown, result.threw));
  }
  if ('failure' in result) {
    throw new Error(result.failure);
  }
  if ('problem' in result) {
    throw new Error(problemSentence(options.shown, result));
  }
  return result;
}

export type { JudgedSkill, SkillsCarry, SkillsModule, SkillsRead };
export { readSkillsDeclaration };
