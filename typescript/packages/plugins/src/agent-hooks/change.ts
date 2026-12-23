/*
 * The rows of `hooks install` and `hooks uninstall`, and the line each prints. The line names the
 * application, which a row does not hold, so its phrase is carried beside the row's commands array
 * and travels through a spread that copies the row.
 */
import type { Phrase, ViewContext } from '@loomcli/core';

import type { EntryChange } from '../installation/files.js';
import type { HookEntry, RecordedEntry } from './entry.js';
import { hooksPhrase } from './phrases.js';
import type { ChildRun } from './survey.js';
import type { AgentHookAgent, AgentHookChange } from './types.js';

type Change = AgentHookChange['change'];

/** Where a row's entry stands: the agent and the file the run read or changed. */
interface Place {
  readonly agent: AgentHookAgent;
  readonly file: string;
}

const lines = new WeakMap<readonly string[], Phrase>();

/** The row of one entry, its members in the documented order, with its line carried beside it. */
function changeRow(
  entry: HookEntry,
  { agent, file }: Place,
  said: [Change, Phrase],
): AgentHookChange {
  const [change, line] = said;
  const commands = [...entry.commands];
  lines.set(commands, line);
  return {
    agent,
    event: entry.event,
    ...(entry.matcher === undefined ? {} : { matcher: entry.matcher }),
    commands,
    file,
    change,
  };
}

/** The row of an entry this version writes, by what the module did to it. */
function declaredRow(
  { name }: ChildRun,
  entry: { readonly written: HookEntry; readonly recorded: HookEntry | undefined },
  { change, place }: { readonly change: EntryChange; readonly place: Place },
): AgentHookChange {
  const { recorded, written } = entry;
  const { agent, file } = place;
  switch (change) {
    case 'replaced': {
      return changeRow(written, place, [
        'replaced',
        hooksPhrase('hookUpdated', written, file, agent),
      ]);
    }
    case 'unchanged': {
      return changeRow(written, place, ['unchanged', hooksPhrase('hookUnchanged', written, file)]);
    }
    case 'present': {
      return changeRow(written, place, ['found', hooksPhrase('hookFound', name, written, file)]);
    }
    case 'held': {
      return changeRow(recorded ?? written, place, [
        'kept',
        hooksPhrase('hookKept', name, written, file),
      ]);
    }
    default: {
      return changeRow(written, place, ['added', hooksPhrase('hookAdded', written, file, agent)]);
    }
  }
}

/** The row of a recorded entry a run removes, leaves in place, or finds gone. */
function unwrittenRow(
  { name }: ChildRun,
  agent: AgentHookAgent,
  { change, entry }: { readonly change: EntryChange; readonly entry: RecordedEntry },
): AgentHookChange {
  const file = entry.recorded.path;
  const place = { agent, file };
  if (change === 'removed') {
    return changeRow(entry, place, ['removed', hooksPhrase('hookRemoved', entry, file)]);
  }
  return change === 'released'
    ? changeRow(entry, place, ['kept', hooksPhrase('hookLeftInPlace', name, entry, file)])
    : changeRow(entry, place, ['gone', hooksPhrase('hookGone', entry, file)]);
}

/** The line a row prints. */
function changeText(row: Readonly<AgentHookChange>, _index: number, context: ViewContext): string {
  const line = lines.get(row.commands);
  if (line === undefined) {
    throw new TypeError('The text view prints the rows hooks install and hooks uninstall report.');
  }
  return `${context.localize(line)}\n`;
}

/** Whether a run did one of these changes to an entry at Codex. */
function changedCodex(rows: readonly AgentHookChange[], ...changes: readonly Change[]): boolean {
  return rows.some(({ agent, change }) => agent === 'codex' && changes.includes(change));
}

export { changedCodex, changeText, declaredRow, unwrittenRow };
