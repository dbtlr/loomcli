/*
 * Acceptance plan for the skill root of `loom init` (docs/toolchain/init.md#the-skill-root).
 * Each case runs `loom init` in-process on a mock process, in a sandbox whose root is the
 * ceiling, with a mock home directory outside it; the terminal cases use a mock terminal, and the
 * version cases write fixture files whose header names another version. Test 11, an older released `loom` run over these files, runs in
 * `packages/core/tests/check-packed.mjs`, and test 17 is evidence in the pull request.
 *
 * 1. A confirmed root writes both skills and their links there and the key in a new
 *    `loom.config.json`, and a second run asks nothing and prints nothing.
 * 2. A declined root writes `"."`, the skills and links in the package directory.
 * 3. Off a terminal, under CI, under `--no-input`, and under `--no-config`, the skills go in the
 *    package directory, no file is written, and one line names the key.
 * 4. A relative and an absolute key send the skills there with no question; an empty key fails
 *    with code 2.
 * 5. A `.git` in the package directory asks nothing and names no key.
 * 6. Each workspace file finds a root when no `.git` does; a `.git` above a nearer workspace file
 *    wins; a manifest that cannot be parsed is no workspace file; a `.git` in the home directory or
 *    above the ceiling is never found.
 * 7. An existing `loom.config.json` keeps its comments and other keys when it gains the key.
 * 8. The changelog skill is one text from either language and any configured paths.
 * 9. The four link cases, and no link inside a `.claude/skills` that is `.agents/skills`.
 * 10. A newer writer's folder gets no write and no sweep, under `--force` too; an equal, older,
 *     unversioned, or prerelease writer's folder follows the managed rules.
 * 12. The sweep at the root, and no sweep through a linked `.agents`.
 * 13. The move removes the package's unedited copies and links, keeps a drifted copy with a warning
 *     and a headerless file without one, and removes nothing through a link.
 * 14. A TypeScript and a Rust package share one root and one changelog skill.
 * 15. A new application asks and writes its own `loom.config.json`.
 * 16. `--only changes` asks nothing.
 * 18, 19. The earlier `loom` folder, unedited, edited, headerless, linked, and under `--force`.
 * 20. A skill root at the home directory fails before anything is written, and what the failure
 *     says to do works: `--config` for a package there, the key for a package above it, and a
 *     directory below it for a new application.
 * 21. A linked `.claude` or `.claude/skills` gets no link and one warning.
 * 22. `"<repository>"` names the root found on each run: a saved answer follows a package moved to
 *     another depth, a workspace file finds the root, with no root the package directory is it, in a
 *     TypeScript and a Rust package, only as the whole string, and the home refusal names it.
 */
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  symlinkSync,
} from 'node:fs';
import { dirname, join } from 'node:path';

import { mockProcess } from '@loomcli/testing';
import { afterEach, expect, test, vi } from 'vite-plus/test';

import { loom } from '../src/application.js';
import { authoringSkill, rustAuthoringSkill } from '../src/content/authoring-skill.js';
import { changelogSkill } from '../src/content/changelog-skill.js';
import { loomVersion as version } from '../src/helpers/loom-version.js';
import { renderManaged } from '../src/helpers/managed.js';
import { put, removeRoots, temporaryRoot } from './fixture.js';
import { snapshot } from './package.js';

// Ceil the toolchain's walks up from a fixture at the sandbox (see ./ceiling.ts).
vi.mock(import('node:fs'), async (importOriginal) => {
  const { ceiled } = await import('./ceiling.js');
  return ceiled(await importOriginal());
});

afterEach(removeRoots);

/** The keys that pick the first choice of a question, and the second. */
const enter = '\r';
const down = '\u001b[B';

/** A skill file as this `loom` writes it, its header naming the running version. */
const managed = (content: string, writer: string | undefined = version) =>
  renderManaged(content, 'markdown', writer);

const changelogFolder = '.agents/skills/loom-changelog';
const typescriptFolder = '.agents/skills/loom-typescript';
const rustFolder = '.agents/skills/loom-rust';
const earlierFolder = '.agents/skills/loom';

/** The authoring skill's files, by their path below its folder. */
const authoringFiles = authoringSkill(version);
const rustFiles = rustAuthoringSkill();

/** The version a newer `loom` would carry: the running release's next patch. */
const newer = (() => {
  const [major, minor, patch] = version.split('-')[0]?.split('.').map(Number) ?? [];
  return `${String(major)}.${String(minor)}.${String((patch ?? 0) + 1)}`;
})();

/** A TypeScript package's manifest, and a Rust package's. */
const typescriptManifest = '{ "name": "notes", "dependencies": { "@loomcli/core": "0.0.0" } }\n';
const rustManifest =
  '[package]\nname = "tool"\nversion = "0.1.0"\nedition = "2024"\n\n[dependencies]\nloomcli-core = "0.1"\n';

/** A sandbox holding the supplied files and a `.git` folder at each supplied directory. */
function sandbox(files: Record<string, string>, gits: readonly string[] = ['.']): string {
  const root = temporaryRoot('loom-skill-root-');
  for (const git of gits) {
    mkdirSync(join(root, git, '.git'), { recursive: true });
  }
  for (const [path, body] of Object.entries(files)) {
    put(root, path, body);
  }
  return root;
}

/** A sandbox with a `.git` at its root and a TypeScript package at `apps/notes`. */
function monorepo(files: Record<string, string> = {}): string {
  return sandbox({ 'apps/notes/package.json': typescriptManifest, ...files });
}

/** How one run is started: its terminal keys, its environment, its home, and its ceiling. */
interface RunOptions {
  readonly ceiling?: string;
  readonly env?: Record<string, string>;
  readonly home?: string;
  readonly keys?: readonly string[];
}

/**
 * One `loom` run in a directory below the sandbox, off a terminal unless keys are given, with the
 * ceiling at the sandbox root and a home of its own outside the sandbox.
 */
async function run(root: string, cwd: string, argv: string[], options: RunOptions = {}) {
  const mock = mockProcess({
    argv,
    ceiling: options.ceiling ?? root,
    cwd: join(root, cwd),
    env: options.env ?? {},
    home: options.home ?? temporaryRoot('loom-skill-home-'),
    ...(options.keys === undefined
      ? {}
      : { terminal: { columns: 100, keys: options.keys, rows: 30 } }),
  });
  const status = await loom.run({ process: mock });
  return { status, stderr: mock.stderr.text, stdout: mock.stdout.text };
}

/** The text of a file under the sandbox. */
function read(root: string, path: string): string {
  return readFileSync(join(root, path), 'utf8');
}

