// Acceptance plan: see packages/loom/tests/pr.test.ts.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, expect, test } from 'vite-plus/test';
import { parse } from 'yaml';
import { z } from 'zod';

import { childEnvironment } from '../../../scripts/test-process.js';
import { commit, git, put, removeRoots, temporaryRoot } from './fixture.js';
import { cli } from './package.js';
import {
  check,
  narrativeProse,
  releaseCheck,
  repository,
  skillFile,
  skillPath,
  writeInitialRelease,
} from './pr-helpers.js';
import { run } from './run.js';

afterEach(() => {
  removeRoots();
});

async function editedNarrativeRelease(narrative: Buffer, earlier = '# Changelog\n\n') {
  const { root } = repository();
  put(root, 'CHANGELOG.md', earlier);
  put(root, '.changes/fix.md', '- Fix output.\n');
  const base = commit(root);
  const file = join(temporaryRoot('loom-narrative-'), 'narrative.md');
  writeFileSync(file, `${narrativeProse}\n`);
  await expect(
    run(['release', 'cut', '--date', '2026-09-07', '--narrative', file], { cwd: root }),
  ).resolves.toMatchObject({ status: 0 });
  const changelog = readFileSync(join(root, 'CHANGELOG.md'));
  const written = Buffer.from(`${narrativeProse}\n`);
  const at = changelog.indexOf(written);
  writeFileSync(
    join(root, 'CHANGELOG.md'),
    Buffer.concat([changelog.subarray(0, at), narrative, changelog.subarray(at + written.length)]),
  );
  commit(root);
  return { base, root };
}

/** Checks a release PR whose narrative the author replaced by hand with the given bytes. */
async function editedNarrativeCheck(narrative: Buffer, earlier?: string) {
  const { base, root } = await editedNarrativeRelease(narrative, earlier);
  return await releaseCheck(root, base, '0.4.8');
}

/** The 1-based number of the first line of the bytes that holds the needle, counted by line feeds. */
function lineHolding(bytes: Buffer, needle: Buffer) {
  return bytes.subarray(0, bytes.indexOf(needle)).toString('latin1').split('\n').length;
}

test.each([
  [
    'a control character',
    Buffer.from(`${narrativeProse}\nIt ${String.fromCodePoint(0x1b)}[31mcolors.\n`),
    'line 6 holds the control character U+001B. Remove it, because a narrative accepts no control character but tab and line feed.',
  ],
  [
    'a carriage return',
    Buffer.from(`${narrativeProse}\nIt ends with CRLF.\r\n`),
    'line 6 holds the carriage return U+000D. Save the narrative with LF line endings.',
  ],
  [
    'a bidirectional control',
    Buffer.from(`${narrativeProse}\nIt ${String.fromCodePoint(0x20_2e)}reorders.\n`),
    'line 6 holds the invisible format character U+202E. Remove it.',
  ],
  [
    'a zero-width space',
    Buffer.from(`${narrativeProse}\nIt ${String.fromCodePoint(0x20_0b)}hides.\n`),
    'line 6 holds the invisible format character U+200B. Remove it.',
  ],
  [
    'bytes that are not UTF-8',
    Buffer.concat([
      Buffer.from(`${narrativeProse}\nIt `),
      Buffer.from([0xff]),
      Buffer.from(' breaks.\n'),
    ]),
    'line 6 is not valid UTF-8. Save the narrative as UTF-8.',
  ],
])(
  'a release PR whose narrative holds %s fails, naming its line in CHANGELOG.md',
  async (_label, narrative, sentence) => {
    await expect(editedNarrativeCheck(narrative)).resolves.toEqual({
      status: 1,
      stderr: `CHANGELOG.md: ${sentence}\n`,
      stdout: '',
    });
  },
);

test('a release PR whose narrative holds a refused character on its first line fails, naming line 5', async () => {
  const narrative = Buffer.from(`Start ${String.fromCodePoint(0x1b)}[31musing the API.\n`);
  await expect(editedNarrativeCheck(narrative)).resolves.toEqual({
    status: 1,
    stderr:
      'CHANGELOG.md: line 5 holds the control character U+001B. Remove it, because a narrative accepts no control character but tab and line feed.\n',
    stdout: '',
  });
});

