import { expect, test } from 'vite-plus/test';

import {
  driftWarning,
  hasDrifted,
  managedChecksum,
  readManaged,
  renderManaged,
} from '../src/helpers/managed.js';

/** The SHA-256 of `hello\n`, a known value independent of the code under test. */
const hello = '5891b5b522d5df086d0ff0b110fbd9d21bb4fc7163af34d08286a2e846f6be03';

/** The SHA-256 of `---\nname: x\n---\nhello\n`, computed apart from the code under test. */
const skill = '75045c8bb85dac831b034c8f7d9905cc5e188004e8938fad92dfb2b320705527';

test('the header on the first line records the checksum of the rest of the file', () => {
  const file = readManaged(`<!-- Managed by loom init. sha256:${hello} -->\nhello\n`);
  expect(file).toEqual({ checksum: hello, content: 'hello\n' });
  expect(file && hasDrifted(file)).toBe(false);
});

test('a header after frontmatter keeps the frontmatter in the content', () => {
  const file = readManaged(
    `---\nname: x\n---\n<!-- Managed by loom init. sha256:${skill} -->\nhello\n`,
  );
  expect(file).toEqual({ checksum: skill, content: '---\nname: x\n---\nhello\n' });
  expect(file && hasDrifted(file)).toBe(false);
});

test('a header line ending in CRLF is removed with its whole line ending', () => {
  const file = readManaged(`<!-- Managed by loom init. sha256:${hello} -->\r\nhello\n`);
  expect(file?.content).toBe('hello\n');
});

test('a file checked out with CRLF line endings has not drifted', () => {
  const file = readManaged(`<!-- Managed by loom init. sha256:${hello} -->\r\nhello\r\n`);
  expect(file && hasDrifted(file)).toBe(false);
});

test('an edited file has drifted', () => {
  const file = readManaged(`<!-- Managed by loom init. sha256:${hello} -->\nhello, edited\n`);
  expect(file && hasDrifted(file)).toBe(true);
});

test.each([
  ['no header', 'hello\n'],
  ['a header below the first line', `hello\n<!-- Managed by loom init. sha256:${hello} -->\n`],
  ['a header with a short checksum', '<!-- Managed by loom init. sha256:abc -->\nhello\n'],
  [
    'a header after a blank first line',
    `\n<!-- Managed by loom init. sha256:${hello} -->\nhello\n`,
  ],
])('a file with %s is not managed', (_case, text) => {
  expect(readManaged(text)).toBeUndefined();
});

test('rendering puts the header on the first line with the checksum of the content', () => {
  expect(renderManaged('hello\n')).toBe(`<!-- Managed by loom init. sha256:${hello} -->\nhello\n`);
});

test('rendering content with frontmatter puts the header on the first line after it', () => {
  expect(renderManaged('---\nname: x\n---\nhello\n')).toBe(
    `---\nname: x\n---\n<!-- Managed by loom init. sha256:${skill} -->\nhello\n`,
  );
});

test('rendering content with frontmatter and a blank line puts the header after the blank line', () => {
  const content = '---\nname: x\n---\n\n\n# Keep\n';
  expect(renderManaged(content)).toBe(
    `---\nname: x\n---\n\n<!-- Managed by loom init. sha256:${managedChecksum(content)} -->\n\n# Keep\n`,
  );
});

test.each([
  ['one blank line', '\n'],
  ['two blank lines', '\n\n'],
])('a header after frontmatter and %s is read, and its content keeps them', (_case, blank) => {
  const content = `---\nname: x\n---\n${blank}hello\n`;
  const file = readManaged(
    `---\nname: x\n---\n${blank}<!-- Managed by loom init. sha256:${managedChecksum(content)} -->\nhello\n`,
  );
  expect(file?.content).toBe(content);
  expect(file && hasDrifted(file)).toBe(false);
});

