import { view } from '@loomcli/core';

import { packageName } from '../constants.js';
import { statusText } from './status-text.js';
import type { SkillStatus } from './types.js';

/**
 * The declared row view of `skills status`: for each skill and target, the line
 * `<skill> for <target>: <state>`, then the rows `folder`, `changed`, and `note`. An application
 * replaces it with `override(skillStatus, …)`; the replacement gives `row`, with an optional `head`
 * and `tail`. The JSON view is unchanged. A row's `notes` are English, so a replacement prints them through
 * `localizedText`.
 *
 * @example
 * ```ts
 * import { Application, escapeControlCharacters, localizedText, override } from '@loomcli/core';
 * import { skills } from '@loomcli/plugins/skills';
 * import { skillStatus } from '@loomcli/plugins/skills/views';
 *
 * export const app = new Application('notes', {
 *   plugins: [skills({ folder: new URL('../skills/', import.meta.url) })],
 *   views: [
 *     override(skillStatus, {
 *       row: (row, _index, context) =>
 *         [`${row.skill}: ${row.state}`, ...localizedText(row, 'notes', context)]
 *           .map((line) => `${context.style.escape(escapeControlCharacters(line))}\n`)
 *           .join(''),
 *     }),
 *   ],
 * });
 * ```
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/plugins/skills.md#status
 *
 * @public
 */
export const skillStatus = view<SkillStatus>(`${packageName}/skills/status`, { row: statusText });

export type { SkillState, SkillStatus } from './types.js';

// The plugin pack's member of MessagePackages, which this entry's declarations load.
export type {} from '../registry.js';
