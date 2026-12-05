/**
 * The context a test calls one view's functions with: a whole view's `render`, or a row view's
 * `head`, `row`, and `tail`. The builder has no measure of its own, so the test states every member
 * its view reads, and a declared view's own function runs, because no view registry is read.
 */
import type { RowView, View, ViewContext } from '@loomcli/core';

import { unstated, unstatedMeasure } from './unstated-members.js';
import type { OptionalMembers } from './unstated-members.js';
import { unstatedStyle } from './unstated-style.js';

/**
 * What a test states to build a view context: each member its view reads. An unstated `localize`
 * returns the phrase's English text, the answer a run with no phrasebook gives.
 *
 * @public
 */
type ViewValues = OptionalMembers<ViewContext>;

/**
 * Builds the context a view or a row view takes from the values the test states. The builder
 * never reads the view's data, so a view over any data type is accepted. A stated
 * `columns: undefined` is a destination that is not a terminal.
 *
 * @example
 * ```ts
 * import { viewContext } from '@loomcli/testing';
 *
 * import { heading } from './views.js';
 *
 * const context = viewContext(heading, { columns: 20, width: (text) => text.length });
 * heading.render('Notes', context);
 * ```
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/typescript/docs/reference/testing.md#viewcontext
 * @public
 */
function viewContext(view: View<never> | RowView<never>, values: ViewValues): ViewContext {
  return {
    ...values,
    get background() {
      return 'background' in values ? values.background : unstated('viewContext', 'background');
    },
    get columns() {
      return 'columns' in values ? values.columns : unstated('viewContext', 'columns');
    },
    expandTabs: values.expandTabs ?? unstatedMeasure('expandTabs'),
    localize: values.localize ?? ((phrase) => phrase.text),
    plain: values.plain ?? unstatedMeasure('plain'),
    style: values.style ?? unstatedStyle(),
    width: values.width ?? unstatedMeasure('width'),
    wrap: values.wrap ?? unstatedMeasure('wrap'),
  };
}

export { viewContext };
export type { ViewValues };