/** The target text of a link under the sandbox. */
function linkAt(root: string, path: string): string {
  return readlinkSync(join(root, path));
}

/** The lines a run prints when it writes both skills, and their links, at a skill root. */
function skillLines(prefix: string): string[] {
  const at = (path: string) => (prefix === '' ? path : `${prefix}/${path}`);
  return [
    `Wrote ${at(changelogFolder)}/SKILL.md.`,
    `Linked ${at('.claude/skills/loom-changelog')} to ../../.agents/skills/loom-changelog.`,
    ...authoringFiles.map(({ path }) => `Wrote ${at(typescriptFolder)}/${path}.`),
    `Linked ${at('.claude/skills/loom-typescript')} to ../../.agents/skills/loom-typescript.`,
  ];
}

/** The line a run off a terminal prints for a found root it did not take. */
function hint(value: string, kind = 'repository') {
  return `The agent skills are in the package directory. To write them at ${value} instead, where agents working from the ${kind} root find them, set paths.skillRoot to "<repository>" in loom.config.json.`;
}

const question = 'Where should loom init write the agent skills?';

/** Expects both skills and their links under a directory of the sandbox. */
function expectSkillsAt(root: string, at: string) {
  expect(read(root, join(at, changelogFolder, 'SKILL.md'))).toBe(managed(changelogSkill));
  for (const { content, path } of authoringFiles) {
    expect(read(root, join(at, typescriptFolder, path))).toBe(managed(content));
  }
  for (const name of ['loom-changelog', 'loom-typescript']) {
    expect(linkAt(root, join(at, '.claude/skills', name))).toBe(`../../.agents/skills/${name}`);
  }
}

test('1. a confirmed root writes the skills and links there and the key in a new loom.config.json, and a second run asks nothing', async () => {
  const root = monorepo();
  const first = await run(root, 'apps/notes', ['init', '--only', 'skill'], { keys: [enter] });
  expect(first.status).toBe(0);
  expect(first.stderr).toContain(question);
  // The first choice is highlighted by default, so its description shows.
  expect(first.stderr).toContain('../..');
  expect(first.stderr).toContain(
    'The repository root, where agents working anywhere in it find the skills.',
  );
  expect(first.stdout).toBe(['Wrote loom.config.json.', ...skillLines('../..'), ''].join('\n'));
  expect(first.stdout).toContain(
    'Linked ../../.claude/skills/loom-typescript to ../../.agents/skills/loom-typescript.',
  );
  expectSkillsAt(root, '.');
  expect(read(root, join(typescriptFolder, 'SKILL.md'))).toMatch(/^---\nname: loom-typescript\n/u);
  expect(JSON.parse(read(root, 'apps/notes/loom.config.json'))).toEqual({
    paths: { skillRoot: '<repository>' },
  });
  expect(existsSync(join(root, 'apps/notes/.agents'))).toBe(false);
  expect(existsSync(join(root, 'apps/notes/.claude'))).toBe(false);
  const second = await run(root, 'apps/notes', ['init', '--only', 'skill'], { keys: [] });
  expect(second).toEqual({ status: 0, stderr: '', stdout: '' });
});

test('2. a declined root writes "." and the skills and links in the package directory, and a second run asks nothing', async () => {
  const root = monorepo();
  const first = await run(root, 'apps/notes', ['init', '--only', 'skill'], {
    keys: [`${down}${enter}`],
  });
  expect(first.status).toBe(0);
  expect(first.stdout).toBe(['Wrote loom.config.json.', ...skillLines(''), ''].join('\n'));
  expect(JSON.parse(read(root, 'apps/notes/loom.config.json'))).toEqual({
    paths: { skillRoot: '.' },
  });
  expectSkillsAt(root, 'apps/notes');
  expect(existsSync(join(root, '.agents'))).toBe(false);
  const second = await run(root, 'apps/notes', ['init', '--only', 'skill'], { keys: [] });
  expect(second).toEqual({ status: 0, stderr: '', stdout: '' });
});

test.each([
  ['under CI', { env: { CI: 'true' }, keys: [] }, []],
  ['under --no-input', { keys: [] }, ['--no-input']],
  ['off a terminal', {}, []],
  ['under --no-config at a terminal', { keys: [] }, ['--no-config']],
])(
  '3. %s with no key, the skills go in the package directory, no file is written, and one line names the key',
  async (_name, options: RunOptions, flags: string[]) => {
    const root = monorepo();
    const result = await run(root, 'apps/notes', ['init', '--only', 'skill', ...flags], options);
    expect(result).toEqual({
      status: 0,
      stderr: '',
      stdout: [...skillLines(''), hint('../..'), ''].join('\n'),
    });
    expectSkillsAt(root, 'apps/notes');
    expect(existsSync(join(root, 'apps/notes/loom.config.json'))).toBe(false);
    expect(existsSync(join(root, '.agents'))).toBe(false);
  },
);

test('3. under --no-config, a key the file sets is not read', async () => {
  const root = monorepo({
    'apps/notes/loom.config.json': '{ "paths": { "skillRoot": "../.." } }\n',
  });
  const result = await run(root, 'apps/notes', ['init', '--only', 'skill', '--no-config']);
  expect(result.stdout.endsWith(`${hint('../..')}\n`)).toBe(true);
  expectSkillsAt(root, 'apps/notes');
});

test('4. a relative key and an absolute key send the skills there with no question', async () => {
  const root = monorepo({
    'apps/notes/loom.config.json': '{ "paths": { "skillRoot": "../.." } }\n',
  });
  const relative = await run(root, 'apps/notes', ['init', '--only', 'skill'], { keys: [] });
  expect(relative).toEqual({
    status: 0,
    stderr: '',
    stdout: [...skillLines('../..'), ''].join('\n'),
  });
  expectSkillsAt(root, '.');
  const absolute = join(root, 'shared');
  put(root, 'apps/notes/loom.config.json', JSON.stringify({ paths: { skillRoot: absolute } }));
  const result = await run(root, 'apps/notes', ['init', '--only', 'skill'], { keys: [] });
  expect(result.status).toBe(0);
  expect(result.stderr).toBe('');
  expectSkillsAt(root, 'shared');
  expect(result.stdout.split('\n')[0]).toBe(`Wrote ../../shared/${changelogFolder}/SKILL.md.`);
});

test('4. an empty key fails with code 2 and writes nothing', async () => {
  const root = monorepo({ 'apps/notes/loom.config.json': '{ "paths": { "skillRoot": "" } }\n' });
  const before = snapshot(root);
  const result = await run(root, 'apps/notes', ['init', '--only', 'skill']);
  expect(result.status).toBe(2);
  expect(result.stderr).toContain('paths.skillRoot');
  expect(snapshot(root)).toEqual(before);
});

