import { plugin } from '@loomcli/core';
import type { Plugin, PluginOptions } from '@loomcli/core';

import { packageName } from '../constants.js';
import { attachHelp } from './attach.js';
import { helpCommandFor } from './command.js';
import { helpArgument, helpCommand, helpInput } from './extension.js';
import { helpHintFor } from './hint.js';
import { helpPage } from './views.js';

const options = {
  help: {
    control: true,
    description: 'Show this help.',
    extensions: [helpInput({ opensHelp: true })],
    short: 'h',
    type: 'boolean',
  },
} satisfies PluginOptions;

/**
 * The options record `help()` declares: the global `--help` option, spelled `-h` too.
 *
 * @public @sealed
 */
export type HelpOptions = typeof options;

/**
 * What an application tells the help plugin.
 *
 * @public
 */
export interface HelpSettings {
  /** Page a help page that outgrows the terminal through the operator's pager. Off by default. */
  readonly paging?: boolean;
  /** Attach the help Command, so `app help <command>` prints the page `--help` prints. Off by default. */
  readonly command?: boolean;
}

/**
 * A plugin that renders the help page of the routed Command and ends the invocation, whose attach
 * hook supplies each Command's help prose to the manifest's collecting extension, and whose failure
 * hook points every usage error at the page. With `paging`, a long page goes to the operator's
 * pager. With `command`, the plugin attaches the help Command, which prints the same page for the
 * Command its words name. The annotated return type is the boundary that breaks the cycle between
 * this module and the middleware module `load` names.
 *
 * @example
 * ```ts
 * import { Application } from '@loomcli/core';
 * import { help } from '@loomcli/plugins/help';
 *
 * export const app = new Application('notes', { plugins: [help({ command: true, paging: true })] });
 * ```
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/plugins/help.md
 *
 * @public
 */
export function help(settings?: HelpSettings): Plugin<HelpOptions, {}, never> {
  const paging = settings?.paging ?? false;
  const attaches = settings?.command === true;
  return plugin(`${packageName}/help`, {
    commands: attaches ? [helpCommandFor(paging)] : [],
    extensions: [helpArgument, helpCommand, helpInput],
    middleware: {
      activate: ['help'],
      load: async () => {
        const { helpMiddleware } = await import('./middleware.js');
        return { default: helpMiddleware(paging) };
      },
    },
    onCommandAttach: attachHelp,
    onFailure: helpHintFor(attaches),
    options,
    views: [helpPage],
  });
}

// The plugin pack's member of MessagePackages, which this entry's declarations load.
export type {} from '../registry.js';