test('a release PR whose narrative holds a lone carriage return on its last line fails, naming line 6', async () => {
  // The cut's blank line follows the replaced text, so the carriage return becomes line 6 by itself.
  const narrative = Buffer.from(`${narrativeProse}\n\r`);
  await expect(editedNarrativeCheck(narrative)).resolves.toEqual({
    status: 1,
    stderr:
      'CHANGELOG.md: line 6 holds the carriage return U+000D. Save the narrative with LF line endings.\n',
    stdout: '',
  });
});

test.each([
  ['a carriage return', '\r'],
  ['U+200E', String.fromCodePoint(0x20_0e)],
  ['U+200B', String.fromCodePoint(0x20_0b)],
])(
  'a narrative is scanned from its own lines when an earlier release holds %s',
  async (_label, character) => {
    const earlier = `# Changelog\n\nThis project keeps a changelog.\nIts introduction runs\nthree lines.\n\n## v0.4.7 - 2026-01-01\n\n### Changes\n\n- Earlier${character}result.\n\n`;
    const clean = await editedNarrativeCheck(Buffer.from(`${narrativeProse}\n`), earlier);
    expect(clean).toEqual({ status: 0, stderr: '', stdout: 'PR checks passed.\n' });
    const marker = String.fromCodePoint(0x20_2e);
    const { base, root } = await editedNarrativeRelease(
      Buffer.from(`${narrativeProse}\nIt ${marker}reorders.\n`),
      earlier,
    );
    const line = lineHolding(readFileSync(join(root, 'CHANGELOG.md')), Buffer.from(marker));
    // The new section follows the six introduction lines: heading 7, blank 8, narrative 9 and 10.
    expect(line).toBe(10);
    await expect(releaseCheck(root, base, '0.4.8')).resolves.toEqual({
      status: 1,
      stderr: `CHANGELOG.md: line ${line} holds the invisible format character U+202E. Remove it.\n`,
      stdout: '',
    });
  },
);

test('a release PR whose narrative holds tabs, separators, joined emoji, and right-to-left text passes', async () => {
  const separators = `${String.fromCodePoint(0x20_28)} and ${String.fromCodePoint(0x20_29)}`;
  const prose = `This release\tfixes \u{1F469}${String.fromCodePoint(0x20_0d)}\u{1F4BB} output ${separators} with سلام.\n`;
  await expect(editedNarrativeCheck(Buffer.from(`${narrativeProse}\n${prose}`))).resolves.toEqual({
    status: 0,
    stderr: '',
    stdout: 'PR checks passed.\n',
  });
});

test('the Ubuntu workflow checks metadata as data and reruns admission when a label is removed', () => {
  const workflow: unknown = parse(
    readFileSync(new URL('../../../../.github/workflows/pr.yml', import.meta.url), 'utf8'),
  );
  const config = z
    .object({
      jobs: z.object({
        guards: z.object({
          steps: z.array(z.object({ name: z.string(), run: z.string().optional() })),
        }),
      }),
      on: z.object({ pull_request: z.object({ types: z.array(z.string()) }) }),
      permissions: z.object({ contents: z.literal('read') }).strict(),
    })
    .parse(workflow);
  expect(config.on.pull_request.types).toEqual(
    expect.arrayContaining(['opened', 'reopened', 'synchronize', 'edited', 'labeled', 'unlabeled']),
  );
  const script = config.jobs.guards.steps.find(
    (step) => step.name === 'Check PR fragments and versions',
  )?.run;
  if (script === undefined) {
    throw new Error('Missing guard step.');
  }
  const { base, root } = repository();
  put(
    root,
    'package.json',
    JSON.stringify({ name: 'fixture', private: true, scripts: { loom: 'node "$LOOM_PR_CLI"' } }),
  );
  const head = commit(root);
  const env = {
    ...childEnvironment(undefined),
    LOOM_PR_CLI: cli,
    PR_BASE: base,
    PR_HEAD: head,
    PR_LABELS: JSON.stringify(['skip-changelog']),
    PR_TITLE: 'Fix output $(touch injected) `touch injected` "quoted"',
  };
  const skipped = spawnSync('bash', ['-c', script], { cwd: root, encoding: 'utf8', env });
  expect(skipped.status).toBe(0);
  expect(skipped.stdout).toContain('PR checks passed.');
  const admitted = spawnSync('bash', ['-c', script], {
    cwd: root,
    encoding: 'utf8',
    env: { ...env, PR_LABELS: JSON.stringify(['Skip-Changelog']) },
  });
  expect(admitted.status).toBe(1);
  expect(admitted.stderr).toContain('fragment or skip-changelog');
  expect(git(root, ['status', '--porcelain'])).toBe('');
});