test('5. with .git in the package directory, init asks nothing, writes no file, and names no key', async () => {
  const root = sandbox({ 'apps/notes/package.json': typescriptManifest }, ['.', 'apps/notes']);
  const result = await run(root, 'apps/notes', ['init', '--only', 'skill'], { keys: [] });
  expect(result).toEqual({ status: 0, stderr: '', stdout: [...skillLines(''), ''].join('\n') });
  expect(existsSync(join(root, 'apps/notes/loom.config.json'))).toBe(false);
});

test.each([
  ['pnpm-workspace.yaml', { 'pnpm-workspace.yaml': 'packages:\n  - apps/*\n' }],
  ['a package.json with workspaces', { 'package.json': '{ "workspaces": ["apps/*"] }\n' }],
  ['a Cargo.toml with a [workspace] table', { 'Cargo.toml': '[workspace]\nmembers = []\n' }],
])('6. with no .git, %s makes its directory the found root', async (_name, files) => {
  const root = sandbox({ 'apps/notes/package.json': typescriptManifest, ...files }, []);
  const result = await run(root, 'apps/notes', ['init', '--only', 'skill']);
  expect(result.stdout.endsWith(`${hint('../..', 'workspace')}\n`)).toBe(true);
});

test.each([
  ['a package.json that is not JSON', { 'package.json': '{ "workspaces": [' }],
  ['a package.json without workspaces', { 'package.json': '{ "name": "root" }\n' }],
  ['a Cargo.toml that is not TOML', { 'Cargo.toml': '[workspace\n' }],
  ['a Cargo.toml without a [workspace] table', { 'Cargo.toml': '[package]\nname = "x"\n' }],
])('6. %s is no workspace file', async (_name, files) => {
  const root = sandbox({ 'apps/notes/package.json': typescriptManifest, ...files }, []);
  const result = await run(root, 'apps/notes', ['init', '--only', 'skill']);
  expect(result.stdout).toBe([...skillLines(''), ''].join('\n'));
});

test('6. a .git above a nearer workspace file wins', async () => {
  const root = monorepo({ 'apps/pnpm-workspace.yaml': 'packages:\n  - notes\n' });
  const result = await run(root, 'apps/notes', ['init', '--only', 'skill']);
  expect(result.stdout.endsWith(`${hint('../..')}\n`)).toBe(true);
});

test('6. a .git in the home directory is never found', async () => {
  const root = sandbox({ 'home/work/apps/notes/package.json': typescriptManifest }, ['home']);
  const result = await run(root, 'home/work/apps/notes', ['init', '--only', 'skill'], {
    home: join(root, 'home'),
  });
  expect(result).toEqual({ status: 0, stderr: '', stdout: [...skillLines(''), ''].join('\n') });
});

test('6. a .git in the real home directory is never found when HOME names a link to it', async () => {
  const root = sandbox({ 'realhome/scratch/app/package.json': typescriptManifest }, ['realhome']);
  symlinkSync('realhome', join(root, 'homelink'));
  const result = await run(root, 'realhome/scratch/app', ['init', '--only', 'skill'], {
    home: join(root, 'homelink'),
    keys: [],
  });
  expect(result).toEqual({ status: 0, stderr: '', stdout: [...skillLines(''), ''].join('\n') });
  expectSkillsAt(root, 'realhome/scratch/app');
  expect(existsSync(join(root, 'realhome/.agents'))).toBe(false);
});

test('6. a .git above the ceiling is never found', async () => {
  const root = sandbox({ 'inner/apps/notes/package.json': typescriptManifest });
  const result = await run(root, 'inner/apps/notes', ['init', '--only', 'skill'], {
    ceiling: join(root, 'inner'),
  });
  expect(result).toEqual({ status: 0, stderr: '', stdout: [...skillLines(''), ''].join('\n') });
});

test('7. an existing loom.config.json keeps its comments and other keys when it gains the key', async () => {
  const kept = [
    '{',
    '  // The release name.',
    '  "name": "notes",',
    '  "paths": {',
    '    "source": "src" // Sources.',
    '  }',
    '}',
    '',
  ].join('\n');
  const root = monorepo({ 'apps/notes/loom.config.json': kept });
  const result = await run(root, 'apps/notes', ['init', '--only', 'skill'], { keys: [enter] });
  expect(result.stdout.split('\n')[0]).toBe('Added paths.skillRoot to loom.config.json.');
  expect(read(root, 'apps/notes/loom.config.json')).toBe(
    [
      '{',
      '  // The release name.',
      '  "name": "notes",',
      '  "paths": {',
      '    "source": "src", // Sources.',
      '    "skillRoot": "<repository>"',
      '  }',
      '}',
      '',
    ].join('\n'),
  );
  expectSkillsAt(root, '.');
  const again = await run(root, 'apps/notes', ['init', '--only', 'skill'], { keys: [] });
  expect(again).toEqual({ status: 0, stderr: '', stdout: '' });
});

test.each([
  [
    'an object on one line',
    '{ "name": "notes" }\n',
    '{ "name": "notes", "paths": { "skillRoot": "<repository>" } }\n',
  ],
  [
    'an object with a trailing comma and a comment',
    '{\n  "name": "notes", // Mine.\n}\n',
    '{\n  "name": "notes", // Mine.\n  "paths": {\n    "skillRoot": "<repository>"\n  }\n}\n',
  ],
  [
    'a paths object whose last member’s comment holds a comma',
    '{\n  "paths": {\n    "changelog": "CHANGELOG.md" // the log, kept by hand\n  }\n}\n',
    '{\n  "paths": {\n    "changelog": "CHANGELOG.md", // the log, kept by hand\n    "skillRoot": "<repository>"\n  }\n}\n',
  ],
  [
    'an object whose last member’s comment holds a comma',
    '{\n  "name": "notes" // the release name, lowercase\n}\n',
    '{\n  "name": "notes", // the release name, lowercase\n  "paths": {\n    "skillRoot": "<repository>"\n  }\n}\n',
  ],
  [
    'an object whose comment on its own line after the last member holds a comma',
    '{\n  "name": "notes"\n  // paths: set later, maybe\n}\n',
    '{\n  "name": "notes",\n  "paths": {\n    "skillRoot": "<repository>"\n  }\n  // paths: set later, maybe\n}\n',
  ],
  [
    'an object whose block comment after the last member holds a comma',
    '{ "name": "notes" /* lowercase, short */ }\n',
    '{ "name": "notes", "paths": { "skillRoot": "<repository>" } /* lowercase, short */ }\n',
  ],
  [
    'an object whose trailing comma is on a line of its own',
    '{\n  "name": "notes"\n  ,\n}\n',
    '{\n  "name": "notes",\n  "paths": {\n    "skillRoot": "<repository>"\n  }\n  ,\n}\n',
  ],
  [
    'a paths object whose trailing comma follows a comment on a later line',
    '{\n  "paths": {\n    "source": "src" // The sources.\n    ,\n  }\n}\n',
    '{\n  "paths": {\n    "source": "src", // The sources.\n    "skillRoot": "<repository>"\n    ,\n  }\n}\n',
  ],
  ['an empty object', '{}\n', '{\n  "paths": {\n    "skillRoot": "<repository>"\n  }\n}\n'],
  [
    'an empty paths object',
    '{\n\t"paths": {}\n}\n',
    '{\n\t"paths": {\n\t\t"skillRoot": "<repository>"\n\t}\n}\n',
  ],
])('7. %s gains the key and keeps the rest', async (_name, before, after) => {
  const root = monorepo({ 'apps/notes/loom.config.json': before });
  const result = await run(root, 'apps/notes', ['init', '--only', 'skill'], { keys: [enter] });
  expect(result.status).toBe(0);
  expect(read(root, 'apps/notes/loom.config.json')).toBe(after);
  const again = await run(root, 'apps/notes', ['init', '--only', 'skill'], { keys: [] });
  expect(again).toEqual({ status: 0, stderr: '', stdout: '' });
});

