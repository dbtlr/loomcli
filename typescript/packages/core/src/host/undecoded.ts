/*
 * The text the runtime could not decode. Node and Bun put U+FFFD in place of a byte outside UTF-8
 * before any code runs, so such a path or variable reads as text that can name another file, and as
 * a literal U+FFFD does. Linux keeps the bytes under `/proc/self`, where these functions read them
 * for text that holds U+FFFD. Elsewhere, and where they cannot be read, the text stands: macOS
 * refuses a file name outside UTF-8.
 */
import { isUtf8 } from 'node:buffer';
import { readFileSync, readlinkSync } from 'node:fs';

import type { UndecodedText } from './types.js';

const replacement = '\u{fffd}';
const start = 0;
const one = 1;
const hexadecimal = 16;
const separator = '\0';

/** How many bytes a character may take in UTF-8. */
// oxlint-disable-next-line eslint/no-magic-numbers
const widths = [1, 2, 3, 4];

/** What a read answers, or none where there is no `/proc` or the process may not read it. */
function attempted(read: () => Buffer): Buffer | undefined {
  try {
    return read();
  } catch {
    return undefined;
  }
}

/** Bytes as a sentence shows them: their text, with each byte outside UTF-8 as `\xFF`. */
function spelled(bytes: Buffer): string {
  let text = '';
  for (let at = start; at < bytes.length;) {
    const from = at;
    const width = widths.find((size) => isUtf8(bytes.subarray(from, from + size)));
    text +=
      width === undefined
        ? `\\x${bytes.readUInt8(at).toString(hexadecimal).toUpperCase()}`
        : bytes.toString('utf8', at, at + width);
    at += width ?? one;
  }
  return text;
}

/** The path of the running program, when its bytes are not UTF-8. */
function undecodedProgram(path: string): string | undefined {
  if (!path.includes(replacement)) {
    return undefined;
  }
  const bytes = attempted(() => readlinkSync('/proc/self/exe', { encoding: 'buffer' }));
  return bytes === undefined || isUtf8(bytes) ? undefined : spelled(bytes);
}

/** The bytes of each variable the process started with, by its name, one character to a byte. */
function startingEnvironment(): ReadonlyMap<string, Buffer> {
  // Latin-1 reads and writes each byte as one character, so splitting keeps every byte.
  const text = attempted(() => readFileSync('/proc/self/environ'))?.toString('latin1') ?? '';
  return new Map(
    text.split(separator).map((entry) => {
      const [name = ''] = entry.split('=', one);
      return [name, Buffer.from(entry.slice(name.length + one), 'latin1')];
    }),
  );
}

/**
 * The names of the variables whose bytes are not UTF-8. A variable counts only while it holds what
 * those bytes decode to, so one the application has set since is the application's own text.
 */
function undecodedVariables(env: Readonly<Record<string, string | undefined>>): readonly string[] {
  const replaced = Object.entries(env).filter(([, value]) => value?.includes(replacement));
  if (replaced.length === start) {
    return [];
  }
  const starting = startingEnvironment();
  return replaced.flatMap(([name, value]) => {
    const bytes = starting.get(name);
    return bytes !== undefined && !isUtf8(bytes) && bytes.toString('utf8') === value ? [name] : [];
  });
}

/**
 * What the runtime could not decode of the program's path and the environment the process itself
 * supplies, or none. A fact the caller replaced is left out, because its text is the caller's own.
 */
function undecodedText(own: {
  readonly env: Readonly<Record<string, string | undefined>> | undefined;
  readonly program: string | undefined;
}): UndecodedText | undefined {
  const program = own.program === undefined ? undefined : undecodedProgram(own.program);
  const variables = undecodedVariables(own.env ?? {});
  if (program === undefined && variables.length === start) {
    return undefined;
  }
  return Object.freeze({
    ...(program === undefined ? {} : { program }),
    variables: Object.freeze([...variables]),
  });
}

export { undecodedText };
