/*
 * `hooks uninstall`: removes each recorded entry from the file the record names, whatever the
 * agent's file is now, leaves a copy the operator changed, and deletes each agent's plugin's file.
 */
import { checkUninstall, hasPendingRecord, uninstall } from '../installation/files.js';
import type { UninstallRequest } from '../installation/files.js';
import { takingTurns } from '../installation/lock.js';
import { lockName, recordName } from './agents.js';
import { changedCodex, unwrittenRow } from './change.js';
import { hooksPhrase } from './phrases.js';
import { check, prepare, surveyRecorded } from './survey.js';
import type { Checked, ChildRun, Prepared, Survey } from './survey.js';
import type { AgentHookAgent, AgentHookChange } from './types.js';

const none = 0;

/** What the installed-files module is asked to do for one agent. */
function requestOf({ record, run }: Prepared, { agent, unwritten }: Survey): UninstallRequest {
  return {
    log: run.log,
    plugin: recordName(agent.name),
    record,
    releaseEntries: unwritten
      .filter(({ held }) => held === 'changed')
      .map(({ entry }) => entry.recorded),
    signal: run.signal,
  };
}

/** Uninstalls one agent's entries and reports a row for each, in the record's order. */
function uninstallAgent(prepared: Prepared, survey: Survey): readonly AgentHookChange[] {
  const outcome = uninstall(requestOf(prepared, survey));
  if (outcome.status === 'refused') {
    throw new TypeError('Each agent’s record is judged before the module uninstalls.');
  }
  return survey.unwritten.map(({ entry }, index) =>
    unwrittenRow(prepared.run, survey.agent.name, {
      change: outcome.entries?.[index]?.change ?? 'not-held',
      entry,
    }),
  );
}

/** What an uninstall does once it holds the lock: each agent whose plugin's file records an entry. */
function uninstallRecorded(checked: Checked): readonly AgentHookChange[] {
  const prepared = prepare(checked);
  const { agents, record } = prepared;
  const surveys = agents
    .filter(
      ({ agent, recorded }) =>
        recorded.length > none || hasPendingRecord({ plugin: recordName(agent.name), record }),
    )
    .map((recorded) => surveyRecorded(prepared, recorded));
  for (const survey of surveys) {
    checkUninstall(requestOf(prepared, survey));
  }
  return surveys.flatMap((survey) => uninstallAgent(prepared, survey));
}

/** `hooks uninstall`: the checks, then the work on the record in its turn. */
async function uninstallHooks(
  run: ChildRun,
  named: AgentHookAgent | undefined,
): Promise<readonly AgentHookChange[]> {
  const checked = check(run, 'uninstall', named);
  return await takingTurns(run, { plugin: lockName, record: checked.record }, () =>
    uninstallRecorded(checked),
  );
}

/** The line after the rows: what a removal does to Codex's approvals, or that there was none. */
async function sayAfterUninstall(
  run: ChildRun,
  rows: readonly AgentHookChange[],
  named: AgentHookAgent | undefined,
): Promise<void> {
  if (rows.length === none) {
    await run.success(hooksPhrase('noHooksToRemove', run.name, named));
  }
  if (changedCodex(rows, 'removed')) {
    await run.info(hooksPhrase('reviewAfterRemoval'));
  }
}

export { sayAfterUninstall, uninstallHooks };
