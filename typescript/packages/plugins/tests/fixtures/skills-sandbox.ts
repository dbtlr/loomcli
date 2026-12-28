/*
 * The sandbox the skills plugin's tests run in: a home, a state directory, and a repository in a
 * temporary directory each test removes, the fixture application run inside it, and readers of what
 * a run left on disk and in the installation record.
 */
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { callbackify } from 'node:util';

import { afterEach } from 'vite-plus/test';

import { invoke } from '../../../../scripts/test-process.js';
import { run as fixtureRun } from './skills-run-app.js';

const fixture = new URL('skills-run.mjs', import.meta.url);

/** One file a fixture loader answers. */
interface SkillFile {
  readonly path: string;
  readonly content?: string;
  readonly bytes?: readonly number[];
  readonly executable?: boolean;
}

/** One skill of the fixture application, and how its loader answers. */
interface SkillEntry {
  readonly name: string;
  readonly files?: readonly SkillFile[];
  readonly commands?: readonly (readonly string[])[];
  readonly optional?: boolean;
  readonly throws?: boolean;
  readonly result?: unknown;
}

const notesFiles: readonly SkillFile[] = [
  { content: '# Notes\n', path: 'SKILL.md' },
  { content: 'commands v1\n', path: 'references/commands.md' },
  { content: '#!/bin/sh\n', executable: true, path: 'scripts/run.sh' },
];

const notes: SkillEntry = { files: notesFiles, name: 'notes' };

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { force: true, recursive: true });
  }
});

/** A sandbox: a home, a state directory, a repository, and a place for the loader log. */
function sandbox() {
  const root = mkdtempSync(join(tmpdir(), 'loom-skills-'));
  roots.push(root);
  const box = {
    elsewhere: join(root, 'elsewhere'),
    home: join(root, 'home'),
    loaded: join(root, 'loaded.log'),
    repo: join(root, 'repo'),
    root,
    scenario: join(root, 'scenario.json'),
    state: join(root, 'state'),
  };
  for (const directory of [box.home, box.state, box.repo, box.elsewhere]) {
    mkdirSync(directory, { recursive: true });
  }
  return box;
}

type Box = ReturnType<typeof sandbox>;

interface Scenario {
  readonly processCeiling?: boolean;
  /** The width of the terminal the run writes to, or a pipe when left out. */
  readonly columns?: number;
  readonly skills?: readonly SkillEntry[];
  readonly env?: Record<string, string | undefined>;
  readonly cwd?: string;
  readonly umask?: number;
  readonly platform?: string;
  readonly build?: 'development' | 'distributed';
  /** What another run does once this run writes its first line to stderr, which waits for it. */
  readonly afterFirstLine?: () => Promise<unknown>;
}

/** A stderr that lets another run act between the first line it receives and the next. */
function interrupted(recording: Writable, act: () => Promise<unknown>): Writable {
  let pending: (() => Promise<unknown>) | undefined = act;
  return new Writable({
    write(chunk: Uint8Array, encoding, done) {
      const next = pending;
      pending = undefined;
      recording.write(chunk, encoding);
      if (next === undefined) {
        done();
      } else {
        callbackify(next)((error) => {
          done(error);
        });
      }
    },
  });
}

/** Runs `notes skills ...argv` in the sandbox, its fixture skills and environment from the scenario. */
async function run(box: Box, argv: string[], scenario: Scenario = {}) {
  const facts = {
    ceiling: box.root,
    columns: scenario.columns,
    cwd: scenario.cwd ?? box.repo,
    env: { HOME: box.home, XDG_STATE_HOME: box.state, ...scenario.env },
    loaded: box.loaded,
    platform: scenario.platform,
    release: { build: scenario.build ?? 'distributed' },
    skills: scenario.skills ?? [notes],
    umask: scenario.umask,
  };
  writeFileSync(box.scenario, JSON.stringify(facts));
  // A real process owns the umask, and only the process fixture installs the .git ceiling trap.
  // So the ceiling cases run there under both runtimes.
  if (scenario.umask !== undefined || scenario.processCeiling === true) {
    return invoke(fixture, argv, { env: { SKILLS_SCENARIO: box.scenario } });
  }
  const { afterFirstLine } = scenario;
  return await fixtureRun(
    argv,
    facts,
    afterFirstLine === undefined
      ? {}
      : { stderr: (recording) => interrupted(recording, afterFirstLine) },
  );
}

/** The skill names the loaders were called for, in order. */
function loaded(box: Box): string[] {
  return existsSync(box.loaded) ? readFileSync(box.loaded, 'utf8').trim().split('\n') : [];
}

/** The lines a run wrote to stderr, each with any lane glyph and the space after it removed. */
function lines(stderr: string): string[] {
  return stderr
    .trim()
    .split('\n')
    .map((line) => line.replace(/^\P{ASCII} /u, ''));
}

type Target = 'claude' | 'agents';

