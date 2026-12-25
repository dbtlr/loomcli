/*
 * The agent hook entries: the matcher group this version writes for each event and matcher the
 * application declares, a recorded one read back, and the test for a copy the operator changed.
 */
import { basename } from 'node:path';

import type { Host } from '@loomcli/core';

import type { JsonEntry } from '../installation/files.js';
import { equalJson } from '../installation/json-text.js';
import { shownProgram } from '../native-text.js';
import { isRecord } from '../plain-data.js';
import { shellWord } from '../shell-quoting.js';
import { isAgentHookEvent } from './types.js';
import type { AgentHook, AgentHookEvent } from './types.js';

/** The member of an agent's file that maps each event to its matcher groups. */
const hooksMember = 'hooks';

/** One command handler, its members in the order the entry is written. */
interface Handler {
  readonly type: 'command';
  readonly command: string;
  readonly timeout?: number;
  readonly statusMessage?: string;
}

/** What names an entry: its event, and its matcher when it has one. */
interface Named {
  readonly event: AgentHookEvent;
  readonly matcher?: string | undefined;
}

/** An entry by the event and the matcher that name it, its commands, and its JSON value. */
interface HookEntry {
  readonly event: AgentHookEvent;
  readonly matcher: string | undefined;
  readonly commands: readonly string[];
  readonly value: unknown;
}

/** An entry the installation record lists, with the record's own entry. */
interface RecordedEntry extends HookEntry {
  readonly recorded: JsonEntry;
}

/** Words as the one string an agent hands to a shell. */
function commandLine(words: readonly string[]): string {
  return words.map(shellWord).join(' ');
}

function handlerOf(host: Host, { run, statusMessage, timeoutSeconds }: AgentHook): Handler {
  return {
    type: 'command',
    command: commandLine([...shownProgram(host), ...run]),
    ...(timeoutSeconds === undefined ? {} : { timeout: timeoutSeconds }),
    ...(statusMessage === undefined ? {} : { statusMessage }),
  };
}

/** Whether two entries are named alike: the same event and matcher, or likewise no matcher. */
function sameName(first: Named, second: Named): boolean {
  return first.event === second.event && first.matcher === second.matcher;
}

/** The entry of one event and matcher: a handler for each of its hooks, a repeated one once. */
function entryOf(
  host: Host,
  { event, matcher }: AgentHook,
  hooks: readonly AgentHook[],
): HookEntry {
  const handlers = hooks
    .filter((hook) => sameName(hook, { event, matcher }))
    .map((hook) => handlerOf(host, hook))
    .filter((handler, index, all) => all.findIndex((one) => equalJson(one, handler)) === index);
  return {
    event,
    matcher,
    commands: handlers.map(({ command }) => command),
    value: { ...(matcher === undefined ? {} : { matcher }), hooks: handlers },
  };
}

/** The entries this version writes, in the order each event and matcher first appears. */
function declaredEntries(host: Host, hooks: readonly AgentHook[]): readonly HookEntry[] {
  return hooks
    .filter((hook, index) => hooks.findIndex((one) => sameName(one, hook)) === index)
    .map((hook) => entryOf(host, hook, hooks));
}

/** The matcher of a matcher group, none when it holds none. */
function matcherOf(group: Readonly<Record<string, unknown>>): string | undefined {
  return typeof group.matcher === 'string' ? group.matcher : undefined;
}

/** The command of each handler a matcher group holds, whatever else it holds. */
function commandsOf(group: Readonly<Record<string, unknown>>): readonly string[] {
  const handlers: readonly unknown[] = Array.isArray(group.hooks) ? group.hooks : [];
  return handlers.flatMap((handler) =>
    isRecord(handler) && typeof handler.command === 'string' ? [handler.command] : [],
  );
}

/** The entry a recorded JSON entry holds, or `undefined` for one this plugin does not write. */
function recordedEntry(recorded: JsonEntry): RecordedEntry | undefined {
  const [member, event, deeper] = recorded.pointer;
  const { value } = recorded;
  if (
    member !== hooksMember ||
    !isAgentHookEvent(event) ||
    deeper !== undefined ||
    !isRecord(value)
  ) {
    return undefined;
  }
  return { event, matcher: matcherOf(value), commands: commandsOf(value), value, recorded };
}

/** What tells that a command runs this application: its words, and its program file's name. */
interface Program {
  readonly line: string;
  readonly name: string;
}

/** The place of the program's file in `host.program`: a runtime may stand before a script. */
const lastWord = -1;

function programOf(host: Host): Program {
  const words = shownProgram(host);
  return { line: commandLine(words), name: basename(words.at(lastWord) ?? '') };
}

/** Whether a word, its quotes taken out, is the program file's name or a path that ends in it. */
function namesProgram(word: string, { name }: Program): boolean {
  const bare = word.replaceAll(/["']/gu, '');
  return bare === name || bare.endsWith(`/${name}`);
}

/** Whether a command is a recorded one with more around it, or one that runs this application. */
function isOwnCommand(command: string, recorded: HookEntry, program: Program): boolean {
  return (
    recorded.commands.some((own) => command.includes(own)) ||
    command.includes(program.line) ||
    command.split(' ').some((word) => namesProgram(word, program))
  );
}

/** What a changed copy is judged against: the program, and this version's entry when it has one. */
interface Judged {
  readonly program: Program;
  readonly declared: HookEntry | undefined;
}

/**
 * Whether an event's items hold a copy of a recorded entry the operator changed: none equals the
 * recorded entry, and one with its matcher, other than this version's own, runs this application.
 */
function holdsChangedCopy(
  items: readonly unknown[],
  recorded: HookEntry,
  { declared, program }: Judged,
): boolean {
  return (
    !holdsEqual(items, recorded) &&
    items.some(
      (item) =>
        isRecord(item) &&
        matcherOf(item) === recorded.matcher &&
        Object.hasOwn(item, 'matcher') === (recorded.matcher !== undefined) &&
        !equalJson(item, declared?.value) &&
        commandsOf(item).some((command) => isOwnCommand(command, recorded, program)),
    )
  );
}

/** Whether an event's items hold one equal to an entry. */
function holdsEqual(items: readonly unknown[], { value }: HookEntry): boolean {
  return items.some((item) => equalJson(item, value));
}

export {
  declaredEntries,
  holdsChangedCopy,
  holdsEqual,
  hooksMember,
  programOf,
  recordedEntry,
  sameName,
};
export type { HookEntry, Judged, RecordedEntry };
