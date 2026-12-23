/*
 * The text view of a `hooks status` row, apart from the module that reads the agents' files, so a
 * run of another Command never loads that one.
 */
import { width } from '@loomcli/core';
import type { ViewContext } from '@loomcli/core';

import { localizedNotes } from '../phrased-notes.js';
import { shown } from '../wording.js';
import { hooksPhrase } from './phrases.js';
import type { AgentHookStatus } from './types.js';
import { entryName } from './wording.js';

/** The spaces between the longest row name and every row's value. */
const gutter = 2;

const firstRow = 0;

/** The default row view: a headline and the padded rows, a blank line before each block but the first. */
function statusText(row: Readonly<AgentHookStatus>, index: number, context: ViewContext): string {
  const { localize } = context;
  const fields: readonly (readonly [string, string])[] = [
    [localize(hooksPhrase('hookFileLabel')), shown(row.file)],
    ...row.commands.map(
      (command) => [localize(hooksPhrase('hookCommandLabel')), shown(command)] as const,
    ),
    ...localizedNotes(row.notes, context).map(
      (note) => [localize(hooksPhrase('hookNoteLabel')), shown(note)] as const,
    ),
  ];
  // A translated label may hold wide characters, so the names pad by display width, not length.
  const column = Math.max(...fields.map(([name]) => width(name))) + gutter;
  const block = fields.map(
    ([name, value]) => `  ${name}${' '.repeat(column - width(name))}${value}\n`,
  );
  return `${index === firstRow ? '' : '\n'}${entryName(row)} for ${row.agent}: ${row.state}\n${block.join('')}`;
}

export { statusText };
