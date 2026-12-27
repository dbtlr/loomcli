/*
 * Acceptance plan for the authoring skills' sources and the way init renders their links.
 *
 * - Links. Each skill renders a link out of its folder as `blob/<language>/v<metadata.version>/<path>`
 *   with its `#fragment`, where the version is the one in its own `SKILL.md` and never the running
 *   `loom`'s. A link between its files and an absolute URL stay as written. A `SKILL.md` without a
 *   usable `metadata.version` throws an error that names the file.
 * - The sources. In each skill's source folder, every link to a file outside the folder is a plain
 *   relative path to a file of the repository, with no leading `/`, no query, no percent-escape,
 *   and no directory target, and each `SKILL.md`'s `metadata.version` is a version string.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, test } from 'vite-plus/test';

import { authoringSkill, rustAuthoringSkill } from '../src/content/authoring-skill.js';
import { loomVersion } from '../src/helpers/loom-version.js';
import { extractLinks } from '../src/helpers/markdown-links.js';
import { skillVersion } from '../src/helpers/skill-version.js';

/** The repository root, above the workspace this package sits in. */
const repositoryRoot = fileURLToPath(new URL('../../../../', import.meta.url));

/** The frontmatter of a `SKILL.md` whose `metadata.version` is the given YAML scalar. */
function skillMd(version: string, body = '# Rust\n') {
  return `---\nname: loom-rust\ndescription: Rust.\nmetadata:\n  version: ${version}\n---\n\n${body}`;
}

const blob = 'https://github.com/dbtlr/loomcli/blob/rust/v9.8.7';

test('a link out of the Rust skill folder names the Rust release in its SKILL.md', () => {
  const rendered = rustAuthoringSkill([
    {
      path: 'SKILL.md',
      text: skillMd(
        '"9.8.7"',
        '[Guide](../../docs/guide/application.md) [Shipping](references/shipping.md)\n',
      ),
    },
    {
      path: 'references/shipping.md',
      text: [
        '[Guide](../../../docs/guide/application.md#the-steps)',
        '[Sibling](../SKILL.md)',
        '[Elsewhere](https://example.com/a/b.md)',
        '[Root](../../../../README.md)',
      ].join('\n'),
    },
  ]);
  const [skill, reference] = rendered.map(({ content }) => content);
  expect(skill).toContain(`[Guide](${blob}/rust/docs/guide/application.md)`);
  expect(skill).toContain('[Shipping](references/shipping.md)');
  expect(reference).toContain(`(${blob}/rust/docs/guide/application.md#the-steps)`);
  expect(reference).toContain('[Sibling](../SKILL.md)');
  expect(reference).toContain('[Elsewhere](https://example.com/a/b.md)');
  expect(reference).toContain(`[Root](${blob}/README.md)`);
  for (const { content } of rendered) {
    expect(content).not.toContain(loomVersion);
    expect(content).not.toContain('typescript/v');
  }
});

test('a link out of the TypeScript skill folder names the release in its SKILL.md', () => {
  const [skill] = authoringSkill([
    { path: 'SKILL.md', text: skillMd('"9.8.7"', '[Guide](../../../../docs/core/host.md#home)\n') },
  ]);
  expect(skill?.content).toContain(
    '(https://github.com/dbtlr/loomcli/blob/typescript/v9.8.7/typescript/docs/core/host.md#home)',
  );
  expect(skill?.content).not.toContain(loomVersion);
});

test.each([
  { problem: 'no frontmatter', text: '# Rust\n' },
  { problem: 'no metadata', text: '---\nname: loom-rust\n---\n\n# Rust\n' },
  { problem: 'a number for the version', text: skillMd('0.21') },
])('a SKILL.md with $problem throws an error that names the file', ({ text }) => {
  expect(() => rustAuthoringSkill([{ path: 'SKILL.md', text }])).toThrow(
    /^rust\/skills\/loom-rust\/SKILL\.md /u,
  );
});

/** One skill's source folder from the repository root, and where its `SKILL.md` keeps a version. */
const sources = [
  { folder: 'typescript/packages/loom/skills/loom-typescript', name: 'loom-typescript' },
  { folder: 'rust/skills/loom-rust', name: 'loom-rust' },
];

/** The Markdown files under a folder, by path below it. */
function markdownUnder(folder: string, prefix = ''): string[] {
  return readdirSync(join(folder, prefix), { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? markdownUnder(folder, `${prefix}${entry.name}/`)
      : [`${prefix}${entry.name}`],
  );
}

/** A link target that is a URL, protocol-relative, or only a fragment, which init leaves alone. */
const outsideTheRule = /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/iu;

test.each(sources)(
  'every link of $name that leaves its folder is a plain relative path to a file of the repository',
  ({ folder }) => {
    const absolute = join(repositoryRoot, folder);
    const files = markdownUnder(absolute).filter((path) => path.endsWith('.md'));
    expect(files).toContain('SKILL.md');
    for (const path of files) {
      const text = readFileSync(join(absolute, path), 'utf8');
      const targets = extractLinks(text).filter(({ target }) => !outsideTheRule.test(target));
      for (const { target } of targets) {
        const file = target.split('#')[0] ?? '';
        const where = `${folder}/${path}: ${target}`;
        expect(file.startsWith('/'), `${where} has a leading /`).toBe(false);
        expect(/[?%]/u.test(file), `${where} has a query or a percent-escape`).toBe(false);
        expect(file.endsWith('/') || file === '', `${where} names a directory`).toBe(false);
        const resolved = posix.join(folder, posix.dirname(path), file);
        expect(statSync(join(repositoryRoot, resolved)).isFile(), `${where} is no file`).toBe(true);
      }
    }
  },
);

test.each(sources)("the $name SKILL.md's metadata.version is a version string", ({ folder }) => {
  const text = readFileSync(join(repositoryRoot, folder, 'SKILL.md'), 'utf8');
  const found = skillVersion(text);
  expect(found).toHaveProperty('version');
  expect('version' in found ? found.version : '').toMatch(/^\d+\.\d+\.\d+(?:-[\w.]+)?$/u);
});
