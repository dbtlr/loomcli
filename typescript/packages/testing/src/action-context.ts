/**
 * The context a test calls one extracted action handler with, typed from the handler alone. The
 * test states the handler's inputs whole, and every other member is optional.
 */
import type { Action, ActionContext, OptionNode, StdinContext } from '@loomcli/core';

import {
  logWith,
  neverAborts,
  nothing,
  outWith,
  registersNothing,
  unstated,
  unstatedInvoke,
} from './unstated-members.js';
import type { OptionalMembers } from './unstated-members.js';
import { unstatedStyle } from './unstated-style.js';

/**
 * What a test states to build an action context: `args`, `options`, and `provided` whole, `stdin`
 * as the handler's context types it, and any other member it means the handler to read.
 *
 * @public
 */
type ActionValues<
  Args,
  Options,
  Result,
  Stdin extends StdinContext & { passthrough?: string[] },
  Provided,
> = Pick<ActionContext<Args, Options, Result, Provided>, 'args' | 'options' | 'provided'> &
  // Passthrough is optional when the handler's Command declares the mode.
  ('passthrough' extends keyof Stdin
    ? Omit<Stdin, 'passthrough'> & { passthrough?: string[] }
    : Stdin) &
  OptionalMembers<
    Omit<ActionContext<Args, Options, Result, Provided>, 'args' | 'options' | 'provided' | 'stdin'>
  >;

/**
 * The `ownOption` a test did not state, which finds an option by its public name in the `command`
 * and the `graph` the test stated, as it does in an application's own action.
 */
function publicOption({
  command: routed,
  graph,
}: Partial<
  Pick<ActionContext<unknown>, 'command' | 'graph'>
>): ActionContext<unknown>['ownOption'] {
  return (name, command = routed ?? unstated('actionContext', 'ownOption')) => {
    const named = (option: OptionNode) => option.name === name;
    // The contract answers null for an option neither the Command nor the globals hold.
    // oxlint-disable-next-line unicorn/no-null
    return command.options.find(named) ?? graph?.globals.find(named) ?? null;
  };
}

/**
 * Builds the context an extracted action handler takes, typed `ActionHandler<typeof declaration>`,
 * from the values the test states. The builder never calls the handler; the test does. An unstated
 * `ownOption` finds an option by its public name in the stated `command` and `graph`.
 *
 * @example
 * ```ts
 * import { actionContext } from '@loomcli/testing';
 * import { vi } from 'vitest';
 *
 * import { getValue } from './get.js';
 *
 * const print = vi.fn();
 * const context = actionContext(getValue, {
 *   args: { path: 'name' },
 *   options: { verbose: 0 },
 *   out: { print },
 *   provided: {},
 * });
 * await getValue(context);
 * ```
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/typescript/docs/reference/testing.md#actioncontext
 * @public
 */
function actionContext<
  Args,
  Options,
  Result,
  Stdin extends StdinContext & { passthrough?: string[] },
  Provided,
>(
  handler: Action<Args, Options, Result, Stdin, Provided>,
  values: NoInfer<ActionValues<Args, Options, Result, Stdin, Provided>>,
): Omit<ActionContext<Args, Options, Result, Provided>, 'stdin'> & Stdin {
  // The context types host and passthrough as assignable, so an assignment replaces the stated one.
  let { host, passthrough } = values;
  // Last resort: no typed path exists from the stated values to the handler's context.
  // The values leave passthrough optional, where a handler whose Command has the mode reads it.
  // It holds because the context below always carries passthrough, read as [] when unstated.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return {
    ...values,
    cancel: values.cancel ?? nothing,
    get command() {
      return values.command ?? unstated('actionContext', 'command');
    },
    get graph() {
      return values.graph ?? unstated('actionContext', 'graph');
    },
    get host() {
      return host ?? unstated('actionContext', 'host');
    },
    set host(value) {
      host = value;
    },
    get interactive() {
      return values.interactive ?? unstated('actionContext', 'interactive');
    },
    invoke: values.invoke ?? unstatedInvoke,
    log: logWith(values.log),
    onResume: values.onResume ?? registersNothing,
    onShutdown: values.onShutdown ?? registersNothing,
    onSuspend: values.onSuspend ?? registersNothing,
    out: outWith(values.out, 'actionContext'),
    ownOption: values.ownOption ?? publicOption(values),
    get passthrough() {
      return passthrough ?? [];
    },
    set passthrough(value) {
      passthrough = value;
    },
    signal: values.signal ?? neverAborts(),
    style: values.style ?? unstatedStyle(),
    get supplied() {
      return values.supplied ?? unstated('actionContext', 'supplied');
    },
  } as Omit<ActionContext<Args, Options, Result, Provided>, 'stdin'> & Stdin;
}

export { actionContext };
export type { ActionValues };
