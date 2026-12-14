import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

import { carriedFiles, insideCompiledBinary } from '../helpers/compiled.js';
import { frontmatter } from '../helpers/managed.js';
import { rewriteLinkTargets } from '../helpers/markdown-links.js';
import { skillSourceVersionUnusable } from '../helpers/messages.js';
import { skillVersion } from '../helpers/skill-version.js';

/** The folder of the TypeScript authoring skill in this repository, from the workspace root. */
const authoringSkillSource = 'packages/loom/skills/loom-typescript';

/** The workspace's folder in this repository, from the repository root, which the blob URLs need. */
const workspaceFolder = 'typescript';

/** The folder of the Rust authoring skill in this repository, from the repository root. */
const rustSkillSource = 'rust/skills/loom-rust';

/** The folder of the TypeScript authoring skill in this repository, from the repository root. */
const typescriptFolder = `${workspaceFolder}/${authoringSkillSource}`;

/** The repository the skill's links into the repository name, which `package.json` also names. */
const repositoryUrl = 'https://github.com/dbtlr/loomcli';

/** A target that opens with a URL scheme (`https:`, `mailto:`), is protocol-relative, or is absolute. */
const notRelative = /^(?:[a-z][a-z0-9+.-]*:|\/)/iu;

/** One file of an authoring skill as `loom` ships it: its path below the skill's folder and its text. */
interface SkillSource {
  readonly path: string;
  readonly text: string;
}

/**
 * The folder `loom init` reads one skill from. A built `loom` runs from `dist`, with the skill's
 * folder beside it, and a run from source sits in `src/content`, where `inSource` leads to it, so
 * the first candidate that exists is the one the running copy ships.
 */
function skillFolder(name: string, inSource: string): string {
  const built = fileURLToPath(new URL(`../skills/${name}/`, import.meta.url));
  return existsSync(built) ? built : fileURLToPath(new URL(inSource, import.meta.url));
}

/** The paths of every file under a folder, relative to it with `/` separators, sorted. */
function filesUnder(folder: string, prefix = ''): string[] {
  return readdirSync(join(folder, prefix), { withFileTypes: true })
    .flatMap((entry) =>
      entry.isDirectory()
        ? filesUnder(folder, `${prefix}${entry.name}/`)
        : [`${prefix}${entry.name}`],
    )
    .toSorted();
}

/** The files of one skill folder, read as the package ships them. */
function folderFiles(folder: string): SkillSource[] {
  return filesUnder(folder).map((path) => ({
    path,
    text: readFileSync(join(folder, path), 'utf8'),
  }));
}

/** The TypeScript authoring skill's files, read from the folder the running copy ships beside it. */
function skillFolderFiles(): SkillSource[] {
  return folderFiles(skillFolder('loom-typescript', '../../skills/loom-typescript/'));
}

/** The Rust authoring skill's files: the repository's folder from source, the package's when built. */
function rustSkillFolderFiles(): SkillSource[] {
  return folderFiles(skillFolder('loom-rust', `../../../../../${rustSkillSource}/`));
}

/**
 * The TypeScript authoring skill's files the running `loom` ships: the ones a compiled binary
 * carries, or the folder beside the bundle or the source. `address` is this module's own.
 */
async function shippedSkillFiles(address: string = import.meta.url): Promise<SkillSource[]> {
  if (!insideCompiledBinary(address)) {
    return skillFolderFiles();
  }
  const { skill } = await carriedFiles();
  return skill;
}

/** The Rust authoring skill's files the running `loom` ships, found as the TypeScript skill's are. */
async function shippedRustSkillFiles(address: string = import.meta.url): Promise<SkillSource[]> {
  if (!insideCompiledBinary(address)) {
    return rustSkillFolderFiles();
  }
  const { rustSkill } = await carriedFiles();
  return rustSkill;
}

/**
 * One link target of the skill's source file at `path`, rendered at a tag. A target that is
 * relative and resolves outside the skill's folder names the file at that tag, by its path from the
 * repository root, with its `#fragment`; every other target stays as written. `folder` is the
 * skill's own, from the repository root.
 */
function renderedTarget(folder: string, path: string, tag: string, target: string): string {
  const clean = target.trim();
  if (clean === '' || clean.startsWith('#') || notRelative.test(clean)) {
    return target;
  }
  const hash = clean.indexOf('#');
  const file = hash === -1 ? clean : clean.slice(0, hash);
  const fromRepositoryRoot = posix.join(folder, posix.dirname(path), file);
  if (fromRepositoryRoot.startsWith('../') || fromRepositoryRoot.startsWith(`${folder}/`)) {
    return target;
  }
  return `${repositoryUrl}/blob/${tag}/${fromRepositoryRoot}${hash === -1 ? '' : clean.slice(hash)}`;
}

/** The text of a TypeScript skill file with its repository links rendered at a version's tag. */
function renderSkillLinks(text: string, path: string, version: string): string {
  return rewriteLinkTargets(text, (target) =>
    renderedTarget(typescriptFolder, path, `typescript/v${version}`, target),
  );
}

/**
 * A skill file as `loom init` manages it, without its header. A file with frontmatter gets exactly
 * two blank lines after it, and a file without gets a blank first line, so the header lands between
 * two blank lines, as in the changelog skill and the fragment guide.
 */
function managedContent(text: string): string {
  const opening = frontmatter.exec(text)?.[0];
  if (opening === undefined) {
    return `\n${text}`;
  }
  return `${opening}\n${text.slice(opening.length).replace(/^(?:\r?\n)*/u, '\n')}`;
}

/**
 * The TypeScript authoring skill `loom init` manages at `.agents/skills/loom-typescript/` under the
 * skill root, as each file's path below that folder and its content without the header, with its
 * repository links rendered at the tag of the given version. The skill is Markdown written by hand,
 * read from the package's `skills` folder unless the caller passes the files the running copy ships.
 */
function authoringSkill(
  version: string,
  files: readonly SkillSource[] = skillFolderFiles(),
): { content: string; path: string }[] {
  return files.map(({ path, text }) => ({
    content: managedContent(renderSkillLinks(text, path, version)),
    path,
  }));
}

/**
 * The Rust authoring skill `loom init` manages at `.agents/skills/loom-rust/`, as `authoringSkill`
 * gives the TypeScript one. Its links name the Rust release in its own `SKILL.md`, never the running
 * `loom`'s version, so every `loom` that carries one text renders the same bytes below the header.
 */
function rustAuthoringSkill(
  files: readonly SkillSource[] = rustSkillFolderFiles(),
): { content: string; path: string }[] {
  const skillPath = `${rustSkillSource}/SKILL.md`;
  const found = skillVersion(files.find(({ path }) => path === 'SKILL.md')?.text ?? '');
  if ('reason' in found) {
    throw new Error(skillSourceVersionUnusable(skillPath, found.reason));
  }
  const tag = `rust/v${found.version}`;
  return files.map(({ path, text }) => ({
    content: managedContent(
      rewriteLinkTargets(text, (target) => renderedTarget(rustSkillSource, path, tag, target)),
    ),
    path,
  }));
}

export {
  authoringSkill,
  authoringSkillSource,
  managedContent,
  renderSkillLinks,
  repositoryUrl,
  rustAuthoringSkill,
  rustSkillFolderFiles,
  shippedRustSkillFiles,
  shippedSkillFiles,
  skillFolderFiles,
};
export type { SkillSource };
