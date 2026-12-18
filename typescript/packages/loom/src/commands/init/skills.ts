import {
  lstatSync,
  mkdirSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  rmdirSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative } from 'node:path';

import {
  authoringSkill,
  rustAuthoringSkill,
  shippedRustSkillFiles,
  shippedSkillFiles,
} from '../../content/authoring-skill.js';
import { changelogSkill } from '../../content/changelog-skill.js';
import { packageRelative } from '../../helpers/loom-config.js';
import { loomVersion } from '../../helpers/loom-version.js';
import { hasDrifted, readManaged } from '../../helpers/managed.js';
import type { ManagedFile } from '../../helpers/managed.js';
import { systemErrorCode } from '../../helpers/system-error.js';
import { compareSemVer, parseSemVer } from '../../helpers/version.js';
import { readFile, writeFailure, writeManaged } from './files.js';
import type { FileRun } from './files.js';
import {
  cannotRemove,
  earlierSkillFolder,
  foreignSkillLink,
  linkedClaudeFolder,
  linkedSkill,
  movedSkillCopy,
  newerSkillFolder,
  removedFile,
  skillLinkInTheWay,
  staleSkillFile,
} from './messages.js';
import { realOrResolved, skillRootHintLine, writeSkillRootKey } from './skill-root.js';
import type { SkillRootPlan } from './skill-root.js';

/*
 * The piece `skill` of `loom init`, for each language adapter. Each skill's files
 * are managed files under `<skill root>/.agents/skills/<name>/`, each header naming the `loom` that
 * wrote it, and `<skill root>/.claude/skills/<name>` is a relative symbolic link to the folder. An
 * older `loom` leaves a newer one's folder alone. The sweep removes init's own files the running
 * `loom` no longer renders, the move removes the copies an earlier run left in the package
 * directory, and the TypeScript adapter removes the earlier `loom` folder. Nothing is removed
 * through a symbolic link, and a file without init's header is the author's.
 */

/** The folder, below a root, that holds each skill's real folder, which Codex reads. */
const agentsSkills = '.agents/skills';

/** The folder, below a root, that holds each skill's link, which Claude Code reads. */
const claudeSkills = '.claude/skills';

/** The name of the TypeScript authoring skill's folder before language-specific skill names. */
const earlierAuthoringSkill = 'loom';

/** One file of a skill: its path below the skill's folder and its content without the header. */
interface SkillFile {
  readonly content: string;
  readonly path: string;
}

/** One skill the adapter writes: its folder's name and its files. */
interface Skill {
  readonly files: readonly SkillFile[];
  readonly name: string;
}

/**
 * The skills one adapter writes, and whether it removes the earlier `loom` folder, which only the
 * TypeScript adapter wrote.
 */
interface SkillSet {
  readonly earlierFolder: boolean;
  readonly skills: readonly Skill[];
}

/** The changelog skill, the one text both adapters render. */
const changelog: Skill = {
  files: [{ content: changelogSkill, path: 'SKILL.md' }],
  name: 'loom-changelog',
};

/** The skills of the Rust adapter: the changelog skill and `loom-rust`. */
async function rustSkills(): Promise<SkillSet> {
  const files = rustAuthoringSkill(await shippedRustSkillFiles());
  return { earlierFolder: false, skills: [changelog, { files, name: 'loom-rust' }] };
}

/** The skills of the TypeScript adapter: the changelog skill and `loom-typescript`. */
async function typescriptSkills(): Promise<SkillSet> {
  const files = authoringSkill(loomVersion, await shippedSkillFiles());
  return { earlierFolder: true, skills: [changelog, { files, name: 'loom-typescript' }] };
}

/** The target text of the link at `.claude/skills/<name>`, from that folder to the skill's folder. */
function linkTarget(name: string): string {
  return `../../${agentsSkills}/${name}`;
}

/** What is at a path, without following a link there, or `undefined` when nothing is. */
function entryAt(path: string) {
  try {
    return lstatSync(path, { throwIfNoEntry: false });
  } catch {
    return undefined;
  }
}

/** A path's real path, or `undefined` when it cannot be resolved. */
function realPath(path: string): string | undefined {
  try {
    return realpathSync(path);
  } catch {
    return undefined;
  }
}

/** Whether each folder from `base` down to `folder`, a path below it, is a real directory, not a link. */
function realFolders(base: string, folder: string): boolean {
  const parts = relative(base, folder).split(/[/\\]/u);
  return parts.every((_part, index) => {
    const stats = entryAt(join(base, ...parts.slice(0, index + 1)));
    return stats?.isDirectory() === true;
  });
}

