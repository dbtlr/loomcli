/*
 * What the results of `install` and `status` share: the author's members merged after Loom's, and
 * the rows both text views print under their first line.
 */
import { width } from '@loomcli/core';

/**
 * Every member name a result of Loom's declares, present or omitted. The record's type makes a
 * member the type gains and the list misses a compile error.
 */
type ReservedMembers<Result> = Readonly<Record<keyof Result, true>>;

/** One row of a text view: its name and its value. */
type Row = readonly [name: string, value: string];

/**
 * Loom's result with the author's members after it, one level deep. A reserved key the author
 * returns is dropped, so Loom's value stands even where Loom omits the member.
 */
function mergeMembers<Result extends object>(
  result: Result,
  extras: unknown,
  reserved: ReservedMembers<Result>,
): Result & Readonly<Record<string, unknown>> {
  const members = typeof extras === 'object' && extras !== null ? Object.entries(extras) : [];
  const added = members.filter(([key]) => !Object.hasOwn(reserved, key));
  return { ...result, ...Object.fromEntries(added) };
}

/** An author's member that prints as a text row: a string, a number, or a boolean. */
function scalarText(value: unknown): string | undefined {
  if (typeof value === 'string') {
    return value;
  }
  return typeof value === 'number' || typeof value === 'boolean' ? String(value) : undefined;
}

/**
 * The author's members that print as rows, by key in the order the result holds them. Their names
 * and values are printed as the author gives them.
 */
function memberRows<Result extends object>(
  result: Result & Readonly<Record<string, unknown>>,
  reserved: ReservedMembers<Result>,
): Row[] {
  return Object.entries(result).flatMap(([key, value]): Row[] => {
    const text = Object.hasOwn(reserved, key) ? undefined : scalarText(value);
    return text === undefined ? [] : [[key, text]];
  });
}

/** The spaces between the longest row name and every row's value. */
const gutter = 2;

/** The rows' indent under the first line. */
const indent = '  ';

/** The first line, then each row indented, the names padded to the longest name plus two spaces. */
function rowsText(first: string, rows: readonly Row[]): string {
  // A translated label may hold wide characters, so the names pad by display width, not length.
  const column = Math.max(...rows.map(([name]) => width(name))) + gutter;
  const lines = rows.map(
    ([name, value]) => `${indent}${name}${' '.repeat(column - width(name))}${value}`,
  );
  return `${[first, ...lines].join('\n')}\n`;
}

export { memberRows, mergeMembers, rowsText };
export type { ReservedMembers, Row };
