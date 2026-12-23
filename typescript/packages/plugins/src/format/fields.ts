/**
 * The result transforms `--fields` sets: each keeps the named top-level keys of an object, in the
 * order the operator named them, and prints any other value unchanged. The action has already run
 * when a transform sees its result, so a field the output does not hold and a value that holds no
 * fields are each a warning and never a failure. The value form reads a whole value, an object or
 * an array of objects; the row form reads one row at a time and judges the named fields against the
 * first row alone.
 */
import { InputError, phrasedIssue } from '@loomcli/core';
import type { Phrase, ResultTransform } from '@loomcli/core';

import { isRecord } from '../plain-data.js';
import type { FieldlessKind } from './messages.js';
import { splitFields } from './names.js';
import { formatPhrase } from './phrases.js';

/** The length of a list that holds nothing. */
const EMPTY = 0;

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
 * argv run, and by their declared names in an invocation by name, which types no spelling, as
 * core's own problems name an option there.
 */
interface Spellings {
  readonly fields: string;
  readonly format: string;
}

/** The spellings a run's refusal and warnings name the two options by. */
function spellingsOf(invokedBy: 'argv' | 'name'): Spellings {
  return invokedBy === 'name'
    ? { fields: 'fields', format: 'format' }
    : { fields: '--fields', format: '--format' };
}

/**
 * The usage failure `--fields` raises before the action runs, with the sentence as the option's
 * one issue.
 */
function fieldsFailure(sentence: Phrase, spellings: Spellings): InputError {
  return new InputError(sentence, [
    {
      input: { global: false, kind: 'option', name: 'fields' },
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
 * Keeps the named fields of an object and returns any other value as it is, with one warning for
 * the first such value a run meets.
 */
function picker({ fields, spelling, warn }: Selection): (value: unknown) => unknown {
  let warned = false;
  return (value) => {
    if (isRecord(value)) {
      return pick(fields, value);
    }
    if (!warned) {
      warned = true;
      warn(formatPhrase('fieldsNeedObjects', spelling, kindOf(value)));
    }
    return value;
  };
}

/**
 * The transform over a value result: an object keeps the named fields, and an array keeps them in
 * each element, judged against the keys any element holds. An array that holds no object, an empty
 * one included, has no keys to judge.
 */
function valueFields(selection: Selection): ResultTransform {
  const kept = picker(selection);
  return (value) => {
    const records = (Array.isArray(value) ? value : [value]).filter(isRecord);
    if (records.length > EMPTY) {
      judge(selection, new Set(records.flatMap((record) => Object.keys(record))), valueJudgment);
    }
    return Array.isArray(value) ? value.map(kept) : kept(value);
  };
}

/**
 * The transform over a rows result, which core calls with one row at a time, as each arrives under a
 * row view and once the source has ended under a whole view: the first row decides which fields are
 * known, so a later row that lacks one leaves it out.
 */
function rowFields(selection: Selection): ResultTransform {
  const kept = picker(selection);
  let judged = false;
  return (row) => {
    if (!judged) {
      judged = true;
      if (isRecord(row)) {
        judge(selection, new Set(Object.keys(row)), rowJudgment);
      }
    }
    return kept(row);
  };
}

export { fieldsFailure, requestedFields, rowFields, spellingsOf, valueFields };
export type { Spellings };