test('8. the changelog skill is byte-identical from a TypeScript package, a Rust package, and configured paths, and names the conventions only as defaults', async () => {
  const typescript = sandbox({ 'package.json': typescriptManifest });
  const rust = sandbox({ 'Cargo.toml': rustManifest });
  const configured = sandbox({
    'loom.config.json': '{ "paths": { "changes": "notes/changes", "changelog": "docs/LOG.md" } }\n',
    'package.json': typescriptManifest,
  });
  const texts = [];
  for (const root of [typescript, rust, configured]) {
    const result = await run(root, '.', ['init', '--only', 'skill']);
    expect(result.status).toBe(0);
    texts.push(read(root, join(changelogFolder, 'SKILL.md')));
  }
  expect(new Set(texts)).toEqual(new Set([managed(changelogSkill)]));
  expect(changelogSkill).toContain(
    'Without them, the fragment folder is `.changes/` and the changelog is `CHANGELOG.md`.',
  );
  expect(changelogSkill.split('`.changes/`').length - 1).toBe(1);
  expect(changelogSkill.split('`CHANGELOG.md`').length - 1).toBe(1);
  expect(changelogSkill).not.toMatch(/notes\/changes|docs\/LOG/u);
});

/** A package directory that is its own skill root: a `.git` beside its manifest. */
function ownRoot(files: Record<string, string> = {}): string {
  return sandbox({ 'package.json': typescriptManifest, ...files });
}

test('9. a link with init’s target stays, and a second run prints nothing', async () => {
  const root = ownRoot();
  await run(root, '.', ['init', '--only', 'skill']);
  await expect(run(root, '.', ['init', '--only', 'skill'])).resolves.toEqual({
    status: 0,
    stderr: '',
    stdout: '',
  });
});

test('9. a link to another target stays with a warning, and --force replaces the link alone', async () => {
  const root = ownRoot({ 'elsewhere/SKILL.md': 'mine\n' });
  mkdirSync(join(root, '.claude/skills'), { recursive: true });
  symlinkSync('../../elsewhere', join(root, '.claude/skills/loom-changelog'));
  const kept = await run(root, '.', ['init', '--only', 'skill']);
  expect(kept.stderr).toBe(
    'warning: .claude/skills/loom-changelog links to ../../elsewhere, not to ../../.agents/skills/loom-changelog, so it was left as it is. Run loom init --force to replace the link, which leaves what it links to in place.\n',
  );
  expect(linkAt(root, '.claude/skills/loom-changelog')).toBe('../../elsewhere');
  const forced = await run(root, '.', ['init', '--only', 'skill', '--force']);
  expect(forced).toEqual({
    status: 0,
    stderr: '',
    stdout: 'Linked .claude/skills/loom-changelog to ../../.agents/skills/loom-changelog.\n',
  });
  expect(linkAt(root, '.claude/skills/loom-changelog')).toBe('../../.agents/skills/loom-changelog');
  expect(read(root, 'elsewhere/SKILL.md')).toBe('mine\n');
});

test.each([
  ['a file', (root: string) => put(root, '.claude/skills/loom-changelog', 'mine\n')],
  ['a folder', (root: string) => put(root, '.claude/skills/loom-changelog/SKILL.md', 'mine\n')],
])('9. %s at the link’s path stays with a warning, under --force too', async (_name, make) => {
  const root = ownRoot();
  make(root);
  const path = join(root, '.claude/skills/loom-changelog');
  const state = () =>
    lstatSync(path).isFile() ? read(root, '.claude/skills/loom-changelog') : snapshot(path);
  const before = state();
  for (const flags of [[], ['--force']]) {
    const result = await run(root, '.', ['init', '--only', 'skill', ...flags]);
    expect(result.status).toBe(0);
    expect(result.stderr).toBe(
      'warning: .claude/skills/loom-changelog is in the way of the link to ../../.agents/skills/loom-changelog, so it was left as it is. Remove or rename it, then run loom init again.\n',
    );
  }
  expect(state()).toEqual(before);
});

test('9. when .claude/skills is a link to .agents/skills, no link is made inside it', async () => {
  const root = ownRoot();
  mkdirSync(join(root, '.agents/skills'), { recursive: true });
  mkdirSync(join(root, '.claude'));
  symlinkSync('../.agents/skills', join(root, '.claude/skills'));
  const result = await run(root, '.', ['init', '--only', 'skill']);
  expect(result.stderr).toBe('');
  expect(result.stdout).not.toContain('Linked');
  expect(lstatSync(join(root, changelogFolder)).isDirectory()).toBe(true);
  expect(lstatSync(join(root, typescriptFolder)).isDirectory()).toBe(true);
});

/** A changelog skill folder written by another `loom`, with a stale file of its own beside it. */
function writtenBy(writer: string | undefined) {
  return {
    [`${changelogFolder}/SKILL.md`]: managed('\n# An older changelog skill\n', writer),
    [`${changelogFolder}/references/retired.md`]: managed('\n# Retired\n', writer),
  };
}

/** The warning a folder a newer `loom` wrote draws. */
function newerWarning(folder: string) {
  return `warning: ${folder} was written by loom ${newer}, newer than this loom ${version}, so it was left as it is. Upgrade loom to ${newer} or later, then run loom init again.\n`;
}

