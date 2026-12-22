// The conformance applications are the folders under conformance/apps/ that hold a package.json.
// Every script that builds, cleans or runs them reads this list, so a new application registers nowhere else.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const appsDir = fileURLToPath(new URL('../conformance/apps/', import.meta.url));

/**
 * The names of the conformance applications, sorted. A folder without a `package.json` is not one:
 * a checkout that moves off a branch with another application keeps that folder's ignored `dist`.
 */
export function conformanceApps() {
  return readdirSync(appsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(appsDir, entry.name, 'package.json')))
    .map((entry) => entry.name)
    .toSorted();
}