test.each([
  ['no frontmatter', '\n# Change fragments\n\nName each fragment.\n'],
  ['frontmatter', '---\nname: loom-changelog\n---\n\n# Keep the changelog\n'],
  ['frontmatter and two blank lines', '---\nname: loom-changelog\n---\n\n\n# Keep the changelog\n'],
])(
  'content with %s reads back exactly from its rendering and has not drifted',
  (_case, content) => {
    const file = readManaged(renderManaged(content));
    expect(file?.content).toBe(content);
    expect(file && hasDrifted(file)).toBe(false);
  },
);

test('the drift warning names the file and both ways out', () => {
  expect(driftWarning('.changes/README.md')).toBe(
    'warning: .changes/README.md differs from what loom init wrote. Run loom init --force to restore it, or delete its header to keep your edits.',
  );
});

/** The SHA-256 of `#!/bin/sh\nhello\n`, computed apart from the code under test. */
const script = '3fa875036b183dfa8c4a5b748965dc9598202ad8f3c4fd0e8908c11e8289672e';

test('a shell file carries its header as a # comment on the line after #!/bin/sh', () => {
  expect(renderManaged('#!/bin/sh\nhello\n')).toBe(
    `#!/bin/sh\n# Managed by loom init. sha256:${script}\nhello\n`,
  );
});

test('a shell header records the checksum of the file without the header line', () => {
  const file = readManaged(`#!/bin/sh\n# Managed by loom init. sha256:${script}\nhello\n`);
  expect(file).toEqual({ checksum: script, content: '#!/bin/sh\nhello\n' });
  expect(file && hasDrifted(file)).toBe(false);
});

test('a shell file checked out with CRLF line endings has not drifted', () => {
  const file = readManaged(`#!/bin/sh\r\n# Managed by loom init. sha256:${script}\r\nhello\r\n`);
  expect(file?.content).toBe('#!/bin/sh\r\nhello\r\n');
  expect(file && hasDrifted(file)).toBe(false);
});

test('an edited shell file has drifted', () => {
  const file = readManaged(`#!/bin/sh\n# Managed by loom init. sha256:${script}\nhello, edited\n`);
  expect(file && hasDrifted(file)).toBe(true);
});

test.each([
  ['no header', '#!/bin/sh\nhello\n'],
  ['a shell header on the first line', `# Managed by loom init. sha256:${script}\nhello\n`],
  [
    'a shell header below the second line',
    `#!/bin/sh\nhello\n# Managed by loom init. sha256:${script}\n`,
  ],
  [
    'a Markdown header after #!/bin/sh',
    `#!/bin/sh\n<!-- Managed by loom init. sha256:${script} -->\nhello\n`,
  ],
  ['a shell header in a Markdown file', `# Managed by loom init. sha256:${hello}\nhello\n`],
])('a shell file with %s is not managed', (_case, text) => {
  expect(readManaged(text)).toBeUndefined();
});

test.each([
  ['#!/bin/sh -e', '#!/bin/sh -e\nhello\n'],
  ['#!/usr/bin/env sh', '#!/usr/bin/env sh\nhello\n'],
])(
  'a shell file whose first line was edited to %s keeps its header and reads as drift',
  (_line, content) => {
    const [first] = content.split('\n');
    const file = readManaged(`${first}\n# Managed by loom init. sha256:${script}\nhello\n`);
    expect(file).toEqual({ checksum: script, content });
    expect(file && hasDrifted(file)).toBe(true);
  },
);

test('a TOML file carries its header as a # comment on its first line, and reads back undrifted', () => {
  const rendered = renderManaged('hello\n', 'toml');
  expect(rendered).toBe(`# Managed by loom init. sha256:${hello}\nhello\n`);
  const file = readManaged(rendered, 'toml');
  expect(file).toEqual({ checksum: hello, content: 'hello\n' });
  expect(file && hasDrifted(file)).toBe(false);
});

test('an edited TOML file has drifted', () => {
  const file = readManaged(`# Managed by loom init. sha256:${hello}\nhello = 1\n`, 'toml');
  expect(file && hasDrifted(file)).toBe(true);
});

test('a Markdown header in a TOML file is not managed', () => {
  expect(readManaged(`<!-- Managed by loom init. sha256:${hello} -->\nhello\n`, 'toml')).toBe(
    undefined,
  );
});
