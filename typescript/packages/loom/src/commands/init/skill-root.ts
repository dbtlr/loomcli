import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

import type { Host } from '@loomcli/core';
import { select } from '@loomcli/prompts';
import { parse } from 'smol-toml';

import { withoutByteOrderMark } from '../../helpers/byte-order-mark.js';
import { withPathKey } from '../../helpers/config-key.js';
import { packageRelative, repositoryRootValue } from '../../helpers/loom-config.js';
import type { LoomConfig } from '../../helpers/loom-config.js';
import { readFile, write, writeFile } from './files.js';
import type { FileRun } from './files.js';
import {
  addedSkillRoot,
  configWithoutObject,
  packageDirectoryChoice,
  repositoryRootChoice,
  skillRootHint,
  skillRootIsHome,
  skillRootKeyIsHome,
  skillRootQuestion,
  skillRootRepositoryIsHome,
  workspaceRootChoice,
} from './messages.js';

/*
 * The skill root of one `loom init` run: the directory under which init writes the
 * skills it manages. `paths.skillRoot` names it, as a path or as `<repository>`, the found root.
 * The found root is the nearest repository root, or else workspace root, at or above the package
 * directory. Without the key, init asks at a terminal whether to use it and writes the answer as
 * the key; off a terminal the skill root is the package directory, and init names the key in one
 * line after the skill lines.
 */

/** The configuration file the bin reads and the one key init writes into it. */
const configFileName = 'loom.config.json';

/** What found the root: a `.git` entry, or a workspace file. */
type RootKind = 'repository' | 'workspace';

/** The root the walk found, or the package directory when it found neither marker. */
interface FoundRoot {
  readonly directory: string;
  readonly kind: RootKind | undefined;
}

/**
 * Where the run writes the skills, and what it does beside them: the key it writes, as the value
 * and the file it adds the key to, or `undefined` to create `loom.config.json`; and the root it
 * names off a terminal, which it did not take, as the path to it and the marker that found it.
 */
interface SkillRootPlan {
  readonly hint?: { readonly kind: RootKind; readonly value: string };
  readonly key?: { readonly file: string | undefined; readonly value: string };
  readonly root: string;
}

/** What the plan reads from the run: the host, the configuration, and how the operator ran it. */
interface PlanContext {
  readonly config: LoomConfig;
  /** The file `--config` names, the file the lookup found, or `undefined` when the run read none. */
  readonly configFile: string | undefined;
  readonly directory: string;
  /** Whether the run makes a new application, which ignores the configuration. */
  readonly fresh: boolean;
  readonly host: Pick<Host, 'ceiling' | 'cwd' | 'home'>;
  readonly interactive: boolean;
  /** Whether `--no-config` keeps the run from reading any key. */
  readonly noConfig: boolean;
  readonly question: Parameters<typeof select>[0];
}