test('breaking cuts advance the minor and synchronize every library', async () => {
  const { root } = repository('0.4.7', { skill: '0.5.0' });
  put(root, 'packages/other/package.json', '{"name":"other","version":"0.4.7"}');
  put(
    root,
    '.changes/breaking.output.md',
    `- Change output.

### Migration

**Affected surface.** Output.

**Why.** Remove ambiguity.

**Before and after.** Replace the old output with the new output.

**Steps.**

1. Update the consumer.

**Validation.** Run the consumer tests.
`,
  );
  const base = commit(root);
  const written = await run(['release', 'cut', '--date', '2026-09-07'], { cwd: root });
  expect(written.status).toBe(0);
  expect(written.stdout).toContain('## v0.5.0 - 2026-09-07');
  commit(root);
  const runResult = await releaseCheck(root, base, '0.5.0');
  expect(runResult.status).toBe(0);
  put(root, 'packages/other/package.json', '{"name":"other","version":"0.4.7"}');
  commit(root);
  const runResult2 = await releaseCheck(root, base, '0.5.0');
  expect(runResult2.stderr).toContain('versions must match');
});

test('a release rejects lockfile changes that the version writer did not produce', async () => {
  const { base, root } = repository('0.0.0', { skill: '0.1.0' });
  const runResult = await writeInitialRelease(root);
  expect(runResult.status).toBe(0);
  const lockfile = readFileSync(join(root, 'pnpm-lock.yaml'), 'utf8');
  const changed = lockfile.replace('autoInstallPeers: true', 'autoInstallPeers: false');
  expect(changed).not.toBe(lockfile);
  put(root, 'pnpm-lock.yaml', changed);
  commit(root);
  await expect(releaseCheck(root, base, '0.1.0')).resolves.toMatchObject({
    status: 1,
    stderr: expect.stringContaining('pnpm-lock.yaml must match the version writer'),
  });
});

test('release cuts reject non-version manifest changes and mismatched title versions', async () => {
  const { root } = repository();
  put(root, '.changes/fix.md', '- Fix output.\n');
  const base = commit(root);
  const runResult = await run(['release', 'cut', '--date', '2026-09-07'], { cwd: root });
  expect(runResult.status).toBe(0);
  const cut = commit(root);
  const runResult2 = await releaseCheck(root, base, '0.4.9');
  expect(runResult2.stderr).toContain('Every participating library must carry title version');
  put(
    root,
    'packages/core/package.json',
    '{"name":"@sample/core","version":"0.4.8","scripts":{"prepack":"echo injected"}}',
  );
  commit(root);
  const runResult3 = await releaseCheck(root, base, '0.4.8');
  expect(runResult3.stderr).toContain('only the version field');
  git(root, ['reset', '--hard', cut]);
  put(root, '.changes/left.md', '- Left behind.\n');
  commit(root);
  const runResult4 = await releaseCheck(root, base, '0.4.8');
  expect(runResult4.stderr).toContain('No fragments may remain');
});

