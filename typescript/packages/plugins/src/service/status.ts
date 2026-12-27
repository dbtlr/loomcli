import { existsSync, statSync } from 'node:fs';

import { localizedText, nowrap, phrasedData, readExtension } from '@loomcli/core';
import type { CommandGraph, ContextualStyle, Host, Phrase, ViewContext } from '@loomcli/core';

import { loggingFiles, resolveLoggingFiles } from '../logging/extension.js';
import { shown } from '../wording.js';
import type { Reading } from './backend.js';
import { memberRows, rowsText } from './members.js';
import type { ReservedMembers, Row } from './members.js';
import { servicePhrase } from './phrases.js';
import type { ServiceLogs, ServiceSession, ServiceStatus, ServiceStatusResult } from './types.js';

/** A logging fact with no files leaves console capture to the manager. */
const emptyFiles = 0;

/** Where status read the state: the label, the unit's path, its account, and whether a file is there. */
interface Subject {
  readonly label: string;
  readonly unit: string;
  readonly account: string | undefined;
  readonly installed: boolean;
}

/** Every member name `ServiceStatus` declares. */
const statusMembers: ReservedMembers<ServiceStatus> = {
  label: true,
  unit: true,
  account: true,
  installed: true,
  running: true,
  state: true,
  pid: true,
  restarts: true,
  lastExitCode: true,
  session: true,
  notes: true,
  output: true,
  logs: true,
};

/** Where the unit's console output and the application's log records go, each absent when unset. */
interface Destinations {
  readonly logs: ServiceStatus['logs'];
  readonly output: ServiceStatus['output'];
}

/** The output a system unit names, which is absent when it names none, and the logs it leads to. */
interface UnitOutput {
  readonly output?: string | undefined;
  /** The files the service logs to, absent when the unit names no system service. */
  readonly logs?: readonly { readonly path: string }[] | undefined;
}

/** What status read of the service: the last reading, the session, and the notes. */
interface Observed {
  readonly last: Reading;
  readonly notes: readonly Phrase[];
  readonly session?: ServiceSession;
}

/** Loom's status result, its members in the order the type lists them. */
function statusOf(
  { account, label, unit, installed }: Subject,
  { last: reading, notes, session }: Observed,
  { logs, output }: Destinations,
): ServiceStatus {
  return phrasedData({
    label,
    unit,
    ...(account === undefined ? {} : { account }),
    installed,
    running: reading.running,
    state: reading.state,
    ...(reading.pid === undefined ? {} : { pid: reading.pid }),
    ...(reading.restarts === undefined ? {} : { restarts: reading.restarts }),
    ...(reading.lastExitCode === undefined ? {} : { lastExitCode: reading.lastExitCode }),
    ...(session === undefined ? {} : { session }),
    notes,
    ...(output === undefined ? {} : { output }),
    ...(logs === undefined ? {} : { logs }),
  });
}

/** Reads the configured console output destination without creating anything. */
function outputOf(path: string | undefined): ServiceStatus['output'] {
  if (path === undefined) {
    return undefined;
  }
  try {
    return { path, exists: statSync(path).isFile() };
  } catch {
    return { path, exists: false };
  }
}

/** Where a unit that names no output sends its console output: the manager's capture. */
function managerCapture(host: Host): ServiceLogs {
  return { kind: 'manager', capture: host.platform === 'linux' ? 'journald' : 'none' };
}

/** Resolves the logging plugin's files for the status host, without creating them. */
function logsOf(graph: CommandGraph, host: Host, hasOutput: boolean): ServiceStatus['logs'] {
  const facts = readExtension(graph.root, loggingFiles);
  if (facts === undefined) {
    return undefined;
  }
  if (facts.files.length === emptyFiles) {
    return hasOutput ? undefined : managerCapture(host);
  }
  const resolved = resolveLoggingFiles(facts, { application: graph.name, host });
  return {
    kind: 'files',
    files: resolved.files.map((file) => {
      // The service checks require an absolute home and a supported platform before resolution.
      if ('error' in file) {
        throw file.error;
      }
      return { path: file.path, exists: existsSync(file.path) };
    }),
  };
}

/** Reads both destinations for the run's host, without creating either. */
function destinationsOf(
  { graph, host }: { readonly graph: CommandGraph; readonly host: Host },
  path: string | undefined,
): Destinations {
  const output = outputOf(path);
  return { logs: logsOf(graph, host, output !== undefined), output };
}

