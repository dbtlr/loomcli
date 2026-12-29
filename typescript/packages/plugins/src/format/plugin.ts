import { encodeFailure, plugin } from '@loomcli/core';
import type { FailureEncoder, Plugin, StringOption } from '@loomcli/core';

import { packageName } from '../constants.js';
import { escapeControls } from '../encode.js';
import { attachFormat } from './attach.js';
import { providedViews } from './extension.js';

const identity = `${packageName}/format`;

/**
 * One line on stderr: `{"error":{"code":…,"exitCode":…,"message":…,"hints":[…]}}` and a newline.
 * The form's keys keep their order, and DEL and the C1 controls are escaped as the views escape
 * them, so the line is the same bytes under every capability.
 */
const errorLine: FailureEncoder = (form) => `${escapeControls(JSON.stringify({ error: form }))}\n`;

export { json, jsonl, jsonlRows } from './views.js';
export type { EncodingConfig } from './views.js';

/**
 * What an application tells the formatter: the short spelling of `--format`, none by default.
 *
 * @public
 */
export interface FormatSettings {
  /** The short spelling of `--format`, such as `f` for `-f`. None by default. */
  readonly short?: NonNullable<StringOption['short']>;
}

/**
 * A plugin that puts `--format` on every Command that declares a result and a hidden `--format` on
 * every group, copies a supplied name into `view`, or at a group the media type that name's view
 * declares into `mediaType`, and writes a failed run's form as one JSON line when the run's media
 * type is `application/json` or `application/jsonl`. An application that already uses `--format`
 * renames the option with `withOptions()`. It reads the settings once, at the call. The annotated return type is the
 * boundary that breaks the cycle between this module and the middleware module `load` names.
 *
 * @example
 * ```ts
 * import { Application } from '@loomcli/core';
 * import { format } from '@loomcli/plugins/format';
 *
 * export const app = new Application('notes', { plugins: [format({ short: 'f' })] });
 * ```
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/plugins/format.md
 *
 * @public
 */
export function format(settings?: FormatSettings): Plugin<{}, {}, 'fields' | 'format'> {
  return plugin(identity, {
    extensions: [providedViews],
    failureEncoders: [
      encodeFailure('application/json', errorLine),
      encodeFailure('application/jsonl', errorLine),
    ],
    middleware: { activate: 'always', load: () => import('./middleware.js') },
    onCommandAttach: attachFormat(settings?.short),
  });
}

// The plugin pack's member of MessagePackages, which this entry's declarations load.
export type {} from '../registry.js';
