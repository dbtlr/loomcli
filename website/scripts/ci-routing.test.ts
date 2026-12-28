/**
 * Runs the shell that .github/workflows/ci.yml uses to sort changed paths and to gate a merge. A
 * stand-in for `gh` lists the paths, so nothing here reaches GitHub.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { after, test } from 'node:test';

import { parse } from 'yaml';

type Step = { name?: string; run?: string };
type Workflow = { jobs: Record<string, { needs?: string[]; steps: Step[] }> };

const { jobs }: Workflow = parse(
  readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8'),
);
const folder = mkdtempSync(join(tmpdir(), 'loom-website-ci-'));
after(() => rmSync(folder, { recursive: true }));

const gh = join(folder, 'gh');
writeFileSync(gh, '#!/bin/sh\nprintf "%s\\n" "$STAND_IN_PATHS"\n');
chmodSync(gh, 0o755);

function runStep(job: string, step: string, env: Record<string, string>) {
  const script = jobs[job]?.steps.find(({ name }) => name === step)?.run;
  assert.ok(script, `${job} has the step "${step}"`);
  const PATH = [folder, process.env['PATH']].join(delimiter);
  return spawnSync('bash', ['-c', script], { encoding: 'utf8', env: { PATH, ...env } });
}

/** The implementations CI checks for a pull request that changes these paths, or for a push. */
function sort(event: 'pull_request' | 'push', paths: string[] = []) {
  const output = join(folder, 'output');
  writeFileSync(output, '');
  const { status, stderr } = runStep('changes', 'Sort the changed paths by implementation', {
    CHANGED_FILES: String(paths.length),
    EVENT: event,
    GITHUB_OUTPUT: output,
    PULL_REQUEST: '1',
    REPOSITORY: 'example/example',
    STAND_IN_PATHS: paths.join('\n'),
  });
  assert.equal(status, 0, stderr);
  return Object.fromEntries(
    readFileSync(output, 'utf8')
      .trim()
      .split('\n')
      .map((line) => line.split('=')),
  );
}

/** The exit status of the required check's step that reads the website job's result. */
function gate(REQUIRED: string, RESULT: string) {
  const step = 'Require the website job when the change touches the site';
  return runStep('node', step, { REQUIRED, RESULT }).status;
}

const siteOnly = { conformance: 'false', rust: 'false', typescript: 'none', website: 'true' };
const everything = { conformance: 'true', rust: 'true', typescript: 'code', website: 'true' };

test('a change to the site alone runs only the website job', () => {
  assert.deepEqual(sort('pull_request', ['website/src/pages/index.astro']), siteOnly);
  assert.deepEqual(sort('pull_request', ['website/README.md', 'website/pnpm-lock.yaml']), siteOnly);
});

test('a change to the workflows or the artwork, and a push to main, run everything', () => {
  assert.deepEqual(sort('pull_request', ['brand/app.svg']), everything);
  assert.deepEqual(sort('pull_request', ['.github/workflows/ci.yml']), everything);
  assert.deepEqual(sort('push'), everything);
});

test('a change outside the site keeps the checks it had', () => {
  assert.deepEqual(sort('pull_request', ['website/package.json', 'rust/Cargo.toml']), {
    ...siteOnly,
    rust: 'true',
  });
  assert.deepEqual(sort('pull_request', ['website/package.json', 'docs/README.md']), {
    ...siteOnly,
    typescript: 'docs',
  });
  assert.deepEqual(sort('pull_request', ['typescript/package.json']), {
    ...everything,
    rust: 'false',
    website: 'false',
  });
});

test('a required check fails unless the website job ran as the change asks', () => {
  assert.ok(jobs['node']?.needs?.includes('website'));
  assert.equal(gate('true', 'success'), 0);
  assert.equal(gate('false', 'skipped'), 0);
  assert.equal(gate('true', 'failure'), 1);
  assert.equal(gate('true', 'skipped'), 1);
  assert.equal(gate('', 'skipped'), 1);
});
