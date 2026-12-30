/*
 * What every child of `hooks` reads before it acts, in the order the contract states its checks:
 * the platform, the program's path for an install, the home, the record's directory, each agent's
 * record, the agents, and each file.
 */
import { FatalError } from '@loomcli/core';
import type { Host, Log, Phrase } from '@loomcli/core';

import { recordDirectory } from '../application-folders.js';
import { realPath } from '../installation/disk.js';
import { readRecorded } from '../installation/files.js';
import { requiredProgram } from '../native-text.js';
import type { OwnSpellings } from '../own-option.js';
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
  /** How the run's sentences and steps spell the plugin's options. */
  readonly spell: OwnSpellings;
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

/** What a child knows before it reads the record. */
interface Checked {
  readonly run: ChildRun;
  readonly child: Child;
  readonly record: string;
  readonly places: readonly { readonly agent: AgentHookAgent; readonly directory: string }[];
}

/**
 * The checks before the record: the platform, the program's path for an install, the home, and the
 * record's directory.
 */
function check(run: ChildRun, child: Child, named: AgentHookAgent | undefined): Checked {
  const { host, name } = run;
  if (host.platform === 'win32') {
    throw new FatalError(hooksPhrase('hooksNotOnWindows', name, child));
  }
  if (child === 'install') {
    requiredProgram(name, host);
  }
  const places = selectedAgents(named).map((agent) => ({
    agent,
    directory: directoryOf(name, host, agent),
  }));
  return { child, places, record: recordDirectory(name, host), run };
}

/** Reads what each agent's plugin's file records, before any agent's file. */
function prepare({ child, places, record, run }: Checked): Prepared {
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

/** A recorded entry this version does not write, with what the file the record names holds of it. */
function unwrittenIn(
  { run }: Prepared,
  entry: RecordedEntry,
  itemsOf: (path: string) => Items,
): Unwritten {
  const items = itemsOf(entry.recorded.path)(entry.event);
  if (holdsEqual(items, entry)) {
    return { entry, held: 'equal' };
  }
  const judged = { declared: undefined, program: programOf(run.host) };
  return { entry, held: holdsChangedCopy(items, entry, judged) ? 'changed' : 'gone' };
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

/**
 * Reads every file of the entries, each judged before any is used, and answers one by its path. A
 * link whose file is gone is refused at `own`, the file an install writes, and is gone elsewhere.
 */
function readFiles(
  { child, run }: Prepared,
  files: ReadonlyMap<string, ReadonlySet<string>>,
  own?: string,
): (path: string) => Items {
  const read = new Map(
    [...files].map(([path, events]) => [
      path,
      readItems({ child, name: run.name, recorded: path !== own }, path, events),
    ]),
  );
  return (path) => read.get(path) ?? (() => []);
}

/**
 * The recorded entry a declared one stands for: the one of its name in the agent's own file. When
 * that file holds both the recorded entry and this version's, which differs, the operator added this
 * version's, so it stands for none and the recorded one is an entry this version does not write.
 */
function recordedFor(
  entry: HookEntry,
  recorded: readonly RecordedEntry[],
  items: readonly unknown[],
): RecordedEntry | undefined {
  const named = recorded.find((one) => sameName(one, entry));
  const isTheirs =
    named !== undefined &&
    !holdsEqual([entry.value], named) &&
    holdsEqual(items, named) &&
    holdsEqual(items, entry);
  return isTheirs ? undefined : named;
}

/**
 * One agent's entries: each this version writes with its state in the agent's file, and each
 * recorded one it does not write, read in the file the record names. A recorded file is the
 * agent's own when both resolve to one real path.
 */
function surveyAgent(prepared: Prepared, { agent, recorded }: Recorded): Survey {
  const { run } = prepared;
  const own = realPath(agent.file);
  const here = recorded.filter(({ recorded: { path } }) => realPath(path) === own);
  const entries = declaredEntries(run.host, run.hooks);
  const files = eventsByFile([
    ...entries.map(({ event }) => ({ event, path: agent.file })),
    ...recorded.map(({ event, recorded: { path } }) => ({ event, path })),
  ]);
  const itemsOf = readFiles(
    prepared,
    new Map([[agent.file, new Set<string>()], ...files]),
    agent.file,
  );
  const declared = entries.map((entry) => {
    const items = itemsOf(agent.file)(entry.event);
    const held = recordedFor(entry, here, items);
    return { entry, recorded: held, state: stateOf(entry, held, { items, run }) };
  });
  const paired = new Set(declared.map((one) => one.recorded));
  return {
    agent,
    declared,
    unwritten: recorded
      .filter((one) => !paired.has(one))
      .map((one) => unwrittenIn(prepared, one, itemsOf)),
  };
}

/** Every recorded entry of an agent, each read in the file the record names, as uninstall treats it. */
function surveyRecorded(prepared: Prepared, { agent, recorded }: Recorded): Survey {
  const itemsOf = readFiles(
    prepared,
    eventsByFile(recorded.map(({ event, recorded: { path } }) => ({ event, path }))),
  );
  return {
    agent,
    declared: [],
    unwritten: recorded.map((one) => unwrittenIn(prepared, one, itemsOf)),
  };
}

export { check, prepare, surveyAgent, surveyRecorded };
export type { Checked, ChildRun, Declared, Prepared, Recorded, Survey, Unwritten };
