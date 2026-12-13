import { scanJson } from '@loom/json';

import { withoutByteOrderMark } from './byte-order-mark.js';

/*
 * Adds one key under `paths` to the text of a configuration file that reads as JSON with comments,
 * keeping every byte of the file around it: its comments, its other keys and their order, its
 * indentation, and its line endings. `loom init` writes `paths.skillRoot` this way, under ADR-0228,
 * the one key it writes into a file the author may hold.
 */

/**
 * One member of an object as the scan placed it: its key, where its value ends, and the value's
 * span when it is an object.
 */
interface Member {
  readonly key: string;
  readonly object: ObjectSpan | undefined;
  readonly valueEnd: number;
}

/** An object as the scan placed it: its opening and closing braces and its members. */
interface ObjectSpan {
  readonly close: number;
  readonly members: readonly Member[];
  readonly open: number;
}

/** A blanked text being read: comments and trailing commas are spaces, so offsets match the file. */
interface Reader {
  index: number;
  readonly text: string;
}

const whitespace = /[ \t\r\n]/u;

/** Moves past whitespace. */
function skipSpace(reader: Reader) {
  while (whitespace.test(reader.text[reader.index] ?? '')) {
    reader.index += 1;
  }
}

/** Moves past a string, whose opening quote is at the index, and returns its value. */
function readString(reader: Reader): string {
  const start = reader.index;
  reader.index += 1;
  while (reader.text[reader.index] !== '"') {
    reader.index += reader.text[reader.index] === '\\' ? 2 : 1;
  }
  reader.index += 1;
  // The scan judged the text as JSON, so the slice is one JSON string.
  return String(JSON.parse(reader.text.slice(start, reader.index)));
}

/** Moves past one value of any kind, and returns its span when it is an object. */
function readValue(reader: Reader): ObjectSpan | undefined {
  const character = reader.text[reader.index];
  if (character === '{') {
    return readObject(reader);
  }
  if (character === '[') {
    reader.index += 1;
    skipSpace(reader);
    while (reader.text[reader.index] !== ']') {
      readValue(reader);
      skipSpace(reader);
      if (reader.text[reader.index] === ',') {
        reader.index += 1;
        skipSpace(reader);
      }
    }
    reader.index += 1;
    return undefined;
  }
  if (character === '"') {
    readString(reader);
    return undefined;
  }
  while (/[^\s,\]}]/u.test(reader.text[reader.index] ?? ' ')) {
    reader.index += 1;
  }
  return undefined;
}

/** Moves past an object, whose opening brace is at the index, and returns its span. */
function readObject(reader: Reader): ObjectSpan {
  const open = reader.index;
  reader.index += 1;
  const members: Member[] = [];
  skipSpace(reader);
  while (reader.text[reader.index] !== '}') {
    const key = readString(reader);
    skipSpace(reader);
    // The colon.
    reader.index += 1;
    skipSpace(reader);
    const object = readValue(reader);
    members.push({ key, object, valueEnd: reader.index });
    skipSpace(reader);
    if (reader.text[reader.index] === ',') {
      reader.index += 1;
      skipSpace(reader);
    }
  }
  const close = reader.index;
  reader.index += 1;
  return { close, members, open };
}

/** The whitespace that opens the line holding an index. */
function lineIndent(text: string, index: number): string {
  const start = text.lastIndexOf('\n', index - 1) + 1;
  return /^[ \t]*/u.exec(text.slice(start))?.[0] ?? '';
}

/** Where a key, value, and the layout around them go into one object. */
interface Insertion {
  readonly blank: string;
  readonly key: string;
  readonly newline: string;
  readonly span: ObjectSpan;
  readonly text: string;
  readonly unit: string;
  readonly value: (indent: string, inline: boolean) => string;
}

/**
 * The text with a member added at the end of an object. A member on the last member's line, as in
 * `{ "source": "lib" }`, stays on that line; otherwise the member takes a line of its own after the
 * last member's line, so a comment that closes that line stays with its member.
 */