/** Each log file with whether it is there. */
function presenceOf(files: readonly { readonly path: string }[]): ServiceLogs {
  return { kind: 'files', files: files.map(({ path }) => ({ path, exists: existsSync(path) })) };
}

/** A system service's destinations, which its unit names, and none for a unit the run could not read. */
function systemDestinationsOf(
  { graph, host }: { readonly graph: CommandGraph; readonly host: Host },
  unit: UnitOutput | undefined,
): Destinations {
  if (unit === undefined) {
    return { logs: undefined, output: undefined };
  }
  const { logs: files, output } = unit;
  if (files !== undefined && files.length > emptyFiles) {
    return { logs: presenceOf(files), output: outputOf(output) };
  }
  const facts = readExtension(graph.root, loggingFiles);
  const captured = output === undefined && facts?.files.length === emptyFiles;
  return { logs: captured ? managerCapture(host) : undefined, output: outputOf(output) };
}

/**
 * The summary after the label: running with its pid, running, an installed agent waiting for the
 * next login, or the state word.
 */
function summaryOf(status: ServiceStatus, localize: (phrase: Phrase) => string): string {
  if (status.installed && status.state === 'not loaded' && status.session?.loggedIn === false) {
    return localize(servicePhrase('notLoadedAtLogin'));
  }
  if (status.state === 'restarting') {
    const facts = [
      ...(status.lastExitCode === undefined ? [] : [`exit ${status.lastExitCode}`]),
      ...(status.restarts === undefined ? [] : [`restarts ${status.restarts}`]),
    ].join(', ');
    return facts === '' ? status.state : `${status.state} (${facts})`;
  }
  if (!status.running) {
    return status.state;
  }
  return status.pid === undefined ? 'running' : `running (pid ${status.pid})`;
}

/**
 * The status text view: `<label>: <summary>`, then the unit's path, `account`, `output`, each `log`, each
 * `note`, and each scalar member the author added. Manager words and paths are escaped, and file
 * paths are kept whole for line breaking.
 */
function statusText(status: Readonly<ServiceStatusResult>, context: ViewContext): string {
  const { localize, style } = context;
  return rowsText(`${shown(status.label)}: ${shown(summaryOf(status, localize))}`, [
    [localize(servicePhrase('unitLabel')), nowrap(shown(status.unit))],
    ...accountRows(status.account, localize),
    ...outputRows(status.output, style, localize),
    ...logRows(status.logs, style, localize),
    ...localizedText(status, 'notes', context).map((note): Row => [
      localize(servicePhrase('noteLabel')),
      shown(note),
    ]),
    ...memberRows<ServiceStatus>(status, statusMembers),
  ]);
}

/** The account a system service runs as gets a row. */
function accountRows(account: string | undefined, localize: (phrase: Phrase) => string): Row[] {
  return account === undefined ? [] : [[localize(servicePhrase('accountLabel')), shown(account)]];
}

/** The redirected stdout and stderr file gets a row when configured. */
function outputRows(
  output: ServiceStatus['output'],
  style: ContextualStyle,
  localize: (phrase: Phrase) => string,
): Row[] {
  if (output === undefined) {
    return [];
  }
  const row = localize(servicePhrase('outputFileRow', output.path, output.exists));
  return [[localize(servicePhrase('outputLabel')), nowrap(style.escape(row))]];
}

/** Each file gets a row; a file-free installation names the manager's capture instead. */
function logRows(
  logs: ServiceStatus['logs'],
  style: ContextualStyle,
  localize: (phrase: Phrase) => string,
): Row[] {
  if (logs === undefined) {
    return [];
  }
  if (logs.kind === 'manager') {
    return [
      [
        localize(servicePhrase('logLabel')),
        style.escape(localize(servicePhrase('managerLogRow', logs.capture))),
      ],
    ];
  }
  return logs.files.map((file) => {
    const row = localize(servicePhrase('logFileRow', file.path, file.exists));
    return [localize(servicePhrase('logLabel')), nowrap(style.escape(row))];
  });
}

export {
  accountRows,
  destinationsOf,
  logRows,
  outputRows,
  statusMembers,
  statusOf,
  statusText,
  systemDestinationsOf,
};
export type { Destinations, UnitOutput };