/** Whether a path holds a symbolic link at `.claude` or `.claude/skills` below a root. */
function claudeIsLinked(root: string): boolean {
  return [join(root, '.claude'), join(root, claudeSkills)].some(
    (path) => entryAt(path)?.isSymbolicLink() === true,
  );
}

/**
 * The files under a folder, absolute and sorted, following links as a write reaches them. A folder
 * already walked, by its real path, is not walked again, so a link loop ends.
 */
function filesFollowingLinks(folder: string, seen = new Set<string>()): string[] {
  const real = realPath(folder);
  if (real === undefined || seen.has(real)) {
    return [];
  }
  seen.add(real);
  let names: string[] = [];
  try {
    names = readdirSync(folder).toSorted();
  } catch {
    return [];
  }
  return names.flatMap((name) => {
    const path = join(folder, name);
    const stats = statSafe(path);
    if (stats?.isDirectory() === true) {
      return filesFollowingLinks(path, seen);
    }
    return stats?.isFile() === true ? [path] : [];
  });
}

/** What a path leads to, following links, or `undefined` when nothing is there. */
function statSafe(path: string) {
  try {
    return statSync(path, { throwIfNoEntry: false });
  } catch {
    return undefined;
  }
}

/**
 * The entries under a folder, absolute and in walk order, without following a link: its files,
 * and each symbolic link or other entry that is not a real directory.
 */
function ownEntries(folder: string): { readonly files: string[]; readonly links: string[] } {
  const files: string[] = [];
  const links: string[] = [];
  const walk = (current: string) => {
    for (const entry of readdirSync(current, { withFileTypes: true }).toSorted((left, right) =>
      left.name.localeCompare(right.name),
    )) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) {
        walk(path);
      } else if (entry.isFile()) {
        files.push(path);
      } else {
        links.push(path);
      }
    }
  };
  walk(folder);
  return { files, links };
}

/**
 * The newest version a managed file under a folder names, when it is newer than the running
 * `loom`, by Semantic Versioning precedence. A header with no version is older than every version.
 */
function newerWriter(run: FileRun, folder: string): string | undefined {
  const running = parseSemVer(loomVersion);
  const versions = filesFollowingLinks(folder)
    .filter((file) => file.endsWith('.md'))
    .flatMap((file) => {
      const version = readManaged(readFile(run, shown(run, file)))?.version;
      const parsed = version === undefined ? undefined : parseSemVer(version);
      return parsed === undefined ? [] : [parsed];
    })
    .filter((parsed) => running !== undefined && compareSemVer(parsed, running) > 0)
    .toSorted((left, right) => compareSemVer(right, left));
  return versions[0]?.text;
}

/** A path as a line names it, relative to the package directory. */
function shown(run: FileRun, path: string): string {
  return packageRelative(run.directory, path);
}

/** The managed file at a path, or `undefined` for a file without init's header. */
function managedAt(run: FileRun, path: string): ManagedFile | undefined {
  return readManaged(readFile(run, shown(run, path)));
}

/** Removes a file or a link, and prints the line that says so. */
function removeEntry(run: FileRun, path: string) {
  try {
    if (entryAt(path)?.isSymbolicLink() === true) {
      unlinkSync(path);
    } else {
      rmSync(path);
    }
  } catch (error) {
    throw new Error(cannotRemove(shown(run, path), systemErrorCode(error)), { cause: error });
  }
  run.line(removedFile(shown(run, path)));
}

/** Whether a path lies strictly below a folder. */
function isBelow(path: string, folder: string): boolean {
  const inside = relative(folder, path);
  return inside !== '' && !inside.startsWith('..') && !isAbsolute(inside);
}

/** Removes each folder from `folder` up that the removal left empty, stopping above `stop`. */
function removeEmptyFolders(run: FileRun, folder: string, stop: string) {
  for (let current = folder; isBelow(current, stop); current = dirname(current)) {
    try {
      if (readdirSync(current).length > 0) {
        return;
      }
      rmdirSync(current);
    } catch (error) {
      throw new Error(cannotRemove(shown(run, current), systemErrorCode(error)), { cause: error });
    }
  }
}

/**
 * Removes the Markdown files in a skill's folder at the skill root that init wrote and the running
 * `loom` no longer renders, when every folder from the skill root down to the file is a real
 * directory. An unedited one goes with each folder its removal empties below the skill's folder;
 * an edited one goes under `--force` and otherwise stays with a warning; a file without init's
 * header is the author's.
 */
