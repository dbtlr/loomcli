/**
 * The result transforms `--fields` sets: each keeps the named top-level keys of an object, in the
 * order the operator named them, and prints any other value unchanged. The action has already run
 * when a transform sees its result, so a field the output does not hold and a value that holds no
 * fields are each a warning and never a failure. The value form reads a whole value, an object or
 * an array of objects; the row form reads one row at a time and judges the named fields against the
 * first row alone.
 *
 * Both forms judge and pick from what `toJSON` returns, under the key the selected view passes it, as
 * `JSON.stringify` reads a value. A value that holds no fields is returned as it arrived, so the view
 * prints the bytes it prints without `--fields`.
 */
import { InputError, phrasedIssue, reportedSpelling } from '@loomcli/core';
import type { MiddlewareContext, Phrase, ResultTransform } from '@loomcli/core';

import { isRecord } from '../plain-data.js';
import type { FieldlessKind } from './messages.js';
import { splitFields } from './names.js';
import { formatPhrase } from './phrases.js';

/** The length of a list that holds nothing. */
const EMPTY = 0;

/** The index of the first row, the one that decides which fields are known. */
const FIRST_ROW = 0;

/** How far the row index moves with each row. */
const NEXT_ROW = 1;

/**
 * The fields every occurrence of `--fields` names, in order, each name once. The option is
 * hook-declared, so its value is unknown to the types, and a list of strings is what it holds.
 */
function requestedFields(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const names = value.filter((each) => typeof each === 'string').flatMap(splitFields);
  return [...new Set(names)];
}

/**
 * How a `--fields` failure or warning names the option and `--format`: by their spellings on an
 * argv run, and by their public names in an invocation by name, which types no spelling, as core's
 * own problems name an option there. Each follows the name the application gave the option.
 */
interface Spellings {
  readonly fields: string;
  readonly format: string;
  /** The public name of `--fields`, which a problem's `input` carries on either run. */
  readonly name: string;
}

/** The names a run's refusal and warnings use for the two options. */
function spellingsOf(context: Pick<MiddlewareContext, 'invokedBy' | 'ownOption'>): Spellings {
  const named = (declared: 'fields' | 'format') => {
    const node = context.ownOption(declared);
    // The formatter attached both options wherever it reads `--fields`, so a node is always there.
    const name = node?.name ?? declared;
    return { name, shown: node && context.invokedBy === 'argv' ? reportedSpelling(node) : name };
  };
  const fields = named('fields');
  return { fields: fields.shown, format: named('format').shown, name: fields.name };
}

/**
 * The usage failure `--fields` raises before the action runs, with the sentence as the option's
 * one issue.
 */
function fieldsFailure(sentence: Phrase, spellings: Spellings): InputError {
  return new InputError(sentence, [
    {
      input: { global: false, kind: 'option', name: spellings.name },
      issues: [phrasedIssue(sentence)],
      reason: 'invalid',
      spelling: spellings.fields,
    },
  ]);
}

/** The kind of a value that holds no fields, as the warning names it. */
function kindOf(value: unknown): FieldlessKind {
  if (Array.isArray(value)) {
    return 'array';
  }
  if (value === null) {
    return 'null';
  }
  switch (typeof value) {
    case 'boolean': {
      return 'boolean';
    }
    case 'number': {
      return 'number';
    }
    case 'string': {
      return 'string';
    }
    default: {
      return 'other';
    }
  }
}

/** The warnings about the keys the named fields are judged against, for a value or a first row. */
interface Judgment {
  readonly none: 'noFieldsHeld' | 'noRowFieldsHeld';
  readonly unknown: 'unknownFields' | 'unknownRowFields';
}

const valueJudgment: Judgment = { none: 'noFieldsHeld', unknown: 'unknownFields' };
const rowJudgment: Judgment = { none: 'noRowFieldsHeld', unknown: 'unknownRowFields' };

/** What one `--fields` selection reads: the named fields, and where its warnings go. */
interface Selection {
  readonly fields: readonly string[];
  /** The name the warnings give the option. */
  readonly spelling: string;
  readonly warn: (sentence: Phrase) => void;
  /** Whether the view writes the result as one document, where `toJSON` reads an element's index. */
  readonly indexed: boolean;
}

/** The key `toJSON` reads for a whole value, and for a line of its own. */
const NO_KEY = '';

/**
 * A value as `JSON.stringify` reads it under `key`: what its `toJSON` returns, when it has one. Core
 * keeps a private helper that does the same for the objects in a log call's fields.
 */
