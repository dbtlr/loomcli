---
description: "The service plugin: running an application as a user service, or as a system service for a named account."
binds: all
---

# Service plugin

This page documents the service plugin, which runs one of an application's Commands as a service the platform supervises, for the user or for [a named account](#a-system-service), and starts, stops, restarts, reports on, and removes it. An author installs it so an operator can keep the application running in the background.

```ts sketch
// @loomcli/plugins/service
import type { ActionContext, DeclaredView, Host, Log, Plugin } from '@loomcli/core';

export interface ServiceStatus {
  readonly label: string; // the settings' label
  readonly unit: string; // the unit file's path
  readonly account?: string; // the account a system service runs as, absent for a user service
  readonly installed: boolean; // whether a file is at the unit's path
  readonly running: boolean; // whether the manager reports a running process
  readonly state: string; // the manager's state word, activating, restarting, not installed, not loaded, or unknown
  readonly pid?: number; // the running process, when the manager reports one
  readonly restarts?: number; // how often the manager started the process again, when it reports a count
  readonly lastExitCode?: number; // the code the last process exited with, when the manager reports one
  readonly session?: ServiceSession; // the user's login session, when the session read answered
  readonly notes: readonly string[]; // sentences about the user's session, an unreadable state, and an installed system service
  readonly output?: { readonly path: string; readonly exists: boolean };
  readonly logs?: ServiceLogs;
}
export type ServiceStatusExtras = { readonly [Key in keyof ServiceStatus]?: never } & Readonly<Record<string, unknown>>;
export type ServiceStatusResult = ServiceStatus & Readonly<Record<string, unknown>>;
export interface StatusContext {
  readonly result: ServiceStatus; // what status read
  readonly host: Host; // the run's host
  readonly invoke: ActionContext<unknown>['invoke']; // the status action's invoke
  readonly signal: AbortSignal; // the run signal
  readonly log: Log; // the run's log
}
export interface ServiceSession {
  readonly loggedIn: boolean; // whether the user has a login session the manager runs the unit in
  readonly lingering?: boolean; // on systemd, whether the user's units outlive their sessions
}
export type ServiceLogs =
  | { readonly kind: 'files'; readonly files: readonly { readonly path: string; readonly exists: boolean }[] }
  | { readonly kind: 'manager'; readonly capture: 'journald' | 'none' };
export interface ServiceInstall {
  readonly label: string; // the settings' label
  readonly unit: string; // the unit file's path
  readonly account?: string; // the account a system service runs as, absent for a user service
  readonly manager: 'systemd' | 'launchd';
  readonly written: boolean; // whether this run wrote the unit file
  readonly start: 'now' | 'at-login'; // started now, or starts at the user's next login
  readonly running: boolean; // whether the start window ended with a running process
  readonly pid?: number; // the running process, when the manager reports one
  readonly session?: ServiceSession;
  readonly notes: readonly string[]; // sentences about the user's session, a root service whose program others can change, and a log the service cannot keep as set
  readonly output?: { readonly path: string; readonly exists: boolean };
  readonly logs?: ServiceLogs;
  readonly statusCommand: string; // the command that reports on the service, such as notes service status
}
export type ServiceInstallExtras = { readonly [Key in keyof ServiceInstall]?: never } & Readonly<Record<string, unknown>>;
export type ServiceInstallResult = ServiceInstall & Readonly<Record<string, unknown>>;
export interface InstalledContext {
  readonly result: ServiceInstall; // what Loom installed and how it starts
  readonly host: Host; // the run's host
  readonly invoke: ActionContext<unknown>['invoke']; // the install action's invoke
  readonly signal: AbortSignal; // the run signal
  readonly log: Log; // the run's log
}
export interface ServiceAccount {
  readonly name: string; // the account's name in the user database
  readonly home: string; // its home folder
}
export interface EnvironmentContext {
  readonly options: Readonly<Record<string, unknown>>; // the validated options of the install run
  readonly account?: ServiceAccount; // the account a system service runs as, absent for a user service
}
export interface SystemContext {
  readonly host: Host; // the run's host
  readonly account: ServiceAccount; // the account the service will run as
  readonly options: Readonly<Record<string, unknown>>; // the validated options of the install run
  readonly program: {
    readonly path: string; // the first word of the program the unit runs
    readonly changeable?: string; // the first path an account other than root can change on the way to a file of the program
  };
  readonly output?: string; // the output file Loom chose, absent when the setting is
  readonly workingDirectory: string; // the folder Loom chose
}
export interface SystemChoices {
  readonly output?: string; // an absolute path for stdout and stderr
  readonly workingDirectory?: string; // an absolute path the service runs from
  readonly program?: string; // an absolute path to run in place of the program that ran install
}
export interface ServiceSettings {
  /** The unit's reverse-DNS name, such as com.acme.notes. */
  readonly label: string;
  /** The argument words the unit runs the application with, such as ['serve']. */
  readonly run: readonly string[];
  /** Variables the unit sets, computed from the host running install. */
  readonly environment?: (host: Host, context: EnvironmentContext) => Readonly<Record<string, string>>;
  /** A file for stdout and stderr, absolute, or relative to the host's home for a user service. A system service keeps a relative path's file name in the platform's log folder. */
  readonly output?: string;
  /** Allows a system service that runs as a named account: true for Loom's defaults, or a function that decides each install. */
  readonly system?: true | ((context: SystemContext) => Promise<SystemChoices | void> | SystemChoices | void);
  /** Lets install as root write a user service into another user's home, which Loom refuses by default. */
  readonly allowRootInstall?: true;
  /** The manager's stop timeout in milliseconds. launchd caps it at 60 seconds on macOS 26.4 and later. */
  readonly stopTimeout?: number;
  /** Members install adds to its result, after Loom's own. */
  readonly installed?: (context: InstalledContext) => Promise<ServiceInstallExtras> | ServiceInstallExtras;
  /** Members status adds to its result, after Loom's own, once the unit is installed. */
  readonly status?: (context: StatusContext) => Promise<ServiceStatusExtras> | ServiceStatusExtras;
}
export declare function service(settings: ServiceSettings): Plugin<{}, {}, 'account' | 'check' | 'system'>;

// @loomcli/plugins/service/views
export declare const serviceInstall: DeclaredView<ServiceInstallResult>; // identity @loomcli/plugins/service/install
export declare const serviceStatus: DeclaredView<ServiceStatusResult>; // identity @loomcli/plugins/service/status
export type {
  ServiceInstall,
  ServiceInstallResult,
  ServiceLogs,
  ServiceSession,
  ServiceStatus,
  ServiceStatusResult,
} from '@loomcli/plugins/service';
```

```ts
import { Application, Command } from '@loomcli/core';
import type { InvocationOutcome } from '@loomcli/core';
import { help } from '@loomcli/plugins/help';
import { service } from '@loomcli/plugins/service';

const serve = new Command('serve')
  .option('port', { type: 'string' })
  .action(async () => {});
const health = new Command('health').action(async ({ out }) => await out.print('ok, v1.5.0'));

export const notes = (healthOf: (outcome: InvocationOutcome) => string) => new Application('notes', {
  description: 'Keep notes in sync.',
  plugins: [
    help(),
    service({
      label: 'com.acme.notes',
      run: ['serve', '--port', '8080'],
      environment: ({ env }) => ({ PATH: env.PATH ?? '' }),
      output: 'logs/notes.log',
      stopTimeout: 60_000,
      installed: () => ({ listen: '127.0.0.1:8080' }),
      status: async ({ result, invoke }) => (result.running ? { health: healthOf(await invoke(['health'], {})) } : {}),
    }),
  ],
}).command(serve).command(health);
```

```text
$ notes service install
Wrote /home/me/.config/systemd/user/com.acme.notes.service.
Installed com.acme.notes and started it (pid 4120).
  unit    /home/me/.config/systemd/user/com.acme.notes.service (written)
  output  /home/me/logs/notes.log
  note    Lingering is off, so com.acme.notes stops when you log out. Run loginctl enable-linger to keep it running.
  listen  127.0.0.1:8080
  next    Run notes service status to check on it.
$ notes service status
com.acme.notes: running (pid 4120)
  unit    /home/me/.config/systemd/user/com.acme.notes.service
  output  /home/me/logs/notes.log
  note    Lingering is off, so com.acme.notes stops when you log out. Run loginctl enable-linger to keep it running.
  health  ok, v1.5.0
$ notes service stop
Stopped com.acme.notes.
$ notes service uninstall
Removed /home/me/.config/systemd/user/com.acme.notes.service.
```

`service()` is the service plugin. It installs one of the application's own Commands as a service the platform supervises, and starts, stops, restarts, reports, and removes it. Its identity is `@loomcli/plugins/service`, and its whole contribution is one [plugin Command](../core/plugin-contract.md#plugin-commands) group, one graph check, and two declared views, `serviceInstall` and `serviceStatus`, which it lists under its `views` and which the results of `install` and `status` render.

