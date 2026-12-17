/*
 * The install result: Loom's members, the author's members merged after them, and the rows of the
 * install text view.
 */
import { escapeControlCharacters, nowrap, width } from '@loomcli/core';
import type { ViewContext } from '@loomcli/core';

import { localizedNotes, phrasedNotes } from '../phrased-notes.js';
import type { Installed } from './children.js';
import { servicePhrase } from './phrases.js';
import { logRows, outputRows } from './status.js';
import type { ServiceInstall, ServiceInstallResult, ServiceStatus } from './types.js';

/**
 * Every member name `ServiceInstall` declares, present or omitted. The record's type makes a member
 * the type gains and this list misses a compile error.
 */
const reservedMembers: Readonly<Record<keyof ServiceInstall, true>> = {
  activation: true,
  label: true,
  logs: true,
  manager: true,
  notes: true,
  output: true,
  pid: true,
  running: true,
  session: true,
  statusCommand: true,
  unit: true,
  written: true,
};

/** Loom's install result, its members in the order the type lists them. */
function installOf(
  installed: Installed,
  destinations: { readonly logs: ServiceStatus['logs']; readonly output: ServiceStatus['output'] },
  command: string,
): ServiceInstall {
  const { activation, prepared, reading, session, written } = installed;
  const { label, unit } = prepared.service;
  const { logs, output } = destinations;
  return {
    label,
    unit,
    manager: prepared.backend.name,
    written,
    activation,
    running: reading?.running ?? false,
    ...(reading?.pid === undefined ? {} : { pid: reading.pid }),
    ...(session.session === undefined ? {} : { session: session.session }),
    notes: phrasedNotes(session.notes),
    ...(output === undefined ? {} : { output }),
    ...(logs === undefined ? {} : { logs }),
    statusCommand: command,
  };
}

/** Whether `key` names a member of Loom's install result. */
function isReserved(key: string): boolean {
  return Object.hasOwn(reservedMembers, key);
}

/**
 * Loom's result with the author's members after it, one level deep. A reserved key the author
 * returns is dropped, so Loom's value stands even where Loom omits the member.
 */
function mergeInstall(result: ServiceInstall, extras: unknown): ServiceInstallResult {
  if (typeof extras !== 'object' || extras === null) {
    return { ...result };
  }
  const added = Object.entries(extras).filter(([key]) => !isReserved(key));
  return { ...result, ...Object.fromEntries(added) };
}

/** The spaces between the longest row name and every row's value. */
const gutter = 2;

/** The rows' indent under the headline. */
const indent = '  ';

/** An author's member that prints as a text row: a string, a number, or a boolean. */
function scalarText(value: unknown): string | undefined {
  if (typeof value === 'string') {
    return value;
  }
  return typeof value === 'number' || typeof value === 'boolean' ? String(value) : undefined;
}

/** The author's members that print as rows, by key in the order the result holds them. */
function extraRows(result: ServiceInstallResult): (readonly [string, string])[] {
  return Object.entries(result).flatMap(([key, value]): (readonly [string, string])[] => {
    const text = isReserved(key) ? undefined : scalarText(value);
    return text === undefined ? [] : [[key, text]];
  });
}

/**
 * The install text view: the headline, then `unit`, `output`, each `log`, each `note`, each scalar
 * member the author added, and `next`, the names padded to the longest name plus two spaces. Loom's
 * words and paths are escaped and paths kept whole; the author's names and values are printed as
 * the author gives them, as a probe's rows are.
 */
function installText(result: Readonly<ServiceInstallResult>, context: ViewContext): string {
  const { localize, style } = context;
  const quoted = (text: string) => style.escape(escapeControlCharacters(text));
  const atLogin = result.activation === 'at-login';
  const headline = atLogin
    ? servicePhrase('installedAtLogin', result.label)
    : servicePhrase('installedStarted', result.label, result.pid);
  const unitRow = localize(servicePhrase('installedUnitRow', result.unit, result.written));
  const rows: (readonly [string, string])[] = [
    [localize(servicePhrase('unitLabel')), nowrap(style.escape(unitRow))],
    ...outputRows(result.output, style, localize),
    ...logRows(result.logs, style, localize),
    ...localizedNotes(result.notes, context).map((note): readonly [string, string] => [
      localize(servicePhrase('noteLabel')),
      quoted(note),
    ]),
    ...extraRows(result),
    [
      localize(servicePhrase('nextLabel')),
      style.escape(localize(servicePhrase('installedNext', result.statusCommand, atLogin))),
    ],
  ];
  // A translated label may hold wide characters, so the names pad by display width, not length.
  const column = Math.max(...rows.map(([name]) => width(name))) + gutter;
  const lines = rows.map(
    ([name, value]) => `${indent}${name}${' '.repeat(column - width(name))}${value}`,
  );
  return `${[style.escape(localize(headline)), ...lines].join('\n')}\n`;
}

export { installOf, installText, mergeInstall };