function sweepSkill(run: FileRun, root: string, folder: string, rendered: ReadonlySet<string>) {
  if (!realFolders(root, folder)) {
    return;
  }
  for (const path of ownEntries(folder).files) {
    const file = path.endsWith('.md') && !rendered.has(path) ? managedAt(run, path) : undefined;
    if (file === undefined) {
      // Rendered by this run, or a file of the author's, which init never touches.
    } else if (hasDrifted(file) && !run.force) {
      run.warn(staleSkillFile(shown(run, path)));
    } else {
      removeEntry(run, path);
      removeEmptyFolders(run, dirname(path), folder);
    }
  }
}

/** The run's state across skills: whether it already warned that `.claude` is a link. */
interface SkillsState {
  claudeWarned: boolean;
}

/**
 * Makes `<root>/.claude/skills/<name>` a link to the skill's folder: it creates a missing one,
 * leaves one with init's target, warns about another link, which `--force` replaces, and warns
 * about a file or folder in its way. It makes no link when `.claude/skills` and `.agents/skills` are
 * one real directory, and none through a linked `.claude` or `.claude/skills` that leads elsewhere.
 */
function linkSkill(run: FileRun, root: string, name: string, state: SkillsState) {
  const agents = realPath(join(root, agentsSkills));
  if (agents !== undefined && agents === realPath(join(root, claudeSkills))) {
    return;
  }
  if (claudeIsLinked(root)) {
    if (!state.claudeWarned) {
      state.claudeWarned = true;
      const claude = shown(run, join(root, claudeSkills));
      const agentsShown = shown(run, join(root, agentsSkills));
      run.warn(linkedClaudeFolder(claude, agentsShown));
    }
    return;
  }
  const link = join(root, claudeSkills, name);
  const target = linkTarget(name);
  const existing = entryAt(link);
  if (existing?.isSymbolicLink() === true) {
    const current = readlinkSync(link);
    if (current === target) {
      return;
    }
    if (!run.force) {
      run.warn(foreignSkillLink(shown(run, link), current, target));
      return;
    }
  } else if (existing !== undefined) {
    run.warn(skillLinkInTheWay(shown(run, link), target));
    return;
  }
  try {
    if (existing !== undefined) {
      // Under --force, the link that points elsewhere goes, never what it points to.
      unlinkSync(link);
    }
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(target, link, 'dir');
  } catch (error) {
    throw new Error(writeFailure(run, shown(run, link), error), { cause: error });
  }
  run.line(linkedSkill(shown(run, link), target));
}

/**
 * Removes a link at `<location>/.claude/skills/<name>` whose target text is init's, when no link
 * reaches it, with each folder the removal empties below the location.
 */
function removeOwnLink(run: FileRun, location: string, name: string) {
  if (claudeIsLinked(location)) {
    return;
  }
  const link = join(location, claudeSkills, name);
  if (entryAt(link)?.isSymbolicLink() !== true || readlinkSync(link) !== linkTarget(name)) {
    return;
  }
  removeEntry(run, link);
  removeEmptyFolders(run, dirname(link), location);
}

/**
 * Writes one skill at the skill root: unless a newer `loom` wrote its folder, each file as a
 * managed file, then the sweep of the files the running `loom` no longer renders. Answers whether
 * it wrote the skill.
 */
function writeSkill(run: FileRun, root: string, skill: Skill): boolean {
  const folder = join(root, agentsSkills, skill.name);
  const newer = newerWriter(run, folder);
  if (newer !== undefined) {
    run.warn(newerSkillFolder(shown(run, folder), newer, loomVersion));
    return false;
  }
  const files = skill.files.map(({ content, path }) => ({
    content,
    path: join(folder, ...path.split('/')),
  }));
  for (const { content, path } of files) {
    writeManaged(run, shown(run, path), content, { version: loomVersion });
  }
  sweepSkill(run, root, folder, new Set(files.map(({ path }) => path)));
  return true;
}

/**
 * Removes the copy of a skill an earlier run wrote in the package directory, once the skill root is
 * elsewhere: an unedited managed file goes with each folder its removal empties, an edited one goes
 * under `--force` and otherwise stays with a warning, and a file without init's header stays. A
 * newer `loom`'s folder stays, and nothing goes through a symbolic link or when the two folders are
 * one real folder. Init's own link beside the copy goes, whether or not a file keeps the copy.
 */
