import { view } from '@loomcli/core';

import { packageName } from '../constants.js';
import { statusText } from './status-text.js';
import type { AgentHookStatus } from './types.js';

/**
 * The declared row view of `hooks status`: for each entry and agent, the line
 * `<entry> for <agent>: <state>`, then the rows `file`, `command`, and `note`. An application replaces it with
 * `override(agentHookStatus, …)`; the replacement gives `row`, with an optional `head` and `tail`.
 * The JSON view is unchanged. A row's `notes` are English, so a replacement prints them through
 * `localizedText`.
 *
 * @example
 * ```ts
 * import { Application, Command, escapeControlCharacters, localizedText, override } from '@loomcli/core';
 * import { agentHooks } from '@loomcli/plugins/agent-hooks';
 * import { agentHookStatus } from '@loomcli/plugins/agent-hooks/views';
 *
 * const guide = new Command('guide').action(({ out }) => out.print('Run notes list first.'));
 *
 * export const app = new Application('notes', {
 *   plugins: [agentHooks({ hooks: [{ event: 'SessionStart', run: ['guide'] }] })],
 *   views: [
 *     override(agentHookStatus, {
 *       row: (row, _index, context) =>
 *         [`${row.event} for ${row.agent}: ${row.state}`, ...localizedText(row, 'notes', context)]
 *           .map((line) => `${context.style.escape(escapeControlCharacters(line))}\n`)
 *           .join(''),
 *     }),
 *   ],
 * }).command(guide);
 * ```
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/plugins/agent-hooks.md#output
 *
 * @public
 */
export const agentHookStatus = view<AgentHookStatus>(`${packageName}/agent-hooks/status`, {
  row: statusText,
});

export type { AgentHookAgent, AgentHookEvent, AgentHookState, AgentHookStatus } from './types.js';

// The plugin pack's member of MessagePackages, which this entry's declarations load.
export type {} from '../registry.js';
