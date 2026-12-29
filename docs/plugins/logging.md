---
description: "The logging plugin: Destinations with independent levels, file rotation, console records, and OpenTelemetry export."
binds: mixed
---

# Logging plugin

This page documents the logging plugin, which writes core's log events as JSONL records to rotating files and stderr, each with its own level. An author installs it to keep a record of what an application did.

```ts sketch
// @loomcli/plugins/logging
import type { LogLevel, Plugin } from '@loomcli/core';

export type WrittenLevel = Exclude<LogLevel, 'fatal'>;
export type LoggingDestinationSettings =
  | {
      readonly to?: 'file';
      /** The log file: a name inside the default directory, an absolute path, or a path under ~/. */
      readonly file?: string;
      /** The lowest level written, info by default. A fatal event is never filtered by level. */
      readonly level?: WrittenLevel;
      /** The size in bytes past which the file rotates, 10_000_000 by default. */
      readonly maxBytes?: number;
      /** How many rotated copies are kept, 5 by default. With 0, a rotation deletes the file. */
      readonly keep?: number;
      /** The user ID that owns each file and folder root creates, the folder's owner by default. */
      readonly user?: number;
      /** The group ID of each file and folder root creates, the folder's group by default. */
      readonly group?: number;
      /** The permission bits of each log file the plugin creates, such as 0o640. The umask decides by default. */
      readonly mode?: number;
      /** Decides the file and its protection for each place the application runs. */
      readonly place?: (context: LogPlaceContext) => LogPlaceChoices | void;
      /** Called for each failure to resolve, create, append to, or rotate the file. Absent, a failure is ignored. */
      readonly onError?: (error: LoggingError) => undefined;
    }
  | {
      readonly to: 'console';
      readonly level?: WrittenLevel;
    }
  | {
      readonly to: 'otel';
      readonly logger: OpenTelemetryLogger;
      readonly level?: WrittenLevel;
    };
export interface LogPlaceContext {
  readonly system: boolean; // whether this is the application's system service
  readonly uid: number | undefined; // the user ID of the run, or of the service's account
  readonly home: string; // the home of the run, or of the service's account
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly platform: string;
  readonly path: string | undefined; // the path Loom would use; undefined when it cannot resolve one
}
export interface LogPlaceChoices {
  readonly file?: string; // resolved as the file setting is
  readonly user?: number;
  readonly group?: number;
  readonly mode?: number;
}
export type LoggingSettings = (
  | Exclude<LoggingDestinationSettings, { readonly to: 'otel' }>
  | { readonly destinations: readonly LoggingDestinationSettings[] }
) & {
  readonly levelEnv?: string | false;
  readonly fileEnv?: string | false;
  readonly failureHint?: 'runtime' | 'always' | 'defects' | false;
};
export type LoggingErrorKind = 'unresolved-directory' | 'create-directory' | 'append' | 'rotate';
export declare class LoggingError extends Error {
  readonly kind: LoggingErrorKind;
  readonly path: string | null; // the file or directory; null for unresolved-directory
  readonly variable?: string; // unresolved-directory: the unset variable, such as HOME
  readonly cause?: unknown; // the runtime's error for create-directory, append, and rotate; absent for unresolved-directory
}
export declare function logging(settings?: LoggingSettings): Plugin<{}, {}, never>;
```

