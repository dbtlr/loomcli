/*
 * `hooks status`: each declared entry at each agent it acts on, and the recorded entries this
 * version does not write that a file still holds. It writes nothing.
 */
import { phrasedData } from '@loomcli/core';
import type { Phrase } from '@loomcli/core';

import { hooksPhrase } from './phrases.js';
import { check, prepare, surveyAgent } from './survey.js';
import type { ChildRun, Declared, Recorded, Survey } from './survey.js';
import type { AgentHookAgent, AgentHookStatus } from './types.js';

const none = 0;

/** What status reports: its rows, and the lines after them. */
interface Report {
  readonly rows: readonly AgentHookStatus[];
  readonly notices: readonly Phrase[];
}

/** What a step repeats: the application, and `--agent` as `hooks install` takes it. */
interface Naming {
  readonly name: string;
  readonly option: string | undefined;
}

/** What the operator can do about an entry's state. */
function stateNotes(
  { name, option }: Naming,
  agent: AgentHookAgent,
  { recorded, state }: Declared,
): Phrase[] {
  if (state === 'current') {
    return recorded === undefined ? [hooksPhrase('unrecordedHookNote', name)] : [];
  }
  if (option === undefined) {
    return [];
  }
  switch (state) {
    case 'missing': {
      return [hooksPhrase('missingHookNote', name, agent, option)];
    }
    case 'stale': {
      return [hooksPhrase('staleHookNote', name, agent, option)];
    }
    default: {
      return [hooksPhrase('modifiedHookNote', name, agent, option)];
    }
  }
}

/** The row of one entry at one agent, its members in the documented order. */
function statusRow(naming: Naming, { agent }: Survey, declared: Declared): AgentHookStatus {
  const { entry, state } = declared;
  const review = agent.name === 'codex' && state !== 'missing';
  return phrasedData({
    agent: agent.name,
    event: entry.event,
    ...(entry.matcher === undefined ? {} : { matcher: entry.matcher }),
    commands: entry.commands,
    state,
    file: agent.file,
    notes: [
      ...stateNotes(naming, agent.name, declared),
      ...(review ? [hooksPhrase('reviewHookNote')] : []),
    ],
  });
}

/** The line of each recorded entry this version does not write that its file still holds. */
function noticesOf({ name, option }: Naming, { agent, unwritten }: Survey): readonly Phrase[] {
  return unwritten.flatMap(({ entry, held }) => {
    const file = entry.recorded.path;
    if (held === 'equal') {
      return [
        option === undefined
          ? hooksPhrase('unwrittenHookWithoutStep', name, entry, file)
          : hooksPhrase('unwrittenHook', name, entry, { agent: agent.name, file, option }),
      ];
    }
    return held === 'changed' ? [hooksPhrase('unwrittenHookChanged', name, entry, file)] : [];
  });
}

/** `hooks status`: the named agent, or every one found or recorded, in table order. */
async function hooksStatus(run: ChildRun, named: AgentHookAgent | undefined): Promise<Report> {
  const prepared = prepare(check(run, 'status', named));
  const acts = ({ agent, recorded }: Recorded) =>
    named !== undefined || agent.found || recorded.length > none;
  const surveys = prepared.agents.filter(acts).map((acted) => surveyAgent(prepared, acted));
  for (const recorded of prepared.agents) {
    const { agent } = recorded;
    if (!acts(recorded)) {
      await run.info(hooksPhrase('skippedHooksAgent', agent.name, agent.directory));
    }
  }
  const naming = { name: run.name, option: run.spell.typed(['hooks', 'install'], 'agent') };
  return {
    notices: surveys.flatMap((survey) => noticesOf(naming, survey)),
    rows: surveys.flatMap((survey) =>
      survey.declared.map((entry) => statusRow(naming, survey, entry)),
    ),
  };
}

export { hooksStatus };
