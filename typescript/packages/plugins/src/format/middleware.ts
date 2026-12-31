import { readExtension } from '@loomcli/core';
import type { Middleware, MiddlewareContext, Phrase } from '@loomcli/core';

import { say } from '../lane-writes.js';
import { providedViews } from './extension.js';
import { fieldsFailure, requestedFields, rowFields, spellingsOf, valueFields } from './fields.js';
import type { Spellings } from './fields.js';
import { formatPhrase } from './phrases.js';
import type { format } from './plugin.js';

/** The media type each of the formatter's views declares, which a group's `--format` states. */
const encodings = new Map([
  ['json', 'application/json'],
  ['jsonl', 'application/jsonl'],
]);

/** The length of a field list that names nothing. */
const EMPTY = 0;

/**
 * Fails the run when the selected view is not one of `appended`, the views the formatter appended,
 * naming them.
 */
function requireAppendedView(
  context: MiddlewareContext,
  appended: readonly string[],
  spellings: Spellings,
): void {
  if (!appended.includes(context.view ?? '')) {
    throw fieldsFailure(
      spellings.format === undefined
        ? formatPhrase('fieldsWithoutSelector', spellings.fields, appended)
        : formatPhrase('fieldsNeedEncoding', spellings.fields, spellings.format, appended),
      spellings,
    );
  }
}

/**
 * Assigns the transform that keeps `fields`. It cannot wait for a write, so it adds each warning it
 * queues to the returned list, which the middleware waits for once the run has settled.
 */
function keepFields(
  context: MiddlewareContext,
  asked: { fields: readonly string[]; kind: 'rows' | 'value'; spelling: string },
): readonly Promise<void>[] {
  const warnings: Promise<void>[] = [];
  const selection = {
    fields: asked.fields,
    // Of the two views the formatter appends, `json` alone writes rows and elements in one document.
    indexed: context.view === 'json',
    spelling: asked.spelling,
    warn: (sentence: Phrase) => {
      warnings.push(say(context.out.warn(sentence)));
    },
  };
  context.transform = asked.kind === 'rows' ? rowFields(selection) : valueFields(selection);
  return warnings;
}

/**
 * Sets the run's result transform from a supplied `--fields`, which keeps the named fields, when
 * the selected view is one the formatter appended, and fails the run under any other view. It
 * acts only on a request core holds no fault for, so a held fault stays the one raised, and a
 * group, which renders no result, ignores it. A Command the formatter appended no view to has no
 * `--fields` of the formatter's, so an option of that name there is its author's and stays so.
 * Its sentences name the options as the run supplied them: by spelling, or by public name in an
 * invocation by name. Answers with the warnings the transform writes, a list that fills as the run
 * goes on.
 */
function selectFields(context: MiddlewareContext): readonly Promise<void>[] {
  const fields = requestedFields(context.ownOptions.fields);
  if (fields.length === EMPTY || context.request === null) {
    return [];
  }
  const result = context.command.result;
  const appended = readExtension(context.command, providedViews) ?? [];
  if (result === null || appended.length === EMPTY) {
    return [];
  }
  const spellings = spellingsOf(context);
  requireAppendedView(context, appended, spellings);
  return keepFields(context, { fields, kind: result.kind, spelling: spellings.fields });
}

/**
 * Copies a supplied `--format` into `view` on a Command that declares a result, and at a group
 * states the media type that name's view declares through `mediaType`. The option is
 * hook-declared, so its value is unknown to the types, and `ownOptions` holds it whenever it
 * validated, a held fault on another input included, so the selection stands for the failure too.
 * Then it sets the result transform `--fields` asks for, once the view is selected.
 */
const middleware: Middleware<typeof format> = async (context) => {
  // An unknown command has no request. Read only the formatter's own setting, leaving the tail intact.
  const selected =
    context.unknownCommand === null ||
    (context.command.hasAction && context.command.result === null)
      ? context.ownOptions.format
      : await context.routingOption('format');
  if (typeof selected === 'string') {
    const encoding = encodings.get(selected);
    if (context.view !== null) {
      context.view = selected;
    } else if (encoding !== undefined) {
      // A group or an unknown command has no selected view.
      context.mediaType = encoding;
    }
  }
  const warnings = selectFields(context);
  try {
    await context.next();
  } finally {
    await Promise.all(warnings);
  }
};

export default middleware;
