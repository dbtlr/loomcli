import { Command, plugin } from '@loomcli/core';
import type { ActionContext, Plugin } from '@loomcli/core';

import { json } from '../json-views.js';
import {
  control,
  installChild,
  isPresent,
  outputPath,
  prepare,
  uninstallChild,
} from './children.js';
import type { ChildRun } from './children.js';
import { installOf, mergeInstall } from './install.js';
import { judgeRun } from './route.js';
import { identity, judgeSettings } from './settings.js';
import { checkFailure, readForStatus } from './stability.js';
import { logsOf, outputOf, stateOf, statusOf, statusText } from './status.js';
import type {
  ServiceDetail,
  ServiceInstallResult,
  ServiceSettings,
  ServiceState,
  ServiceStatus,
} from './types.js';
import { serviceInstall } from './views.js';

/** What every child reads from its action context. */
type ChildContext = Pick<
  ActionContext<unknown>,
  'graph' | 'host' | 'invoke' | 'log' | 'onShutdown' | 'out' | 'signal'
>;

/** The run a child acts on, read from its action context. */
function childRun(label: string, context: ChildContext): ChildRun {
  const { graph, host, log, onShutdown, out, signal } = context;
  return {
    description: graph.description,
    host,
    info: (message) => out.info(message),
    label,
    log,
    name: graph.name,
    onShutdown,
    signal,
    success: (message) => out.success(message),
  };
}

/** A maker of the children with no arguments and no options, each action reading the run. */
function childrenOf(label: string) {
  return (name: string, description: string, act: (run: ChildRun) => Promise<void>) =>
    new Command(name, { description }).action(async (context) => {
      await act(childRun(label, context));
    });
}

/** The probe's rows for an installed unit, or none. */
async function detailsOf(
  settings: ServiceSettings,
  state: ServiceState,
  context: ChildContext,
): Promise<readonly ServiceDetail[]> {
  if (settings.probe === undefined || !state.installed) {
    return [];
  }
  const { host, invoke, log, signal } = context;
  return await settings.probe({ host, invoke, log, signal, state });
}

/**
 * `install`: the checks, the unit written, recorded, and activated, then one result: Loom's members
 * read once the unit is in place, with the author's members merged after them.
 */
function installCommand(settings: ServiceSettings) {
  return new Command('install', { description: 'Install the service and start it.' })
    .result<ServiceInstallResult>({
      views: {
        text: serviceInstall,
      },
    })
    .views({ json: json<ServiceInstallResult>() })
    .action(async (context) => {
      const installed = await installChild(childRun(settings.label, context), settings);
      const output = outputOf(outputPath(installed.prepared.home, settings.output));
      const logs = logsOf(context.graph, context.host, output !== undefined);
      const result = installOf(installed, { logs, output }, `${context.graph.name} service status`);
      const { host, invoke, log, signal } = context;
      const extras = await settings.installed?.({ host, invoke, log, result, signal });
      await context.out.results(mergeInstall(result, extras));
    });
}

/**
 * `status`: the checks, then the manager's state, the probe's rows for an installed unit, and one
 * result. With `--check`, the report precedes any failure of the stability check.
 */
function statusCommand(settings: ServiceSettings) {
  return new Command('status', { description: 'Report whether the service is running.' })
    .option('check', {
      description: 'Exit with 1 unless the service stays running for three seconds.',
      type: 'boolean',
    })
    .result<ServiceStatus>({
      views: {
        text: { render: statusText },
      },
    })
    .views({ json: json<ServiceStatus>() })
    .action(async (context) => {
      const prepared = prepare(childRun(settings.label, context));
      const { home, service: unit } = prepared;
      // Read the log files before any manager call, so status's own records never decide whether a file exists.
      const output = outputOf(outputPath(home, settings.output));
      const logs = logsOf(context.graph, context.host, output !== undefined);
      const installed = isPresent(unit.unit);
      const read = await readForStatus(prepared, installed, context.options.check);
      const state = stateOf({ installed, label: settings.label, unit: unit.unit }, read.last, read);
      await context.out.results(
        statusOf(state, await detailsOf(settings, state, context), { logs, output }),
      );
      if (context.options.check && (!read.last.running || read.replaced)) {
        throw checkFailure(prepared, read);
      }
    });
}

/** The `service` group and its six children. */
function serviceCommand(settings: ServiceSettings) {
  const { label } = settings;
  const child = childrenOf(label);
  return new Command('service', { description: 'Run this application as a background service.' })
    .command(installCommand(settings))
    .command(child('uninstall', 'Stop the service and remove it.', uninstallChild))
    .command(child('start', 'Start the service.', (each) => control(each, 'start')))
    .command(child('stop', 'Stop the service.', (each) => control(each, 'stop')))
    .command(child('restart', 'Restart the service.', (each) => control(each, 'restart')))
    .command(statusCommand(settings));
}

/**
 * A plugin that installs one of the application's own Commands as a per-user service the platform
 * supervises, a systemd user unit on Linux and a launchd user agent on macOS, and starts, stops,
 * restarts, reports, and removes it. Its whole contribution is the `service` group and the graph
 * check that the run words route to a Command with an action.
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
function service(settings: ServiceSettings): Plugin {
  const judged = judgeSettings(settings);
  return plugin(identity, {
    commands: [serviceCommand(judged)],
    onGraphBuilt: judgeRun(judged.run),
    views: [serviceInstall],
  });
}

export type {
  InstalledContext,
  ProbeContext,
  ServiceDetail,
  ServiceInstall,
  ServiceInstallExtras,
  ServiceInstallResult,
  ServiceLogs,
  ServiceSession,
  ServiceSettings,
  ServiceState,
  ServiceStatus,
} from './types.js';
export { service };

// The plugin pack's member of MessagePackages, which this entry's declarations load.
export type {} from '../registry.js';
