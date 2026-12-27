import { accessSync, constants, statSync } from 'node:fs';
import { basename, dirname, sep } from 'node:path';

import type { Host } from '@loomcli/core';

import { resolveLogFile, systemDirectory } from './directory.js';
import type { LogPlacement } from './directory.js';
import { LoggingError } from './error.js';
import { choicesOf } from './place.js';
import type { LogPlaceChoices } from './place.js';
import { writtenLevels } from './record.js';
import type { WrittenLevel } from './record.js';
import { systemServiceOf, variablePrefix } from './system-service.js';
import type { SystemService } from './system-service.js';

/**
 * One file destination as the author declared it.
 *
 * @public
 */
interface DeclaredLogFile {
  /** The declared `file`: a name in the default directory, an absolute path, or a `~/` path. */
  readonly file?: string | undefined;
  /** The declared level, before the operator's level variable. */
  readonly level: WrittenLevel;
  /** The declared `user`. */
  readonly user?: number | undefined;
  /** The declared `group`. */
  readonly group?: number | undefined;
  /** The declared `mode`. */
  readonly mode?: number | undefined;
  /** A number that stands for the author's `place` function in the process that built the graph. */
  readonly place?: number | undefined;
}

/**
 * The logging plugin's fact on the root Command: each file destination in declaration order, with
 * its `file` setting as declared, absent for the default name, its `level`, and its protection; and the names the
 * author gave the operator's two variables, absent for the name derived from the application and
 * `false` when the author turned the variable off. The plugin publishes it on every build.
 *
 * @public
 */
interface LoggingFilesFacts {
  /** Each file destination, in declaration order. Console destinations are not listed. */
  readonly files: readonly DeclaredLogFile[];
  /** The level variable's name, absent for the derived name, `false` when it is off. */
  readonly levelEnv?: string | false | undefined;
  /** The file variable's name, absent for the derived name, `false` when it is off. */
  readonly fileEnv?: string | false | undefined;
}

/**
 * Who a new log file belongs to and who may read it, each member absent where the folder or the
 * umask decides. In a system service, `user` is the account and `mode` is always present.
 *
 * @public
 * @sealed
 */
interface LogProtection {
  /** The user ID that owns each file and folder root creates. */
  readonly user?: number | undefined;
  /** The group ID of each new file and folder. */
  readonly group?: number | undefined;
  /** The permission bits of each new log file. */
  readonly mode?: number | undefined;
}

/**
 * One file destination as a run on a host writes it: the level it writes from, and its absolute
 * path and protection, or the `LoggingError` that names the variable the host lacks to resolve it.
 *
 * @public
 */
type ResolvedLogFile =
  | ({ readonly level: WrittenLevel; readonly path: string } & LogProtection)
  | { readonly level: WrittenLevel; readonly error: LoggingError };

/**
 * An operator variable the resolution could not use: its name and the value it held.
 *
 * @public
 */
interface RejectedLogVariable {
  /** The variable's name, such as `HEIMDALL_LOG_LEVEL`. */
  readonly variable: string;
  /** The value the variable held, as the host's environment holds it. */
  readonly value: string;
}

/**
 * The log files a run on a host writes, one per file destination in declaration order, and each
 * operator variable that held a value the resolution could not use and so left the author's
 * setting in place.
 *
 * @public
 */
interface ResolvedLogFiles {
  /** One entry per file destination, in declaration order. */
  readonly files: readonly ResolvedLogFile[];
  /** The level and the file variable when each held a value the resolution could not use. */
  readonly rejected: {
    readonly level?: RejectedLogVariable | undefined;
    readonly file?: RejectedLogVariable | undefined;
  };
}

/**
 * The host facts the resolution reads: the environment the variables and the default directory
 * come from, the home a `~/` path starts from, the platform that picks the default directory, and
 * the user ID an author's `place` receives.
 *
 * @public
 */
type LogFilesHost = Pick<Host, 'env' | 'home' | 'platform'> & {
  /** The run's user ID. */
  readonly uid?: number | undefined;
};

/** The variable a setting names: the default for `undefined`, none for `false`. */
function variableName(
  setting: string | false | undefined,
  application: string,
  suffix: string,
): string | undefined {
  if (setting === false) {
    return undefined;
  }
  return setting ?? `${variablePrefix(application)}_${suffix}`;
}

/** Checks one existing file, or walks up to the nearest existing directory, for a writable place. */
function writable(path: string, file: boolean): boolean {
  try {
    const stat = statSync(path);
    if (file ? stat.isDirectory() : !stat.isDirectory()) {
      return false;
    }
    accessSync(path, constants.W_OK);
    return true;
  } catch (error) {
    const parent = dirname(path);
    return (
      error instanceof Error &&
      Reflect.get(error, 'code') === 'ENOENT' &&
      parent !== path &&
      writable(parent, false)
    );
  }
}

/**
 * Whether a path can receive an append, judged without creating the file or its directory. A system
 * service's path is taken as written, because `install` and `status` resolve it as another user.
 */
function appendable(path: string, system: boolean): boolean {
  return !path.includes('\0') && (system || writable(path, true));
}

/** The operator's level, or the rejection of a value that names no written level. */
function operatorLevel(
  variable: string | undefined,
  env: LogFilesHost['env'],
): { level?: WrittenLevel; rejected?: RejectedLogVariable } {
  const value = variable === undefined ? undefined : env[variable];
  if (variable === undefined || value === undefined || value.trim() === '') {
    return {};
  }
  const normalized = value.trim().toLowerCase();
  const level = writtenLevels.find((candidate) => candidate === normalized);
  return level === undefined ? { rejected: { value, variable } } : { level };
}

