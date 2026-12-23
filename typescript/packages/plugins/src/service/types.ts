import type { ActionContext, Host, Log } from '@loomcli/core';

/**
 * What status read from the service manager and the file system: Loom's members of the status
 * result, in the order its JSON lists them.
 *
 * @public
 * @sealed
 */
export interface ServiceStatus {
  /** The settings' label. */
  readonly label: string;
  /** The unit file's path. */
  readonly unit: string;
  /** Whether a file is at the unit's path. */
  readonly installed: boolean;
  /** Whether the manager reports a running process. */
  readonly running: boolean;
  /** The manager's state word, activating, restarting, not installed, not loaded, or unknown. */
  readonly state: string;
  /** The running process, when the manager reports one. */
  readonly pid?: number;
  /** How often the manager started the process again, when it reports a count. */
  readonly restarts?: number;
  /** The code the last process exited with, when the manager reports one. */
  readonly lastExitCode?: number;
  /** The user's login session, when the session read answered for an installed unit. */
  readonly session?: ServiceSession;
  /** Sentences about the user's session and an unreadable state. */
  readonly notes: readonly string[];
  /** The configured stdout and stderr file's absolute path and whether a regular file is at the path. */
  readonly output?: { readonly path: string; readonly exists: boolean };
  /**
   * Logging destinations for the status host, absent without the logging plugin. Status reports
   * manager capture only when the logging plugin has no files and `output` is unset.
   */
  readonly logs?: ServiceLogs;
}

/**
 * The members an author's `status` callback adds to the status result. Every member name
 * `ServiceStatus` declares is reserved, so returning one is a compile error.
 *
 * @example
 * ```ts
 * status: ({ result }) => ({ health: result.running ? 'ok' : 'down' })
 * ```
 *
 * @public
 */
export type ServiceStatusExtras = { readonly [Key in keyof ServiceStatus]?: never } & Readonly<
  Record<string, unknown>
>;

/**
 * The result `service status` sends: Loom's members, then the author's, which read as `unknown`.
 *
 * @public
 */
export type ServiceStatusResult = ServiceStatus & Readonly<Record<string, unknown>>;

/**
 * What the `status` callback receives from status.
 *
 * @public
 * @sealed
 */
export interface StatusContext {
  /** What status read. */
  readonly result: ServiceStatus;
  /** The run's host. */
  readonly host: Host;
  /** The status action's invoke. */
  readonly invoke: ActionContext<unknown>['invoke'];
  /** The run signal. */
  readonly signal: AbortSignal;
  /** The run's log. */
  readonly log: Log;
}

/**
 * The user's login session, as the service manager reports it.
 *
 * @public
 * @sealed
 */
export interface ServiceSession {
  /** Whether the user has a login session the manager runs the unit in. */
  readonly loggedIn: boolean;
  /** On systemd, whether the user's units outlive their sessions. */
  readonly lingering?: boolean;
}

/**
 * What `service install` did: Loom's members of the install result, in the order its JSON lists them.
 *
 * @public
 * @sealed
 */
export interface ServiceInstall {
  /** The settings' label. */
  readonly label: string;
  /** The unit file's path. */
  readonly unit: string;
  /** The service manager that supervises the unit. */
  readonly manager: 'systemd' | 'launchd';
  /** Whether this run wrote the unit file; `false` when it was unchanged. */
  readonly written: boolean;
  /** `now` after a start window that passed, or `at-login` for a launchd agent installed with no login session. */
  readonly start: 'now' | 'at-login';
  /** Whether the start window ended with a running process. */
  readonly running: boolean;
  /** The running process, when the manager reports one. */
  readonly pid?: number;
  /** The user's login session, when the session read answered. */
  readonly session?: ServiceSession;
  /** Sentences about the user's session. */
  readonly notes: readonly string[];
  /** The configured stdout and stderr file's absolute path and whether a regular file is at the path. */
  readonly output?: { readonly path: string; readonly exists: boolean };
  /** Logging destinations for the install host, absent without the logging plugin. */
  readonly logs?: ServiceLogs;
  /** The command that reports on the service, such as `notes service status`. */
  readonly statusCommand: string;
}

/**
 * The members an author's `installed` callback adds to the install result. Every member name
 * `ServiceInstall` declares is reserved, so returning one is a compile error.
 *
 * @example
 * ```ts
 * installed: () => ({ listen: '127.0.0.1:8080' })
 * ```
 *
 * @public
 */
export type ServiceInstallExtras = { readonly [Key in keyof ServiceInstall]?: never } & Readonly<
  Record<string, unknown>
>;

/**
 * The result `service install` sends: Loom's members, then the author's, which read as `unknown`.
 *
 * @public
 */
export type ServiceInstallResult = ServiceInstall & Readonly<Record<string, unknown>>;

/**
 * What the `installed` callback receives from install.
 *
 * @public
 * @sealed
 */
export interface InstalledContext {
  /** What Loom installed and how it starts. */
  readonly result: ServiceInstall;
  /** The run's host. */
  readonly host: Host;
  /** The install action's invoke. */
  readonly invoke: ActionContext<unknown>['invoke'];
  /** The run signal. */
  readonly signal: AbortSignal;
  /** The run's log. */
  readonly log: Log;
}

/**
 * Where the application's log records go: the logging plugin's files, each with whether it exists,
 * or the manager's console capture when the logging plugin declares no files.
 *
 * @public
 */
export type ServiceLogs =
  | {
      readonly kind: 'files';
      readonly files: readonly { readonly path: string; readonly exists: boolean }[];
    }
  | { readonly kind: 'manager'; readonly capture: 'journald' | 'none' };

/**
 * What the application tells the service plugin.
 *
 * @public
 */
export interface ServiceSettings {
  /** The unit's reverse-DNS name, such as com.acme.notes. */
  readonly label: string;
  /** The argument words the unit runs the application with, such as ['serve']. */
  readonly run: readonly string[];
  /**
   * Variables the unit sets, computed from the host running `service install`. They are written into
   * the unit file, which has mode `600`, so only the account that installs the service, and root,
   * can read them.
   *
   * @example
   * ```ts
   * environment: ({ env }) => ({ PATH: env.PATH ?? '' })
   * ```
   */
  readonly environment?: (host: Host) => Readonly<Record<string, string>>;
  /**
   * The file receiving stdout and stderr, absolute or relative to the host's home.
   *
   * @example
   * ```ts
   * output: 'logs/notes.log'
   * ```
   */
  readonly output?: string;
  /**
   * The manager's stop timeout in milliseconds. Set it above the Application's `shutdown.timeout`.
   * On macOS 26.4 and later, launchd caps the effective timeout at 60 seconds.
   *
   * @example
   * ```ts
   * stopTimeout: 60_000
   * ```
   */
  readonly stopTimeout?: number;
  /**
   * Members install adds to its result after Loom's own, under either start. A string,
   * number, or boolean member prints as a row of the text view; every member appears in JSON.
   *
   * @example
   * ```ts
   * installed: () => ({ listen: '127.0.0.1:8080' })
   * ```
   */
  readonly installed?: (
    context: InstalledContext,
  ) => Promise<ServiceInstallExtras> | ServiceInstallExtras;
  /**
   * Members status adds to its result after Loom's own, once the unit is installed. A string,
   * number, or boolean member prints as a row of the text view; every member appears in JSON.
   *
   * @example
   * ```ts
   * status: ({ result }) => ({ health: result.running ? 'ok' : 'down' })
   * ```
   */
  readonly status?: (context: StatusContext) => Promise<ServiceStatusExtras> | ServiceStatusExtras;
}
