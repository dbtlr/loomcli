/**
 * The context a test calls one provider's opener with, typed from the opener alone. The test
 * imports the opener's module itself, so no `load` runs, and the builder calls no `close`.
 */
import type { ProviderContext } from '@loomcli/core';

import { logWith, neverAborts, outWith, registersNothing, unstated } from './unstated-members.js';
import type { OptionalMembers } from './unstated-members.js';
import { unstatedStyle } from './unstated-style.js';

/**
 * What a test states to build a provider context: `options` and `provided` whole, and any other
 * member it means the opener to read.
 *
 * @public
 */
type ProviderValues<Globals, Provided> = Pick<
  ProviderContext<Globals, Provided>,
  'options' | 'provided'
> &
  OptionalMembers<Omit<ProviderContext<Globals, Provided>, 'options' | 'provided'>>;

/**
 * Builds the context an opener, typed `Opener<typeof declaration>`, takes from the values the test
 * states. A run freezes `options` to every depth; the builder holds what the test stated.
 *
 * @example
 * ```ts
 * import { providerContext } from '@loomcli/testing';
 *
 * import { testPool } from './fixtures.js';
 * import { open } from './session.js';
 *
 * const context = providerContext(open, {
 *   options: { token: 't0k3n' },
 *   provided: { pool: testPool() },
 * });
 * const session = await open(context);
 * ```
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/typescript/docs/reference/testing.md#providercontext
 * @public
 */
function providerContext<Globals, Provided>(
  opener: (context: ProviderContext<Globals, Provided>) => unknown,
  values: NoInfer<ProviderValues<Globals, Provided>>,
): ProviderContext<Globals, Provided> {
  return {
    ...values,
    get graph() {
      return values.graph ?? unstated('providerContext', 'graph');
    },
    get host() {
      return values.host ?? unstated('providerContext', 'host');
    },
    get invokedBy() {
      return values.invokedBy ?? unstated('providerContext', 'invokedBy');
    },
    log: logWith(values.log),
    onShutdown: values.onShutdown ?? registersNothing,
    out: outWith(values.out, 'providerContext'),
    ownOption: values.ownOption ?? (() => unstated('providerContext', 'ownOption')),
    signal: values.signal ?? neverAborts(),
    style: values.style ?? unstatedStyle(),
  };
}

export { providerContext };
export type { ProviderValues };
