import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { repository as fixtureRepository, temporaryRoot } from './fixture.js';
import { run } from './run.js';

export const skillPath = 'packages/loom/skills/loom-typescript/SKILL.md';

/** The version one patch above a stable version, the target most release tests cut. */
export function nextPatch(version: string) {
  const [major = '0', minor = '0', patch = '0'] = version.split('.');
  return `${major}.${minor}.${Number(patch) + 1}`;
}

/** An authoring skill whose `metadata.version` is the given YAML scalar. */
export function skillFile(version: string) {
  return `---\nname: loom\ndescription: The authoring skill.\nmetadata:\n  version: ${version}\n---\n\n# Author\n`;
}

/**
 * A repository whose libraries are at a version, beside the loom tool at one of its own. The
 * authoring skill carries `skill` as `metadata.version`, by default
 * the next patch, which most tests cut.
 */
export function repository(version = '0.4.7', { skill = nextPatch(version), tag = true } = {}) {
  return fixtureRepository({
    files: {
      '.changes/README.md': '# Guide\n',
      'CHANGELOG.md': '# Changelog\n\n',
      'package.json': '{"name":"fixture","private":true}',
      'packages/core/index.js': 'export const value = 1;\n',
      'packages/core/package.json': JSON.stringify({ name: '@sample/core', version }),
      'packages/loom/.changes/README.md': '# Guide\n',
      'packages/loom/package.json': JSON.stringify({ name: '@sample/loom', version: '0.23.0' }),
      'packages/loom/skills/loom-typescript/SKILL.md': skillFile(`'${skill}'`),
      'pnpm-workspace.yaml': 'packages:\n  - packages/*\n',
    },
    prefix: 'loom-pr-',
    tag: tag && version !== '0.0.0' ? `typescript/v${version}` : undefined,
  });
}

export async function check(root: string, base: string, ...args: string[]) {
  return await run(['pr', 'check', '--base', base, '--title', 'Fix output', ...args], {
    cwd: root,
  });
}

export const narrativeProse = 'Start using the typed command API.';

// An initial cut consumes no fragments, so its notes come from a narrative kept outside the checkout.
export async function writeInitialRelease(root: string) {
  const narrative = join(temporaryRoot('loom-narrative-'), 'narrative.md');
  writeFileSync(narrative, `${narrativeProse}\n`);
  return await run(
    ['release', 'cut', '--initial', '--date', '2026-09-07', '--narrative', narrative],
    { cwd: root },
  );
}

export async function releaseCheck(root: string, base: string, version: string) {
  return await run(
    [
      'pr',
      'check',
      '--base',
      base,
      '--title',
      `chore(release): Release typescript/v${version} - Improve output`,
    ],
    { cwd: root },
  );
}