function moveSkill(run: FileRun, root: string, name: string) {
  const copy = join(run.directory, agentsSkills, name);
  const moved = join(root, agentsSkills, name);
  if (entryAt(copy) !== undefined) {
    if (realPath(copy) === realPath(moved) || !realFolders(run.directory, copy)) {
      return;
    }
    const newer = newerWriter(run, copy);
    if (newer !== undefined) {
      run.warn(newerSkillFolder(shown(run, copy), newer, loomVersion));
      return;
    }
    for (const path of ownEntries(copy).files) {
      const file = path.endsWith('.md') ? managedAt(run, path) : undefined;
      if (file === undefined) {
        // A file of the author's, which init never touches.
      } else if (hasDrifted(file) && !run.force) {
        run.warn(movedSkillCopy(shown(run, path), shown(run, moved)));
      } else {
        removeEntry(run, path);
        removeEmptyFolders(run, dirname(path), run.directory);
      }
    }
  }
  removeOwnLink(run, run.directory, name);
}

/**
 * Removes the earlier `loom` folder at one location, decided as a whole. Without `--force` it goes,
 * with each folder its removal empties and init's `.claude/skills/loom` link, only when every file
 * in it carries init's header, matches its checksum, and is reached through no symbolic link;
 * otherwise it stays with one warning. Under `--force`, when no symbolic link reaches it, every
 * file with init's header goes, and the link goes once the folder is gone.
 */
function removeEarlierFolder(run: FileRun, location: string, replacement: string) {
  const folder = join(location, agentsSkills, earlierAuthoringSkill);
  if (entryAt(folder) === undefined) {
    removeOwnLink(run, location, earlierAuthoringSkill);
    return;
  }
  const warning = earlierSkillFolder(shown(run, folder), shown(run, replacement));
  if (!realFolders(location, folder)) {
    run.warn(warning);
    return;
  }
  const { files, links } = ownEntries(folder);
  const read = files.map((path) => ({ file: managedAt(run, path), path }));
  const clean =
    links.length === 0 && read.every(({ file }) => file !== undefined && !hasDrifted(file));
  if (!clean && !run.force) {
    run.warn(warning);
    return;
  }
  for (const { file, path } of read) {
    if (file !== undefined) {
      removeEntry(run, path);
      removeEmptyFolders(run, dirname(path), location);
    }
  }
  if (entryAt(folder) === undefined) {
    removeOwnLink(run, location, earlierAuthoringSkill);
  }
}

/** The real path of the earlier `loom` folder at a location, or `undefined` when it has none. */
function earlierFolderAt(location: string): string | undefined {
  return realPath(join(location, agentsSkills, earlierAuthoringSkill));
}

/**
 * The locations of the earlier `loom` folder: the package directory, and a skill root elsewhere.
 * When the package's folder is the root's, reached through a link, the root alone decides it.
 */
function earlierLocations(run: FileRun, root: string): string[] {
  if (realOrResolved(run.directory) === realOrResolved(root)) {
    return [run.directory];
  }
  const shared = earlierFolderAt(root);
  return shared !== undefined && shared === earlierFolderAt(run.directory)
    ? [root]
    : [run.directory, root];
}

/**
 * The piece `skill` for one adapter's skills, at the skill root the run planned: the key the
 * operator confirmed, each skill and its link, the copies the move leaves behind, the earlier `loom`
 * folder for the TypeScript adapter, and, off a terminal, the line that names the key.
 */
function writeSkills(run: FileRun, plan: SkillRootPlan, set: SkillSet) {
  if (plan.key !== undefined) {
    writeSkillRootKey(run, plan.key);
  }
  const { root } = plan;
  const state: SkillsState = { claudeWarned: false };
  const written = set.skills.filter((skill) => {
    const wrote = writeSkill(run, root, skill);
    linkSkill(run, root, skill.name, state);
    return wrote;
  });
  if (realOrResolved(root) !== realOrResolved(run.directory)) {
    for (const skill of written) {
      moveSkill(run, root, skill.name);
    }
  }
  if (set.earlierFolder) {
    const replacement = join(root, agentsSkills, 'loom-typescript');
    for (const location of earlierLocations(run, root)) {
      removeEarlierFolder(run, location, replacement);
    }
  }
  if (plan.hint !== undefined) {
    run.line(skillRootHintLine(plan.hint));
  }
}

export { rustSkills, typescriptSkills, writeSkills };
export type { Skill, SkillSet };
