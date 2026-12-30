import type { Middleware } from '@loomcli/core';

import type { help } from './plugin.js';
import { showPage } from './show.js';
import type { HelpVariant } from './views.js';

/**
 * The middleware for one `help()` call. It renders the help page of the routed Command and ends the
 * invocation by returning without calling `next()`, so the remaining tokens are never parsed and the
 * exit code is 0. The option's short spelling asks for the compact page, and every other case, its
 * long spelling, an alias, or a value no token supplied, for the extended one. The view owns the page and its one line terminator, and an
 * application replaces it through `views`. With paging on, a page that outgrows the terminal goes to
 * the operator's pager instead, and prints as before when the pager cannot start.
 */
export function helpMiddleware(paging: boolean): Middleware<typeof help> {
  return async (context) => {
    const { command, graph, ownOption, spellings } = context;
    // A help option with no short spelling, or a value no token supplied, asks for no variant.
    const short = ownOption('help')?.short;
    const variant: HelpVariant =
      spellings.help !== undefined && spellings.help === short ? 'compact' : 'extended';
    await showPage(context, { command, graph, variant }, paging);
  };
}
