import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';

import { parse } from 'yaml';

const workflow = parse(
  readFileSync(new URL('../../.github/workflows/website.yml', import.meta.url), 'utf8'),
);
const steps: { id: string; run: string }[] = workflow.jobs.publish.steps;
const head = 'a'.repeat(40),
  merge = 'b'.repeat(40);
const repo = 'dbtlr/loomcli';

function run(t: TestContext, id: string, env: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'loom-publish-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const out = join(dir, 'output'),
    calls = join(dir, 'calls');
  writeFileSync(out, '');
  writeFileSync(calls, '');
  const script = steps.find((step) => step.id === id)?.run;
  assert.ok(script);
  const stub = (name: string, body: string) =>
    writeFileSync(join(dir, name), '#!/bin/bash\nset -eu\n' + body, { mode: 0o755 });
  stub(
    'gh',
    `echo "$@" >> "$CALLS"
 case "$*" in
   *actions/runs/412/jobs*) echo "$JOBS" ;;
   *git/commits/*) echo "$PARENT" ;;
   *git/ref/heads/main*) echo "$CURRENT" ;;
   *pulls/37) echo "$PULL" ;;
   *--paginate*) echo "$COMMENTS" ;;
   *-X*) exit 0 ;;
   *) exit 2 ;;
 esac`,
  );
  stub(
    'node',
    `echo "$GITHUB_SHA $@" >> "$CALLS"
 if [[ "$2" == preview ]]; then echo "$RESULT"; fi`,
  );
  const result = spawnSync('bash', ['-eo', 'pipefail', '-c', script], {
    cwd: dir,
    env: {
      PATH: dir + ':' + process.env.PATH,
      GITHUB_OUTPUT: out,
      GITHUB_REPOSITORY: repo,
      GITHUB_SHA: 'c'.repeat(40),
      CALLS: calls,
      RUN_ID: '412',
      PR: '37',
      HEAD_SHA: head,
      BUILT_SHA: merge,
      PARENT: head,
      CURRENT: head,
      PULL: JSON.stringify(pull),
      CLOUDFLARE_API_TOKEN: 'stand-in',
      CLOUDFLARE_ACCOUNT_ID: 'example',
      ...env,
    },
    encoding: 'utf8',
    input: '',
  });
  return {
    status: result.status,
    stderr: result.stderr,
    out: readFileSync(out, 'utf8'),
    calls: readFileSync(calls, 'utf8'),
  };
}

const pull = {
  state: 'open',
  base: { ref: 'main' },
  head: { sha: head, repo: { full_name: repo } },
};
test('the website check alone decides whether there is a checked site to download', (t) => {
  for (const conclusion of ['success', 'skipped', 'failure', 'cancelled']) {
    const result = run(t, 'gate', {
      JOBS: JSON.stringify({
        jobs: [
          { name: 'website / ubuntu-latest', conclusion },
          { name: 'bun 1.5 / ubuntu-latest', conclusion: 'failure' },
        ],
      }),
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.out, conclusion === 'success' ? 'publish=true\n' : '');
  }
  assert.notEqual(run(t, 'gate', { JOBS: '{"jobs":[]}' }).status, 0);
});

test('main requires the current pushed revision and the matching build', (t) => {
  const main = { PR: '', BUILT_SHA: head };
  assert.equal(run(t, 'current', main).out, 'publish=true\n');
  assert.equal(run(t, 'current', { ...main, CURRENT: merge }).out, '');
  assert.notEqual(run(t, 'current', { PR: '' }).status, 0);
  assert.match(
    run(t, 'upload', main).calls,
    /wrangler.js deploy --config wrangler.json --message a{40}/,
  );
});

test('an open same-repository PR must still have the head CI merged', (t) => {
  assert.equal(run(t, 'current').out, 'publish=true\n');
  assert.notEqual(run(t, 'current', { PARENT: merge }).status, 0);
  for (const change of [
    { state: 'closed' },
    { base: { ref: 'other' } },
    { head: { ...pull.head, sha: merge } },
    { head: { ...pull.head, repo: { full_name: 'fork/loomcli' } } },
  ]) {
    const result = run(t, 'current', { PULL: JSON.stringify({ ...pull, ...change }) });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.out, '');
  }
});

const url = 'https://pr-37-loom-website.example.workers.dev';
test('publish a named isolated preview and return the reusable URL', (t) => {
  const result = run(t, 'upload', {
    RESULT: JSON.stringify({
      preview: { urls: [url] },
      deployment: { urls: ['https://immutable.example.workers.dev'] },
    }),
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.out, 'url=' + url + '\n');
  assert.equal(result.calls.split(' ')[0], head);
  assert.ok(result.calls.includes('--message ' + head));
  assert.ok(result.calls.includes('--tag pr-37'));
  assert.match(result.calls, /wrangler.js preview --name pr-37 --config wrangler.json/);
  assert.notEqual(run(t, 'upload', { RESULT: '{"preview":{"urls":[]}}' }).status, 0);
  assert.notEqual(run(t, 'upload', { CLOUDFLARE_API_TOKEN: '' }).status, 0);
});

test('the first deploy posts the two revisions and the next updates the bot comment', (t) => {
  const comment = { id: 16, user: { login: 'author' }, body: '<!-- loom-website-preview -->' };
  const first = run(t, 'comment', { COMMENTS: JSON.stringify([comment]), PREVIEW_URL: url });
  assert.match(first.calls, /-X POST repos\/dbtlr\/loomcli\/issues\/37\/comments/);
  for (const value of [head, merge, url]) assert(first.calls.includes(value));
  const bot = { ...comment, id: 19, user: { login: 'github-actions[bot]' } };
  const second = run(t, 'comment', {
    COMMENTS: JSON.stringify([comment]) + '\n' + JSON.stringify([bot]),
    PREVIEW_URL: url,
  });
  assert.match(second.calls, /-X PATCH repos\/dbtlr\/loomcli\/issues\/comments\/19/);
});