/** Whether a directory is another or inside it, compared as `node:path` resolves them. */
function isInside(directory: string, of: string): boolean {
  const path = relative(of, directory);
  return path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

/** A path's real path, or the path resolved when nothing is there to resolve. */
function realOrResolved(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

/**
 * The directories the found-root walk looks in, nearest first: the package directory and each
 * directory above it, never the home directory or one above it, and never above the host's
 * ceiling, which bounds the walk as it bounds the configuration lookup. Each
 * directory is compared with the home directory and the ceiling by its real path.
 */
function walkDirectories(start: string, host: PlanContext['host']): string[] {
  const home = realOrResolved(host.home);
  const ceiling =
    host.ceiling === undefined ? undefined : realOrResolved(resolve(host.cwd, host.ceiling));
  const real = realOrResolved(start);
  if (ceiling !== undefined && !isInside(real, ceiling)) {
    return isInside(ceiling, real) ? [] : [start];
  }
  const directories: string[] = [];
  for (
    let directory = start;
    !isInside(home, realOrResolved(directory));
    directory = dirname(directory)
  ) {
    directories.push(directory);
    if (realOrResolved(directory) === ceiling || dirname(directory) === directory) {
      break;
    }
  }
  return directories;
}

/** The JSON object or TOML table a manifest holds, or `undefined` when it cannot be read or parsed. */
function readTable(path: string, format: 'json' | 'toml'): Record<string, unknown> | undefined {
  try {
    const text = withoutByteOrderMark(readFileSync(path, 'utf8'));
    const value: unknown = format === 'json' ? JSON.parse(text) : parse(text);
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value))
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Whether a directory holds a workspace file: `pnpm-workspace.yaml`, a `package.json` with a
 * `workspaces` field, or a `Cargo.toml` with a `[workspace]` table. A manifest that cannot be read
 * or parsed is no workspace file.
 */
function holdsWorkspace(directory: string): boolean {
  if (existsSync(join(directory, 'pnpm-workspace.yaml'))) {
    return true;
  }
  const manifest = existsSync(join(directory, 'package.json'))
    ? readTable(join(directory, 'package.json'), 'json')
    : undefined;
  if (manifest !== undefined && 'workspaces' in manifest) {
    return true;
  }
  const cargo = existsSync(join(directory, 'Cargo.toml'))
    ? readTable(join(directory, 'Cargo.toml'), 'toml')
    : undefined;
  const workspace = cargo?.workspace;
  return typeof workspace === 'object' && workspace !== null && !Array.isArray(workspace);
}

/**
 * The found root: the nearest directory on the walk that holds a `.git` entry, a file or a
 * directory; with none, the nearest that holds a workspace file; with neither, the package
 * directory.
 */
function foundRoot(directory: string, host: PlanContext['host']): FoundRoot {
  let workspace: string | undefined = undefined;
  for (const candidate of walkDirectories(directory, host)) {
    if (lstatSync(join(candidate, '.git'), { throwIfNoEntry: false }) !== undefined) {
      return { directory: candidate, kind: 'repository' };
    }
    if (workspace === undefined && holdsWorkspace(candidate)) {
      workspace = candidate;
    }
  }
  return workspace === undefined
    ? { directory, kind: undefined }
    : { directory: workspace, kind: 'workspace' };
}

/**
 * Refuses a skill root whose real path is the home directory or a directory above it, where
 * `.agents/skills` and `.claude/skills` are the global folders of every agent on the machine.
 */
function refuseHome(context: PlanContext, root: string, keyed?: string) {
  const home = realOrResolved(context.host.home);
  const real = realOrResolved(root);
  if (!isInside(home, real)) {
    return;
  }
  const shown = packageRelative(context.directory, root);
  if (keyed === undefined) {
    const existing = real === home ? 'home' : 'above';
    throw new Error(skillRootIsHome(shown, context.fresh ? 'new' : existing));
  }
  const file = packageRelative(
    context.directory,
    context.configFile ?? join(context.directory, configFileName),
  );
  // The found root is never at or above home, so there `<repository>` is the package directory.
  throw new Error(
    keyed === repositoryRootValue
      ? skillRootRepositoryIsHome(file)
      : skillRootKeyIsHome(file, shown),
  );
}

/** Asks where to write the skills, the found root first and by default, then the package directory. */
async function askRoot(context: PlanContext, found: FoundRoot & { kind: RootKind }) {
  const value = packageRelative(context.directory, found.directory);
  return select(context.question, {
    choices: [
      {
        description: found.kind === 'workspace' ? workspaceRootChoice : repositoryRootChoice,
        label: value,
        value,
      },
      { description: packageDirectoryChoice, label: '.', value: '.' },
    ],
    default: value,
    message: skillRootQuestion,
  });
}

/**
 * The skill root of a run that writes the piece `skill`, decided before init writes any file: the
 * directory the key names when it is set; else, at a terminal, the one the operator picks, which
 * the run then writes as the key; else the package directory. A root at or above the home
 * directory fails.
 */
async function planSkillRoot(context: PlanContext): Promise<SkillRootPlan> {
  const { directory } = context;
  const keyed = context.noConfig ? undefined : context.config.paths?.skillRoot;
  if (keyed !== undefined) {
    const root =
      keyed === repositoryRootValue
        ? foundRoot(directory, context.host).directory
        : resolve(directory, keyed);
    refuseHome(context, root, keyed);
    return { root };
  }
  refuseHome(context, directory);
  const found = foundRoot(directory, context.host);
  if (found.kind === undefined || found.directory === directory) {
    return { root: directory };
  }
  const value = packageRelative(directory, found.directory);
  if (!context.interactive || context.noConfig) {
    return { hint: { kind: found.kind, value }, root: directory };
  }
  const answer = await askRoot(context, { directory: found.directory, kind: found.kind });
  const root = resolve(directory, answer);
  refuseHome(context, root);
  // The accepted found root is saved by name, so it stays the root after the package moves.
  const saved = answer === '.' ? answer : repositoryRootValue;
  return { key: { file: context.configFile, value: saved }, root };
}

/** A new `loom.config.json` that holds `paths.skillRoot` alone. */
function newConfigFile(value: string): string {
  return `${JSON.stringify({ paths: { skillRoot: value } }, undefined, 2)}\n`;
}

/**
 * Writes the key the operator confirmed: into the file the run read, keeping its comments and
 * other keys, or into a new `loom.config.json` in the package directory.
 */
function writeSkillRootKey(run: FileRun, key: NonNullable<SkillRootPlan['key']>) {
  if (key.file === undefined) {
    write(run, configFileName, newConfigFile(key.value));
    return;
  }
  const path = packageRelative(run.directory, key.file);
  const text = withPathKey(readFile(run, path), 'skillRoot', key.value);
  if (text === undefined) {
    throw new Error(configWithoutObject(path));
  }
  writeFile(run, path, text);
  run.line(addedSkillRoot(path));
}

/** The line a run off a terminal prints after the skill lines, naming the key it did not write. */
function skillRootHintLine(hint: NonNullable<SkillRootPlan['hint']>): string {
  return skillRootHint(hint.value, hint.kind);
}

/**
 * The configuration file a run read, as the bin's lookup finds it: the file `--config` names, or
 * the first `loom.config.json` from the working directory up to the package directory. A run under
 * `--no-config`, and a new application, read none.
 */
function readConfigFile(
  host: Pick<Host, 'cwd'>,
  directory: string,
  supplied: { readonly config: unknown; readonly noConfig: boolean; readonly fresh: boolean },
): string | undefined {
  if (supplied.noConfig || supplied.fresh) {
    return undefined;
  }
  if (typeof supplied.config === 'string') {
    return resolve(host.cwd, supplied.config);
  }
  for (let candidate = resolve(host.cwd); ; candidate = dirname(candidate)) {
    const file = join(candidate, configFileName);
    if (existsSync(file)) {
      return file;
    }
    if (candidate === directory || dirname(candidate) === candidate) {
      return undefined;
    }
  }
}

export { planSkillRoot, readConfigFile, realOrResolved, skillRootHintLine, writeSkillRootKey };
export type { PlanContext, SkillRootPlan };
