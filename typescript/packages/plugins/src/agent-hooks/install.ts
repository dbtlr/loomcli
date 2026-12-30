/*
 * `hooks install`: every agent is read and checked before any file is written, and then each
 * agent's entries are written through the installed-files module and reported.
 */
import { FatalError } from '@loomcli/core';

import { checkInstall, hasPendingRecord, install } from '../installation/files.js';
import type { EntryOutcome, InstalledEntry } from '../installation/files.js';
import { takingTurns } from '../installation/lock.js';
import { lockName, recordName } from './agents.js';
import { changedCodex, declaredRow, unwrittenRow } from './change.js';
import { hooksMember } from './entry.js';
import { hooksPhrase } from './phrases.js';
import { check, prepare, surveyAgent } from './survey.js';
import type { Checked, ChildRun, Prepared, Recorded, Survey } from './survey.js';
import type { AgentHookAgent, AgentHookChange } from './types.js';

const none = 0;

/** The agents install acts on, or its failure when the named one, or every one, is not there. */
function foundAgents(
  { agents, run }: Prepared,
  named: AgentHookAgent | undefined,
): readonly Recorded[] {
  const found = agents.filter(({ agent }) => agent.found);
  const [first, second] = agents;
  if (found.length === none && first !== undefined) {
    throw new FatalError(
      named !== undefined || second === undefined
        ? hooksPhrase(
            'hooksAgentMissing',
            run.name,
            first.agent.name,
            first.agent.directory,
            run.spell.named('agent').spelling,
          )
        : hooksPhrase('noHooksAgent', run.name, first.agent.directory, second.agent.directory),
    );
  }
  return found;
}

/** What the installed-files module is asked to do for one agent. */
function requestOf({ record }: Prepared, { agent, declared, unwritten }: Survey) {
  return {
    entries: declared.map(({ entry: { event, value }, recorded, state }): InstalledEntry => ({
      path: agent.file,
      pointer: [hooksMember, event],
      value,
      recorded: recorded?.recorded,
      hold: state === 'modified',
    })),
    files: [],
    plugin: recordName(agent.name),
    record,
    releaseEntries: unwritten
      .filter(({ held }) => held === 'changed')
      .map(({ entry }) => entry.recorded),
  };
}

/** Whether an agent holds only entries the operator added, so there is nothing to write or record. */
function hasNothingToRecord(prepared: Prepared, { agent, declared, unwritten }: Survey): boolean {
  return (
    unwritten.length === none &&
    declared.every(({ recorded, state }) => state === 'current' && recorded === undefined) &&
    !hasPendingRecord({ plugin: recordName(agent.name), record: prepared.record })
  );
}

/** Installs one agent's entries and answers what the module did to each, listed ones first. */
function outcomesOf(prepared: Prepared, survey: Survey): readonly EntryOutcome[] {
  const { log, signal } = prepared.run;
  const outcome = install({ ...requestOf(prepared, survey), log, signal });
  if (outcome.status === 'refused') {
    throw new TypeError('Each agent’s file and record is judged before the module installs.');
  }
  return outcome.entries ?? [];
}

/** Installs one agent's entries and reports a row for each, in the order the run acted. */
function installAgent(prepared: Prepared, survey: Survey): readonly AgentHookChange[] {
  const { agent, declared, unwritten } = survey;
  const { run } = prepared;
  const place = { agent: agent.name, file: agent.file };
  const outcomes = hasNothingToRecord(prepared, survey) ? [] : outcomesOf(prepared, survey);
  return [
    ...declared.map(({ entry, recorded }, index) =>
      declaredRow(
        run,
        { written: entry, recorded },
        { change: outcomes[index]?.change ?? 'present', place },
      ),
    ),
    ...unwritten.map(({ entry }, index) =>
      unwrittenRow(run, agent.name, {
        change: outcomes[declared.length + index]?.change ?? 'not-held',
        entry,
      }),
    ),
  ];
}

/** What an install does once it holds the lock: each found agent in table order. */
async function installFound(
  checked: Checked,
  named: AgentHookAgent | undefined,
): Promise<readonly AgentHookChange[]> {
  const { run } = checked;
  const prepared = prepare(checked);
  const surveys = foundAgents(prepared, named).map((agent) => surveyAgent(prepared, agent));
  for (const survey of surveys) {
    checkInstall(requestOf(prepared, survey));
  }
  for (const { agent } of prepared.agents) {
    if (!agent.found) {
      await run.info(hooksPhrase('skippedHooksAgent', agent.name, agent.directory));
    }
  }
  return surveys.flatMap((survey) => installAgent(prepared, survey));
}

/** `hooks install`: the checks, then the work on the record in its turn. */
async function installHooks(
  run: ChildRun,
  named: AgentHookAgent | undefined,
): Promise<readonly AgentHookChange[]> {
  const checked = check(run, 'install', named);
  return await takingTurns(
    run,
    { plugin: lockName, record: checked.record },
    async () => await installFound(checked, named),
  );
}

/** The lines after the rows: what Codex asks for, a new session, and what a development build runs. */
async function sayAfterInstall(run: ChildRun, rows: readonly AgentHookChange[]): Promise<void> {
  if (changedCodex(rows, 'added', 'replaced')) {
    await run.info(hooksPhrase('reviewNewHook'));
  }
  if (changedCodex(rows, 'removed')) {
    await run.info(hooksPhrase('reviewAfterRemoval'));
  }
  if (rows.some(({ change }) => change === 'added' || change === 'replaced')) {
    await run.info(hooksPhrase('startNewSession'));
  }
  const { build } = run.host.release;
  if (build !== 'distributed') {
    await run.info(hooksPhrase('hooksBuildNote', run.name, build));
  }
}

export { installHooks, sayAfterInstall };
