/*
 * What every child of `hooks` reads before it acts, in the order the contract states its checks:
 * the platform, the home, the record's directory, each agent's record, the agents, and each file.
 */
import { FatalError } from '@loomcli/core';
import type { Host, Log, Phrase } from '@loomcli/core';

import { recordDirectory } from '../application-folders.js';
import { realPath } from '../installation/disk.js';
import { readRecorded } from '../installation/files.js';
import { agentIn, directoryOf, recordName, selectedAgents } from './agents.js';
import type { Agent } from './agents.js';
import {
  declaredEntries,
  holdsChangedCopy,
  holdsEqual,
  programOf,
  recordedEntry,
  sameName,
} from './entry.js';
import type { HookEntry, RecordedEntry } from './entry.js';
import { readItems } from './file.js';
import type { Items } from './file.js';
import { hooksPhrase } from './phrases.js';
import type { AgentHook, AgentHookAgent, AgentHookState } from './types.js';
import type { Child } from './wording.js';

/** What a child reads from its action: the application, the run, and the lanes it writes. */
interface ChildRun {
  readonly name: string;
  readonly host: Host;
  readonly signal: AbortSignal;
  /** The action's log, which records each file the child writes or removes. */
  readonly log: Log;
  readonly hooks: readonly AgentHook[];
  readonly info: (message: Phrase) => Promise<void>;
  readonly success: (message: Phrase) => Promise<void>;
}

/** One agent with what its plugin's file records, before any agent's file is read. */
interface Recorded {
  readonly agent: Agent;
  readonly recorded: readonly RecordedEntry[];
}

/** One child's run after the checks no agent's file decides. */
interface Prepared {
  readonly run: ChildRun;
  readonly child: Child;
  readonly record: string;
  readonly agents: readonly Recorded[];
}

/** An entry this version writes, at one agent: its state, and the recorded entry it stands for. */
interface Declared {
  readonly entry: HookEntry;
  readonly state: AgentHookState;
  readonly recorded: RecordedEntry | undefined;
}

/** What the file a record names holds of an entry this version does not write. */
type Held = 'equal' | 'changed' | 'gone';

/** A recorded entry this version does not write, and what its file holds of it. */
interface Unwritten {
  readonly entry: RecordedEntry;
  readonly held: Held;
}

/** One agent's entries, read from its file and from each other file its record names. */
interface Survey {
  readonly agent: Agent;
  readonly declared: readonly Declared[];
  readonly unwritten: readonly Unwritten[];
}

/** The entries an agent's plugin's file records, or the refusal of a file the plugin cannot read. */
function recordedEntries(
  { name }: ChildRun,
  child: Child,
  request: { readonly record: string; readonly plugin: string },
): readonly RecordedEntry[] {
  const read = readRecorded(request);
  if (read.status === 'refused') {
    throw new FatalError(hooksPhrase('hooksRecordUnreadable', name, read.refused.path, child));
  }
  return (read.entries ?? []).flatMap((entry) => recordedEntry(entry) ?? []);
}

/** The checks before any agent's file: the platform, the home, the record's directory, and each record. */
function prepare(run: ChildRun, child: Child, named: AgentHookAgent | undefined): Prepared {
  const { host, name } = run;
  if (host.platform === 'win32') {
    throw new FatalError(hooksPhrase('hooksNotOnWindows', name, child));
  }
  const places = selectedAgents(named).map((agent) => ({
    agent,
    directory: directoryOf(name, host, agent),
  }));
  const record = recordDirectory(name, host);
  const recorded = places.map(({ agent }) =>
    recordedEntries(run, child, { plugin: recordName(agent), record }),
  );
  return {
    run,
    child,
    record,
    agents: places.map(({ agent, directory }, index) => ({
      agent: agentIn(agent, directory),
      recorded: recorded[index] ?? [],
    })),
  };
}

