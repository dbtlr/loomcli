/*
 * `hooks status`: each declared entry at each agent it acts on, and the recorded entries this
 * version does not write that a file still holds. It writes nothing.
 */
import { width } from '@loomcli/core';
import type { Phrase, ViewContext } from '@loomcli/core';

import { localizedNotes, phrasedNotes } from '../phrased-notes.js';
import { shown } from '../wording.js';
import { hooksPhrase } from './phrases.js';
import { prepare, surveyAgent } from './survey.js';
import type { ChildRun, Declared, Recorded, Survey } from './survey.js';
import type { AgentHookAgent, AgentHookStatus } from './types.js';
import { entryName } from './wording.js';

const none = 0;

/** What status reports: its rows, and the lines after them. */
interface Report {
  readonly rows: readonly AgentHookStatus[];
  readonly notices: readonly Phrase[];
}

/** What the operator can do about an entry's state. */
function stateNotes(name: string, agent: AgentHookAgent, { recorded, state }: Declared): Phrase[] {
  switch (state) {
    case 'missing': {
      return [hooksPhrase('missingHookNote', name, agent)];
    }
    case 'stale': {
      return [hooksPhrase('staleHookNote', name, agent)];
    }
    case 'modified': {
      return [hooksPhrase('modifiedHookNote', name, agent)];
    }
    default: {
      return recorded === undefined ? [hooksPhrase('unrecordedHookNote', name)] : [];
    }
  }
}

/** The row of one entry at one agent, its members in the documented order. */
function statusRow(name: string, { agent }: Survey, declared: Declared): AgentHookStatus {
  const { entry, state } = declared;
  const review = agent.name === 'codex' && state !== 'missing';
  return {
    agent: agent.name,
    event: entry.event,
    ...(entry.matcher === undefined ? {} : { matcher: entry.matcher }),
    commands: entry.commands,
    state,
    file: agent.file,
    notes: phrasedNotes([
      ...stateNotes(name, agent.name, declared),
      ...(review ? [hooksPhrase('reviewHookNote')] : []),
    ]),
  };
}

/** The line of each recorded entry this version does not write that its file still holds. */
function noticesOf(name: string, { agent, unwritten }: Survey): readonly Phrase[] {
  return unwritten.flatMap(({ entry, held }) => {
    const file = entry.recorded.path;
    if (held === 'equal') {
      return [hooksPhrase('unwrittenHook', name, entry, { agent: agent.name, file })];
    }
    return held === 'changed' ? [hooksPhrase('unwrittenHookChanged', name, entry, file)] : [];
  });
}

/** `hooks status`: the named agent, or every one found or recorded, in table order. */
async function hooksStatus(run: ChildRun, named: AgentHookAgent | undefined): Promise<Report> {
  const prepared = prepare(run, 'status', named);
  const acts = ({ agent, recorded }: Recorded) =>
    named !== undefined || agent.found || recorded.length > none;
  const surveys = prepared.agents.filter(acts).map((acted) => surveyAgent(prepared, acted));
  for (const recorded of prepared.agents) {
    const { agent } = recorded;
    if (!acts(recorded)) {
      await run.info(hooksPhrase('skippedHooksAgent', agent.name, agent.directory));
    }
  }
  return {
    notices: surveys.flatMap((survey) => noticesOf(run.name, survey)),
    rows: surveys.flatMap((survey) =>
      survey.declared.map((entry) => statusRow(run.name, survey, entry)),
    ),
  };
}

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

export { hooksStatus, statusText };
