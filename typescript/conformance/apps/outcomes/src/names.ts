import { escapeControlCharacters, EX_DATAERR, FatalError, style, translate } from '@loomcli/core';
import type { Content, ContentOption, Log } from '@loomcli/core';

/** A JSON array whose items are all strings. */
function isNameList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

/** A list counts its positions from 1. */
const FIRST_POSITION = 1;

/** One name in the list and its place in it, counted from 1. */
export interface Name {
  name: string;
  position: number;
}

/** Every Command that reads the list declares this one source. */
export const namesInput = {
  description: 'The names to read, as a JSON array. Omit it to read piped text.',
  required: true,
  short: 'f',
  stdin: true,
  type: 'content',
} satisfies ContentOption;

/** Text that is not JSON. The data was read and its syntax is wrong, so it exits with `EX_DATAERR`. */
export class InvalidJsonError extends FatalError {
  static override readonly code = 'invalid-json';
  static override readonly exitCode = EX_DATAERR;

  constructor(options?: ErrorOptions) {
    super('The names are not valid JSON. Correct the syntax, or supply another file.', options);
    this.name = 'InvalidJsonError';
  }
}

/** `JSON.parse` throws a `SyntaxError`, and no action catches it, so the translator words it. */
export const invalidJson = translate(
  SyntaxError,
  (error) => new InvalidJsonError({ cause: error }),
);

/** A name the list does not hold. The operator's value enters marked text, so it is escaped here. */
export class NameNotFoundError extends FatalError {
  static override readonly code = 'name-not-found';
  static override readonly exitCode = EX_DATAERR;

  constructor(name: string) {
    super(
      `Name not found: "${style.escape(escapeControlCharacters(name))}". Run outcomes to list the names.`,
    );
    this.name = 'NameNotFoundError';
  }
}

/** What a reading action hands over: its source and the log that names it. */
export interface NamesReading {
  readonly options: { readonly file: Content };
  readonly log: Log;
}

/** Names the source at `-v`, counts the names at `-vv`, and returns the list in order. */
export async function readNames({ log, options }: NamesReading): Promise<Name[]> {
  const { file } = options;
  if (file.kind === 'stdin') {
    log.debug('Reading stdin.');
  } else {
    log.debug('Reading {file}.', { file: file.name });
  }
  const parsed: unknown = JSON.parse(await file.text());
  if (!isNameList(parsed)) {
    throw new FatalError(
      'Expected a JSON array of names. Supply a file that holds one, or pipe one to stdin.',
    );
  }
  log.trace('Read {count} names.', { count: parsed.length });
  return parsed.map((name, index) => ({ name, position: index + FIRST_POSITION }));
}