test('10. a folder holding one file of a newer writer gets no write and no sweep, under --force too, and draws the warning', async () => {
  const root = ownRoot({
    ...writtenBy(undefined),
    [`${changelogFolder}/references/newest.md`]: managed('\n# From the future\n', newer),
  });
  const before = snapshot(join(root, changelogFolder));
  for (const flags of [[], ['--force']]) {
    const result = await run(root, '.', ['init', '--only', 'skill', ...flags]);
    expect(result.status).toBe(0);
    expect(result.stderr).toBe(newerWarning(changelogFolder));
    expect(result.stdout).not.toContain(`${changelogFolder}/`);
  }
  expect(snapshot(join(root, changelogFolder))).toEqual(before);
  expect(linkAt(root, '.claude/skills/loom-changelog')).toBe('../../.agents/skills/loom-changelog');
});

test.each([
  ['an equal', version],
  ['an older', '0.0.1'],
  ['no', undefined],
  ['a prerelease of the running release, which ranks below it,', `${version.split('-')[0]}-rc.1`],
])('10. a folder of %s writer follows the managed rules', async (_name, writer) => {
  const root = ownRoot(writtenBy(writer));
  const result = await run(root, '.', ['init', '--only', 'skill']);
  expect(result.stderr).toBe('');
  expect(result.stdout).toContain(`Wrote ${changelogFolder}/SKILL.md.`);
  expect(result.stdout).toContain(`Removed ${changelogFolder}/references/retired.md.`);
  expect(read(root, `${changelogFolder}/SKILL.md`)).toBe(managed(changelogSkill));
});

test('10. the version rule holds when the root’s .agents/skills is a link to .claude/skills', async () => {
  const root = ownRoot({
    '.claude/skills/loom-changelog/SKILL.md': managed('\n# From the future\n', newer),
  });
  mkdirSync(join(root, '.agents'));
  symlinkSync('../.claude/skills', join(root, '.agents/skills'));
  const before = read(root, '.claude/skills/loom-changelog/SKILL.md');
  const result = await run(root, '.', ['init', '--only', 'skill', '--force']);
  expect(result.stderr).toBe(newerWarning(changelogFolder));
  expect(read(root, '.claude/skills/loom-changelog/SKILL.md')).toBe(before);
});

const retired = `${typescriptFolder}/references/retired.md`;
const retiredUnedited = managed('\n# Retired\n', undefined);

test('12. the sweep at the root removes an unedited file this loom does not render and keeps a drifted one with a warning', async () => {
  const root = monorepo({
    'apps/notes/loom.config.json': '{ "paths": { "skillRoot": "../.." } }\n',
    [retired]: retiredUnedited,
    [`${typescriptFolder}/references/edited.md`]: `${retiredUnedited}An edit.\n`,
  });
  const result = await run(root, 'apps/notes', ['init', '--only', 'skill']);
  expect(result.stdout).toContain(`Removed ../../${retired}.`);
  expect(result.stderr).toBe(
    `warning: ../../${typescriptFolder}/references/edited.md differs from what loom init wrote, and the running loom no longer ships it. Run loom init --force to remove it, or delete its header to keep it.\n`,
  );
  expect(existsSync(join(root, retired))).toBe(false);
  expect(existsSync(join(root, typescriptFolder, 'references/edited.md'))).toBe(true);
});

test('12. nothing is swept when the root’s .agents is a link', async () => {
  const root = monorepo({
    'apps/notes/loom.config.json': '{ "paths": { "skillRoot": "../.." } }\n',
    'shared/skills/loom-typescript/references/retired.md': retiredUnedited,
  });
  symlinkSync('shared', join(root, '.agents'));
  const result = await run(root, 'apps/notes', ['init', '--only', 'skill']);
  expect(result.status).toBe(0);
  expect(result.stdout).not.toContain('Removed');
  expect(read(root, 'shared/skills/loom-typescript/references/retired.md')).toBe(retiredUnedited);
});

test('13. confirming a root removes the package’s unedited copies and init’s links there', async () => {
  const root = monorepo();
  await run(root, 'apps/notes', ['init', '--only', 'skill']);
  const result = await run(root, 'apps/notes', ['init', '--only', 'skill'], { keys: [enter] });
  expect(result.stderr).toContain(question);
  const removed = result.stdout.split('\n').filter((line) => line.startsWith('Removed'));
  expect(removed.toSorted()).toEqual(
    [
      `Removed ${changelogFolder}/SKILL.md.`,
      'Removed .claude/skills/loom-changelog.',
      ...authoringFiles.map(({ path }) => `Removed ${typescriptFolder}/${path}.`),
      'Removed .claude/skills/loom-typescript.',
    ].toSorted(),
  );
  expectSkillsAt(root, '.');
  expect(existsSync(join(root, 'apps/notes/.agents'))).toBe(false);
  expect(existsSync(join(root, 'apps/notes/.claude'))).toBe(false);
});

test('13. the move keeps a drifted copy with a warning, which --force removes, and a headerless file without one, and removes init’s links beside both', async () => {
  const root = monorepo({
    'apps/notes/loom.config.json': '{ "paths": { "skillRoot": "../.." } }\n',
  });
  const drifted = `${managed(changelogSkill)}An edit.\n`;
  put(root, `apps/notes/${changelogFolder}/SKILL.md`, drifted);
  put(root, `apps/notes/${typescriptFolder}/notes.md`, '# Mine\n');
  mkdirSync(join(root, 'apps/notes/.claude/skills'), { recursive: true });
  for (const name of ['loom-changelog', 'loom-typescript']) {
    symlinkSync(`../../.agents/skills/${name}`, join(root, 'apps/notes/.claude/skills', name));
  }
  const kept = await run(root, 'apps/notes', ['init', '--only', 'skill']);
  expect(kept.stderr).toBe(
    `warning: ${changelogFolder}/SKILL.md differs from what loom init wrote, and loom init now writes this skill at ../../${changelogFolder}. Run loom init --force to remove the package's copy, or delete its header to keep it.\n`,
  );
  expect(kept.stdout.split('\n').filter((line) => line.startsWith('Removed'))).toEqual([
    'Removed .claude/skills/loom-changelog.',
    'Removed .claude/skills/loom-typescript.',
  ]);
  expect(read(root, `apps/notes/${changelogFolder}/SKILL.md`)).toBe(drifted);
  expect(read(root, `apps/notes/${typescriptFolder}/notes.md`)).toBe('# Mine\n');
  expect(existsSync(join(root, 'apps/notes/.claude'))).toBe(false);
  const forced = await run(root, 'apps/notes', ['init', '--only', 'skill', '--force']);
  expect(forced).toEqual({
    status: 0,
    stderr: '',
    stdout: `Removed ${changelogFolder}/SKILL.md.\n`,
  });
  expect(read(root, `apps/notes/${typescriptFolder}/notes.md`)).toBe('# Mine\n');
});

