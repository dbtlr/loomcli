import type { Plugin } from '@loomcli/core';

import { servicePlugin } from './commands.js';
import { systemPlaces } from './places.js';
import type { ServiceSettings } from './types.js';

/**
 * A plugin that installs one of the application's own Commands as a service the platform supervises,
 * and starts, stops, restarts, reports, and removes it. The service is the user's, a systemd user
 * unit on Linux and a launchd user agent on macOS, or, when the `system` setting allows it and the
 * operator names `--system`, one that starts at boot and runs as a named account. Its whole contribution is the `service` group, the graph check
 * that the run words route to a Command with an action, and the declared views of the `install` and
 * `status` results.
 *
 * @example
 * ```ts
 * import { Application, Command } from '@loomcli/core';
 * import { service } from '@loomcli/plugins/service';
 *
 * const serve = new Command('serve').action(async () => {});
 *
 * export const app = new Application('notes', {
 *   plugins: [service({ label: 'com.acme.notes', run: ['serve'] })],
 * }).command(serve);
 * ```
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/plugins/service.md
 *
 * @public
 */
function service(settings: ServiceSettings): Plugin<{}, {}, 'account' | 'check' | 'system'> {
  return servicePlugin(settings, systemPlaces);
}

export type {
  EnvironmentContext,
  InstalledContext,
  ServiceAccount,
  ServiceInstall,
  ServiceInstallExtras,
  ServiceInstallResult,
  ServiceLogs,
  ServiceSession,
  ServiceSettings,
  ServiceStatus,
  ServiceStatusExtras,
  ServiceStatusResult,
  StatusContext,
  SystemChoices,
  SystemContext,
} from './types.js';
export { service };

// The plugin pack's member of MessagePackages, which this entry's declarations load.
export type {} from '../registry.js';
