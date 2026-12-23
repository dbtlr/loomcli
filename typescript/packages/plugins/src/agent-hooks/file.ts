import { positionAt, scanJson } from '@loom/json';
/*
 * One agent's file as a child reads it: judged usable before anything is written, and then asked
 * for the items of an event. An item is never judged, whatever it holds.
 */
import { FatalError } from '@loomcli/core';

import { readJsonFile } from '../installation/files.js';
import { isRecord } from '../plain-data.js';
import { hooksMember } from './entry.js';
import { hooksPhrase } from './phrases.js';
import type { Child } from './wording.js';

/** Who reads a file, for the sentence of one it cannot use. */
interface Reader {
  readonly name: string;
  readonly child: Child;
  /** Whether the file is read for recorded entries alone, so a link whose file is gone holds none. */
  readonly recorded: boolean;
}

/** The items an event's array holds, none for an event the file lacks. */
type Items = (event: string) => readonly unknown[];

/** The JSON value of a file's text, or the refusal that names where the text breaks. */
function parsed({ child, name }: Reader, path: string, text: string): unknown {
  const scan = scanJson(text, 'strict');
  if ('offset' in scan) {
    const at = { path, ...positionAt(text, scan.offset) };
    throw new FatalError(hooksPhrase('agentFileInvalid', name, at, child));
  }
  return JSON.parse(text);
}

/** The text of an agent's file, none when it does not exist, or the refusal of one that holds none. */
function textOf({ child, name, recorded }: Reader, path: string): string | undefined {
  const read = readJsonFile(path);
  switch (read.kind) {
    case 'absent': {
      return undefined;
    }
    case 'not-file': {
      if (recorded && read.reason === 'link') {
        return undefined;
      }
      throw new FatalError(hooksPhrase('agentFileNotFile', name, path, child));
    }
    case 'unknown-encoding': {
      throw new FatalError(hooksPhrase('agentFileNotUtf8', name, path, child));
    }
    default: {
      return read.content.text;
    }
  }
}

/** The file's `hooks` member, an empty one when it has none, or the refusal of its shape. */
function hooksOf(reader: Reader, path: string): Readonly<Record<string, unknown>> {
  const { child, name } = reader;
  const text = textOf(reader, path);
  const settings = text === undefined ? {} : parsed(reader, path, text);
  if (!isRecord(settings)) {
    throw new FatalError(hooksPhrase('agentFileNotObject', name, path, child));
  }
  const hooks = Object.hasOwn(settings, hooksMember) ? settings[hooksMember] : {};
  if (!isRecord(hooks)) {
    throw new FatalError(hooksPhrase('hooksMemberNotObject', name, path, child));
  }
  return hooks;
}

/** Reads one file for the events a child acts on, or refuses one it cannot use. */
function readItems(reader: Reader, path: string, events: ReadonlySet<string>): Items {
  const hooks = hooksOf(reader, path);
  const items = new Map<string, readonly unknown[]>();
  for (const event of events) {
    const member = Object.hasOwn(hooks, event) ? hooks[event] : [];
    if (!Array.isArray(member)) {
      throw new FatalError(
        hooksPhrase('eventMemberNotArray', reader.name, { event, file: path }, reader.child),
      );
    }
    items.set(event, member);
  }
  return (event) => items.get(event) ?? [];
}

export { readItems };
export type { Items, Reader };
