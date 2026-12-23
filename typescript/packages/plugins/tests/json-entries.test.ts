/*
 * Acceptance plan for JSON entries in the installed-files module
 * (docs/core/installation-record.md#installed-files), for what a run of the agent hooks plugin
 * cannot show: a process killed around a write, a file another program saves during one, and the
 * record a stopped run leaves. `agent-hooks.test.ts` proves the rest through the plugin.
 *
 * - Recovery. A process killed before the rename leaves a `pending` file whose next run records the
 *   prior value or none, and one killed after it the intended value. An entry whose prior and
 *   intended values are equal stays recorded without its file being read. A leftover staging file
 *   beside the JSON file's real path is removed.
 * - A new file. One the run is killed or fails while creating is never left partial, and the next
 *   run creates it.
 * - A file that changed. A file saved while the run writes fails the run with the saved bytes kept,
 *   no staging file left, and the plugin's file pending.
 * - The record. A malformed entry makes the plugin's file damaged.
 */
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import type { Log } from '@loomcli/core';
import { afterAll, afterEach, beforeAll, expect, test } from 'vite-plus/test';

import { invoke } from '../../../scripts/test-process.js';
import { install, readRecorded, uninstall } from '../src/installation/files.js';
import type { InstallRequest } from '../src/installation/files.js';

const log: Log = { debug() {}, error() {}, info() {}, trace() {}, warn() {}, with: () => log };
const signal = new AbortController().signal;
const plugin = 'agent-hooks.claude';
const pointer = ['hooks', 'Stop'];

const fixtureDirectory = mkdtempSync(join(tmpdir(), 'loom-json-entries-fixture-'));
const fixture = pathToFileURL(join(fixtureDirectory, 'installation-run.mjs'));

beforeAll(() => {
  const source = fileURLToPath(new URL('fixtures/installation-run.mjs', import.meta.url));
  const built = spawnSync(
    'bun',
    ['build', source, '--target', 'node', '--outfile', fileURLToPath(fixture)],
    { encoding: 'utf8', timeout: 10_000 },
  );
  if (built.status !== 0) {
    throw built.error ?? new Error(built.stderr);
  }
});

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { force: true, recursive: true });
  }
});

afterAll(() => {
  rmSync(fixtureDirectory, { force: true, recursive: true });
});

/** A temporary root with a JSON file that holds one item of the operator's, and a record directory. */
function sandbox(text = '{"hooks":{"Stop":[1]}}') {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'loom-json-entries-')));
  roots.push(root);
  const path = join(root, 'settings.json');
  writeFileSync(path, text);
  const record = join(root, 'record');
  return { owner: join(record, `${plugin}.json`), path, record, root };
}

type Box = ReturnType<typeof sandbox>;

const entry = (box: Box, value: unknown) => ({ path: box.path, pointer, value });
const values = (box: Box): unknown =>
  JSON.parse(readFileSync(box.path, 'utf8').replace(/^\uFEFF/u, '')).hooks.Stop;
/** What the sandbox holds, in no order, because the runtimes list a folder differently. */
const names = (box: Box) => new Set(readdirSync(box.root));
const owner = (box: Box): unknown => JSON.parse(readFileSync(box.owner, 'utf8'));
const recorded = (box: Box) => readRecorded({ plugin, record: box.record });

const installing = (box: Box, request: Partial<InstallRequest>) =>
  install({ files: [], log, plugin, record: box.record, signal, ...request });

const inProcess = (box: Box, request: Record<string, unknown>) =>
  invoke(fixture, [JSON.stringify({ files: [], plugin, record: box.record, ...request })], {
    runtime: 'node',
  });

function writeOwner(box: Box, members: Record<string, unknown>): void {
  mkdirSync(box.record);
  writeFileSync(
    box.owner,
    `${JSON.stringify({ directories: [], files: [], format: 1, ...members })}\n`,
  );
}

test.each([
  ['before', 'killBeforeRename', [1], undefined],
  ['after', 'killAfterRename', [1, 2], 2],
])(
  'a process killed %s the rename that adds an entry leaves a pending file read by what the file holds',
  (_when, trap, held, value) => {
    const box = sandbox();
    const killed = inProcess(box, { entries: [entry(box, 2)], [trap]: box.path });
    expect(killed).toMatchObject({ status: null, stdout: '' });
    expect(owner(box)).toMatchObject({
      entries: [{ intended: 2, path: box.path, pointer, prior: null }],
      state: 'pending',
    });
    expect(values(box)).toEqual(held);
    expect(recorded(box)).toEqual({
      files: [],
      status: 'read',
      ...(value === undefined ? {} : { entries: [entry(box, value)] }),
    });
    expect(owner(box)).toMatchObject({ state: 'pending' });
    uninstall({ log, plugin, record: box.record, signal });
    expect(values(box)).toEqual([1]);
    expect(names(box)).toEqual(new Set(['record', 'settings.json']));
    expect(existsSync(box.owner)).toBe(false);
  },
);

test.each([
  ['before', 'killBeforeRename', 2],
  ['after', 'killAfterRename', 3],
])(
  'a process killed %s the rename that replaces an entry records the value the file holds',
  (_when, trap, held) => {
    const box = sandbox();
    installing(box, { entries: [entry(box, 2)] });
    const listed = { ...entry(box, 3), recorded: entry(box, 2) };
    expect(inProcess(box, { entries: [listed], [trap]: box.path })).toMatchObject({ status: null });
    expect(recorded(box)).toMatchObject({ entries: [entry(box, held)] });
    expect(
      installing(box, { entries: [{ ...entry(box, 3), recorded: entry(box, held) }] }),
    ).toMatchObject({
      entries: [{ change: held === 3 ? 'unchanged' : 'replaced', entry: entry(box, 3) }],
    });
    expect(values(box)).toEqual([1, 3]);
    expect(owner(box)).toMatchObject({ entries: [entry(box, 3)], state: 'committed' });
  },
);