test('a release branch must include the current base and ordinary argument errors stay explicit', async () => {
  const { root } = repository();
  put(root, '.changes/fix.md', '- Fix output.\n');
  const base = commit(root);
  const runResult = await run(['release', 'cut', '--date', '2026-09-07'], { cwd: root });
  expect(runResult.status).toBe(0);
  const cut = commit(root);
  git(root, ['checkout', '--detach', base]);
  put(root, 'docs/guide.md', '# Guide\n');
  const advanced = commit(root);
  git(root, ['checkout', '--detach', cut]);
  const runResult2 = await releaseCheck(root, advanced, '0.4.8');
  expect(runResult2.stderr).toContain('include the current base');
  const runResult3 = await releaseCheck(root, base, '1.0.0');
  expect(runResult3.stderr).toContain('Expected release title');
  const runResult4 = await check(root, base, '--', 'extra');
  expect(runResult4.status).toBe(2);
  expect(runResult4.stderr).toContain('accepts no arguments. Remove the supplied values.');
  const runResult5 = await run(['pr', 'check'], { cwd: root });
  expect(runResult5.status).toBe(2);
});

test('a committed hidden entry in .changes/ is ignored, neither rejected nor counted as a fragment', async () => {
  const { base, root } = repository();
  put(root, 'packages/core/index.js', 'export const value = 2;\n');
  put(root, '.changes/.DS_Store', '\u0000binary');
  put(root, '.changes/.output.md', '- Fix output.\n');
  commit(root);
  const runResult = await check(root, base);
  expect(runResult.stderr).toContain('fragment or skip-changelog');
  put(root, '.changes/output.md', '- Fix output.\n');
  commit(root);
  await expect(check(root, base)).resolves.toEqual({
    status: 0,
    stderr: '',
    stdout: 'PR checks passed.\n',
  });
});

/** A release that passes every check but the authoring skill, with the skill rewritten before the cut. */
async function releaseWithSkill(skill: string | undefined) {
  const { root } = repository();
  if (skill === undefined) {
    git(root, ['rm', '-q', skillPath]);
  } else {
    put(root, skillPath, skill);
  }
  put(root, '.changes/fix.md', '- Fix output.\n');
  const base = commit(root);
  const cutResult = await run(['release', 'cut', '--date', '2026-09-07'], { cwd: root });
  expect(cutResult.status).toBe(0);
  commit(root);
  return await releaseCheck(root, base, '0.4.8');
}

test.each([
  { problem: 'a missing file', skill: undefined, text: 'must exist' },
  { problem: 'no frontmatter', skill: '# Author\n', text: 'has no YAML frontmatter' },
  {
    problem: 'frontmatter that is not YAML',
    skill: '---\nname: [loom\n---\n\n# Author\n',
    text: 'not valid YAML',
  },
  {
    problem: 'no metadata',
    skill: '---\nname: loom\n---\n\n# Author\n',
    text: 'has no metadata.version',
  },
  {
    problem: 'a metadata block with no version',
    skill: '---\nname: loom\nmetadata:\n  other: x\n---\n\n# Author\n',
    text: 'has no metadata.version',
  },
  { problem: 'a number for a version', skill: skillFile('0.4'), text: 'not a string' },
  {
    problem: 'an unquoted version that reads as a number',
    skill: skillFile('4'),
    text: 'not a string',
  },
  {
    problem: 'another version',
    skill: skillFile("'0.4.7'"),
    text: 'carries metadata.version 0.4.7, not title version 0.4.8',
  },
])('a release PR fails for $problem in the authoring skill, naming the file', async (example) => {
  const result = await releaseWithSkill(example.skill);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(skillPath);
  expect(result.stderr).toContain(example.text);
});

test('a release PR passes when the authoring skill names the title version', async () => {
  await expect(releaseWithSkill(skillFile('"0.4.8"'))).resolves.toEqual({
    status: 0,
    stderr: '',
    stdout: 'PR checks passed.\n',
  });
});

test('a release cut that changes the authoring skill is outside the release cut', async () => {
  const { root } = repository();
  put(root, '.changes/fix.md', '- Fix output.\n');
  const base = commit(root);
  const cutResult = await run(['release', 'cut', '--date', '2026-09-07'], { cwd: root });
  expect(cutResult.status).toBe(0);
  put(root, skillPath, `${skillFile("'0.4.8'")}A change.\n`);
  commit(root);
  const result = await releaseCheck(root, base, '0.4.8');
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(`${skillPath}: outside the release cut`);
});
