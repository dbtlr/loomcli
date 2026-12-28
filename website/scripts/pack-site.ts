/**
 * Collects the built site and its Cloudflare settings in packed/, so the files CI checked can be
 * published later without another build. SHA256SUMS lists every other file, in shasum's format.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  globSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const website = fileURLToPath(new URL('..', import.meta.url));
const packed = join(website, 'packed');

rmSync(packed, { force: true, recursive: true });
mkdirSync(packed);
cpSync(join(website, 'dist'), join(packed, 'dist'), { recursive: true });
cpSync(join(website, 'wrangler.json'), join(packed, 'wrangler.json'));

// The commit ends in -dirty when the checkout had uncommitted changes.
const describe = ['describe', '--always', '--dirty', '--abbrev=40', '--exclude=*'];
writeFileSync(join(packed, 'COMMIT'), execFileSync('git', describe, { cwd: website }));

const sums = globSync('**', { cwd: packed })
  .filter((path) => statSync(join(packed, path)).isFile())
  .toSorted()
  .map((path) => {
    const hash = createHash('sha256').update(readFileSync(join(packed, path)));
    return `${hash.digest('hex')}  ${path}\n`;
  });
writeFileSync(join(packed, 'SHA256SUMS'), sums.join(''));