test('13. nothing is removed when the package’s skill folder is a link to the root’s', async () => {
  const root = monorepo({
    'apps/notes/loom.config.json': '{ "paths": { "skillRoot": "../.." } }\n',
  });
  await run(root, 'apps/notes', ['init', '--only', 'skill']);
  mkdirSync(join(root, 'apps/notes/.agents/skills'), { recursive: true });
  symlinkSync(
    '../../../../.agents/skills/loom-typescript',
    join(root, 'apps/notes', typescriptFolder),
  );
  const result = await run(root, 'apps/notes', ['init', '--only', 'skill', '--force']);
  expect(result).toEqual({ status: 0, stderr: '', stdout: '' });
  expectSkillsAt(root, '.');
});

test.each([
  {
    first: 'apps/notes',
    folder: typescriptFolder,
    order: 'TypeScript then Rust',
    second: 'crates/tool',
  },
  { first: 'crates/tool', folder: rustFolder, order: 'Rust then TypeScript', second: 'apps/notes' },
])(
  '14. a TypeScript and a Rust package share one root, $order, and neither touches the other’s authoring skill',
  async ({ first, folder, second }) => {
    const key = '{ "paths": { "skillRoot": "../.." } }\n';
    const root = monorepo({
      'apps/notes/loom.config.json': key,
      'crates/tool/Cargo.toml': rustManifest,
      'crates/tool/loom.config.json': key,
    });
    const firstRun = await run(root, first, ['init', '--only', 'skill']);
    expect(firstRun.status).toBe(0);
    // A file the first run's authoring skill does not render, which only its own loom run may sweep.
    put(root, `${folder}/references/retired.md`, retiredUnedited);
    const before = snapshot(join(root, folder));
    const result = await run(root, second, ['init', '--only', 'skill']);
    expect(result.status).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout).not.toContain('Removed');
    expect(snapshot(join(root, folder))).toEqual(before);
    expectSkillsAt(root, '.');
    for (const { content, path } of rustFiles) {
      expect(read(root, join(rustFolder, path))).toBe(managed(content));
    }
    expect(linkAt(root, '.claude/skills/loom-rust')).toBe('../../.agents/skills/loom-rust');
    expect(readdirSync(join(root, '.agents/skills')).toSorted()).toEqual([
      'loom-changelog',
      'loom-rust',
      'loom-typescript',
    ]);
    expect(readdirSync(join(root, changelogFolder))).toEqual(['SKILL.md']);
    expect(existsSync(join(root, 'crates/tool/.agents'))).toBe(false);
    expect(existsSync(join(root, 'apps/notes/.agents'))).toBe(false);
  },
);

test('14. a second package on an older loom leaves the shared changelog skill and warns', async () => {
  const key = '{ "paths": { "skillRoot": "../.." } }\n';
  const root = monorepo({
    'crates/tool/Cargo.toml': rustManifest,
    'crates/tool/loom.config.json': key,
    [`${changelogFolder}/SKILL.md`]: managed(changelogSkill, newer),
  });
  const before = snapshot(join(root, changelogFolder));
  const result = await run(root, 'crates/tool', ['init', '--only', 'skill']);
  expect(result.stderr).toBe(newerWarning(`../../${changelogFolder}`));
  expect(snapshot(join(root, changelogFolder))).toEqual(before);
});

test('15. a new application asks and writes its own loom.config.json, ignoring the file above it', async () => {
  const above = '{ "paths": { "skillRoot": "." } }\n';
  const root = sandbox({ 'apps/loom.config.json': above });
  mkdirSync(join(root, 'apps/new'));
  const result = await run(root, 'apps/new', ['init', '--only', 'skill'], { keys: [enter] });
  expect(result.status).toBe(0);
  expect(result.stderr).toContain(question);
  expect(JSON.parse(read(root, 'apps/new/loom.config.json'))).toEqual({
    paths: { skillRoot: '<repository>' },
  });
  expect(read(root, 'apps/loom.config.json')).toBe(above);
  expectSkillsAt(root, '.');
});

test('16. --only changes asks nothing about the skill root', async () => {
  const root = monorepo();
  const result = await run(root, 'apps/notes', ['init', '--only', 'changes'], { keys: [] });
  expect(result).toEqual({ status: 0, stderr: '', stdout: 'Wrote .changes/README.md.\n' });
});

/** An earlier `loom` folder's files, as an earlier `loom` wrote them, and its link. */
const earlierFiles = {
  'SKILL.md': managed('---\nname: loom\n---\n\n\n# Author\n', undefined),
  'references/structure.md': managed('\n# Structure\n', undefined),
};

/** Writes the earlier `loom` folder and its `.claude/skills/loom` link at a directory of the sandbox. */
function earlierCopy(root: string, at: string, link = '../../.agents/skills/loom') {
  for (const [path, body] of Object.entries(earlierFiles)) {
    put(root, join(at, earlierFolder, path), body);
  }
  mkdirSync(join(root, at, '.claude/skills'), { recursive: true });
  symlinkSync(link, join(root, at, '.claude/skills/loom'));
}

/** The earlier folder's warning at a path, naming the new folder at the root. */
const earlierWarning = (folder: string) =>
  `warning: ${folder} holds the authoring skill an earlier loom wrote, which is now ../../${typescriptFolder}, and loom init removed nothing there, because a file in it was edited or is not init's, or a symbolic link reaches it. Remove ${folder} by hand, or, when no symbolic link reaches it, run loom init --force to remove init's files there.\n`;

/** A monorepo whose package sets the root and holds the earlier folder, as does the root. */
function earlierMonorepo(rootLink?: string): string {
  const root = monorepo({
    'apps/notes/loom.config.json': '{ "paths": { "skillRoot": "../.." } }\n',
  });
  earlierCopy(root, 'apps/notes');
  earlierCopy(root, '.', rootLink);
  return root;
}

