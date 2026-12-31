/*
 * The operator sentences of the format plugin. `tests/message-voice.test.ts` holds
 * this module to the failure message voice.
 */
import { escapeControlCharacters } from '@loomcli/core';

import { shown } from '../wording.js';

const shownNames = (names: readonly string[]): string =>
  names.map(escapeControlCharacters).join(', ');

function formatIssue(names: readonly string[]): string {
  return `Supply one of ${shownNames(names)}.`;
}

/** The issue `--fields` reports for a value with an empty name, such as `name,` or `,`. */
const fieldsIssue = 'Supply field names separated by commas, such as name,size.';

/**
 * An option as a sentence names it, quoted and escaped: `spelling` is its spelling, such as
 * `--fields`, or its public name in an invocation by name, which types no spelling.
 */
function shownOption(spelling: string): string {
  return `"${escapeControlCharacters(spelling)}"`;
}

/** The views, escaped, joined with `and`. */
function viewsAnd(views: readonly string[]): string {
  return views.map(escapeControlCharacters).join(' and ');
}

/** The views, escaped, joined with `or`. */
function viewsOr(views: readonly string[]): string {
  return views.map(escapeControlCharacters).join(' or ');
}

/**
 * `--fields` under a view the formatter did not append. The sentence names the formatter's views
 * this Command has, `views`, at least one, because the formatter declares `--fields` only where it
 * appended one, and corrects with them alone, so it never offers a view the Command lacks.
 * `format` names the option that selects a view, by spelling or by public name as `spelling`
 * names `--fields`.
 */
function fieldsNeedEncoding(spelling: string, format: string, views: readonly string[]): string {
  return `Option ${shownOption(spelling)} applies only to the ${viewsAnd(views)} output the formatter provides. Remove the option, or select ${viewsOr(views)} with ${shownOption(format)}.`;
}

/** The operator cannot select a view when the application has turned off CLI input for it. */
function fieldsWithoutSelector(spelling: string, views: readonly string[]): string {
  return `Option ${shownOption(spelling)} applies only to the ${viewsAnd(views)} output the formatter provides. Remove the option.`;
}

/** The fields an operator named, each quoted, joined as a list. */
function shownFields(fields: readonly string[]): string {
  return fields.map((field) => `"${shown(field)}"`).join(', ');
}

/** The opening of the warnings below, naming the fields the output or the first row lacks. */
function namedFields(spelling: string, unknown: readonly string[]): string {
  return `Option "${shown(spelling)}" names ${shownFields(unknown)}`;
}

/** The keys an output or a row holds, as the warnings below list them. */
function heldNames(available: readonly string[]): string {
  return available.map(shown).join(', ');
}

/**
 * The warning for `--fields` naming keys the output does not hold, with the keys it does hold. The
 * action has already run, so it asks for no correction, which would invite a repeat of the effect.
 */
function unknownFields(
  spelling: string,
  unknown: readonly string[],
  available: readonly string[],
): string {
  return `${namedFields(spelling, unknown)}, which the output does not hold. The output holds ${heldNames(available)}.`;
}

/** The warning for `--fields` naming keys of an output that holds no keys at all. */
function noFieldsHeld(spelling: string, unknown: readonly string[]): string {
  return `${namedFields(spelling, unknown)}, but the output holds no fields.`;
}

/** The `unknownFields` warning under rows, where the first row alone is judged. */
function unknownRowFields(
  spelling: string,
  unknown: readonly string[],
  available: readonly string[],
): string {
  return `${namedFields(spelling, unknown)}, which the first row does not hold. The first row holds ${heldNames(available)}.`;
}

/** The `noFieldsHeld` warning under rows, where the first row alone is judged. */
function noRowFieldsHeld(spelling: string, unknown: readonly string[]): string {
  return `${namedFields(spelling, unknown)}, but the first row holds no fields.`;
}

/** The kinds of JSON value that hold no fields, as the sentence below names them. */
type FieldlessKind = 'array' | 'boolean' | 'null' | 'number' | 'other' | 'string';

/** How the sentence below names each kind. */
function fieldlessKind(kind: FieldlessKind): string {
  switch (kind) {
    case 'array': {
      return 'an array';
    }
    case 'boolean': {
      return 'a Boolean';
    }
    case 'null': {
      return 'null';
    }
    case 'number': {
      return 'a number';
    }
    case 'string': {
      return 'a string';
    }
    default: {
      return 'a value that is not an object';
    }
  }
}

/** The warning for `--fields` over a value, an element, or a row that is not an object. */
function fieldsNeedObjects(spelling: string, kind: FieldlessKind): string {
  return `Option "${shown(spelling)}" selects fields of objects, but the output holds ${fieldlessKind(kind)}, which is printed unchanged.`;
}

export {
  fieldsIssue,
  fieldsNeedEncoding,
  fieldsNeedObjects,
  fieldsWithoutSelector,
  formatIssue,
  noFieldsHeld,
  noRowFieldsHeld,
  unknownFields,
  unknownRowFields,
};
export type { FieldlessKind };