test('a pending entry with equal values stays recorded without its file being read', () => {
  const box = sandbox('not JSON');
  writeOwner(box, {
    entries: [{ intended: 2, path: box.path, pointer, prior: 2 }],
    state: 'pending',
  });
  expect(recorded(box)).toEqual({ entries: [entry(box, 2)], files: [], status: 'read' });
  expect(
    installing(box, { entries: [{ ...entry(box, 3), hold: true, recorded: entry(box, 2) }] }),
  ).toMatchObject({
    entries: [{ change: 'held', entry: entry(box, 2) }],
  });
  expect(owner(box)).toMatchObject({ entries: [entry(box, 2)], state: 'committed' });
  expect(readFileSync(box.path, 'utf8')).toBe('not JSON');
});

test('a pending entry whose file holds neither value is no longer recorded', () => {
  const box = sandbox();
  writeOwner(box, {
    entries: [{ intended: 3, path: box.path, pointer, prior: 2 }],
    state: 'pending',
  });
  expect(recorded(box)).toEqual({ files: [], status: 'read' });
});

test.each([
  ['text', '{"hooks":{"Stop":[1]},"model":"new"}'],
  ['a byte order mark', '\uFEFF{"hooks":{"Stop":[1]}}'],
])(
  'a file saved with new %s during the write fails the run and keeps the saved bytes',
  (_case, saved) => {
    const box = sandbox();
    const outcome = inProcess(box, {
      entries: [entry(box, 2)],
      writeBeforeRename: { content: saved, path: box.path },
    });
    expect(JSON.parse(outcome.stdout).failed).toContain(
      'because it changed while it was being read. Run the command again.',
    );
    expect(readFileSync(box.path, 'utf8')).toBe(saved);
    expect(names(box)).toEqual(new Set(['record', 'settings.json']));
    expect(owner(box)).toMatchObject({ state: 'pending' });
    expect(installing(box, { entries: [entry(box, 2)] })).toMatchObject({
      entries: [{ change: 'added' }],
    });
    expect(values(box)).toEqual([1, 2]);
  },
);

test('a new file another program saves first keeps its bytes, and the run fails', () => {
  const box = sandbox();
  rmSync(box.path);
  const outcome = inProcess(box, {
    entries: [entry(box, 2)],
    writeBeforeRename: { content: '{"model":"opus"}\n', path: box.path },
  });
  expect(JSON.parse(outcome.stdout).failed).toContain(
    'because it changed while it was being read.',
  );
  expect(readFileSync(box.path, 'utf8')).toBe('{"model":"opus"}\n');
  expect(names(box)).toEqual(new Set(['record', 'settings.json']));
});

test('a process killed while it creates the file leaves none, and the next run creates it', () => {
  const box = sandbox();
  rmSync(box.path);
  const killed = inProcess(box, { entries: [entry(box, 2)], killBeforeRename: box.path });
  expect(killed).toMatchObject({ status: null, stdout: '' });
  expect(existsSync(box.path)).toBe(false);
  expect(installing(box, { entries: [entry(box, 2)] })).toMatchObject({
    entries: [{ change: 'added' }],
  });
  expect(values(box)).toEqual([2]);
  expect(names(box)).toEqual(new Set(['record', 'settings.json']));
});

test('a new file the disk has no room for is not left empty, and the next run creates it', () => {
  const box = sandbox();
  rmSync(box.path);
  const outcome = inProcess(box, { entries: [entry(box, 2)], failWritesTo: box.path });
  expect(JSON.parse(outcome.stdout)).toEqual({ failed: 'ENOSPC' });
  expect(names(box)).toEqual(new Set(['record']));
  installing(box, { entries: [entry(box, 2)] });
  expect(values(box)).toEqual([2]);
});

test('a replacement stopped before its rename keeps the recorded value where the operator added the new one', () => {
  const box = sandbox('{"hooks":{"Stop":[3]}}');
  installing(box, { entries: [entry(box, 2)] });
  const listed = { ...entry(box, 3), recorded: entry(box, 2) };
  expect(inProcess(box, { entries: [listed], killBeforeRename: box.path })).toMatchObject({
    status: null,
  });
  expect(recorded(box)).toMatchObject({ entries: [entry(box, 2)] });
  uninstall({ log, plugin, record: box.record, signal });
  expect(values(box)).toEqual([3]);
});

test.each([
  ['a relative path', { path: 'settings.json', pointer, value: 1 }],
  ['no pointer', { path: '/settings.json', value: 1 }],
  ['an empty pointer', { path: '/settings.json', pointer: [], value: 1 }],
  ['a pointer that is not names', { path: '/settings.json', pointer: [1], value: 1 }],
  ['no value', { path: '/settings.json', pointer }],
])('a plugin file whose entry has %s is damaged', (_case, malformed) => {
  const box = sandbox();
  writeOwner(box, { entries: [malformed], state: 'committed' });
  expect(recorded(box)).toEqual({
    refused: { path: box.owner, reason: 'damaged' },
    status: 'refused',
  });
});