- **Two kinds.** Without `--system`, a child acts on the user service: a systemd user unit on Linux and a launchd user agent on macOS. With it, a child acts on the system service: a systemd system unit and a launchd daemon, under [A system service](#a-system-service).
- **Settings.** At the call, `service()` throws a `DeclarationError` marked on the invalid setting under [the service settings rule](../core/diagnostics.md#loomclipluginsservicesettings). A label is two or more segments joined by `.`, each a letter or digit followed by letters, digits, and `-`, and at most 247 characters long so `<label>.service` fits systemd's 255-character unit name. When set, `output` must be a nonempty path, and `stopTimeout` must be a positive whole number of milliseconds. On macOS 26.4 and later, launchd caps the effective timeout at 60 seconds. The graph check judges the run words.
- **The run words.** On every graph build, the plugin's `onGraphBuilt` hook reads `run` with [`locate`](../core/graph-inspection.md#locating-a-word), and throws a `DeclarationError` unless the words route to a Command with an action and every word reads: an option word names a declared option and has its value, a plain word fills an argument, before a bare `--` or after one, and a word after a bare `--` on a Command that declares the [passthrough mode](../core/options.md#passthrough) reaches its passthrough: [`@loomcli/plugins/service/run-unrouted`](../core/diagnostics.md#loomclipluginsservicerun-unrouted). The diagnostic repeats the words, passed through [`escapeControlCharacters`](../core/styles.md#strings-and-composition) and joined by spaces. So an unknown or renamed Command, a group, an unknown or misplaced option, an option still waiting for its value, and an unexpected argument each fail the build, except that on a Command with children that declares arguments a plain word that names no child fills one of them, as the parser reads it under [Judging the built graph](../core/lifecycle-hooks.md#judging-the-built-graph). No validator runs, so a value its validator rejects, and a required option or argument the words leave out, fail when the unit runs.
- **The Commands.** `service`, visible, with the description `Run this application as a background service.`, and six children, each visible with no arguments: `install`, `Install the service and start it.`; `uninstall`, `Stop the service and remove it.`; `start`, `Start the service.`; `stop`, `Stop the service.`; `restart`, `Restart the service.`; and `status`, `Report whether the service is running.` `status` declares the Boolean option `--check`, `Exit with 1 unless the service stays running for three seconds.`, and the other five declare no options. The `system` setting adds [two more](#a-system-service). `status` declares the result `ServiceStatusResult` with the views `text`, its default, the declared view `serviceStatus`, and `json: json()` from the [formatter](format.md), so an installed formatter selects either and adds `jsonl`. `install` declares the result `ServiceInstallResult` with the views `text`, its default, the declared view `serviceInstall`, and `json: json()`. The other four declare none. A root that declares arguments holds the plugin's Commands like any children, so such an application can install the plugin, and an application installs it once, because a second `service` collides under [Plugin Commands](../core/plugin-contract.md#plugin-commands).
- **Checks first.** Every child checks, in this order, before it reads or writes anything else, and fails with a `FatalError` and exit 1 at the first that fails. The platform: `host.platform` `linux` selects the systemd backend and `darwin` the launchd backend, and any other fails with `notes cannot run a service on win32. Run it on Linux with systemd or macOS with launchd.` Then the home, [`host.home`](../core/host.md#the-home-and-temporary-folders), which every child requires to be absolute on both platforms, because the unit runs from it: `notes cannot find its service unit because HOME is not an absolute path. Set HOME to an absolute path, then run the command again.` Then, for `install` alone, the build, under Building below, and for a user service the home's owner, under [`install` as root in another user's home](#the-children).
- **The unit's path.** On Linux, `<config>/systemd/user/<label>.service`, where `<config>` is `XDG_CONFIG_HOME` from `host.env` when it is absolute, else `<home>/.config`. On macOS, `<home>/Library/LaunchAgents/<label>.plist`. `<home>` is `host.home`.
- **What the unit runs.** The unit runs [`host.program`](../core/host.md) followed by `run`, with the home as its working directory. If set, `environment` runs once per install with the install host. Use `environment: ({ env }) => ({ PATH: env.PATH ?? '' })` to copy PATH from the install run. The manager supplies the remaining environment. A variable copied from `host.env` must hold UTF-8, under [The unit](#the-unit). The variables are written into the unit file, which has mode `600`, so only the account that installed the service, and root, can read them. The unit's description is the application's description, on one line with each line break read as one space, as help reads it, or its name when it has none.
- **Stopping cleanly.** systemd and launchd send `SIGTERM` to stop the unit and can send `SIGKILL` when their stop timeout expires. `SIGTERM` starts [shutdown](../core/signals.md#the-shutdown), which gives the service the Application's `shutdown.timeout` to unwind. The Application's default is 500 ms. Set `stopTimeout` above `shutdown.timeout` to give the application its full shutdown budget. Set both in milliseconds. On macOS 26.4 and later, launchd caps `ExitTimeOut` at 60 seconds, so keep `shutdown.timeout` below that cap. Loom writes the configured launchd timeout in whole seconds rounded up. If `stopTimeout` is omitted, the manager uses its default. [Apple Developer Technical Support](https://developer.apple.com/forums/thread/854315)
- **The managers.** The plugin runs `systemctl --user`, `loginctl`, and `launchctl` as child programs through [`host.spawn`](../core/host.md#child-programs) with `host.env` as their environment, found on its `PATH`, and with no shell. On Linux, an environment with no `XDG_RUNTIME_DIR` gains `/run/user/<uid>`, because `sudo -u` drops it and `systemctl --user` needs it. `<uid>` is the process's user ID, which the plugin reads from `host.uid`, except as Under `sudo` on macOS says, and launchd's domain is `gui/<uid>`. Calls that change a unit run until they exit, with no time limit. The same applies to each `launchctl print` in the unload wait and the one that checks whether an agent is loaded before `start` or `restart` chooses between `kickstart` and `bootstrap`. Each read by `status`, each state read in a [start window](#the-start-window), each session read, and the session check runs for at most five seconds under [The read limit](#status). The run signal ends any call with `SIGTERM`, and the run resolves its cancellation code under [Signals, cancellation, and shutdown](../core/signals.md). The plugin captures each call's output and prints none of it. A manager that cannot be started fails with exit 1: `notes cannot find systemctl. Install systemd, or run the command where it is available.`, naming the program. A call that exits with a code the steps below do not name fails with exit 1, naming the call and its code and pointing at the manager's own report: `systemctl --user restart com.acme.notes.service exited with 1. Run systemctl --user status com.acme.notes.service to see why.`, or on macOS `launchctl bootstrap gui/501 /Users/me/Library/LaunchAgents/com.acme.notes.plist exited with 5. Run launchctl print gui/501/com.acme.notes to see why.`
- **Under `sudo` on macOS.** `sudo` on macOS keeps the user's `HOME`, so a child run as user ID 0 can find the unit of another user's home. `<uid>` in launchd's domain is then the user ID that owns the folder `host.home` leads to, through any link, so the child acts on that user's agent, which still runs as that user. `install` refuses such a home by default, under [The children](#the-children). When root owns the home, or it cannot be read, `<uid>` is `host.uid`. On Linux `<uid>` is always `host.uid`.

## The unit

```ini
[Unit]
Description=Keep notes in sync.
StartLimitIntervalSec=0

[Service]
ExecStart="/home/me/.local/bin/notes" "serve" "--port" "8080"
WorkingDirectory=/home/me
Restart=always
RestartSec=10
SuccessExitStatus=130 143

[Install]
WantedBy=default.target
```

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.acme.notes</string>
  <key>ProgramArguments</key>
  <array>
    <string>/Users/me/.local/bin/notes</string>
    <string>serve</string>
    <string>--port</string>
    <string>8080</string>
  </array>
  <key>WorkingDirectory</key>
  <string>/Users/me</string>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>10</integer>
</dict>
</plist>
```

- **The text.** With the optional unit settings omitted, each file is the text above with its values substituted. In systemd's `[Service]` section, the environment lines, the output lines, and `TimeoutStopSec` follow `SuccessExitStatus` in that order. In the launchd plist, `EnvironmentVariables`, the output keys, and `ExitTimeOut` follow `ThrottleInterval` in that order. All units end in one newline. The unit requests automatic restarts. systemd waits ten seconds after an exit, and launchd throttles frequent starts with a ten-second interval. systemd counts the exit codes `130` and `143`, a run cancelled by `SIGINT` or `SIGTERM`, as a clean stop. The plugin writes each file with mode `600` whatever the umask, because the file holds the `environment` values and launchd refuses a plist that its group or others can write. Every `install` leaves the unit with that mode, so one that finds the unit unchanged still sets the mode of a unit an earlier release wrote with mode `644`. When the run may not change the mode because another account owns the unit, `install` fails with `Cannot set the mode of <path> because another account owns the file. Remove it or change its owner, then run notes service install again.` When it may not for another reason, as on a read-only file system or for a unit its own account marked immutable, `install` fails with the module's write sentence for the unit's path, as under Paths that fail. Each failure exits 1 before `install` calls the manager for the unit, so an install that finds the unit unchanged has called no manager.
- **systemd quoting.** Each `ExecStart` word is wrapped in `"`, with `\` written `\\`, `"` written `\"`, and `$` written `$$`. Every value doubles `%` to `%%`, so systemd expands no specifier.
- **plist quoting.** Every value escapes `&`, `<`, `>`, `"`, and `'` as XML entities.
- **Environment directives.** launchd writes an `EnvironmentVariables` dictionary with XML-escaped keys and strings. systemd writes one `Environment="name=value"` line per variable, with backslashes and quotes escaped, `%` doubled, and `$` literal. On both platforms, install sorts the variables by name and omits the directives for an empty record.
- **Output.** With `output` set, the unit routes stdout and stderr to the same absolute path. launchd sets `StandardOutPath` and `StandardErrorPath`. systemd sets `StandardOutput=append:<path>` and `StandardError=append:<path>`. These directives consume the path as written, including spaces and quotes, with `%` doubled. Without `output`, the manager uses its default. systemd sends output to the journal, and launchd discards it. The [logging plugin](logging.md) can separately write structured records.
- **Stop timeout directives.** With `stopTimeout` set, launchd writes `ExitTimeOut` as whole seconds rounded up, and systemd writes `TimeoutStopSec=<milliseconds>ms`.
- **A path or a variable outside UTF-8.** The unit file holds text, so `install` fails with exit 1 before it writes anything when that text would name another file. Each byte outside UTF-8 shows as `\xFF`, and a literal U+FFFD is text the unit holds.
  - A program path [outside UTF-8](../core/host.md#text-outside-utf-8): `notes cannot write the command that starts it, because the path of its program, /opt/bin-\xFD/notes, is not UTF-8. Move the program to a folder whose path is UTF-8, then run the command again.`
  - A value in which `environment` repeats a variable of `host.env` outside UTF-8, alone or joined to other text: `notes cannot write the value of PATH into its service unit, because the value is not UTF-8. Set PATH to a UTF-8 value, then run notes service install again.` A variable that is UTF-8 and is copied whole under its own name installs, whatever another variable holds. The callback returns text alone, so `install` also refuses a value that holds a literal U+FFFD and repeats the replaced text of an unrelated variable.
  - In Rust, a home outside UTF-8, which the unit names as its working directory and under which a relative `output` lies: `notes cannot use /srv/home-\xFF, because that path is not UTF-8. Use a folder whose path is UTF-8, then run the command again.` The TypeScript runtime replaces those bytes, so there the unit and its file go to the folder the text names. On Linux `host.undecoded` names `HOME` when it supplies the home, and `install` does not read it.
- **A value the file cannot hold.** A `host.program` word, the description after its line breaks read as spaces, the home, or the output path holding a control character fails `install` with exit 1 before it writes anything. The same failure applies on both platforms to a control character in an environment name or value, except for tab, line feed, and carriage return. Install reports `notes cannot write its service unit because a path, the description, or an environment variable holds a control character the unit cannot store. Remove the character, then run notes service install again.`

## The children

- **Building.** `install` refuses a run whose `host.release.build` is not `distributed`: `notes is a source build, so it cannot install a service that would outlive it. Build it with loom build, then run the built notes service install.`, or `a development build` for `development`. There is no opt-in. The other five children act from any build.
- **The record.** The unit file is recorded in the plugin's file `service.json` in `applicationDirectory('installation', name, host)` through the module [Installed files](../core/installation-record.md#installed-files) defines, under its rules, which an absolute home always resolves. Before it runs any manager, `install` and `uninstall` read what the plugin's file records through the module, and a plugin's file that is damaged or holds an unknown `format` fails with `<record> cannot be read, so notes will not change the files it lists. Remove it and the files it lists, then run notes service install again.`, with `uninstall` in place of `install` for that child.
- **Unchanged.** `install` treats the unit as unchanged only when the file at the unit's path holds the rendered text and the plugin's file is committed and records it, alone, with that digest; it then prints `<path> is unchanged.`, skips the unit and record writes, and sets only the unit's mode, as The text states. Any other file at the path, including one with the rendered text that the record does not list, goes through the module, which refuses it as A refused install states.
- **An earlier unit.** When the plugin's file records a unit file at another path, as after the label or `XDG_CONFIG_HOME` changed, `install` first stops and disables the unit that file names, as `uninstall` does, and the module then removes it, or keeps it when it changed, with the `Removed` or `Kept` line below.
- **Output folder.** Install resolves relative `output` paths against the host's home and recursively creates the file's parent folder after checking the unit's record, and, unless the unit is unchanged, after the module's checks under Paths that fail, and before writing the unit. If a file blocks the folder, permissions prevent its creation, or the file system is read-only, install names the folder, gives a step to resolve the failure, and exits 1 before writing the unit or calling the manager. The manager opens the file when it runs the service. Uninstall leaves the output file and folder in place.
- **Paths that fail.** The unit and the plugin's installation record go through the installed-files module the first-party plugins share, under [Installed files](../core/installation-record.md#installed-files). `install` and `uninstall` read the record, each path it records, and the unit's path before they change anything or call the manager. When a file sits where one of the folders of such a path is needed, the run names the path it cannot reach, says to remove or rename that file, exits 1, and changes nothing, so the record still owns the unit once the folder is back. A read the run's user may not make, because a folder on the way cannot be searched, names the path it cannot read, says to make it readable, and fails at the same point. A write whose folder cannot be written, or whose file system is read-only, names the path it could not write and says to make the location writable. When the unit has to be written, the module checks, before `install` creates the output folder or stops and disables any earlier unit, that the run's user may write the new unit's folder and the record's folder, or, where one is missing, the folder above its outermost missing folder, and may remove each recorded unit it would remove. An install whose unit is unchanged writes nothing through the module and makes no such check. So when the label or `XDG_CONFIG_HOME` changed to a location that cannot be written, or the record's folder cannot be written, install fails naming it, with every unit running, no output folder created, and the record as it was. Before `uninstall` stops any unit, the module checks the same for each recorded unit and for the record's folder, so a unit or a record it cannot remove fails uninstall with every unit running and nothing removed. `install` then stops and disables each earlier unit, under An earlier unit, writes the record as pending, then the unit, then the record as committed, and calls the manager for the new unit after that. When the record's folder stops being writable after the unit is written, install fails with the new unit on disk, the record still pending, and no manager call. The next `install` that finds the record pending never reads the unit as unchanged: it recovers and commits the record, reloads the manager, and starts the unit, or on launchd with no login session leaves it to start at the next login. The next `uninstall` whose reads and checks pass recovers it against the unit on disk. The sentences name no command, because each plugin that installs files reaches them, so their step is `run the command again`.
- **`install` on systemd.** The plugin renders the unit. Unless it is unchanged, it installs the unit through the module, prints `Wrote <path>.`, and runs `daemon-reload`. It then runs `enable <label>.service` and `restart <label>.service`, and confirms the start under [The start window](#the-start-window).
- **`install` as root in another user's home.** `install` as user ID 0 fails when the folder `host.home` leads to belongs to another user, as under `sudo` on macOS, because it would leave root's files in that user's home for a service that user cannot manage: `notes cannot install a user service as root in /Users/me. Run the command again without sudo.` When the author allows [a system service](#a-system-service), the second sentence is `Run the command again without sudo, or run sudo notes service install --system --account <account> for a system service.` It exits 1 before anything is written. An author with a reason to allow it sets `allowRootInstall: true`, and `install` then goes ahead on both platforms. The unit, its record, and each folder `install` creates belong to root, so the user needs root for every `service` Command. On Linux the service is not the user's either, because the user's systemd manager cannot read a unit that root owns with mode `600`.
- **`install` on launchd.** The plugin renders the plist. Unless it is unchanged, it installs the plist through the module and prints `Wrote <path>.` Only then does it run anything but the stop of an earlier unit under An earlier unit: the session check. With no login session, it runs nothing more, and its start is `at-login`: launchd loads the plist at the user's next login, and `RunAtLoad` starts it. With a session, it runs `launchctl enable gui/<uid>/<label>`, because a disabled agent cannot load, then it unloads a loaded agent as Stopping states and runs `bootstrap gui/<uid> <path>`, whether or not the plist changed, so launchd always loads the plist on disk, even after an earlier install stopped between writing it and loading it. It then confirms the start under [The start window](#the-start-window), and its start is `now`. An agent that an earlier `launchctl disable` disabled stays disabled at the next login after an `at-login` install, because `enable` needs the session; the next install with a session enables it.
- **The session check.** On launchd, `install`, `start`, and `restart` read `launchctl print gui/<uid>` before any call that starts the agent, under [The read limit](#status). Exit 0 is a login session. Exit 112, 113, or 125 is none: macOS 15 answers 125 for an account reached over SSH, macOS 27 answers 112 for an account with no session, and earlier releases answered 113. A program that cannot be started fails with the sentence under The managers. Any other code fails with `launchctl print gui/501 exited with 5. Run launchctl print gui/501 to see why.`, and a read that runs out fails with `launchctl did not report gui/501 within 5 seconds, so install ended the call. Run launchctl print gui/501 to see why.`, with `start` or `restart` in place of `install`. Each exits 1. systemd has no check: its user manager runs while the user is logged in or lingering, and `systemctl --user` fails under The managers when it does not.
- **A refused install.** When the module refuses, because the file at the unit's path is one it did not record, one changed since it was recorded, or not a regular file, `install` fails, has written nothing, and has run no manager: `<path> was not written by notes service install, so install leaves it alone. Remove it, or uninstall it with whatever installed it, then run notes service install again.`, or `<path> changed since notes service install wrote it, so install leaves it alone. Remove it, then run notes service install again.` for a changed file, or `<path> is not a regular file, so install leaves it alone. Remove it, then run notes service install again.` for a link, a directory, or any other kind of file. A unit that a hand-built installer wrote at the same path is moved over by removing it once; the plugin never takes over a file it did not write.
- **Loaded.** On launchd, an agent is loaded when `launchctl print gui/<uid>/<label>` exits 0, and not loaded when it exits 113, or 112 or 125, which a domain with no login session answers; any other code is the failure under The managers.
- **Stopping on launchd.** The plugin runs `bootout gui/<uid>/<label>`. Exit codes 3 and 113 mean it was not loaded, 112 and 125 that there is no login session, so nothing is loaded, and 36 means an unload already in progress; each is no failure. So `stop`, `uninstall`, and the stop of an earlier unit work with no login session. It then runs `print` every 250 milliseconds, each pause through `host.wait`, until the agent is not loaded, with no deadline; the run signal ends the wait. It loads the agent again only after that, so it never retries `bootstrap`.
- **Not installed.** `start`, `stop`, and `restart` with no file at the unit's path fail with exit 1 and run nothing: `com.acme.notes is not installed. Run notes service install first.`
- **`start`.** systemd runs `start <label>.service`. launchd makes the session check, then runs `kickstart gui/<uid>/<label>` for a loaded agent and `bootstrap gui/<uid> <path>` for one that is not. With no login session, it fails with exit 1 and runs nothing more: `com.acme.notes cannot start because there is no login session. Log in to start it.` It then confirms the start under [The start window](#the-start-window).
- **`stop`.** systemd runs `stop <label>.service`. launchd unloads the agent as Stopping states and leaves the plist, because `KeepAlive` would relaunch a stopped process. It prints `Stopped <label>.`
- **`restart`.** systemd runs `restart <label>.service`. launchd makes the session check, then runs `kickstart -k gui/<uid>/<label>` for a loaded agent and `bootstrap` for one that is not. With no login session, it fails as `start` does, with `cannot restart` in place of `cannot start`. It then confirms the start under [The start window](#the-start-window), with `Restarted` in place of `Started`.
- **`uninstall`.** It reads the record first, under The record. With a file at the unit's path that the plugin's file does not record, it fails and runs nothing: `<path> was not written by notes service install, so uninstall leaves it alone. Remove it with whatever installed it.` With nothing recorded and no file at the path, it prints `com.acme.notes is not installed, so there is nothing to remove.` and exits 0. Otherwise it acts on every unit file the plugin's file records, the unit's path or an earlier one left by a changed label or `XDG_CONFIG_HOME`, each named by its file name, whether or not the file is still there, because a unit the manager loaded keeps running after its file is deleted. For each, systemd runs `stop <name>`, where exit 5 means not loaded and is no failure, then `disable <name>` when its file is present; launchd unloads the agent as Stopping states. The module then removes the recorded files, and systemd runs `daemon-reload`. It prints `Removed <path>.` for a removed file, `<path> was already gone.` for a recorded file that was not there, and for a file the module kept because it changed, `Kept <path> because it changed since notes service install wrote it. Remove it yourself when it is no longer needed.`, and exits 0.
- **Output.** `Wrote`, `is unchanged`, `Removed`, `already gone`, and `Kept` lines go through `out.info`, and `Started`, `Stopped`, `Restarted`, and `nothing to remove` through `out.success`, so stdout stays empty for every child but `install` and `status`, which send their results there. `install` writes no `Started` line: [The install result](#the-install-result) reports the start. The examples above omit the glyph each lane view adds. Every path, label, and program name that a line sent to an `out` method or a `FatalError` repeats passes through [`escapeControlCharacters`](../core/styles.md#strings-and-composition) and then `style.escape`. Loom's rows and notes in the `install` and `status` results pass the first alone, and the text view escapes each one whole. Every refusal and manager failure above is a `FatalError` that exits 1.

## The start window

A service manager can accept a start even if the process exits a moment later. `install`, `start`, and `restart` check for a stable process before reporting success. Installing a launchd agent without a login session is different. The plist is in place, but launchd cannot start it yet. The [install result](#the-install-result) reports `start: 'at-login'` and `running: false` and skips the start window.

The pause between readings and the launchd unload poll use [`host.wait`](../core/host.md#waits). A mock can skip these waits without changing the [deadline for a manager read](#status). The deadline races a running child, so making it expire immediately would turn a valid read into a timeout.

- **Two readings.** Immediately after the manager accepts `restart` or `start` on systemd, or `bootstrap` or `kickstart` on launchd, read the unit as [Status](#status) does. If the first reading passes the check below, wait three seconds and read the unit again. By default [`mockProcess`](../../typescript/docs/reference/testing.md#mockprocess) records `3000` and resumes on the next turn. Each read has its own five-second limit. For a start, neither read checks the session or calls the `status` callback. No setting changes the wait. Calls that change a unit and launchd's unload wait keep no deadline.
- **The first reading.** If the service is already restarting, has failed, or cannot be read, fail immediately. Any other non-running state also fails immediately, with one exception. Right after `bootstrap`, launchd can have loaded the agent without starting its first process. For a loaded agent with `runs = 0` and no exit or signal, allow the first launch during the wait. It must be running at the second read with no evidence of a restart. This exception applies only to `bootstrap`.
- **Comparing the readings.** The second reading must show a running service. Compare each of `pid` and `restarts` when both readings supply it. A change in either means the process was replaced, even if the new process is running. A previous exit or a nonzero count alone does not fail the check. When neither value can be compared, use the running state at both readings. A manager that omits both can leave a replacement undetected.
- **Running.** A successful comparison prints `Started com.acme.notes (pid 4120).`, or `Restarted com.acme.notes (pid 4120).` for `restart`, and exits 0. Without a final pid, print `Started com.acme.notes.` or `Restarted com.acme.notes.` For `install`, a successful comparison prints nothing: its result reports `start: 'now'`, `running: true`, and the final pid.
- **Replaced.** If the process changed and the final reading is running, fail with exit 1. For example, `com.acme.notes restarted during the check. Run systemctl --user status com.acme.notes.service to see why.` When a last exit code is available, the first sentence reads `com.acme.notes exited with 1 and restarted during the check.` On macOS use `launchctl print gui/501/com.acme.notes` as the command.
- **Exited.** When the state is `restarting`, the command exits 1 and names the exit code, as in `com.acme.notes started, then exited with 1, and systemd keeps restarting it. Run systemctl --user status com.acme.notes.service to see why, or notes service stop to stop it.`, or on macOS `com.acme.notes started, then exited with 78, and launchd keeps restarting it. Run launchctl print gui/501/com.acme.notes to see why, or notes service stop to stop it.` When the manager reports no exit code, the sentence opens `com.acme.notes started, then exited, and`.
- **Not running.** For any other non-running state, fail with exit 1 and name the state. For example, `com.acme.notes is activating. Run systemctl --user status com.acme.notes.service to see why.` When the manager reports an exit code, the first sentence reads `com.acme.notes exited with 1 and is now failed.` Substitute the reported state and the manager's own command. Each failure of the window is a `FatalError`.
- **No answer.** A missing manager or an unexpected exit code fails the start as described under **The managers**. If either read times out, the command exits 1 with a message such as `systemctl --user did not report com.acme.notes.service within 5 seconds, so install ended the call. Run systemctl --user status com.acme.notes.service to see why.`, or `launchctl did not report gui/501/com.acme.notes within 5 seconds, so install ended the call. Run launchctl print gui/501/com.acme.notes to see why.`, with `start` or `restart` in place of `install`.
- **The unit stays installed.** A failed check stops nothing and removes nothing. The unit file, its record, and the manager's settings stay as the start left them. Lines printed before the check stand.
- **Cancelling.** The run signal ends the wait at once and ends the read with `SIGTERM`. The run resolves its cancellation code without a success or failure message about the start. The unit stays as the manager has it.
- **After the window.** The final reading cannot predict a later exit. `status` reports it afterwards.

## Status

- **Reading the state.** `installed` is whether a file is at the unit's path. Status asks the manager whether or not the file is there, because a unit the manager loaded keeps running after its file is deleted. On systemd, it runs `show <label>.service --property=ActiveState,SubState,MainPID,NRestarts,Result,ExecMainCode,ExecMainStatus`, and `state` is the `ActiveState` value, `running` is `ActiveState` `active` with a `MainPID` above 0, and `pid` is that `MainPID`. On launchd, an agent that is not loaded, whose `print` exits 113, 112, or 125, reads `state` `not loaded`; a loaded one reads `state` from the `state = ` line of `print`'s top level, one tab in, `running` is that state `running` or a positive `pid = ` there, except that `activating` and a pending restart always read false, and `pid` is that number. A unit with no file at its path that the manager reports as not running, `ActiveState` `inactive` or an agent that is not loaded, reads `state` `not installed`.
- **Restarting.** A unit waiting for another start after an exit reads `state` `restarting` and `running` false. On systemd, require `ActiveState=activating` and a `SubState` beginning with `auto-restart`. Any other `activating` unit stays `activating` with `running` false. `Result` describes the last outcome, so even `success` can accompany an automatic restart. A failure result by itself does not imply a pending restart. On launchd, a top-level `state = spawn scheduled` after at least one run or with a last exit or signal means `restarting`. A scheduled first launch reads `activating`. A past exit by itself does not override a running process.
- **Restarts and the last exit code.** `restarts` is how often the manager has started the process again: on systemd the `NRestarts` value, and on launchd the digits of the `runs = ` line of `print`'s top level less one, or 0 for `runs = 0`, where launchd counts every start since it loaded the agent, one that `start` or `restart` asked for included. `lastExitCode` is the code the last process exited with. On systemd, use `ExecMainStatus` for `ExecMainCode` of `1` or `exited`. For `2` or `killed`, and `3` or `dumped`, use 128 plus the signal number from `ExecMainStatus`. A missing or zero `ExecMainCode` gives no exit code. Never infer a numeric code from `Result`. On launchd, it is the digits that open the value of the `last exit code = ` line, which launchd may follow with a name, as in `78: EX_CONFIG`, or else 128 plus the digits that end the value of the `last terminating signal = ` line, as in `Killed: 9`. Each member is absent when the manager reports no such value, as for a process that has not exited, and for a unit that reads `not installed`, `not loaded`, or `unknown`.
- **The read limit.** Each state read during a start or `status`, including the second reading for `--check`, each session read, and each session check runs for at most 5 seconds from its own start. No setting changes that limit. At the limit the plugin ends the read with `SIGKILL`, so a manager that ignores `SIGTERM` still ends. While a read is running, a run-scoped [`onShutdown`](../core/signals.md#onshutdown) handler kills it with `SIGKILL`, so it never outlives the process. A read ran out only when the plugin's own limit fired before it ended: a read that exits 143 on its own is a call that exits with a code the reading does not name, and a run cancelled during a read resolves its cancellation code with no note about the limit.
- **An unreadable state.** A manager that cannot be started, or a call that exits with a code the reading does not name, reads `state` `unknown` and `running` false, with the note `systemctl --user could not report com.acme.notes.service (exit 1). Run systemctl --user status com.acme.notes.service to see why.`, or `launchctl could not report gui/501/com.acme.notes (exit 5). Run launchctl print gui/501/com.acme.notes to see why.`, or for a program that cannot be started, `notes cannot find systemctl. Install systemd, or run the command where it is available.` A state read that runs out reads `state` `unknown` and `running` false too, with the note `systemctl --user did not report com.acme.notes.service within 5 seconds, so status ended the call. Run systemctl --user status com.acme.notes.service to see why.`, or `launchctl did not report gui/501/com.acme.notes within 5 seconds, so status ended the call. Run launchctl print gui/501/com.acme.notes to see why.`
- **The session.** On systemd, an installed unit runs `loginctl show-user <uid> --property=State --property=Linger`. When it exits 0, `session` is `{ loggedIn, lingering }`, where `loggedIn` is a `State` of `active` or `online`, and `lingering` is `true` for `Linger=yes` and `false` for `Linger=no`, absent otherwise; with no `State` line, `session` is absent. `Linger=no` adds `Lingering is off, so <label> stops when you log out. Run loginctl enable-linger to keep it running.` On launchd, an installed unit runs `print gui/<uid>`: exit 0 gives `session` `{ loggedIn: true }`, and exit 112, 113, or 125 gives `{ loggedIn: false }` and adds `There is no login session, so <label> starts when you log in.` A session call that fails in any other way, one that runs out included, gives no `session` and adds no note, and so does a unit that is not installed. The plugin never enables lingering or starts a session.
- **Logs.** When the [logging plugin](logging.md#the-file-fact) is installed with file destinations, status reads its `loggingFiles` extension fact and calls `resolveLoggingFiles`. Each resolved file gets a `log` row, in declaration order. A file that does not exist still shows its path, followed by `(no records yet)`. Status reads whether each file exists before it calls the manager; its own events then reach each file at that file's level, as any run's do, so a file at `debug` can exist after a status run and show no note on the next. JSON adds `logs: { kind: 'files', files: [{ path, exists }] }`, with absolute paths and an existence flag for each file. The existence flag says nothing about the contents of an existing file.
- **The environment used for logs.** For a user service, status resolves paths with its own `host.env`, `host.home`, `host.platform`, and `host.uid`, including the operator's log-file variable. It does not read the service's environment from the manager. The unit sets any variables from `environment` and inherits the rest from the manager. Those values, including the log-file variable and XDG directories, can differ from the shell running status. A reported path therefore describes the status host; it names the service's actual file only when those settings agree. This keeps status independent of manager-specific environment formats. To resolve a service override, run status with the same variables the manager gives the service. For a system service, status reads the variables its unit file sets instead, under [The results](#running-a-system-service).
- **Output file.** If `output` is set, status adds an `output` row with the absolute path and adds `(file missing)` when there is no regular file there. JSON adds `output: { path, exists }`. Status checks the path before calling the manager and reports `exists: false` if it cannot inspect the path.
- **Console capture.** With `output` omitted and a logging installation that declares no files, status adds a `log` row naming the service manager's console capture: `Service console output goes to journald.` on systemd, or `Service console output goes nowhere: launchd discards it.` on launchd. JSON adds `logs: { kind: 'manager', capture: 'journald' }` or `logs: { kind: 'manager', capture: 'none' }`. This reports the generated unit's console capture, not external destinations such as OpenTelemetry or capture overrides made outside the plugin. With redirected output, the `log` rows and `logs` field describe logging plugin files when configured. Without the logging plugin, status omits them.
- **The result.** status sends one `ServiceStatusResult` through `out.results`: Loom's members in the order `ServiceStatus` lists them, then the author's. `pid`, `restarts`, and `lastExitCode` are each absent when the manager reports none, and `session`, `output`, and `logs` are absent as their rules above state.
- **The author's members.** When `status` is set and the unit is installed, status calls it once, after Loom builds the result and before it sends it, whatever state the result reports, and merges the object it returns under [The author's members](#the-authors-members). For a unit that is not installed, status does not call it, and the result is Loom's members alone.
- **The text view.** `text` is the declared view `serviceStatus`, identity `@loomcli/plugins/service/status`, which an application replaces under [Replacing a text view](#replacing-a-text-view). The first line is `<label>: <summary>`, where the summary is `running (pid <pid>)` for a running unit with a pid, `running` without one, `not loaded, starts at next login` for an installed launchd agent that is not loaded with a `session` whose `loggedIn` is false, and otherwise the state word. After `restarting`, the summary adds the last exit code and the restart count in parentheses, as in `restarting (exit 1, restarts 3)`, with only the one the manager reports, as in `restarting (restarts 3)`, and with no parentheses when it reports neither. Then two-space-indented rows: `unit` and the unit's path, the `output` row when configured, each `log` row, `note` and each note, and [the author's rows](#the-authors-members), the names padded to the longest name plus two spaces. Manager words and paths pass through `escapeControlCharacters`.
- **Exit code.** Without `--check`, status exits 0 whenever it produced a report: installed or not, running, stopped, activating, restarting, failed, or in an unreadable state, a read that ran out included. Only the checks under Checks first, a cancelled run, and a `status` callback that throws or rejects fail it.
- **`--check`.** If the first reading is running, wait three seconds and compare a second reading under [The start window](#the-start-window). Otherwise use the first reading alone and fail the check. Gather the session notes and the author's members once, using the final reading. Send one ordinary report in the selected view, including when the check fails. Only a successful comparison exits 0. A failed check raises a `FatalError` with exit 1 after the report. Notes and the author's members do not decide stability. Cancellation and a failed `status` callback follow the ordinary status rules.
- **When the check fails.** Use the first matching case below.
  - For a replacement, keep the final process in the report and use the failure under **Replaced**.
  - For `not installed`, use the sentence under **Not installed**.
  - For `not loaded` on launchd with a `session` whose `loggedIn` is false, name the missing session: `com.acme.notes is not loaded because there is no login session. Log in to start it.`
  - For `not loaded` on launchd or `inactive` on systemd, name the state and give the start command. For example, `com.acme.notes is not loaded. Run notes service start to start it.`
  - If the manager could not be started, reuse the missing program message under **An unreadable state**, such as `notes cannot find systemctl. Install systemd, or run the command where it is available.`
  - Otherwise name the state and the manager's command, as in `The state of com.acme.notes is restarting. Run systemctl --user status com.acme.notes.service to see why.` On macOS use `launchctl print gui/501/com.acme.notes`.
- **Names.** `service`, `ServiceSettings`, `ServiceStatus`, `ServiceStatusExtras`, `ServiceStatusResult`, `StatusContext`, `ServiceSession`, `ServiceLogs`, `ServiceInstall`, `ServiceInstallExtras`, `ServiceInstallResult`, `InstalledContext`, `ServiceAccount`, `EnvironmentContext`, `SystemContext`, and `SystemChoices` are exported from `@loomcli/plugins/service`. `serviceInstall`, `serviceStatus`, `ServiceInstall`, `ServiceInstallResult`, `ServiceStatus`, `ServiceStatusResult`, `ServiceLogs`, and `ServiceSession` are exported from `@loomcli/plugins/service/views`, so a replacement view imports its data types beside the view.

## The install result

```text
$ notes service install
Wrote /Users/me/Library/LaunchAgents/com.acme.notes.plist.
Installed com.acme.notes. It starts at the next login.
  unit    /Users/me/Library/LaunchAgents/com.acme.notes.plist (written)
  output  /Users/me/logs/notes.log (file missing)
  note    There is no login session, so com.acme.notes starts when you log in.
  listen  127.0.0.1:8080
  next    Run notes service status after logging in to check on it.
```

- **The result.** Once the unit is in place, and started or left for the next login, `install` sends one `ServiceInstallResult` through `out.results`. Its members appear in the order `ServiceInstall` lists them: `label`; `unit`, the unit file's path; `account`, for a system service alone; `manager`, `systemd` or `launchd`; `written`, `true` when this run wrote the unit and `false` when it was unchanged; `start`, `now` after a start window that passed or `at-login` for a launchd agent installed with no login session; `running`, `true` for `now` and `false` for `at-login`; `pid`, the final reading's process when the manager reports one; `session`, as status reads it; `notes`, the session's note, as status words it, or for a system service the note about a root service's program and each note about [its log](#the-system-services-log); `output` and `logs`, as status reads them, after the start window; and `statusCommand`, `<name> service status`. Absent members are omitted, as in status. A failed start window, a failed session check, and every failure above send no result.
- **The session.** On systemd, `install` reads the session as status does, after the start window. On launchd, the session check supplies it, so no second domain read runs.
- **The author's members.** When `installed` is set, `install` calls it once, after Loom builds the result and before it sends it, under either start, and merges the object it returns under [The author's members](#the-authors-members).
- **The text view.** `text` is the declared view `serviceInstall`, identity `@loomcli/plugins/service/install`, which an application replaces under [Replacing a text view](#replacing-a-text-view). Loom's view prints a headline, then two-space-indented rows, the names padded to the longest name plus two spaces, as status's view pads them. The headline is `Installed <label> and started it (pid <pid>).`, `Installed <label> and started it.` without a pid, or `Installed <label>. It starts at the next login.` for `at-login`. The rows are `unit`, the unit's path followed by `(written)` or `(unchanged)`; the `output` row and each `log` row, as status words them; `note` and each note; [the author's rows](#the-authors-members); and `next`, `Run <statusCommand> to check on it.`, or `Run <statusCommand> after logging in to check on it.` for `at-login`. Loom's words and paths pass through `escapeControlCharacters`.

## A system service

A user service runs in its owner's login session. A system service runs as an account the operator names, starts at boot, and needs nobody logged in. An author allows it with `system: true`, and the operator chooses it with `--system`:

```text
$ sudo notes service install --system --account svc
Wrote /etc/systemd/system/com.acme.notes.service.
Installed com.acme.notes and started it (pid 4120).
  unit     /etc/systemd/system/com.acme.notes.service (written)
  account  svc
  output   /var/log/notes/notes.log
  next     Run notes service status --system to check on it.
$ notes service status --system
com.acme.notes: running (pid 4120)
  unit     /etc/systemd/system/com.acme.notes.service
  account  svc
  output   /var/log/notes/notes.log
$ sudo notes service uninstall --system
Removed /etc/systemd/system/com.acme.notes.service.
```

An author who needs something other than Loom's defaults sets `system` to a function, which decides each install before anything is written:

```ts
import { Application, Command, FatalError } from '@loomcli/core';
import { service } from '@loomcli/plugins/service';

const serve = new Command('serve').option('data', { env: 'NOTES_DATA', type: 'string' }).action(async () => {});

export const notes = new Application('notes', {
  plugins: [
    service({
      label: 'com.acme.notes',
      run: ['serve'],
      system: ({ account, program }) => {
        if (account.name === 'root' && program.changeable !== undefined) {
          throw new FatalError('notes runs as root only from a folder that root alone can change. Install it in /usr/local/bin, then run the command again.');
        }
        return { output: '/srv/notes/notes.log' };
      },
      environment: (_host, { account }): Record<string, string> =>
        account === undefined ? {} : { NOTES_DATA: `${account.home}/notes` },
    }),
  ],
}).command(serve);
```

Everything on this page holds for a system service except what this section states.

### What the author decides

- **The setting.** `system: true` allows a system service with Loom's defaults. A function allows it too, and `install --system` calls it once, after it reads the account and before it writes anything. It can return a promise. It is not called for a user service or by another child.
- **What it receives.** `host`, the run's host. `account`, `{ name, home }` from the user database. `options`, as `environment` receives them. `program`, `{ path, changeable }`: `path` is the first word of the program, and `changeable` is the first folder or file that an account other than root can change, under [Who can change a path](#who-can-change-a-path), on the way to the first word or to a later word that is an absolute path, such as a script a runtime runs. It is absent when only root can change them all. `output` and `workingDirectory`, the paths Loom chose, `output` absent when the setting is.
- **What it returns.** Any of `output`, `workingDirectory`, and `program`, each an absolute path that replaces Loom's choice, or nothing to keep them all. `program` replaces every word of `host.program`, and the `run` words follow it. Loom judges the paths it returns as it judges its own.
- **Refusing.** A function that throws or rejects stops the install on the [ordinary failure path](#when-author-code-fails), with nothing written. A thrown `FatalError` gives the operator the author's own sentence.
- **Values from the command line.** `sudo` drops most environment variables, so a value a system service needs comes from an option. `environment` receives `{ options, account }` as its second argument. `options` is the whole record the `install` action receives: every global option, the application's and its plugins', and every option of `service install`, `--system` and `--account` included. An author adds one as a global option, or on `service install` alone from a plugin's [`onCommandAttach`](../core/lifecycle-hooks.md) hook. `account` is absent for a user service, whose `environment` receives `options` too.
- **Secrets.** Keep secrets out of a system service's `environment`. The managers show a system unit's variables to every account, as `systemctl show` and `launchctl print` do. Have the application read a secret from a file the account owns.

### Installing a system service

- **The options.** When the author allows a system service, all six children declare the Boolean option `--system`, `Act on the system service, which starts at boot and runs as a named account.`, and `install` declares the string option `--account`, `The account the system service runs as.` On `install` the two are [required together](../core/options.md#declared-option-groups), so every install names the account and none is remembered from an earlier one. A name that is empty, starts with `-`, or holds `/`, white space, or a control character is an input error with exit 2: `Option "--account": Expected an account name with no "/" or space that does not start with "-".` Without the setting, neither option exists.
- **Root.** Every child but `status` needs user ID 0 with `--system`. Another user fails with exit 1, after the platform check and before anything is read or written: `notes cannot install a system service without root. Run the command again with sudo.`, with the child's verb in place of `install`. It never falls back to a user service. A `--system` run takes no path from `host.home`, which `sudo` on macOS leaves as the caller's, so it makes no check of the home.
- **The account.** `install` runs `getent passwd <name>` on Linux, and on macOS `dscl . -read /Users/<name> RecordName UniqueID PrimaryGroupID NFSHomeDirectory`. It uses the name the database holds, which on macOS is the first `RecordName` value, with its user ID, group ID, and home. A value that `dscl` prints on its own indented line is read whole. Exit 2 from `getent`, exit 56 from `dscl`, and an entry with no absolute home fail with exit 1: `There is no account svc that can run a service on this computer. Create the account, or name another one with --account.` When the account option has no CLI spelling, the correction reads `Create the account, or choose another account through the host.` `root` is an account like any other.
- **The unit.** Its path is `/etc/systemd/system/<label>.service` on Linux and `/Library/LaunchDaemons/<label>.plist` on macOS. It is owned by root with mode `644`, as each platform's own units are, because its contents are not private. The systemd unit adds `User=<account>` after `ExecStart`, and is `WantedBy=multi-user.target`. The plist adds `UserName` and a true `InitGroups` after `WorkingDirectory`. From these both managers give the process the account's groups. Its `HOME`, `USER`, and `LOGNAME` come from the user database. systemd sets the three from `User=`. The plist writes them in `EnvironmentVariables`, because launchd leaves them out for root. A variable `environment` returns under one of those names wins.
- **The program.** The unit runs [`host.program`](../core/host.md), as a user service does, unless the author returned another, and Loom makes no copy of it. `install` checks that the account can execute the first word and read each later word that is an absolute path, and fails with exit 1 naming the first it cannot: `svc cannot run /home/me/.local/bin/notes. Install notes in a folder every account can open, such as /usr/local/bin, then run the command again.` When the account has user ID 0, as `root` does, and the program the unit runs has a `changeable` path, `install` goes ahead and adds a note to the result: `An account other than root can change /home/me, so it can run a program of its own as root through com.acme.notes. Install notes in a folder that root alone can change, such as /usr/local/bin, then run sudo notes service install --system --account root again.`
- **The working directory.** It is the account's home when the account can open it, and otherwise `/`, because the home of a system account often does not exist. A folder the author returned that the account cannot open fails with exit 1: `svc cannot open /srv/notes, which com.acme.notes runs from. Give svc access to that folder, then run the command again.`
- **When the checks run.** Loom asks whether the account can open its home before it calls the `system` function, which receives the answer as `workingDirectory`. The checks of the program, of a working directory the function returned, and of the output run in that order once it returns. All of them come before `install` creates a folder, writes a file, or stops an earlier unit.
- **Asking for the account.** The program and working-directory checks run `/usr/bin/test` as the account through `runuser -u <account> --` on Linux, and `/bin/test` through `sudo -n -u <account> --` on macOS, with `-x` for a program or a folder and `-r` for a later word. The check of [the system service's log](#the-system-services-log) runs the same program with `-w`, and with `-x` too for a folder. Each check receives only `PATH` from the run's environment, because the account can read what its own processes receive. Exit 0 is yes and exit 1 is no.
- **Output.** A relative `output` keeps its file name and goes to the platform's log folder: `output: 'logs/notes.log'` is `/var/log/notes/notes.log` on Linux and `/Library/Logs/notes/notes.log` on macOS, where the folder is the application's name. An absolute path is used as written. Root creates each missing folder with mode `755`, then the file, owned by the account and its group with mode `600`, whatever the umask, and never opens it through a link. It creates a missing file even when the unit is unchanged. A folder on the way that is a link to a folder that does not exist fails as a recorded path does, under Paths that fail: `Cannot reach /var/log/notes/notes.log because one of its folders is a link to a folder that does not exist. Create that folder or remove the link, then run the command again.` Two more failures exit 1 before the unit is written:
  - The file's folder, or one on the way to it, is one an account other than root can change, so that account could point root's file elsewhere: `notes cannot keep its service output in /srv/notes, because an account other than root can change that folder. Give the folder to root and let only root write to it, then run the command again.` It names the first such folder. `/var/log` and `/Library/Logs` pass when they are above the file's own folder, because the system owns their modes. A file directly in one of them gets the ordinary check of that folder.
  - Something at the file's path that is not a regular file the account owns, as after an install for another account: `/var/log/notes/notes.log is not a file that svc owns. Remove it, then run the command again.`
- **The record.** The unit is recorded in `/var/lib/loomcli/<app>/installation/service.json` on Linux and `/Library/Application Support/loomcli/<app>/installation/service.json` on macOS. Root creates each missing folder with mode `755`, and the file with mode `600`, whatever the umask. It is apart from the user's [installation record](../core/installation-record.md), and out of `/var/lib/<app>`, which can be the account's home. So a user service and a system service of one application are installed and removed independently. The service plugin writes nothing in the account's home.

### The system service's log

When the [logging plugin](logging.md) is installed with file destinations, a system service keeps a log of its own, and `install --system` prepares each file's folder for the account:

```text
  log      /var/log/notes/svc/notes.jsonl (no records yet)
```

- **Where.** The folder is `<app>/<account>/` in the platform's log folder, one below the folder of a relative `output`. The two cannot share a folder: only root may change the one that holds `output`, and a log that rotates needs one the account can write to. The author chooses another file with the logging plugin's `file` or `place` setting, and a log-file variable that `environment` returns beats both.
- **How `install` knows.** The unit sets `<APP>_SYSTEM_SERVICE`, whatever `environment` returns under that name, to [the account's name, user ID, and home](logging.md#logging-plugin). `install`, the service, and `status` each resolve the [log file fact](logging.md#the-file-fact) with that variable and the others the unit sets, so they name the same files. An application with no file destination sets no such variable.
- **The folder.** `install` creates each missing folder on the way with mode `755`, owned by root, and gives the last one to the account, after the unit's checks and before the output file and the unit are written, an unchanged unit included. Its group is the first `group` that a file in it names, or the account's own. Its mode is `711`, with read permission for the group and for others where the mode of a file in it gives them that, and the set-group-ID bit when a file names a `group`, so new files take the folder's group: `711` by default and `2751` with a `group`. Every account can pass through it, so `status` can tell whether the file is there. Creating these folders records no log event.
- **The file.** Outside Loom's own folder, `install` also creates each log file that is missing, whoever made its folder, when only root can change the way to that folder and the account can write in it. The file gets the owner, group, and mode the service itself would give it there. A fixed `file` is where a run as root logs as well, and such a run would create it for other accounts to read. Creating it records no log event, because the event itself would go to a log that is not ready.
- **A run as root that comes first.** A run as root creates the log by [its own rules](logging.md#logging-plugin): an earlier command, a record this install writes at `debug` or `trace` before it prepares the folders, or a rotation. An author who shares one file between places therefore sets its `mode`.
- **What is already there.** Loom's own folder, `<app>/<account>/`, gets that owner, group, and mode again at each install, so a new release's `group` takes effect for new files. Any other folder that exists keeps its own, one an earlier run as root made for its own records included.
- **Where `install` creates nothing.** The account creates what is missing below Loom's own folder, such as the `sub` of a `file` named `sub/audit.jsonl`, and it takes its group from there. `install` also creates nothing at or below the account's home, whatever links lead there, unless that home is `/`, and nothing on a path that an account other than root can change, under [Who can change a path](#who-can-change-a-path), with the platform's log folder passing as it does for an output. It judges every folder before it creates one. Two kinds of folder stay root's unless the account is root: the folder of the service's `output` and each one above it, because a later install refuses an output in a folder the account can change, and a folder that holds the folder of another log, because the account could put a link in that log's place and [a run as root](logging.md#logging-plugin) would create its file where the link leads. Loom compares these folders by where their links lead as well as by how they are written.
- **A log the account cannot write.** A log never stops an install. After the folders are made, `install` asks whether the account can write to the file, or create one in the nearest folder above it that exists. When it cannot, a folder that could not be created included, the install goes ahead with a note:
  - For a file whose folder holds the output, or will once `install` creates it: `com.acme.notes keeps no log at /var/log/notes/notes.jsonl, because only root can change /var/log/notes, which holds its output, /var/log/notes/notes.log. Give the log a folder that does not hold the output.`
  - For a file whose folder holds another log's folder: `com.acme.notes keeps no log at /srv/notes/notes.jsonl, because only root can change /srv/notes, which holds the folder of another log, /srv/notes/audit/audit.jsonl. Give each log a folder that does not hold another's.`
  - Otherwise: `svc cannot write to /srv/notes/notes.jsonl, so com.acme.notes keeps no log there. Create the folder /srv/notes if it is missing, give svc write access to it, and move away any file already at that path.`
- **A group the folder does not give.** When a file names a `group`, its mode gives that group a permission, and its folder, one `install` did not prepare, gives new files another group, the note, with the folder quoted where a shell needs it, is `The group 4 cannot read the log at /srv/notes/notes.jsonl, because new files in /srv/notes do not take that group. Run sudo chgrp 4 /srv/notes, then sudo chmod g+s /srv/notes, then move away any file at /srv/notes/notes.jsonl.` On macOS new files always take the folder's group, and the note leaves out the `chmod` step. A service that runs as root gets no such note, because root gives each file its group itself.
- **After a change.** A release that moves the log needs another `install --system` when the account cannot create the new folder itself. `uninstall` leaves the logs in place.

### Who can change a path

A path is one that only root can change when every folder on the way to it, and the file itself, belongs to root and gives neither its group nor others write permission. Loom walks the path from `/` and follows each link it meets, so the folders a link leads through count, and the link's own mode does not. For an output, it walks the folders that exist and creates the missing ones only after they pass, and the rule under Output judges a file that is already there. This one reading decides `program.changeable`, the note about a root service, the refusal of an output folder, and whether `install` creates a log's folder.

### Running a system service

- **The managers.** systemd calls leave out `--user`, as in `systemctl restart com.acme.notes.service`, and run no `loginctl`. launchd's domain is `system`, as in `launchctl print system/com.acme.notes`. There is no session, so launchd makes no session check, `start` in the install result is always `now`, and `session` is absent.
- **Finding programs.** With `--system`, the programs a child runs are looked for in `/usr/bin`, `/bin`, `/usr/sbin`, and `/sbin` before the run's own `PATH`, so root runs the system's copy.
- **The other calls.** The user database read and the account checks have no time limit, and each writes a `Ran` line at `-v` as a manager read does. One that cannot be started fails with `notes cannot start runuser. Check that it is installed and that root can run it, then run the command again.` One that exits with a code this section does not name fails with `getent passwd svc exited with 3. Run it as root to see why.` Each exits 1.
- **Stop and start.** A stopped system service starts again at the next boot, on both platforms. `start` and `restart` on launchd run `enable` before `bootstrap`, so a service an earlier `launchctl disable` disabled starts.
- **A missing output file.** The unit file says where the output goes. When that file is gone, `start` and `restart` fail with exit 1 before they call the manager, because systemd would make a new one that every account can read, and launchd could not start the service: `/var/log/notes/notes.log is missing, and only install creates it. Run sudo notes service install --system --account svc.` To clear the output, empty the file and leave it in place.
- **The results.** `account` follows `unit` in both results and is present for a system service alone. `install` reports the account it installed. `status` reads the account and the output file from the unit file, which every account can read, and leaves out each one that file does not name. A unit the run cannot read gives no account, output, or capture row. The text views print the `account` row after `unit`. For a system service, `statusCommand` uses the installed spelling of the system option, as in `notes service status --system`. Because `install` requires `system` and `account` together, an application that [turns off CLI input](../core/options.md#options-supplied-by-the-host) for one must do so for both. A system service installed by name then reports `systemctl status <label>.service` on Linux or `launchctl print system/<label>` on macOS. `logs` lists the files of [the system service's log](#the-system-services-log), resolved from the variables the unit file sets, `<APP>_SYSTEM_SERVICE` included, so a variable an operator adds to the service in another way is not seen. `status` reads the unit in the form `install` writes. For a line someone continued with a backslash, it reads the first line alone, and it decodes no systemd escape but `\\`, `\"`, `\n`, `\r`, and `\t`. It is absent when the logging plugin declares files and the unit file sets no `<APP>_SYSTEM_SERVICE` that names an account. The console capture row, and `logs` of kind `manager`, follow the unit file and not the `output` setting: they appear only when the run read that file and it names no output.
- **Log events.** Creating the output file records `File written.` Creating its folders records nothing.
- **Commands in sentences.** When the system option has no CLI spelling, a correction for a system service names `the system service <child> through the host` in place of the command line. The build sentence ends `then use the built program to install the system service through the host.` With `--system`, every sentence on this page that tells the operator to run a `notes service` command gives the form that works: `sudo` in front for every child but `status`, `--system` after the child, and for `install` also `--account` with the account, or `<account>` when the run knows none, as in `com.acme.notes is not installed as a system service. Run sudo notes service install --system --account <account> first.` The sentence about a build ends `then run the built notes service install --system --account svc with sudo.` A sentence that says what an earlier install did, such as `was not written by notes service install`, stays as it is.

### Without `--system`

When the author allows a system service, an operator can leave the option out by mistake.

- **The system service is the one installed.** No user unit is installed, and a file is at the system unit's path. `start`, `stop`, and `restart` fail with exit 1 and run nothing that changes a unit: `com.acme.notes is installed as a system service. Run sudo notes service stop --system.`, naming the child. `uninstall` does the same when the user's record lists no unit either. `status` reports what the user's manager answers, with `installed` false and the note `com.acme.notes is installed as a system service. Run notes service status --system to check on it.` `--check` fails after that report with the note's sentence, whatever the manager answered. When the system option has no CLI spelling, both the failure and the note read `com.acme.notes is installed as a system service. Use the system service manager to control it.`

## The author's members

An author adds members to the results of `install` and `status` through one callback each, `installed` and `status`. Both follow the rules here.

- **The callback.** It receives the result Loom built as `result`, with the action's host, `invoke`, signal, and log, and the action awaits it. It returns an object. Without a callback, the result is Loom's members alone.
- **The merge.** The object merges into the result one level deep: Loom's members first in their own order, then each of the author's own enumerable keys in the order the object holds them. In TypeScript, a key that JavaScript reads as an array index, such as `'8080'`, comes before Loom's members instead, because a JavaScript object orders such keys first; Rust keeps it after them, under the language limit the Rust [deviations](../../rust/docs/deviations.md) name. A nested value is placed whole, never merged.
- **Reserved names.** Every member name `ServiceInstall` declares is reserved in `installed`, and every one `ServiceStatus` declares in `status`, the optional members included when Loom omits them. In TypeScript, the callback's type makes a reserved key a compile error. In Rust, the callback is a closure that returns a JSON map, so a reserved key is not a compile error there. In both, at run time Loom's value stands and a reserved key the author returns is dropped.
- **The rows.** Loom's text view prints one row for each author member whose value is a string, a number, or a boolean, its key as the name and its value as text, both as the author gives them. An object, an array, or `null` appears in JSON alone.
- **JSON.** `json` is `json()` from the formatter, so `--format json` prints the merged result, the author's members included.

### Replacing a text view

```ts
import { Application, Command, override } from '@loomcli/core';
import { service } from '@loomcli/plugins/service';
import { serviceInstall, serviceStatus } from '@loomcli/plugins/service/views';

const listen = '127.0.0.1:8080';
const serve = new Command('serve').action(async () => {});

export const notes = new Application('notes', {
  plugins: [
    service({
      label: 'com.acme.notes',
      run: ['serve'],
      installed: () => ({ listen }),
      status: () => ({ listen }),
    }),
  ],
  views: [
    override(serviceInstall, {
      render: (result, { style }) =>
        result.start === 'now'
          ? `notes is listening on ${style.escape(String(result.listen))}.\n`
          : `notes starts listening on ${style.escape(String(result.listen))} when you log in.\n`,
    }),
    override(serviceStatus, {
      render: ({ listen, running, state }, { style }) => {
        if (!running) {
          return `notes is not running (${style.escape(state)}).\n`;
        }
        // A unit whose file was deleted can still run, and then no author member is present.
        return typeof listen === 'string'
          ? `notes is listening on ${style.escape(listen)}.\n`
          : 'notes is running.\n';
      },
    }),
  ],
}).command(serve);
```

An application replaces either view with `override` under [Views](../core/views.md). A replacement receives the merged result, including the author's members typed as `unknown`. It changes the text presentation alone. The bare `json()` view continues to render the same data independently.

The result's `notes` are English, as they are in its JSON. A replacement prints them through [`localizedText`](../core/localization.md#translated-text-in-a-views-data), which answers them in the run's language, and keeps doing so on the merged result. A replacement that reads `notes` directly prints English in every locale, and nothing warns about it.

```ts
import { escapeControlCharacters, localizedText, override } from '@loomcli/core';
import { serviceInstall } from '@loomcli/plugins/service/views';

export const briefInstall = override(serviceInstall, {
  render: (install, context) =>
    [`Installed ${install.label}.`, ...localizedText(install, 'notes', context)]
      .map((line) => `${context.style.escape(escapeControlCharacters(line))}\n`)
      .join(''),
});
```

## At -v and in the log

| Level | Line | When |
| --- | --- | --- |
| `-v` | `Ran systemctl --user show notes.service --property=ActiveState,SubState,MainPID,NRestarts,Result,ExecMainCode,ExecMainStatus.` | Once for each read or refused service manager call that started, once it ends: the reads `status` makes, each session check and session read, each state read in a start window, each `print` of launchd's unload wait, a change call whose code the plugin refused, and a read the five-second limit ended. A program that cannot start writes no line, because its failure names it, and neither does a call the run's cancellation ended. |

An accepted call that changes the unit records `Program run.` instead, so it shows no duplicate `Ran` line. The words are the program and its arguments joined by single spaces, as a manager failure repeats a call: `Ran systemctl --user show notes.service --property=ActiveState,SubState,MainPID,NRestarts,Result,ExecMainCode,ExecMainStatus.`, `Ran loginctl show-user 501 --property=State --property=Linger.`, and `Ran launchctl print gui/501/com.acme.notes.` A `Ran` line that cannot be written is let go, so the call's answer, its `Program run.` event, and the steps after it are unaffected. The `Wrote`, `is unchanged`, `Removed`, `Started`, `Stopped`, and `Restarted` lines already confirm the plugin's other acts, so they have no `-v` line.

- **Log events.** Each is an `info` [change event](../core/logging.md#change-events) that names `@loomcli/plugins/service`. Creating the configured output folder records no event of its own. The unit file and the plugin's installation record file record `File written.` at each write and `File removed.` when deleted. Each call that changes a unit records `Program run.` once it exits with a code the plugin accepts: `systemctl` with `--user` and `daemon-reload`, `enable`, `restart`, `start`, `stop`, or `disable`, and `launchctl` with `enable`, `bootout`, `bootstrap`, or `kickstart`. `arguments` holds the words passed, such as `['--user', 'stop', 'notes.service']`, and `code` the code accepted, such as `5` from `systemctl stop` for a unit that is not loaded. The reads, `systemctl show`, `loginctl show-user`, and `launchctl print`, the session check included, record nothing, and so does a call whose code fails the run. A leftover staging file the plugin removes beside a file it writes, which a run that was stopped mid-write left, records `File removed.` too.
- **Log lines.** Each `-v` line is one `log.debug` call and each `-vv` line one `log.trace` call, whose message is a constant [message template](../core/logging.md#message-templates) with the values the line shows in the event's fields, so the screen reads the sentence the table shows and a record keeps the template. Core shows each through its [log-line view](../core/logging.md#at--v) under the run's [verbosity](../core/verbosity.md): `-v -q` shows none, the lines go to stderr whether or not it is a terminal, an [`app.invoke`](../core/invocation.md#invocation-by-name) shows them in its `messages` when its values ask for them, and under an action's `invoke` or an [MCP](mcp.md) tool call they follow the outermost run's verbosity. Every value a line shows passes through [`escapeControlCharacters`](../core/styles.md#strings-and-composition). Each line is a log event, so an installed [logging plugin](logging.md) records it at its level, and each change event the plugin records shows at `-v` too, as every `info` event does.

## When author code fails

An `environment` callback that throws, or a `system`, `installed`, or `status` callback that throws or rejects, takes the [ordinary failure path](../core/failures.md#the-ordinary-failure-path), and an author's catch is final. The logging plugin's `place`, which `install` and `status` also call, does the same. A failed `system` callback has written nothing, and neither has a `place` that fails when `install` resolves the system service's log. A `place` that fails for one of the run's own log events takes [the path of a log hook that throws](../core/lifecycle-hooks.md#when-author-code-fails), and what `install` wrote stays. A failed `system`, `installed`, or `status` callback sends no result. After a failed `installed`, the unit stays as `install` left it, started or waiting for the next login, with the lines already printed standing. The plugin does not judge the members a callback returns, so a member the selected view cannot print is the author's defect and fails the same way.
