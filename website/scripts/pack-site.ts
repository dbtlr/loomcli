/**
 * Collects the built site and its Cloudflare settings in packed/, so the files CI checked can be
 * published later without another build. SHA256SUMS lists every other file, in shasum's format.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { checksums } from './site-artifact.ts';

const website = fileURLToPath(new URL('..', import.meta.url));
const packed = join(website, 'packed');

rmSync(packed, { force: true, recursive: true });
mkdirSync(packed);
cpSync(join(website, 'dist'), join(packed, 'dist'), { recursive: true });
cpSync(join(website, 'wrangler.json'), join(packed, 'wrangler.json'));

// The commit ends in -dirty when the checkout had uncommitted changes.
const describe = ['describe', '--always', '--dirty', '--abbrev=40', '--exclude=*'];
writeFileSync(join(packed, 'COMMIT'), execFileSync('git', describe, { cwd: website }));

writeFileSync(join(packed, 'SHA256SUMS'), checksums(packed));