test('18. the unedited earlier loom folders and their links go, with one line for each, relative to the package', async () => {
  const root = earlierMonorepo();
  const result = await run(root, 'apps/notes', ['init', '--only', 'skill']);
  expect(result.stderr).toBe('');
  const removed = result.stdout.split('\n').filter((line) => line.startsWith('Removed'));
  expect(removed).toEqual([
    `Removed ${earlierFolder}/references/structure.md.`,
    `Removed ${earlierFolder}/SKILL.md.`,
    'Removed .claude/skills/loom.',
    `Removed ../../${earlierFolder}/references/structure.md.`,
    `Removed ../../${earlierFolder}/SKILL.md.`,
    'Removed ../../.claude/skills/loom.',
  ]);
  expect(existsSync(join(root, 'apps/notes/.agents'))).toBe(false);
  expect(existsSync(join(root, 'apps/notes/.claude'))).toBe(false);
  expect(existsSync(join(root, earlierFolder))).toBe(false);
  expect(existsSync(join(root, '.claude/skills/loom'))).toBe(false);
  expectSkillsAt(root, '.');
});

test('18. a file without init’s header keeps its whole earlier folder and its link, and draws the warning', async () => {
  const root = earlierMonorepo();
  put(root, `apps/notes/${earlierFolder}/mine.md`, '# Mine\n');
  const result = await run(root, 'apps/notes', ['init', '--only', 'skill']);
  expect(result.stderr).toBe(earlierWarning(earlierFolder));
  expect(read(root, `apps/notes/${earlierFolder}/SKILL.md`)).toBe(earlierFiles['SKILL.md']);
  expect(linkAt(root, 'apps/notes/.claude/skills/loom')).toBe('../../.agents/skills/loom');
  expect(existsSync(join(root, earlierFolder))).toBe(false);
});

test('18. a .claude/skills/loom link to another target stays', async () => {
  const root = earlierMonorepo('../../elsewhere');
  const result = await run(root, 'apps/notes', ['init', '--only', 'skill']);
  expect(result.stderr).toBe('');
  expect(existsSync(join(root, earlierFolder))).toBe(false);
  expect(linkAt(root, '.claude/skills/loom')).toBe('../../elsewhere');
});

test('18. when the package’s .agents is a link, nothing under it is removed, and the run warns once', async () => {
  const root = monorepo({
    'apps/notes/loom.config.json': '{ "paths": { "skillRoot": "../.." } }\n',
  });
  for (const [path, body] of Object.entries(earlierFiles)) {
    put(root, join('shared-agents/skills/loom', path), body);
  }
  symlinkSync('../../shared-agents', join(root, 'apps/notes/.agents'));
  const before = snapshot(join(root, 'shared-agents'));
  const result = await run(root, 'apps/notes', ['init', '--only', 'skill', '--force']);
  expect(result.stderr).toBe(earlierWarning(earlierFolder));
  expect(snapshot(join(root, 'shared-agents'))).toEqual(before);
});

test('19. a drifted file keeps the package’s earlier folder and link with a warning naming the new folder, and --force removes init’s files and the link', async () => {
  const root = earlierMonorepo('../../elsewhere');
  const drifted = `${earlierFiles['references/structure.md']}An edit.\n`;
  put(root, `apps/notes/${earlierFolder}/references/structure.md`, drifted);
  const kept = await run(root, 'apps/notes', ['init', '--only', 'skill']);
  expect(kept.stderr).toBe(earlierWarning(earlierFolder));
  expect(read(root, `apps/notes/${earlierFolder}/references/structure.md`)).toBe(drifted);
  expect(read(root, `apps/notes/${earlierFolder}/SKILL.md`)).toBe(earlierFiles['SKILL.md']);
  expect(linkAt(root, 'apps/notes/.claude/skills/loom')).toBe('../../.agents/skills/loom');
  expectSkillsAt(root, '.');
  const forced = await run(root, 'apps/notes', ['init', '--only', 'skill', '--force']);
  expect(forced).toEqual({
    status: 0,
    stderr: '',
    stdout: [
      `Removed ${earlierFolder}/references/structure.md.`,
      `Removed ${earlierFolder}/SKILL.md.`,
      'Removed .claude/skills/loom.',
      '',
    ].join('\n'),
  });
  expect(existsSync(join(root, 'apps/notes/.agents'))).toBe(false);
  expect(linkAt(root, '.claude/skills/loom')).toBe('../../elsewhere');
});

test('19. under --force, a file without init’s header keeps the earlier folder and its link', async () => {
  const root = earlierMonorepo();
  put(root, `apps/notes/${earlierFolder}/mine.md`, '# Mine\n');
  const result = await run(root, 'apps/notes', ['init', '--only', 'skill', '--force']);
  expect(result.stdout).toContain(`Removed ${earlierFolder}/SKILL.md.`);
  expect(result.stdout).not.toContain('Removed .claude/skills/loom.');
  expect(read(root, `apps/notes/${earlierFolder}/mine.md`)).toBe('# Mine\n');
  expect(linkAt(root, 'apps/notes/.claude/skills/loom')).toBe('../../.agents/skills/loom');
});

test('20. a key that resolves to the home directory fails with exit 1, names paths.skillRoot, and writes and removes nothing', async () => {
  const root = sandbox(
    {
      'home/monorepo/notes/loom.config.json': '{ "paths": { "skillRoot": "../.." } }\n',
      'home/monorepo/notes/package.json': typescriptManifest,
    },
    [],
  );
  const home = join(root, 'home');
  const before = snapshot(root);
  const result = await run(root, 'home/monorepo/notes', ['init', '--only', 'skill'], { home });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(
    'paths.skillRoot in loom.config.json names ../.., which is your home directory or a folder above it',
  );
  expect(snapshot(root)).toEqual(before);
  const changes = await run(root, 'home/monorepo/notes', ['init', '--only', 'changes'], { home });
  expect(changes.status).toBe(0);
});

/** The start of the failure of a run that read no key, before the sentence that says what to do. */
const wouldGoAtHome =
  'The agent skills would go in ., the package directory, which is your home directory or a folder above it, where .agents/skills and .claude/skills are the global skill folders of every agent on this machine.';

test('20. a package in the home directory is told to pass the file, which the lookup never reads there', async () => {
  const root = sandbox(
    {
      'home/loom.config.json': '{ "paths": { "skillRoot": "work" } }\n',
      'home/package.json': typescriptManifest,
    },
    [],
  );
  const home = join(root, 'home');
  const before = snapshot(root);
  const result = await run(root, 'home', ['init', '--only', 'skill'], { home });
  expect(result).toEqual({
    status: 1,
    stderr: `${wouldGoAtHome} Run loom init in a package below your home directory, or set paths.skillRoot to a folder below it in a loom.config.json and pass that file with --config, because loom reads none in the home directory itself.\n`,
    stdout: '',
  });
  expect(snapshot(root)).toEqual(before);
  const passed = ['init', '--only', 'skill', '--config', 'loom.config.json'];
  const followed = await run(root, 'home', passed, { home });
  expect(followed.status).toBe(0);
  expectSkillsAt(root, 'home/work');
  const changes = await run(root, 'home', ['init', '--only', 'changes'], { home });
  expect(changes.status).toBe(0);
});

