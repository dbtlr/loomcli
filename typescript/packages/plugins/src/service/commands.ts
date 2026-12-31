/*
 * The `service` Command group and the plugin that contributes it. Without the `system` setting, no
 * child declares an option about a system service. The places a system service lives in are an
 * argument, which `service()` fills with the real ones and a test with folders of its own.
 */
import { Command, FatalError, plugin, readExtension } from '@loomcli/core';
import type { ActionContext, Phrase, Plugin } from '@loomcli/core';

import { json } from '../json-views.js';
import { loggingFiles } from '../logging/extension.js';
import { ownSpellings } from '../own-option.js';
import type { OwnSpellings } from '../own-option.js';
import { accountName } from './account.js';
import type { SystemSpellings } from './backend.js';
import { control, installChild, logsOf, uninstallChild } from './children.js';
import { commandOf } from './command-phrases.js';
import { installMembers, installOf } from './install.js';
import { installedNames } from './installed-unit.js';
import { mergeMembers } from './members.js';
import type { ServiceChild } from './messages.js';
import { servicePhrase } from './phrases.js';
import type { PlacesByManager } from './places.js';
import { userOutput } from './plan.js';
import { isInstalled, isSystemInstead, prepare } from './prepare.js';
import type { ChildRun, Prepared } from './prepare.js';
import { judgeRun } from './route.js';
import { identity, judgeSettings } from './settings.js';
import { checkFailure, readForStatus } from './stability.js';
import { destinationsOf, statusMembers, statusOf, systemDestinationsOf } from './status.js';
import type { Destinations, UnitOutput } from './status.js';
import type {
  ServiceInstallResult,
  ServiceSettings,
  ServiceStatus,
  ServiceStatusExtras,
  ServiceStatusResult,
} from './types.js';
import { serviceInstall, serviceStatus } from './views.js';

/** What the children act with: the author's settings, and where a system service lives. */
interface Declared {
  readonly settings: ServiceSettings;
  readonly places: PlacesByManager;
}

/** The options of the children, of which each declares its own. */
interface ChildOptions {
  readonly account?: string | undefined;
  readonly check?: boolean;
  readonly system?: boolean;
}

/** What every child reads from its action context. */
type ChildContext = Pick<
  ActionContext<unknown>,
  'graph' | 'host' | 'invoke' | 'log' | 'onShutdown' | 'out' | 'ownOption' | 'signal'
> & { readonly options: ChildOptions };

/** What the actions of `install` and `status` read, whose results are theirs. */
type ResultContext<Result> = Omit<ChildContext, 'out'> & {
  readonly out: ChildContext['out'] & { readonly results: (result: Result) => Promise<void> };
};

const systemOption = {
  description: 'Act on the system service, which starts at boot and runs as a named account.',
  type: 'boolean',
} as const;

const accountOption = {
  description: 'The account the system service runs as.',
  type: 'string',
  validate: accountName,
} as const;

/** The options of a system service's Command. `install` declares both when the author allows one. */
function spellingsOf({ typed }: OwnSpellings): SystemSpellings {
  const install = ['service', 'install'];
  return { account: typed(install, 'account'), system: typed(install, 'system') };
}

/** The run a child acts on, read from its action context. */
function childRun(
  { places, settings }: Declared,
  child: ServiceChild,
  context: ChildContext,
): ChildRun {
  const { graph, host, log, onShutdown, options, out, signal } = context;
  const spell = ownSpellings(context);
  return {
    child,
    description: graph.description,
    host,
    info: (message) => out.info(message),
    label: settings.label,
    log,
    logFiles: readExtension(graph.root, loggingFiles),
    name: graph.name,
    onShutdown,
    options: { ...options },
    scope:
      options.system === true ? { account: options.account, kind: 'system' } : { kind: 'user' },
    signal,
    spelled: spellingsOf(spell),
    success: (message) => out.success(message),
    system: settings.system === undefined ? undefined : places,
  };
}

/** A maker of the children that send no result, each action reading the run. */
function childrenOf(declared: Declared) {
  return (name: ServiceChild, description: string, act: (run: ChildRun) => Promise<void>) => {
    const command = new Command(name, { description });
    const action = async (context: ChildContext) => {
      await act(childRun(declared, name, context));
    };
    return declared.settings.system === undefined
      ? command.action(action)
      : command.option('system', systemOption).action(action);
  };
}

/** Where the service's output and logs go: as the settings say, or as a system unit the run read names. */
function destinations(
  context: ChildContext,
  prepared: Prepared,
  { settings, unit }: { readonly settings: ServiceSettings; readonly unit: UnitOutput | undefined },
): Destinations {
  return prepared.place.kind === 'user'
    ? destinationsOf(context, userOutput(prepared.place.home, settings.output))
    : systemDestinationsOf(context, unit);
}

/**
 * `install`: the checks, the unit written, recorded, and started, then one result: Loom's members
 * read once the unit is in place, with the author's members merged after them.
 */