/** Where a run's files go: the application, the facts paths resolve from, and its system service. */
interface Placed {
  readonly application: string;
  readonly placement: LogPlacement & { readonly uid: number | undefined };
  readonly system: SystemService | undefined;
}

/** The place `host` describes, where a system service's account stands in for the run's own user. */
function placedOn(host: LogFilesHost, application: string, logs: string | undefined): Placed {
  const { env, platform } = host;
  const system = systemServiceOf(application, env);
  return {
    application,
    placement: {
      directory:
        system === undefined
          ? undefined
          : systemDirectory(application, { account: system.account, logs, platform }),
      env,
      home: system?.home ?? host.home,
      platform,
      uid: system === undefined ? host.uid : system.uid,
    },
    system,
  };
}

/** The bits of a system service's log: the account's alone, and the group's to read when one is named. */
const privateMode = 0o600;
const groupMode = 0o640;

/** The author's protection, where a system service's log always belongs to its account. */
function protectionOf(
  declared: DeclaredLogFile,
  choices: LogPlaceChoices,
  system: SystemService | undefined,
): LogProtection {
  const { group = declared.group, mode = declared.mode, user = declared.user } = choices;
  return system === undefined
    ? { group, mode, user }
    : { group, mode: mode ?? (group === undefined ? privateMode : groupMode), user: system.uid };
}

/** The operator's file, resolved, or the rejection of a value that names no appendable file. */
function operatorFile(
  variable: string | undefined,
  { application, placement, system }: Placed,
): { path?: string; rejected?: RejectedLogVariable } {
  const value = variable === undefined ? undefined : placement.env[variable];
  if (variable === undefined || value === undefined || value.trim() === '') {
    return {};
  }
  const directory = value.endsWith(sep) || value.endsWith('/') || basename(value) === '';
  const path = directory ? undefined : resolveLogFile(value, application, placement);
  return typeof path === 'string' && appendable(path, system !== undefined)
    ? { path }
    : { rejected: { value, variable } };
}

/**
 * The log files a run of `application` on `host` writes, one per file destination of the fact in
 * declaration order, with the operator's variables applied: the level variable sets every file's
 * level, and the file variable replaces the first file's path. A value either variable holds that
 * the resolution cannot use, a level outside `trace`, `debug`, `info`, `warn`, and `error`, or a
 * file that is unresolvable or cannot be appended to, is listed under `rejected` and leaves
 * the author's setting. A fact with no file reads neither variable. It creates no file or
 * directory. The logging plugin writes and names its files through this same function.
 *
 * @example
 * ```ts
 * import { readExtension } from '@loomcli/core';
 * import type { CommandGraph, Host } from '@loomcli/core';
 * import { loggingFiles, resolveLoggingFiles } from '@loomcli/plugins/logging/extension';
 *
 * export function logFilePaths(graph: CommandGraph, host: Host): string[] {
 *   const facts = readExtension(graph.root, loggingFiles);
 *   if (facts === undefined) {
 *     return [];
 *   }
 *   const { files } = resolveLoggingFiles(facts, { application: graph.name, host });
 *   return files.flatMap((file) => ('path' in file ? [file.path] : []));
 * }
 * ```
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/plugins/logging.md
 *
 * @public
 */
function resolveLoggingFiles(
  facts: LoggingFilesFacts,
  context: { readonly application: string; readonly host: LogFilesHost },
): ResolvedLogFiles {
  const { files, rejected } = resolveFiles(facts, context);
  return { files, rejected };
}

/** One file as the settings, the author's `place`, and then the operator's path resolve it. */
function resolvedFile(
  declared: DeclaredLogFile,
  { application, placement, system }: Placed,
  operator: { readonly level: WrittenLevel | undefined; readonly path: string | undefined },
): ResolvedLogFile {
  const level = operator.level ?? declared.level;
  const own = resolveLogFile(declared.file, application, placement);
  const { env, home, platform, uid } = placement;
  const choices = choicesOf(declared.place, {
    env,
    home,
    path: own instanceof LoggingError ? undefined : own,
    platform,
    system: system !== undefined,
    uid,
  });
  const authored =
    choices.file === undefined ? own : resolveLogFile(choices.file, application, placement);
  const path = operator.path ?? authored;
  return path instanceof LoggingError
    ? { error: path, level }
    : { level, path, ...protectionOf(declared, choices, system) };
}

/**
 * What `resolveLoggingFiles` answers, and the system service the host describes. The service plugin
 * names the platform's log folder it reads, which a test replaces.
 */
function resolveFiles(
  facts: LoggingFilesFacts,
  {
    application,
    host,
    logs,
  }: { readonly application: string; readonly host: LogFilesHost; readonly logs?: string },
): ResolvedLogFiles & { readonly system?: SystemService | undefined } {
  const [first, ...rest] = facts.files;
  if (first === undefined) {
    return { files: [], rejected: {} };
  }
  const placed = placedOn(host, application, logs);
  const { level, rejected: badLevel } = operatorLevel(
    variableName(facts.levelEnv, application, 'LOG_LEVEL'),
    host.env,
  );
  const { path, rejected: badFile } = operatorFile(
    variableName(facts.fileEnv, application, 'LOG_FILE'),
    placed,
  );
  return {
    files: [
      resolvedFile(first, placed, { level, path }),
      ...rest.map((declared) => resolvedFile(declared, placed, { level, path: undefined })),
    ],
    rejected: { file: badFile, level: badLevel },
    system: placed.system,
  };
}

export { resolveFiles, resolveLoggingFiles };
export type {
  DeclaredLogFile,
  LoggingFilesFacts,
  LogFilesHost,
  LogProtection,
  RejectedLogVariable,
  ResolvedLogFile,
  ResolvedLogFiles,
};