test.each([
  ['.claude', (root: string) => symlinkSync('other', join(root, '.claude'))],
  [
    '.claude/skills',
    (root: string) => {
      mkdirSync(join(root, '.claude'));
      symlinkSync('../other', join(root, '.claude/skills'));
    },
  ],
])(
  '21. when the root’s %s is a link elsewhere, the skills are written and no link is made, under --force too',
  async (_name, link) => {
    const root = ownRoot({ 'other/keep.md': 'mine\n', 'other/skills/keep.md': 'mine\n' });
    link(root);
    const before = snapshot(join(root, 'other'));
    for (const flags of [[], ['--force']]) {
      const result = await run(root, '.', ['init', '--only', 'skill', ...flags]);
      expect(result.status).toBe(0);
      expect(result.stdout).not.toContain('Linked');
      expect(result.stderr).toBe(
        'warning: .claude/skills is reached through a symbolic link that does not lead to .agents/skills, so the Claude Code links were not made there. Make .claude/skills a real folder, or a link to .agents/skills, then run loom init again.\n',
      );
    }
    expect(read(root, join(changelogFolder, 'SKILL.md'))).toBe(managed(changelogSkill));
    expect(snapshot(join(root, 'other'))).toEqual(before);
    expect(dirname(join(root, 'other'))).toBe(root);
  },
);

/** A configuration file whose skill root is the reserved value. */
const rootKey = '{ "paths": { "skillRoot": "<repository>" } }\n';

test.each([
  ['TypeScript', 'package.json', typescriptManifest],
  ['Rust', 'Cargo.toml', rustManifest],
])(
  '22. the saved answer of a %s package still names the repository root after the package moves to another depth',
  async (_language, manifest, body) => {
    const root = sandbox({ [`apps/notes/${manifest}`]: body });
    const first = await run(root, 'apps/notes', ['init', '--only', 'skill'], { keys: [enter] });
    expect(first.status).toBe(0);
    // The question shows the directory it writes to, and the file holds the reserved value.
    expect(first.stderr).toContain('../..');
    expect(JSON.parse(read(root, 'apps/notes/loom.config.json'))).toEqual({
      paths: { skillRoot: '<repository>' },
    });
    mkdirSync(join(root, 'apps/tools/cli'), { recursive: true });
    renameSync(join(root, 'apps/notes'), join(root, 'apps/tools/cli/notes'));
    const moved = await run(root, 'apps/tools/cli/notes', ['init', '--only', 'skill'], {
      keys: [],
    });
    expect(moved).toEqual({ status: 0, stderr: '', stdout: '' });
    expect(existsSync(join(root, 'apps/tools/.agents'))).toBe(false);
    expect(existsSync(join(root, 'apps/tools/cli/notes/.agents'))).toBe(false);
  },
);

test('22. with no .git, "<repository>" names the workspace root, with no question and no line', async () => {
  const root = sandbox(
    {
      'apps/notes/loom.config.json': rootKey,
      'apps/notes/package.json': typescriptManifest,
      'pnpm-workspace.yaml': 'packages:\n  - apps/*\n',
    },
    [],
  );
  const result = await run(root, 'apps/notes', ['init', '--only', 'skill'], { keys: [] });
  expect(result).toEqual({
    status: 0,
    stderr: '',
    stdout: [...skillLines('../..'), ''].join('\n'),
  });
  expectSkillsAt(root, '.');
});

test('22. with neither marker, "<repository>" names the package directory', async () => {
  const root = sandbox(
    { 'apps/notes/loom.config.json': rootKey, 'apps/notes/package.json': typescriptManifest },
    [],
  );
  const result = await run(root, 'apps/notes', ['init', '--only', 'skill']);
  expect(result).toEqual({ status: 0, stderr: '', stdout: [...skillLines(''), ''].join('\n') });
  expectSkillsAt(root, 'apps/notes');
});

test('22. "<repository>" inside a longer path is a folder name', async () => {
  const root = monorepo({
    'apps/notes/loom.config.json': '{ "paths": { "skillRoot": "<repository>/shared" } }\n',
  });
  const result = await run(root, 'apps/notes', ['init', '--only', 'skill']);
  expect(result.status).toBe(0);
  expectSkillsAt(root, 'apps/notes/<repository>/shared');
});

test('20. a package above the home directory is told to set the key, which the lookup reads there', async () => {
  const root = sandbox({ 'package.json': typescriptManifest }, []);
  const home = join(root, 'home');
  mkdirSync(home);
  const result = await run(root, '.', ['init', '--only', 'skill'], { home });
  expect(result).toEqual({
    status: 1,
    stderr: `${wouldGoAtHome} Run loom init in a package below your home directory, or set paths.skillRoot in loom.config.json to a folder below it.\n`,
    stdout: '',
  });
  put(root, 'loom.config.json', '{ "paths": { "skillRoot": "home/work" } }\n');
  const followed = await run(root, '.', ['init', '--only', 'skill'], { home });
  expect(followed.status).toBe(0);
  expectSkillsAt(root, 'home/work');
});

test.each(['typescript', 'rust'])(
  '20. a new %s application in the home directory, which ignores every configuration file, is told only to move',
  async (language) => {
    const root = sandbox({ 'skills.json': '{ "paths": { "skillRoot": "work" } }\n' }, []);
    const home = join(root, 'home');
    mkdirSync(home);
    const argv = ['init', '--only', 'skill', '--language', language];
    const refused = {
      status: 1,
      stderr: `${wouldGoAtHome} Run loom init in a directory below your home directory.\n`,
      stdout: '',
    };
    const before = snapshot(root);
    await expect(run(root, 'home', argv, { home })).resolves.toEqual(refused);
    const configured = [...argv, '--config', '../skills.json'];
    await expect(run(root, 'home', configured, { home })).resolves.toEqual(refused);
    expect(snapshot(root)).toEqual(before);
  },
);

test('22. "<repository>" that falls back to a package above the home directory fails and names the value', async () => {
  const root = sandbox({ 'loom.config.json': rootKey, 'package.json': typescriptManifest }, []);
  mkdirSync(join(root, 'home'));
  const before = snapshot(root);
  const result = await run(root, '.', ['init', '--only', 'skill'], { home: join(root, 'home') });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(
    'paths.skillRoot in loom.config.json names <repository>, which here is the package directory, your home directory or a folder above it, where .agents/skills and .claude/skills are the global skill folders of every agent on this machine. Run loom init in a package below your home directory, or set paths.skillRoot to a folder below it.',
  );
  expect(snapshot(root)).toEqual(before);
});
