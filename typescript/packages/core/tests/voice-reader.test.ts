/*
 * The voice reader's own test: the escaping check reports a sentence that repeats a value with its
 * style delimiters live, and a call that prints one.
 */
import { expect, test } from 'vite-plus/test';

import { voiceSites } from '../../../scripts/test-voice.js';
import type { PlainText } from '../../../scripts/test-voice.js';

/** The escaping sites of one package's sources. */
function escaping(files: Readonly<Record<string, string>>, plain: PlainText = {}): string[] {
  return voiceSites(new Map(Object.entries(files)), { banned: [], plain })
    .filter(({ check }) => check === 'escaping')
    .map(({ text }) => text);
}

const controlOnly =
  'const gone = (path: string): string => `${escapeControlCharacters(path)} is gone.`;';

test('a value in marked text passes both escapes', () => {
  expect(escaping({ 'messages.ts': controlOnly })).toEqual(['${escapeControlCharacters(path)}']);
  expect(
    escaping({
      'messages.ts':
        'function gone(path: string): string { return `${style.escape(escapeControlCharacters(path))} is gone.`; }',
    }),
  ).toEqual([]);
});

test('an alias, a callback, and a plain sentence each carry the control-character escape', () => {
  expect(
    escaping(
      {
        'messages.ts': `const shown = escapeControlCharacters;
          function gone(path: string): string { return \`\${shown(path)} is gone.\`; }
          function listed(paths: readonly string[]): string { return paths.map(shown).join(', '); }
          function issue(path: string): string { return \`\${shown(path)} is no folder.\`; }
          function wrapped(path: string): string { return \`Skipped: \${issue(path)}\`; }`,
        'other/messages.ts': `import { issue as named } from '../messages.js';
          function again(path: string): string { return \`Again: \${named(path)}\`; }`,
      },
      { 'messages.ts': { issue: 'An issue, which the view escapes whole.' } },
    ),
  ).toEqual(['${shown(path)}', 'listed: shown', '${issue(path)}', '${named(path)}']);
});

test('plain text passes the control-character escape alone, and a stale name is reported', () => {
  const reason = 'An issue, which the view escapes whole.';
  expect(escaping({ 'messages.ts': controlOnly }, { 'messages.ts': reason })).toEqual([]);
  expect(
    escaping({ 'messages.ts': controlOnly }, { 'messages.ts': { gone: reason, moved: reason } }),
  ).toEqual(['moved (plain text for no value)']);
});

test('an out call passes both escapes, and a log call its field alone', () => {
  expect(
    escaping({
      'run.ts': `await out.warn(escapeControlCharacters(line));
        await out.warn(style.escape(escapeControlCharacters(line)));
        log.warn(refused, { line: escapeControlCharacters(line) });`,
    }),
  ).toEqual(['.warn(...): escapeControlCharacters']);
});