```ts sketch
// @loomcli/plugins/logging/extension
import type { Extension, Host, StandardSchemaV1 } from '@loomcli/core';

export interface DeclaredLogFile {
  readonly file?: string | undefined; // as declared; absent for <app>.jsonl
  readonly level: WrittenLevel; // as declared, before the operator's level variable
  readonly user?: number | undefined; // as declared, like group and mode
  readonly group?: number | undefined;
  readonly mode?: number | undefined;
  readonly place?: number | undefined; // stands for the author's place function in this process
}
export interface LoggingFilesFacts {
  readonly files: readonly DeclaredLogFile[]; // each file destination, in declaration order
  readonly levelEnv?: string | false | undefined; // absent for the derived name
  readonly fileEnv?: string | false | undefined;
}
export declare const loggingFiles: Extension<'command', StandardSchemaV1<LoggingFilesFacts, LoggingFilesFacts>>;

export type LogFilesHost = Pick<Host, 'env' | 'home' | 'platform'> & { readonly uid?: number | undefined };
export interface LogProtection {
  readonly user?: number | undefined;
  readonly group?: number | undefined;
  readonly mode?: number | undefined;
}
export type ResolvedLogFile =
  | ({ readonly level: WrittenLevel; readonly path: string } & LogProtection)
  | { readonly level: WrittenLevel; readonly error: LoggingError }; // unresolved-directory
export interface RejectedLogVariable {
  readonly variable: string;
  readonly value: string;
}
export interface ResolvedLogFiles {
  readonly files: readonly ResolvedLogFile[]; // one per file destination, in declaration order
  readonly rejected: {
    readonly level?: RejectedLogVariable | undefined;
    readonly file?: RejectedLogVariable | undefined;
  };
}
export declare function resolveLoggingFiles(
  facts: LoggingFilesFacts,
  context: { readonly application: string; readonly host: LogFilesHost },
): ResolvedLogFiles;
```

```ts
import { Application } from '@loomcli/core';
import { help } from '@loomcli/plugins/help';
import { logging } from '@loomcli/plugins/logging';

export const heimdall = new Application('heimdall', {
  plugins: [
    help(),
    logging({ destinations: [
      { file: 'collector.jsonl', level: 'debug' },
      { to: 'console', level: 'warn' },
    ] }),
  ],
});
```

A `log.info('Indexed sessions.', { count: 3 })` in that application's `serve` action appends one line to `~/.local/state/heimdall/collector.jsonl` on Linux:

```json
{"time":"2026-10-10T14:03:22.418Z","level":"info","message":"Indexed sessions.","fields":{"count":3},"application":{"name":"heimdall","version":"0.0.0"},"run":"4bf92f3577b34da6a3ce929d0e0e4736","path":["serve"],"plugin":null}
```

The logging plugin writes each [log event](../core/logging.md) as one JSON record, appended to files that rotate by size and written to stderr for a system that captures its own logs, and emits it as an OpenTelemetry log record through the author's own logger. Each logging destination has its own level, and an operator sets the files' level and redirects the first file through two variables named after the application. Beside its `onLog` hook, it publishes its files as a fact on the root Command and adds a hint under a failure that names the log file and the run; it has no option, middleware, view, or slot. It logs which file it writes, which `-v` shows, and each rotation, which `-vv` shows.

