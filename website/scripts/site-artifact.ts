import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

// Reconstruct the manifest from files on disk. A downloaded checksum list must never
// tell the runner which paths to open.
export function checksums(folder: string) {
  const files = [];
  for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue;
    assert(entry.isFile(), 'Expected a regular file in the site artifact');
    const path = relative(folder, join(entry.parentPath, entry.name)).split(sep).join('/');
    if (path === 'SHA256SUMS') continue;
    assert(
      path === 'COMMIT' || path === 'wrangler.json' || path.startsWith('dist/'),
      'Unexpected artifact file',
    );
    assert(!/[\r\n]/u.test(path), 'Invalid asset name');
    // These files change how Wrangler uploads or serves the site.
    assert(
      !['dist/_headers', 'dist/_redirects', 'dist/.assetsignore'].includes(path),
      'Unexpected Cloudflare control file',
    );
    files.push(path);
  }
  return files
    .toSorted()
    .map((path) => {
      const hash = createHash('sha256')
        .update(readFileSync(join(folder, path)))
        .digest('hex');
      return hash + '  ' + path + '\n';
    })
    .join('');
}

/** Stage only data beside the trusted configuration from main. */
export function stageSite(source: string, target: string) {
  const sums = checksums(source);
  assert(
    sums === readFileSync(join(source, 'SHA256SUMS'), 'utf8'),
    'Site artifact checksum mismatch',
  );
  const commit = readFileSync(join(source, 'COMMIT'), 'utf8').trim();
  assert(/^[a-f0-9]{40}$/u.test(commit), 'Invalid build commit');
  assert(sums.includes('  dist/index.html\n'), 'Missing homepage');
  cpSync(join(source, 'dist'), target, { recursive: true, errorOnExist: true, force: false });
  return commit;
}
