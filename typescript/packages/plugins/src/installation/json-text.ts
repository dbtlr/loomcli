/**
 * The text edits of a JSON file the operator owns: an item added to, replaced in, or removed from
 * the one array a pointer leads to, with every byte outside the change kept. The text is strict
 * JSON whose members on the pointer's way are objects and whose member at its end is an array or
 * absent, which the caller has checked.
 */
import { childrenAt, textStart } from '@loom/json';
import type { Children, Item, Member } from '@loom/json';

import { isRecord } from '../plain-data.js';

const none = 0;
const firstLine = 0;
const last = -1;

/** The width of a bracket, and the depth a container's children sit below it. */
const one = 1;

/** What an indented line begins with when no line of the file is indented. */
const defaultIndent = '  ';

const lineFeed = '\n';
const anyLineBreak = /\r\n|\r|\n/u;
const indentedLine = /^[\t ]+(?=[^\t ])/u;
const leadingTabs = /^\t*/u;

/** Whether two JSON values are equal: objects by their members, arrays item by item. */
function equalJson(first: unknown, second: unknown): boolean {
  if (Array.isArray(first) && Array.isArray(second)) {
    return (
      first.length === second.length &&
      first.every((item: unknown, index) => equalJson(item, second[index]))
    );
  }
  if (isRecord(first) && isRecord(second)) {
    const names = Object.keys(first);
    return (
      names.length === Object.keys(second).length &&
      names.every((name) => Object.hasOwn(second, name) && equalJson(first[name], second[name]))
    );
  }
  return first === second;
}

/** The value a member holds, the last one of its name as a parser reads it, or none. */
function memberOf(container: Children, name: string): Member | undefined {
  if (container.kind !== 'object') {
    throw new TypeError(`The pointer passes through a value that is not an object at "${name}".`);
  }
  return new Map(container.children.map((child) => [child.name, child])).get(name);
}

/** The container that opens at an offset, which the caller checked is one. */
function containerAt(text: string, start: number): Children {
  const container = childrenAt(text, start);
  if (container === undefined) {
    throw new TypeError('The pointer passes through a value that holds no other.');
  }
  return container;
}

/** The innermost container on the pointer's way that the text holds, and the names it lacks. */
interface Place {
  readonly container: Children;
  readonly depth: number;
  readonly missing: readonly string[];
}

/** Follows the pointer through the text as far as its members are there. */
function locate(text: string, pointer: readonly string[]): Place {
  let container = containerAt(text, textStart);
  for (const [depth, name] of pointer.entries()) {
    const member = memberOf(container, name);
    if (member === undefined) {
      return { container, depth, missing: pointer.slice(depth) };
    }
    container = containerAt(text, member.value);
  }
  return { container, depth: pointer.length, missing: [] };
}

/** The spans of the items equal to `value` in the array at the pointer, none when it is absent. */
function matches(text: string, pointer: readonly string[], value: unknown): readonly Item[] {
  const { container, missing } = locate(text, pointer);
  return missing.length === none
    ? container.children.filter(({ end, value: from }) =>
        equalJson(JSON.parse(text.slice(from, end)), value),
      )
    : [];
}

/** Whether the array at the pointer holds an item equal to `value`. */
function holdsItem(text: string, pointer: readonly string[], value: unknown): boolean {
  return matches(text, pointer, value).length > none;
}

/** How a file breaks and indents its lines, which every edit of one run writes in. */
interface Layout {
  /** The line break and the indentation of a line at a depth. */
  readonly line: (depth: number) => string;
  /** A value as `JSON.stringify` writes it, its lines indented to the depth it sits at. */
  readonly write: (value: unknown, depth: number) => string;
}

/** How the file breaks and indents its lines: by its first line break and first indented line. */
function layoutOf(text: string): Layout {
  const lines = text.split(anyLineBreak);
  const indented = lines.map((line) => indentedLine.exec(line)?.at(firstLine));
  const indent = indented.find((space) => space !== undefined) ?? defaultIndent;
  const lineBreak = anyLineBreak.exec(text)?.at(firstLine) ?? lineFeed;
  return {
    line: (depth: number) => `${lineBreak}${indent.repeat(depth)}`,
    write: (value: unknown, depth: number) =>
      JSON.stringify(value, undefined, '\t')
        .split(lineFeed)
        .map((line, index) => {
          const inner = leadingTabs.exec(line)?.at(firstLine)?.length ?? none;
          const own = line.slice(inner);
          return index === firstLine ? own : `${indent.repeat(depth + inner)}${own}`;
        })
        .join(lineBreak),
  };
}

/** The text with one span of it replaced. */
const splice = (
  text: string,
  { end, start }: Pick<Item, 'end' | 'start'>,
  replacement: string,
): string => `${text.slice(textStart, start)}${replacement}${text.slice(end)}`;

/** The span between a container's brackets. */
const insideOf = ({ end, start }: Children) => ({ end: end - one, start: start + one });

/** Adds `value` as the last item of the array at the pointer, creating each member it lacks. */
function appendItem(
  text: string,
  pointer: readonly string[],
  { layout = layoutOf(text), value }: { readonly layout?: Layout; readonly value: unknown },
): string {
  const { container, depth, missing } = locate(text, pointer);
  const [name, ...inner] = missing;
  const nested = inner.reduceRight<unknown>((held, member) => ({ [member]: held }), [value]);
  const child =
    name === undefined
      ? layout.write(value, depth + one)
      : `${JSON.stringify(name)}: ${layout.write(nested, depth + one)}`;
  const before = container.children.at(last);
  if (before !== undefined) {
    return splice(
      text,
      { end: before.end, start: before.end },
      `,${layout.line(depth + one)}${child}`,
    );
  }
  const inside = `${layout.line(depth + one)}${child}${layout.line(depth)}`;
  return splice(text, insideOf(container), inside);
}

/** Replaces each item equal to `prior` in the array at the pointer with `value`, where it stands. */
function replaceItems(
  text: string,
  pointer: readonly string[],
  {
    layout = layoutOf(text),
    prior,
    value,
  }: { readonly layout?: Layout; readonly prior: unknown; readonly value: unknown },
): string {
  const written = layout.write(value, pointer.length + one);
  return matches(text, pointer, prior).reduceRight(
    (edited, item) => splice(edited, item, written),
    text,
  );
}

/** The span that removes one item with the comma that separated it from the item beside it. */
function removalOf(container: Children, item: Item): Pick<Item, 'end' | 'start'> {
  const { children } = container;
  const index = children.findIndex(({ start }) => start === item.start);
  const before = index === none ? undefined : children[index - one];
  if (before !== undefined) {
    return { end: item.end, start: before.end };
  }
  const after = children[index + one];
  return after === undefined ? insideOf(container) : { end: after.start, start: item.start };
}

/** Removes each item equal to `prior` from the array at the pointer; the array stays. */
function removeItems(text: string, pointer: readonly string[], prior: unknown): string {
  const [item] = matches(text, pointer, prior);
  if (item === undefined) {
    return text;
  }
  const rest = splice(text, removalOf(locate(text, pointer).container, item), '');
  return removeItems(rest, pointer, prior);
}

export { appendItem, equalJson, holdsItem, layoutOf, removeItems, replaceItems };
export type { Layout };
