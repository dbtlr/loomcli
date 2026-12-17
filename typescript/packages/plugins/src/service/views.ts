import { view } from '@loomcli/core';

import { packageName } from '../constants.js';
import { installText } from './install.js';
import type { ServiceInstallResult } from './types.js';

/**
 * The declared view of the result `service install` sends: a headline that says whether the
 * service started or starts at the next login, then the rows `unit`, `output`, `log`, `note`, each
 * string, number, or boolean member the `installed` callback added, and `next`. An application
 * replaces it with `override(serviceInstall, …)`; the replacement receives the whole result, the
 * author's members included, which read as `unknown`. The JSON view is unchanged.
 *
 * @example
 * ```ts
 * import { Application, override } from '@loomcli/core';
 * import { service } from '@loomcli/plugins/service';
 * import { serviceInstall } from '@loomcli/plugins/service/views';
 *
 * export const app = new Application('notes', {
 *   plugins: [service({ label: 'com.acme.notes', run: ['serve'] })],
 *   views: [
 *     override(serviceInstall, {
 *       render: ({ activation, label }, { style }) =>
 *         `${style.escape(label)} ${activation === 'started' ? 'is running' : 'starts when you log in'}.\n`,
 *     }),
 *   ],
 * });
 * ```
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/plugins/service.md#the-install-result
 *
 * @public
 */
export const serviceInstall = view<ServiceInstallResult>(`${packageName}/service/install`, {
  render: installText,
});

export type {
  ServiceInstall,
  ServiceInstallResult,
  ServiceLogs,
  ServiceSession,
} from './types.js';

// The plugin pack's member of MessagePackages, which this entry's declarations load.
export type {} from '../registry.js';