function folderOf(box: Box, target: Target, name = 'notes') {
  return join(box.home, `.${target}`, 'skills', name);
}

function projectFolder(root: string, target: Target, name = 'notes'): string {
  return join(root, `.${target}`, 'skills', name);
}

function recordPath(box: Box, target: Target): string {
  return join(box.state, 'notes', 'installation', `skills.${target}.json`);
}

/** What the plugin's file for the target records: its state, directories, and folder paths. */
function recorded(box: Box, target: Target) {
  const file: {
    state: string;
    directories: string[];
    files: unknown[];
    folders?: { path: string }[];
  } = JSON.parse(readFileSync(recordPath(box, target), 'utf8'));
  return { ...file, folders: (file.folders ?? []).map(({ path }) => path) };
}

/** Every entry under a path with its kind, permission bits, and content, without following a link. */
function tree(path: string): Record<string, string> {
  const entries: Record<string, string> = {};
  const walk = (current: string, key: string) => {
    const stats = lstatSync(current, { throwIfNoEntry: false });
    if (stats === undefined) {
      entries[key] = 'absent';
    } else if (stats.isSymbolicLink()) {
      entries[key] = `link ${readlinkSync(current)}`;
    } else if (stats.isDirectory()) {
      entries[key] = 'directory';
      for (const name of readdirSync(current)) {
        walk(join(current, name), `${key}/${name}`);
      }
    } else {
      entries[key] =
        `file ${(stats.mode & 0o777).toString(8)} ${readFileSync(current).toString('latin1')}`;
    }
  };
  walk(path, '.');
  return entries;
}

/** The permission bits of a file. */
function modeOf(path: string): number {
  return lstatSync(path).mode & 0o777;
}

const written = {
  'SKILL.md': 'file 644 # Notes\n',
  'references/commands.md': 'file 644 commands v1\n',
  'scripts/run.sh': 'file 755 #!/bin/sh\n',
};

/** The tree of a folder holding exactly these files, each as `tree` spells it. */
function holding(files: Record<string, string>): Record<string, string> {
  const entries: Record<string, string> = { '.': 'directory' };
  for (const [path, spelled] of Object.entries(files)) {
    const parts = path.split('/');
    for (let depth = 1; depth < parts.length; depth += 1) {
      entries[`./${parts.slice(0, depth).join('/')}`] = 'directory';
    }
    entries[`./${path}`] = spelled;
  }
  return entries;
}

/** A path's inode and modification time, or `absent`, without following a link. */
function identity(path: string): string {
  const stats = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  return stats === undefined ? 'absent' : `${stats.ino} ${stats.mtimeNs}`;
}

/** A record's content and identity, or `absent`. */
function recordState(path: string): string {
  return existsSync(path) ? `${readFileSync(path, 'utf8')} ${identity(path)}` : 'absent';
}

/**
 * What a run that writes nothing must leave alone: each target's folder identity and each target's
 * record by its content and modification time, absent when nothing is there.
 */
function writeState(box: Box) {
  const target = (name: Target) => ({
    folder: identity(folderOf(box, name)),
    record: recordState(recordPath(box, name)),
  });
  return { agents: target('agents'), claude: target('claude') };
}

/**
 * Leaves what a process killed after the swap leaves for a target: the new folder in place, a
 * stale full copy retired beside it, and a plugin's file still `pending`.
 */
function killedAfterSwap(box: Box): string[] {
  const retired: string[] = [];
  for (const target of ['claude', 'agents'] as const) {
    const leftover = join(folderOf(box, target), '..', '.notes.0123456789abcdef.loom-retired');
    mkdirSync(leftover);
    writeFileSync(join(leftover, 'SKILL.md'), 'stale\n');
    retired.push(leftover);
    const record = JSON.parse(readFileSync(recordPath(box, target), 'utf8'));
    writeFileSync(
      recordPath(box, target),
      `${JSON.stringify({ ...record, folders: record.folders.map((folder: { path: string; files: unknown[] }) => ({ intended: folder.files, path: folder.path, prior: [{ digest: `sha256:${'0'.repeat(64)}`, path: 'SKILL.md' }] })), state: 'pending' })}\n`,
    );
  }
  return retired;
}

const installedBoth = [
  'Installed notes for claude in HOME/.claude/skills/notes.',
  'Installed notes for agents in HOME/.agents/skills/notes.',
];

/** Lines with the sandbox's home replaced by the word HOME. */
function pinned(box: Box, text: string): string[] {
  return lines(text).map((line) => line.replaceAll(box.home, 'HOME'));
}

export type { Box, Scenario, SkillEntry, SkillFile, Target };
export {
  folderOf,
  holding,
  installedBoth,
  killedAfterSwap,
  lines,
  loaded,
  modeOf,
  notes,
  notesFiles,
  pinned,
  projectFolder,
  recordPath,
  recorded,
  run,
  sandbox,
  tree,
  writeState,
  written,
};
