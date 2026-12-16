import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect } from 'vite-plus/test';

import { commit, put, repository as fixtureRepository, temporaryRoot } from './fixture.js';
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
 * A repository at a version. Its authoring skill carries `skill` as `metadata.version`, by default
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
      // The skill sits in a package of its own, as in the repository, and every packages/ entry needs a manifest.
      'packages/loom/package.json': JSON.stringify({ name: '@sample/loom', private: true }),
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

export function proposedRecord(number: string) {
  return [
    '---',
    'type: adr',
    `title: ADR-${number} - Decision ${number}`,
    `description: Decision ${number} binds the work.`,
    'status: proposed',
    'created: 2026-09-01',
    'modified: 2026-09-02',
    '---',
    '',
    `# ADR-${number} - Decision ${number}`,
    '',
    '## Context',
    '',
    'The context.',
    '',
    '## Status',
    '',
    'Proposed with the contract. It moves to accepted in the release PR that ships it.',
    '',
    '## Changelog',
    '',
    '- 2026-09-01: Proposed.',
    '',
  ].join('\n');
}

export const decisionIndex = [
  '# Decision records',
  '',
  '| Record                       | Decision       | Status   |',
  '| ---------------------------- | -------------- | -------- |',
  '| [ADR-0001](0001-first.md)    | The first one. | proposed |',
  '| [ADR-0002](0002-second.md)   | The second.    | proposed |',
  '| [ADR-0003](0003-third.md)    | The third.     | proposed |',
  '',
  'ADR-0002 narrows ADR-0001.',
  '',
].join('\n');

// Decision 0003 ends with its Status section, as a record with no Changelog entries does.
export const proposedThird = proposedRecord('0003').split('\n## Changelog')[0] ?? '';

// A cut at 0.4.8, dated 2026-09-07, over a base that holds three proposed decisions.
export async function decisionCut(first = proposedRecord('0001'), index = decisionIndex) {
  const { root } = repository();
  put(root, 'docs/decisions/0001-first.md', first);
  put(root, 'docs/decisions/0002-second.md', proposedRecord('0002'));
  put(root, 'docs/decisions/0003-third.md', proposedThird);
  put(root, 'docs/decisions/README.md', index);
  put(root, '.changes/fix.md', '- Fix output.\n');
  const base = commit(root);
  const runResult = await run(['release', 'cut', '--date', '2026-09-07'], { cwd: root });
  expect(runResult.status).toBe(0);
  return { base, root };
}

// The record a release cut writes when it marks decision 0001 accepted.
export const acceptedFirst = proposedRecord('0001')
  .replace('status: proposed', 'status: accepted')
  .replace('modified: 2026-09-02', 'modified: 2026-09-07')
  .replace(
    'Proposed with the contract. It moves to accepted in the release PR that ships it.',
    'Accepted in 0.4.8.',
  );

export const acceptedFirstIndex = decisionIndex.replace(
  '| The first one. | proposed |',
  '| The first one. | accepted |',
);
