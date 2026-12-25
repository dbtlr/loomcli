/*
 * Build the consumer once. Only a fresh process reveals which chunks and built-ins load at
 * launch. Node reports built-ins loaded through process.getBuiltinModule as well as imports.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { afterAll, beforeAll, expect, test } from 'vite-plus/test';

import { invoke } from '../../../scripts/test-process.js';

const directory = mkdtempSync(join(tmpdir(), 'loom-plugin-launch-'));
const dist = join(directory, 'dist');
const entry = pathToFileURL(join(dist, 'launch.js'));
const recorder = new URL('fixtures/record-launch.mjs', import.meta.url);

beforeAll(() => {
  const loom = new URL('../../loom/dist/main.js', import.meta.url);
  const source = fileURLToPath(new URL('fixtures/launch.ts', import.meta.url));
  const built = invoke(loom, ['build', '--target', 'node', '--entry', source, '--out', dist]);
  if (built.status !== 0) {
    throw new Error(built.stderr);
  }
});

afterAll(() => {
  rmSync(directory, { force: true, recursive: true });
});

/** Bun names plugin artifacts relative to the temporary build directory above their code. */
const pluginArtifact = /^\/\/ (?:.*\/)?packages\/plugins\/(?<path>dist\/\S+\.js)$/gmu;
const { outputs }: { outputs: Record<string, string[]> } = JSON.parse(
  readFileSync(new URL('../dist/provenance.json', import.meta.url), 'utf8'),
);

/** The folders whose modules hold the agent hooks, completion, manpage, and MCP plugins and the files they install. */
const watched = ['agent-hooks/', 'completion/', 'manpage/', 'mcp/', 'installation/'];

/**
 * One run of the bundle returns its output, the set of watched plugin modules it loaded,
 * and whether it loaded `node:crypto`. Provenance lists each library artifact's inputs, including
 * a re-export the application bundle can tree shake.
 */
function launched(args: string[]) {
  const marks = join(directory, `${args.join('-')}.txt`);
  const result = invoke(entry, args, {
    env: { HOME: directory, LOOM_FIXTURE_MARKS: marks, NODE_OPTIONS: `--import=${recorder.href}` },
    runtime: 'node',
  });
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);
  const lines = readFileSync(marks, 'utf8').split('\n').filter(Boolean);
  const modules = lines
    .filter((line) => line !== 'node:crypto')
    .flatMap((file) =>
      [...readFileSync(file, 'utf8').matchAll(pluginArtifact)].flatMap(
        (found) => outputs[found.groups?.path ?? ''] ?? [],
      ),
    )
    .filter((path) => path.startsWith('dist/src/'))
    .map((path) => path.slice('dist/src/'.length))
    .filter((path) => watched.some((folder) => path.startsWith(folder)));
  return {
    crypto: lines.includes('node:crypto'),
    modules: new Set(modules),
    stdout: result.stdout,
  };
}

test('--version loads each plugin Command declaration, no Command implementation, and no node:crypto', () => {
  const result = launched(['--version']);
  expect(result.stdout).toBe('notes v1.0.0\n');
  expect(result.modules).toEqual(
    new Set([
      'agent-hooks/agents.js',
      // The rows' text views load with the declaration, and say their lines through phrases.
      'agent-hooks/change.js',
      'agent-hooks/messages.js',
      'agent-hooks/phrases.js',
      'agent-hooks/plugin.js',
      'agent-hooks/status-text.js',
      'agent-hooks/views.js',
      'agent-hooks/wording.js',
      'completion/extension.js',
      // Every launch's synchronous graph build runs the judge of completer names, so it loads.
      // The judge holds its fault's sentence, so the plugin's message module stays unloaded.
      'completion/judge.js',
      'completion/plugin.js',
      // Provenance lists the completion and manpage refresh re-exports that tree shaking drops.
      'completion/refresh.js',
      'completion/shell-names.js',
      // Bun shares these helpers with the change-event templates in the common message module.
      'installation/disk.js',
      // The disk helpers and the record name a path they cannot reach in the module's own words.
      // Its sentences and phrase maker load with them for that reason.
      'installation/messages.js',
      'installation/phrases.js',
      'installation/reach.js',
      'installation/record.js',
      'manpage/pages.js',
      'manpage/plugin.js',
      'manpage/refresh.js',
      // The mcp Command's --http option validates its value at declaration, with its issue sentence.
      'mcp/address.js',
      'mcp/agents.js',
      'mcp/exposure.js',
      'mcp/extension.js',
      'mcp/faults.js',
      'mcp/groups.js',
      'mcp/messages.js',
      'mcp/phrases.js',
      'mcp/plugin.js',
      'mcp/tools.js',
    ]),
  );
  expect(result.crypto).toBe(false);
});

test('completion bash loads the Bash script when it runs and prints it', () => {
  const result = launched(['completion', 'bash']);
  expect(result.stdout).toContain('complete -o default -F');
  expect(result.modules.has('completion/bash.js')).toBe(true);
});

test('mcp config loads its implementation when it runs and prints a client configuration', () => {
  const result = launched(['mcp', 'config']);
  expect(result.stdout).toContain('"notes"');
  expect(result.modules.has('mcp/config.js')).toBe(true);
});
