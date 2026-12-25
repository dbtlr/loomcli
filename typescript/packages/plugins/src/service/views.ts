import { view } from '@loomcli/core';

import { packageName } from '../constants.js';
import { installText } from './install.js';
import { statusText } from './status.js';
import type { ServiceInstallResult, ServiceStatusResult } from './types.js';

/**
 * The declared view of the result `service install` sends: a headline that says whether the
 * service started or starts at the next login, then the rows `unit`, `account` for a system service,
 * `output`, `log`, `note`, each string, number, or boolean member the `installed` callback added, and
 * `next`. An application replaces it with `override(serviceInstall, …)`; the replacement receives the
 * whole result, the author's members included, which read as `unknown`. Its `notes` are English, so a
 * replacement prints them through `localizedText`. The JSON view is unchanged.
 *
 * @example
 * ```ts
 * import { Application, Command, override } from '@loomcli/core';
 * import { service } from '@loomcli/plugins/service';
 * import { serviceInstall } from '@loomcli/plugins/service/views';
 *
 * const serve = new Command('serve').action(async () => {});
 *
 * export const app = new Application('notes', {
 *   plugins: [service({ label: 'com.acme.notes', run: ['serve'] })],
 *   views: [
 *     override(serviceInstall, {
 *       render: ({ label, start }, { style }) =>
 *         `${style.escape(label)} ${start === 'now' ? 'is running' : 'starts when you log in'}.\n`,
 *     }),
 *   ],
 * }).command(serve);
 * ```
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/plugins/service.md#the-install-result
 *
 * @public
 */
export const serviceInstall = view<ServiceInstallResult>(`${packageName}/service/install`, {
  render: installText,
});

/**
 * The declared view of the result `service status` sends: `<label>: <summary>`, then the rows
 * `unit`, `account` for a system service, `output`, `log`, `note`, and each string, number, or boolean
 * member the `status` callback added. An application replaces it with `override(serviceStatus, …)`;
 * the replacement receives the whole result, the author's members included, which read as `unknown`.
 * Its `notes` are English, so a replacement prints them through `localizedText`. The JSON view is
 * unchanged.
 *
 * @example
 * ```ts
 * import { Application, Command, override } from '@loomcli/core';
 * import { service } from '@loomcli/plugins/service';
 * import { serviceStatus } from '@loomcli/plugins/service/views';
 *
 * const serve = new Command('serve').action(async () => {});
 *
 * export const app = new Application('notes', {
 *   plugins: [service({ label: 'com.acme.notes', run: ['serve'] })],
 *   views: [
 *     override(serviceStatus, {
 *       render: ({ label, state }, { style }) =>
 *         `${style.escape(label)} is ${style.escape(state)}.\n`,
 *     }),
 *   ],
 * }).command(serve);
 * ```
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/plugins/service.md#status
 *
 * @public
 */
export const serviceStatus = view<ServiceStatusResult>(`${packageName}/service/status`, {
  render: statusText,
});

export type {
  ServiceInstall,
  ServiceInstallResult,
  ServiceLogs,
  ServiceSession,
  ServiceStatus,
  ServiceStatusResult,
} from './types.js';

// The plugin pack's member of MessagePackages, which this entry's declarations load.
export type {} from '../registry.js';