/** The state of an entry this version writes, the first the contract's table names. */
function stateOf(
  entry: HookEntry,
  recorded: RecordedEntry | undefined,
  { items, run }: { readonly items: readonly unknown[]; readonly run: ChildRun },
): AgentHookState {
  if (recorded !== undefined) {
    if (holdsChangedCopy(items, recorded, { declared: entry, program: programOf(run.host) })) {
      return 'modified';
    }
    if (holdsEqual(items, recorded) && !holdsEqual([entry.value], recorded)) {
      return 'stale';
    }
  }
  return holdsEqual(items, entry) ? 'current' : 'missing';
}

/** What a file holds of a recorded entry, judged beside this version's entry of its name, if any. */
function heldOf(
  run: ChildRun,
  recorded: RecordedEntry,
  {
    declared,
    items,
  }: { readonly declared: HookEntry | undefined; readonly items: readonly unknown[] },
): Held {
  if (holdsEqual(items, recorded)) {
    return 'equal';
  }
  return holdsChangedCopy(items, recorded, { declared, program: programOf(run.host) })
    ? 'changed'
    : 'gone';
}

/** The files a child reads, each once, with the events it reads there. */
function eventsByFile(
  entries: readonly { readonly path: string; readonly event: string }[],
): ReadonlyMap<string, ReadonlySet<string>> {
  const files = new Map<string, Set<string>>();
  for (const { event, path } of entries) {
    files.set(path, new Set([...(files.get(path) ?? []), event]));
  }
  return files;
}

/** Reads every file of the entries, each judged before any is used, and answers one by its path. */
function readFiles(
  { child, run }: Prepared,
  files: ReadonlyMap<string, ReadonlySet<string>>,
): (path: string) => Items {
  const read = new Map(
    [...files].map(([path, events]) => [path, readItems({ child, name: run.name }, path, events)]),
  );
  return (path) => read.get(path) ?? (() => []);
}

/**
 * One agent's entries: each this version writes with its state in the agent's file, and each
 * recorded one it does not write, read in the file the record names. A recorded file is the
 * agent's own when both resolve to one real path.
 */
function surveyAgent(prepared: Prepared, { agent, recorded }: Recorded): Survey {
  const { run } = prepared;
  const own = realPath(agent.file);
  const isHere = ({ recorded: { path } }: RecordedEntry) => realPath(path) === own;
  const entries = declaredEntries(run.host, run.hooks);
  const pairs = entries.map((entry) => ({
    entry,
    recorded: recorded.find((one) => isHere(one) && sameName(one, entry)),
  }));
  const paired = new Set(pairs.map((pair) => pair.recorded));
  const unwritten = recorded.filter((one) => !paired.has(one));
  const files = eventsByFile([
    ...entries.map(({ event }) => ({ event, path: agent.file })),
    ...unwritten.map(({ event, recorded: { path } }) => ({ event, path })),
  ]);
  const itemsOf = readFiles(prepared, new Map([[agent.file, new Set()], ...files]));
  return {
    agent,
    declared: pairs.map(({ entry, recorded: held }) => ({
      entry,
      recorded: held,
      state: stateOf(entry, held, { items: itemsOf(agent.file)(entry.event), run }),
    })),
    unwritten: unwritten.map((one) => ({
      entry: one,
      held: heldOf(run, one, {
        declared: undefined,
        items: itemsOf(one.recorded.path)(one.event),
      }),
    })),
  };
}

/** Every recorded entry of an agent, each read in the file the record names, as uninstall treats it. */
function surveyRecorded(prepared: Prepared, { agent, recorded }: Recorded): Survey {
  const { run } = prepared;
  const own = realPath(agent.file);
  const itemsOf = readFiles(
    prepared,
    eventsByFile(recorded.map(({ event, recorded: { path } }) => ({ event, path }))),
  );
  const entries = declaredEntries(run.host, run.hooks);
  return {
    agent,
    declared: [],
    unwritten: recorded.map((one) => ({
      entry: one,
      held: heldOf(run, one, {
        declared:
          realPath(one.recorded.path) === own
            ? entries.find((entry) => sameName(entry, one))
            : undefined,
        items: itemsOf(one.recorded.path)(one.event),
      }),
    })),
  };
}

export { prepare, surveyAgent, surveyRecorded };
export type { ChildRun, Declared, Prepared, Recorded, Survey, Unwritten };