function jsonOf(value: unknown, key: string): unknown {
  if ((typeof value !== 'object' || value === null) && typeof value !== 'function') {
    return value;
  }
  const toJSON: unknown = Reflect.get(value, 'toJSON');
  return typeof toJSON === 'function' ? Reflect.apply(toJSON, value, [key]) : value;
}

/** One value the run emits, beside what `toJSON` makes of it. */
interface Read {
  readonly value: unknown;
  readonly json: unknown;
}

/** Warns when a named field is in no key of `held`, listing the keys `held` holds. */
function judge(selection: Selection, held: ReadonlySet<string>, judgment: Judgment): void {
  const unknown = selection.fields.filter((field) => !held.has(field));
  if (unknown.length === EMPTY) {
    return;
  }
  selection.warn(
    held.size === EMPTY
      ? formatPhrase(judgment.none, selection.spelling, unknown)
      : formatPhrase(judgment.unknown, selection.spelling, unknown, [...held]),
  );
}

/** The named fields of one object, in the order named; a field it lacks is left out. */
function pick(fields: readonly string[], record: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    fields.filter((field) => Object.hasOwn(record, field)).map((field) => [field, record[field]]),
  );
}

/**
 * Keeps the named fields of an object and returns any other value as it arrived, with one warning
 * for the first such value a run meets.
 */
function picker({ fields, spelling, warn }: Selection): (read: Read) => unknown {
  let warned = false;
  return ({ value, json }) => {
    if (isRecord(json)) {
      return pick(fields, json);
    }
    if (!warned) {
      warned = true;
      warn(formatPhrase('fieldsNeedObjects', spelling, kindOf(json)));
    }
    return value;
  };
}

/** Warns about the named fields against the keys any of `values` holds, when one is an object. */
function judgeElements(selection: Selection, values: readonly unknown[]): void {
  const records = values.filter(isRecord);
  if (records.length > EMPTY) {
    judge(selection, new Set(records.flatMap((record) => Object.keys(record))), valueJudgment);
  }
}

/**
 * Each element of an array beside what its `toJSON` returns, which reads the element's index when
 * `indexed`. The copy is a plain array, because `map` on an array subclass makes that subclass, whose
 * `toJSON` the view would apply again. A hole stays a hole, because the `jsonl` view skips one and
 * refuses the `undefined` that `Array.from` puts in its place.
 */
function readElements(array: readonly unknown[], indexed: boolean): Read[] {
  const elements: Read[] = [];
  elements.length = array.length;
  array.forEach((value, index) => {
    elements[index] = { json: jsonOf(value, indexed ? String(index) : NO_KEY), value };
  });
  return elements;
}

/**
 * The transform over a value result: an object keeps the named fields, and an array keeps them in
 * each element, judged against the keys any element holds. An array that holds no object, an empty
 * one included, has no keys to judge. An array that `toJSON` returns for another value stays behind
 * a `toJSON`, so `jsonl` still writes it as one line.
 */
function valueFields(selection: Selection): ResultTransform {
  const kept = picker(selection);
  return (value) => {
    // The `jsonl` view splits an array into its lines without applying the array's own `toJSON`.
    const json = !selection.indexed && Array.isArray(value) ? value : jsonOf(value, NO_KEY);
    if (!Array.isArray(json)) {
      judgeElements(selection, [json]);
      return kept({ json, value });
    }
    const returned = !Array.isArray(value);
    const elements = readElements(json, returned || selection.indexed);
    judgeElements(
      selection,
      elements.map((element) => element.json),
    );
    const picked = elements.map(kept);
    return returned ? { toJSON: () => picked } : picked;
  };
}

/**
 * The transform over a rows result, which core calls with one row at a time, as each arrives under a
 * row view and once the source has ended under a whole view: the first row decides which fields are
 * known, so a later row that lacks one leaves it out.
 */
function rowFields(selection: Selection): ResultTransform {
  const kept = picker(selection);
  let index = FIRST_ROW;
  return (row) => {
    const json = jsonOf(row, selection.indexed ? String(index) : NO_KEY);
    if (index === FIRST_ROW && isRecord(json)) {
      judge(selection, new Set(Object.keys(json)), rowJudgment);
    }
    index += NEXT_ROW;
    return kept({ json, value: row });
  };
}

export { fieldsFailure, requestedFields, rowFields, spellingsOf, valueFields };
export type { Spellings };