- **Several destinations.** `logging({ destinations: [...] })` writes to each entry in list order. Each entry is `LoggingDestinationSettings`, a file with its own `file`, `level`, `maxBytes`, `keep`, `user`, `group`, `mode`, `place`, and `onError`, a console with its own `level`, or an OpenTelemetry logger as described below. The list allows any number of file, console, and OpenTelemetry entries. An empty list records nothing. There is no predicate setting. A failed file write calls only that file's `onError` and, if the callback returns, later destinations still write. The same JSONL bytes reach every eligible file and console destination; OpenTelemetry entries receive the mapped record below.
- **Settings.** `logging()` fills each omitted setting with its default and judges none of them: the settings type bounds each key, and each entry holds no file key beside `to: 'console'`.
- **The record.** One event is one line: the event as `JSON.stringify` writes it, with its keys in the order `time`, `level`, `message`, `fields`, `application`, `run`, `path`, `plugin`, `failure`, `defect`, an absent key omitted, followed by one newline. File and console logging destinations write the same bytes.
- **The level.** An event below a logging destination's `level` is skipped for that logging destination alone. A `fatal` event is never skipped by `level`; the logging destination's own rules and the failed-write rules still apply to it.
- **The file.** With `to: 'file'`, the default, the plugin writes to a file in the default directory, which it reads from the log destination's `env`, `home`, and `platform` alone:

  | Platform | Default directory |
  | --- | --- |
  | `darwin` | `<home>/Library/Logs/<app>/` |
  | any other | `$XDG_STATE_HOME/<app>/`, or `<home>/.local/state/<app>/` when `XDG_STATE_HOME` is unset or not absolute |

  `<app>` is the application's name, and `<home>` is `destination.home`, the run's [`host.home`](../core/host.md#the-home-and-temporary-folders). The plugin resolves the directory through core's [`applicationDirectory('logs', ...)`](../core/installation-record.md), so a home or an `XDG_STATE_HOME` that is empty or not an absolute path counts as unset, and an unresolved home is reported under `HOME`. The file is `<app>.jsonl` with no `file` setting. A `file` that is a bare or relative name resolves inside the default directory, an absolute one is used as written, and one that starts with `~/` resolves from `destination.home`, or in a system service from the account's home, counting only when it is an absolute path. A relative `file` never resolves against the working directory. The plugin creates a missing directory and its parents.
- **One log for each place.** A user's own runs log in that user's home, and a run under `sudo` logs in the home `sudo` gives it. An application's [system service](service.md#the-system-services-log) logs in the platform's log folder, in a folder of its account's own, `/var/log/<app>/<account>/` on Linux and `/Library/Logs/<app>/<account>/` on macOS, because a system account often has no home. That folder is the service's default directory: a bare or relative `file` resolves inside it, and `~/` starts from the account's home. The service's unit sets `<APP>_SYSTEM_SERVICE`, named as the [operator variables](#operator-variables) are, to one line of JSON with the account's `account`, `uid`, and `home`. Where it holds those three, the run logs as the system service, and the account's `uid` and `home` stand in for the run's own in everything this page says about the file, even when the service's `HOME` names another folder. Any other value counts as unset. A command of the application that the service starts inherits the variable and logs there too.
- **Choosing by place.** `place` decides one file's location and protection where one fixed setting does not suit every place:

  ```ts
  import { logging } from '@loomcli/plugins/logging';

  export const records = logging({
    place: ({ system }) => (system ? { file: '/srv/notes/log/notes.jsonl', group: 4, mode: 0o640 } : undefined),
  });
  ```

  - **What it receives.** `system`, `uid`, `home`, `env`, and `platform` describe the place. For a system service they are the account's, and `env` holds at least the variables the unit sets. `path` is the file the other settings give, before the operator's variable, and `undefined` when the home that would hold it cannot be resolved.
  - **What it returns.** Any of `file`, `user`, `group`, and `mode`, each in place of the setting of that name, or nothing to keep them all.
  - **When it runs.** The plugin calls it each time it resolves the file, at every log event included, and the service plugin calls it through [the file fact](#the-file-fact) at `install` and `status`. It is synchronous, and gives the same answer for the same place. One that throws takes the path of [author code that fails](#when-author-code-fails).
- **Who owns the file.** A run as root, one whose `destination.uid` is 0, gives each log file it creates, a new file after a rotation included, and each folder it creates for one, to a user and a group, so the user's own runs can write to a log that a run under `sudo` started. On macOS, `sudo` keeps the user's `HOME`, so such a run writes to the log in the user's home.
  - **By default** the new file or folder takes the user and group of the folder it is created in. In a folder root owns, such as `/var/log`, the owner stays root and the group is the folder's.
  - **`user` and `group`** are numeric IDs, and each one set replaces its default in every folder: `logging({ file: '/var/log/notes/notes.jsonl', user: 498, group: 20, mode: 0o640 })`. The plugin looks up no names, because it writes each record synchronously, and looking up another user's name takes another program. A run as any other user ignores both, because only root can give a file away.
  - **`mode`** sets the permission bits of each log file the plugin creates, whatever the umask and whoever runs it. Unset, the umask decides. A folder's bits always follow the umask.
  - **In a system service** the account owns its log, whoever owns the folder and even when the account is root, so `user` has no effect. Without `mode`, only the account can read the log and write to it, and with `group` set that group can read it too: `0o600` and `0o640`.
  - **The group in a system service** comes from the log's folder, because an account cannot give a file to a group it is not in. An account that is root gives it the group itself. [`install`](service.md#the-system-services-log) puts `group` on the folders it prepares. In a folder that gives new files another group, a new log file gets no group permissions at all, so a group the author did not name never reads it. One folder has one group, so files for different groups need different folders.
  - **What is already there** keeps its owner, group, and mode: the plugin changes only what the same write created. A log an earlier release left to root in a user's home stays root's until someone gives it back, as with `sudo chown -R "$(id -u):$(id -g)" ~/Library/Logs/notes`.
  - **Two runs as root that start together** before the log's folder exists can still leave the log with root, because a new folder is root's for a moment before it is given away. The user's later runs then lose their records until someone gives the log back, as above. Once the folder is there, this cannot happen.
  - **A user's run beside root's.** A new file or folder is root's for a moment, so a user's run that writes just then can lose that record, reported to `onError`. Its later records are written.
  - **A link to a missing file.** When the log's path is itself a link and the file it names does not exist, a run as root creates nothing, because the file would belong to root, or go to `user` wherever the link points. The record is lost, and the failure is reported as `append`. Any other run creates the file the link names, with `mode`. A link to a file that exists, and a link to a folder on the way, change nothing here. So a run as root creates the log where a linked folder leads, and whoever can change a folder above the log's own folder can choose where. Give each log a folder of its own, outside the other logs' folders.
  - **Rotating through a link** keeps the link, under Rotation. As root, the new file takes the user and group of the file it replaces, where `user` and `group` are unset, because the folder the link leads to may belong to someone else. Between the rename and the new file, the link leads to a missing file for a moment, so another run as root that writes just then can lose that record, reported as `append`.
- **Appending.** The plugin appends each record with one synchronous write before its `onLog` hook returns. The record survives a `process.exit()` or a kill after that write. An abrupt exit during [environment preparation](../core/plugin-contract.md#environment-preparation) can lose events that have yet to reach the hook. Several processes may append to one file, and on a local file system each record lands whole.
- **Rotation.** Before a write that would take the file past `maxBytes`, the plugin renames the file to its first copy, shifting each older copy up one, deletes the copy past `keep`, and starts a new file, with no timer. With `keep: 0` the plugin keeps no copy: it deletes the file and starts a new one, as logrotate's `rotate 0` does. A copy's name puts its number before the file's last extension, `collector.1.jsonl`, or after a name with none, `hub.1`. A record larger than `maxBytes` is written whole to the new file. When the log's path is itself a link, the plugin rotates the file the link leads to, with its copies beside that file and named after it, and the link stays, so a log an operator moved to another disk stays there. That takes write access to the folder the link leads to. Without it the rotation fails, is reported as `rotate`, and the file keeps growing. When a rename fails because another process rotated first, the plugin appends to the file now at the path. The plugin takes no lock. Several processes may append to one file and rotate it, and while their rotations follow one another every record stays in the file or a copy until its copy passes `keep`. Two processes that rotate one file at the same instant may each rotate it, and a rename of one can replace a copy the other just moved, so records in the copies can be lost early; every line still lands whole, and later records land in the file.
- **The console.** With `to: 'console'`, the plugin writes each record to `destination.stderr`, the log destination's stream, and writes nothing when it is `null`. It never writes to stdout, which carries the run's output and, under MCP, the protocol. Under `run()`, that stream is the run's stderr, and core keeps each record in call order with the run's log lines, warnings, and progress lines, on a terminal and off one. A record reaches stderr in the log call when nothing waits ahead of it, so it survives a `process.abort()`, a `SIGKILL`, or a crash that follows. A record logged while an earlier write is still queued, such as right after an unawaited `out.warn`, waits for that write, and an abort before its turn loses both; `process.exit()` and a signal's shutdown write them. A record logged in an `onShutdown` handler reaches stderr before the process ends. [A log event's writes](../core/output.md#at-the-processs-end) has the rule.
- **A failed write.** When the default directory cannot be resolved because a variable it needs is unset, or creating the directory, an append, or a rename fails, the plugin calls `onError` with a `LoggingError`: `kind` names the step, `path` the file or directory, `variable` the unset variable, and `cause` the runtime's error. It calls `onError` synchronously, once for each failure, every record included, ignores what it returns, and the next record tries the file again. A new file or folder that cannot be given its user, group, or mode is removed again, and reported with its own path, as `append` for the file and `create-directory` for the folder. With no `onError`, the failure is ignored: the record is lost and the run continues. The plugin writes nothing to stderr of its own but the warning about an [operator variable](#operator-variables) it cannot use: the two lines of [At -v and in the log](#at--v-and-in-the-log) are log events core shows. An `onError` that ends the process ends it. One that throws is an author's defect, as [When author code fails](#when-author-code-fails) states.
- **Invocation by name.** Events of an action's `invoke`, MCP tool calls included, reach the outermost run's logging destinations. An `app.invoke` writes the file from the `env` the call captured or its `host` replaced, and nothing to stderr.
- **Names.** `logging`, `LoggingSettings`, `LoggingDestinationSettings`, `LogPlaceContext`, `LogPlaceChoices`, `WrittenLevel`, `LoggingError`, and `LoggingErrorKind` are exported from `@loomcli/plugins/logging`. `loggingFiles`, `resolveLoggingFiles`, and the types above are exported from `@loomcli/plugins/logging/extension`, with `WrittenLevel`, `LoggingError`, and `LoggingErrorKind` as types.

The existing single-destination shorthand remains supported: `logging()`, `logging({ file: 'collector.jsonl', level: 'debug' })`, and `logging({ to: 'console', level: 'warn' })` keep their behavior. With no settings, the plugin writes one default file at `info`. To add a destination, move the existing settings into the `destinations` list beside the new entry. Levels and file settings belong to the entries, with no shared level or file setting.

## At -v and in the log

| Level | Line | When |
| --- | --- | --- |
| `-v` | `Logging to /home/me/.local/state/heimdall/collector.jsonl.` | Once per file entry per outermost run, after the first record the plugin appends to that file in it. A run that appends none writes no line. |
| `-vv` | `Rotated /home/me/.local/state/heimdall/collector.jsonl.` | After each rotation that renamed or deleted the file, with `keep: 0` included. |

The path is the file's absolute path as the plugin resolved it. Console entries write neither line. Each file entry tracks its announcement independently.

- **Where.** The hook logs both lines through the [Log destination's](../core/lifecycle-hooks.md#observing-log-events) `log`, `debug` for `Logging to` and `trace` for `Rotated`, each with the constant template `Logging to {path}.` or `Rotated {path}.` and the path in `fields`. Core shows them as [log lines](../core/logging.md#at--v) at the outermost run's verbosity: under an action's `invoke` and an MCP tool call they follow the parent run, and under `app.invoke` they land in the call's `messages` when its values ask for them. `-v -q` shows neither. Core logs no event before the outermost run's verbosity settles, so every line reads the settled verbosity, and every value a line shows passes through [`escapeControlCharacters`](../core/styles.md#strings-and-composition).
- **No recursion.** An event logged through the Log destination's `log` reaches every other installed `onLog` hook and never this plugin's own, so none of its logging destinations holds the plugin's lines, and a line about a record never leads to another record. Another plugin that records events, such as an exporter, receives them.
- **Log events.** The plugin records no [change event](../core/logging.md#change-events): it changes only its own log file.

## When author code fails

The plugin calls the author's `place` to resolve a file, `onError` for a failed file write, and `logger.emit` for an OpenTelemetry record. A `place` that throws takes the same hook failure path and stops every destination for that event, one declared before the file included, because the plugin resolves every file before it writes. An `emit` that throws takes that path too and stops later destinations for that event. An `onError` that throws throws from the plugin's hook, which core reports as a hook's throw under [Observing log events](../core/lifecycle-hooks.md#observing-log-events), and it takes the [ordinary failure path](../core/failures.md#the-ordinary-failure-path). An author's catch is final. The plugin calls `onError` once for each failed write and ignores what it returns.

## OpenTelemetry destination

Pass your configured OpenTelemetry logger in the destination list:

```ts
import { logs } from '@opentelemetry/api-logs';
import { logging } from '@loomcli/plugins/logging';

export const records = logging({ destinations: [
	{ to: 'otel', logger: logs.getLogger('notes'), level: 'debug' },
	{ to: 'console', level: 'warn' },
] });
```

The author installs and configures the OpenTelemetry SDK, its resource, processors, exporters, and shutdown. Loom adds no runtime OpenTelemetry dependency. `OpenTelemetryLogger` requires only `emit(record: OpenTelemetryLogRecord): void`, structurally compatible with the API Logger. `OpenTelemetryLogger`, `OpenTelemetryLogRecord`, and `OpenTelemetryLogValue` are exported from `@loomcli/plugins/logging`.

Each eligible event calls `emit` once, synchronously, in destination order. The default level is `info`; fatal events always reach it. File and console entries keep their JSONL format. The OpenTelemetry record maps as follows:

| Event | Record |
| --- | --- |
| `time` | `timestamp`, a Date with the same instant |
| `level` | `severityText`, unchanged; `severityNumber`: trace 1, debug 5, info 9, warn 13, error 17, fatal 21 |
| `message` | `body`, the template as written, with no interpolation |
| `fields` | `attributes['loom.fields']`, the complete map, already redacted by core |
| `application.name`, `application.version` | `attributes['service.name']`, `attributes['service.version']` |
| `run` | `attributes['loom.run']` |
| `path` | `attributes['loom.path']`, an array |
| `plugin` | `attributes['loom.plugin']`, the identity or null |
| `failure`, when present | `attributes['loom.failure']`, the complete failure form |
| `defect`, when present | `attributes['exception.type']`, `attributes['exception.message']`, and `attributes['exception.stacktrace']` when it has a stack |

The semantic conventions place `service.name` and `service.version` on the Resource, which the plugin leaves to the author's SDK: set the Resource's `service.name` to the application's name, or an SDK reports `unknown_service:<process>` there beside the record's `service.name`.

Fields and failure forms keep nested JSON values, including arrays and nulls. The bridge copies containers for the SDK and leaves the frozen event intact. Nesting fields under `loom.fields` prevents a field named `service.name` or `loom.run` from replacing record facts. Application identity uses semantic convention names as record attributes; the SDK's resource remains the author's configuration.

A run ID has the shape of a trace ID but establishes no span or trace context. The bridge leaves OpenTelemetry context unset so the SDK can use its active context. No exception detail is invented for a failure that has no defect detail. A logger that throws takes the ordinary hook failure path described above, without retries or a separate error callback.

## Operator variables

`HEIMDALL_LOG_LEVEL=debug heimdall serve` writes every file destination from `debug` without a rebuild, and `HEIMDALL_LOG_FILE=~/report.jsonl heimdall serve` writes the first file destination to `~/report.jsonl`. The operator's value beats the author's setting and the author's `place`. The author's `user`, `group`, and `mode`, from either, still apply to a file the operator picked, under [the same rules](#logging-plugin).

- **The names.** The application's name uppercased, each character outside `A`-`Z` and `0`-`9` replaced by `_`, then `_LOG_LEVEL` or `_LOG_FILE`: `my-tool` reads `MY_TOOL_LOG_LEVEL` and `MY_TOOL_LOG_FILE`. Both are on by default. `levelEnv: 'DETAIL'` or `fileEnv: 'RECORD'` renames either, and `false` turns either off. Logging supplies default names so operators can control logging without asking the author to declare a binding.
- **What they change.** The level, one of `trace`, `debug`, `info`, `warn`, and `error`, sets every file destination's level. The value is trimmed and matched case-insensitively, so `DEBUG` and ` debug ` select `debug`; an empty or whitespace-only value of either variable counts as unset and warns nothing. Console and OpenTelemetry destinations keep theirs, so a supervisor's output is unchanged. The file replaces the first file destination's path, resolved as a `file` setting is, so a bare name lands inside the default directory; other files keep theirs. An installation with no file destinations reads neither variable.
- **A path outside UTF-8.** The file variable names a file by its own bytes, so records, rotated copies, and the [service plugin](service.md)'s look for the file all use exactly that file. A message, a log event's `path` field, and a `status` row show each byte outside UTF-8 as `\xFF`. A level is text, so a value outside UTF-8 is unusable. The TypeScript runtime has already replaced such bytes.
- **When.** The plugin reads both settings from `destination.env` at each event. A file or level [dotenv](dotenv.md) imports applies from the first event, including the import itself and anything an earlier environment hook logged. Core delivers these events when [environment preparation](../core/plugin-contract.md#environment-preparation) ends or the run is cancelled. The plugin never reads `process.env`.
- **An unusable value.** A level outside the five, a file whose path the host cannot resolve, and one that cannot receive an append keep the author's setting for that variable. The plugin judges a path by the file, or its nearest existing parent directory, and creates neither. In a system service it takes the path as written, without asking whether the file can receive an append, because `install` and `status` resolve the same file for the account and run as someone else. `install` says when the account cannot write there. It warns once per outermost run, at its first log event, through the destination's [`out.warn`](../core/lifecycle-hooks.md#observing-log-events), which prints at every verbosity:

  ```text
  ⚠ Cannot use HEIMDALL_LOG_LEVEL=verbose as a log level. Use trace, debug, info, warn, or error; using the application's log levels for this run.
  ```

  A run that logs no event writes no record, so the value changes nothing and the plugin warns nothing.

## Failure hints

```text
The run failed.
Read the log of this run in /home/me/.local/state/heimdall/heimdall.jsonl (run 4bf92f3577b34da6a3ce929d0e0e4736).
```

`failureHint` selects the failures that name the log:

| Value | Failures |
| --- | --- |
| `'runtime'` (default) | Every failure but a usage error; rejected input (`InputError`) is a usage error |
| `'always'` | Every failure |
| `'defects'` | An `InternalError` or a `DeclarationError` |
| `false` | None |

The hint names each file the failure's own [failure event](../core/logging.md) was appended to, in declaration order, each once, with the run's `run`, which every record of the run carries, so `grep` finds its records. Core logs the failure event before it calls the [`onFailure`](../core/lifecycle-hooks.md#failure-hints) hooks, so a failure that is the run's first record earns the hint too. A console destination, a write that failed, and a file of another run earn none. A failure under an action's `invoke` names its own run.

## The file fact

The plugin adds `loggingFiles` to the root Command on every graph build, so `inspect()` reports it and another plugin reads it with `readExtension(graph.root, loggingFiles)`:

```json
{ "@loomcli/plugins/logging/files": { "files": [{ "file": "collector.jsonl", "level": "debug" }] } }
```

The fact holds what the author declared and no host fact: each file destination in declaration order, its `file` absent for the default name, its `user`, `group`, and `mode` when set, and `levelEnv` and `fileEnv` when the author set them. `resolveLoggingFiles(facts, { application, host })` turns it into the files a run of `application` on `host` writes. It applies the operator's variables from `host.env`, so a reader names the file the run writes, returns each file's absolute path, level, and protection, or the `LoggingError` that names the variable the host lacks, and lists under `rejected` each variable whose value it passed over. It creates nothing. A fact is plain data, so `place` in it is a number that stands for the author's function in the process that built the graph, and `resolveLoggingFiles` calls that function. The number means nothing in any other process, so remove `place` from a fact that came from one before you resolve it. `host.uid` reaches the function and changes nothing else, and `<APP>_SYSTEM_SERVICE` in `host.env` replaces it and `host.home`. The plugin writes and names its files through the same function. A plugin that names the log file, such as the [service plugin](service.md)'s `status`, imports `@loomcli/plugins/logging/extension`, which holds the descriptor and the resolver alone, and never the logging entry:

```ts
import { readExtension } from '@loomcli/core';
import type { CommandGraph, Host } from '@loomcli/core';
import { loggingFiles, resolveLoggingFiles } from '@loomcli/plugins/logging/extension';

export function logFilePaths(graph: CommandGraph, host: Host): string[] {
  const facts = readExtension(graph.root, loggingFiles);
  if (facts === undefined) {
    return [];
  }
  const { files } = resolveLoggingFiles(facts, { application: graph.name, host });
  return files.flatMap((file) => ('path' in file ? [file.path] : []));
}
```

The [service plugin's status](service.md#status) reads this fact and resolver to show each file path, or the manager's console capture when no files are declared. For a user service it resolves paths for the host running status, and a service whose manager supplies different environment variables can write elsewhere. For a system service it resolves them from the variables the unit file sets.
