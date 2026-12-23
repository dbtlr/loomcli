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
import { installMembers, installOf } from './install.js';
import { mergeMembers } from './members.js';
import { judgeRun } from './route.js';
import { identity, judgeSettings } from './settings.js';
import { checkFailure, readForStatus } from './stability.js';
import { destinationsOf, statusMembers, statusOf } from './status.js';
import type {
  ServiceInstallResult,
  ServiceSettings,
  ServiceStatus,
  ServiceStatusExtras,
  ServiceStatusResult,
} from './types.js';
import { serviceInstall, serviceStatus } from './views.js';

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

/**
 * `install`: the checks, the unit written, recorded, and started, then one result: Loom's members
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
      const path = outputPath(installed.prepared.home, settings.output);
      const destinations = destinationsOf(context, path);
      const result = installOf(installed, destinations, `${context.graph.name} service status`);
      const { host, invoke, log, signal } = context;
      const extras = await settings.installed?.({ host, invoke, log, result, signal });
      await context.out.results(mergeMembers(result, extras, installMembers));
    });
}

/** The author's members for the status of an installed unit; for any other, none. */
async function statusExtras(
  settings: ServiceSettings,
  result: ServiceStatus,
  { host, invoke, log, signal }: ChildContext,
): Promise<ServiceStatusExtras | undefined> {
  return result.installed
    ? await settings.status?.({ host, invoke, log, result, signal })
    : undefined;
}

/**
 * `status`: the checks, then one result: what status read, with the author's members merged after it
 * for an installed unit. With `--check`, the report precedes any failure of the stability check.
 */
function statusCommand(settings: ServiceSettings) {
  return new Command('status', { description: 'Report whether the service is running.' })
    .option('check', {
      description: 'Exit with 1 unless the service stays running for three seconds.',
      type: 'boolean',
    })
    .result<ServiceStatusResult>({
      views: {
        text: serviceStatus,
      },
    })
    .views({ json: json<ServiceStatusResult>() })
    .action(async (context) => {
      const prepared = prepare(childRun(settings.label, context));
      const { home, service: unit } = prepared;
      // Read the log files before any manager call, so status's own records never decide whether a file exists.
      const destinations = destinationsOf(context, outputPath(home, settings.output));
      const installed = isPresent(unit.unit);
      const read = await readForStatus(prepared, installed, context.options.check);
      const result = statusOf({ ...unit, installed }, read, destinations);
      const extras = await statusExtras(settings, result, context);
      await context.out.results(mergeMembers(result, extras, statusMembers));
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
 * restarts, reports, and removes it. Its whole contribution is the `service` group, the graph check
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
function service(settings: ServiceSettings): Plugin {
  const judged = judgeSettings(settings);
  return plugin(identity, {
    commands: [serviceCommand(judged)],
    onGraphBuilt: judgeRun(judged.run),
    views: [serviceInstall, serviceStatus],
  });
}

export type {
  InstalledContext,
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
} from './types.js';
export { service };

// The plugin pack's member of MessagePackages, which this entry's declarations load.
export type {} from '../registry.js';