async function actInstall(
  declared: Declared,
  context: ResultContext<ServiceInstallResult>,
): Promise<void> {
  const { settings } = declared;
  const installed = await installChild(childRun(declared, 'install', context), settings);
  const { logs, output, prepared } = installed.plan;
  const result = installOf(
    installed,
    destinations(context, prepared, { settings, unit: { logs, output } }),
    prepared.service.scope.kind === 'system' && prepared.service.spelled.system === undefined
      ? prepared.backend.stateCall(prepared.service).report
      : commandOf(prepared.service, 'status'),
  );
  const { host, invoke, log, signal } = context;
  const extras = await settings.installed?.({ host, invoke, log, result, signal });
  await context.out.results(mergeMembers(result, extras, installMembers));
}

function installCommand(declared: Declared) {
  const command = new Command('install', { description: 'Install the service and start it.' });
  const views = { text: serviceInstall };
  const encoded = { json: json<ServiceInstallResult>() };
  return declared.settings.system === undefined
    ? command
        .result<ServiceInstallResult>({ views })
        .views(encoded)
        .action((context) => actInstall(declared, context))
    : command
        .option('system', systemOption)
        .option('account', accountOption)
        .requiredTogether('system', 'account')
        .result<ServiceInstallResult>({ views })
        .views(encoded)
        .action((context) => actInstall(declared, context));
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

/** The note of a user service's status when the system service is the one installed. */
function systemNoteOf(prepared: Prepared): Phrase | undefined {
  const { label, name } = prepared.run;
  if (!isSystemInstead(prepared)) {
    return undefined;
  }
  return prepared.run.spelled.system === undefined
    ? servicePhrase('installedAsSystemOnly', label)
    : servicePhrase(
        'installedAsSystemNote',
        label,
        commandOf({ name, scope: { kind: 'system' }, spelled: prepared.run.spelled }, 'status'),
      );
}

/**
 * What status reads of the service, and Loom's result. The destinations come before any manager
 * call, so status's own log records never decide whether a file exists.
 */
async function readStatus(prepared: Prepared, settings: ServiceSettings, context: ChildContext) {
  const names = installedNames(prepared);
  const unit =
    names === undefined ? undefined : { ...names, logs: logsOf(prepared, names.environment) };
  const found = destinations(context, prepared, { settings, unit });
  const installed = isInstalled(prepared);
  const systemNote = systemNoteOf(prepared);
  const read = await readForStatus(prepared, installed, context.options.check === true);
  const notes = systemNote === undefined ? read.notes : [...read.notes, systemNote];
  const subject = { ...prepared.service, account: names?.account, installed };
  return { read, result: statusOf(subject, { ...read, notes }, found), systemNote };
}

/**
 * `status`: the checks, then one result: what status read, with the author's members merged after it
 * for an installed unit. With `--check`, the report precedes any failure: the note's, when the system
 * service is the one installed, whatever the user's manager answered, or the stability check's.
 */
async function actStatus(
  declared: Declared,
  context: ResultContext<ServiceStatusResult>,
): Promise<void> {
  const { settings } = declared;
  const prepared = prepare(childRun(declared, 'status', context));
  const { read, result, systemNote } = await readStatus(prepared, settings, context);
  const extras = await statusExtras(settings, result, context);
  await context.out.results(mergeMembers(result, extras, statusMembers));
  if (context.options.check !== true) {
    return;
  }
  if (systemNote !== undefined || !read.last.running || read.replaced) {
    throw systemNote === undefined ? checkFailure(prepared, read) : new FatalError(systemNote);
  }
}

const checkOption = {
  description: 'Exit with 1 unless the service stays running for three seconds.',
  type: 'boolean',
} as const;

function statusCommand(declared: Declared) {
  const command = new Command('status', {
    description: 'Report whether the service is running.',
  }).option('check', checkOption);
  const views = { text: serviceStatus };
  const encoded = { json: json<ServiceStatusResult>() };
  return declared.settings.system === undefined
    ? command
        .result<ServiceStatusResult>({ views })
        .views(encoded)
        .action((context) => actStatus(declared, context))
    : command
        .option('system', systemOption)
        .result<ServiceStatusResult>({ views })
        .views(encoded)
        .action((context) => actStatus(declared, context));
}

/** The `service` group and its six children. */
function serviceCommand(declared: Declared) {
  const child = childrenOf(declared);
  return new Command('service', { description: 'Run this application as a background service.' })
    .command(installCommand(declared))
    .command(child('uninstall', 'Stop the service and remove it.', uninstallChild))
    .command(child('start', 'Start the service.', (each) => control(each, 'start')))
    .command(child('stop', 'Stop the service.', (each) => control(each, 'stop')))
    .command(child('restart', 'Restart the service.', (each) => control(each, 'restart')))
    .command(statusCommand(declared));
}

/** The service plugin for the settings, with the places its system service lives in. */
function servicePlugin(
  settings: ServiceSettings,
  places: PlacesByManager,
): Plugin<{}, {}, 'account' | 'check' | 'system'> {
  const judged = judgeSettings(settings);
  return plugin(identity, {
    commands: [serviceCommand({ places, settings: judged })],
    onGraphBuilt: judgeRun(judged.run),
    views: [serviceInstall, serviceStatus],
  });
}

export { servicePlugin };
