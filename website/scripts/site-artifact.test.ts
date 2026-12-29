import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';

import { stageSite } from './site-artifact.ts';

const sha = 'a'.repeat(40);

function fixture(t: TestContext, extra: Record<string, string> = {}) {
  const base = mkdtempSync(join(tmpdir(), 'loom-artifact-'));
  t.after(() => rmSync(base, { recursive: true }));
  const source = join(base, 'artifact');
  const target = join(base, 'dist');
  mkdirSync(join(source, 'dist'), { recursive: true });
  const files: Record<string, string> = {
    COMMIT: sha + '\n',
    'wrangler.json': 'unused PR configuration',
    'dist/index.html': 'checked site',
    ...extra,
  };
  const lines = Object.keys(files)
    .toSorted()
    .map((name) => {
      const contents = files[name]!;
      writeFileSync(join(source, name), contents);
      return createHash('sha256').update(contents).digest('hex') + '  ' + name + '\n';
    });
  writeFileSync(join(source, 'SHA256SUMS'), lines.join(''));
  return { source, target };
}

test('only the checked static tree is staged, never the supplied Wrangler config', (t) => {
  const { source, target } = fixture(t);
  assert.equal(stageSite(source, target), sha);
  assert.equal(readFileSync(join(target, 'index.html'), 'utf8'), 'checked site');
  assert.throws(() => readFileSync(join(target, 'wrangler.json')));
});

test('a change after packing fails the checksum check', (t) => {
  const { source, target } = fixture(t);
  writeFileSync(join(source, 'dist/index.html'), 'changed');
  assert.throws(() => stageSite(source, target), /checksum/i);
});

test('unlisted assets, links and Cloudflare control files do not reach the publisher', (t) => {
  const { source, target } = fixture(t);
  writeFileSync(join(source, 'dist/extra.html'), 'extra');
  assert.throws(() => stageSite(source, target));
  const b = fixture(t);
  symlinkSync('../COMMIT', join(b.source, 'dist/linked'));
  assert.throws(() => stageSite(b.source, b.target), /regular file/i);
  for (const name of ['_redirects', '_headers', '.assetsignore']) {
    const c = fixture(t, { ['dist/' + name]: 'content' });
    assert.throws(() => stageSite(c.source, c.target), /control file/i);
  }
});