function insertMember(insertion: Insertion): string {
  const { blank, key, newline, span, text, unit } = insertion;
  const name = JSON.stringify(key);
  const last = span.members.at(-1);
  if (last === undefined) {
    const indent = `${lineIndent(text, span.open)}${unit}`;
    const inner = text.slice(span.open + 1, span.close);
    const member = `${name}: ${insertion.value(indent, false)}`;
    if (inner.trim() === '') {
      const closing = lineIndent(text, span.open);
      return `${text.slice(0, span.open + 1)}${newline}${indent}${member}${newline}${closing}${text.slice(span.close)}`;
    }
    return `${text.slice(0, span.open + 1)}${newline}${indent}${member}${text.slice(span.open + 1)}`;
  }
  const between = blank.slice(last.valueEnd, span.close);
  /*
   * The trailing comma the file holds after the last member, which the scan blanked to a space: the
   * first comma outside a comment. Only whitespace, comments, and that comma follow the last value.
   */
  const commaOffset = text
    .slice(last.valueEnd, span.close)
    .replaceAll(/\/\/[^\n]*|\/\*[\s\S]*?\*\//gu, (comment) => ' '.repeat(comment.length))
    .indexOf(',');
  const lineBreak = between.indexOf('\n');
  if (lineBreak === -1) {
    const member = `${name}: ${insertion.value('', true)}`;
    if (commaOffset === -1) {
      return `${text.slice(0, last.valueEnd)}, ${member}${text.slice(last.valueEnd)}`;
    }
    const at = last.valueEnd + commaOffset + 1;
    return `${text.slice(0, at)} ${member}${text.slice(at)}`;
  }
  const indent = lineIndent(text, last.valueEnd);
  const member = `${name}: ${insertion.value(indent, false)}`;
  const lineEnd =
    last.valueEnd + lineBreak - (text[last.valueEnd + lineBreak - 1] === '\r' ? 1 : 0);
  const added = `${text.slice(0, lineEnd)}${newline}${indent}${member}${text.slice(lineEnd)}`;
  // A comma on a later line would follow the new member, so the last value takes one of its own.
  return commaOffset === -1 || commaOffset > lineBreak
    ? `${added.slice(0, last.valueEnd)},${added.slice(last.valueEnd)}`
    : added;
}

/** The indentation one level adds in the file, read from its first member, or two spaces. */
function indentUnit(text: string, span: ObjectSpan, blank: string): string {
  const first = span.members[0];
  if (first === undefined) {
    return '  ';
  }
  const keyStart = blank.indexOf('"', span.open);
  const inner = lineIndent(text, keyStart);
  const outer = lineIndent(text, span.open);
  return inner.length > outer.length && inner.startsWith(outer) ? inner.slice(outer.length) : '  ';
}

/**
 * The text of a configuration file with `paths.<key>` set to a string, or `undefined` when the text
 * holds no JSON object. The key goes at the end of `paths`, which is added at the end of the file's
 * object when the file has none. The caller adds the key only where the file lacks it.
 */
export function withPathKey(source: string, key: string, value: string): string | undefined {
  const body = withoutByteOrderMark(source);
  const mark = source.slice(0, source.length - body.length);
  const scan = scanJson(body, 'comments');
  if (!('json' in scan)) {
    return undefined;
  }
  const blank = scan.json;
  const reader: Reader = { index: 0, text: blank };
  skipSpace(reader);
  if (blank[reader.index] !== '{') {
    return undefined;
  }
  const top = readObject(reader);
  const newline = body.includes('\r\n') ? '\r\n' : '\n';
  const unit = indentUnit(body, top, blank);
  const encoded = JSON.stringify(value);
  const paths = top.members.find((member) => member.key === 'paths')?.object;
  const text =
    paths === undefined
      ? insertMember({
          blank,
          key: 'paths',
          newline,
          span: top,
          text: body,
          unit,
          value: (indent, inline) =>
            inline
              ? `{ ${JSON.stringify(key)}: ${encoded} }`
              : `{${newline}${indent}${unit}${JSON.stringify(key)}: ${encoded}${newline}${indent}}`,
        })
      : insertMember({
          blank,
          key,
          newline,
          span: paths,
          text: body,
          unit,
          value: () => encoded,
        });
  return `${mark}${text}`;
}
