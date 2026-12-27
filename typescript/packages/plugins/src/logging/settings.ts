import type { LoggingError } from './error.js';
import type { OpenTelemetryLogger } from './otel.js';
import type { LogPlaceChoices, LogPlaceContext } from './place.js';
import { registerPlace } from './place.js';
import type { WrittenLevel } from './record.js';
import type { DeclaredLogFile } from './resolution.js';

/** The default size past which the file rotates, and the default number of rotated copies kept. */
const defaultMaxBytes = 10_000_000;
const defaultKeep = 5;

/**
 * The settings of one file, console, or OpenTelemetry destination.
 *
 * @public
 */
type LoggingDestinationSettings =
  | {
      readonly to: 'otel';
      readonly logger: OpenTelemetryLogger;
      readonly level?: WrittenLevel;
    }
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
      /**
       * The group ID of each file and folder root creates, the folder's group by default. A system
       * service's files take it from the log's folder, which `install` prepares.
       */
      readonly group?: number;
      /**
       * The permission bits of each log file the plugin creates, such as 0o640. The umask decides by
       * default, and in a system service 0o600, or 0o640 with a `group`.
       */
      readonly mode?: number;
      /** Decides the file and its protection for each place the application runs. */
      readonly place?: (context: LogPlaceContext) => LogPlaceChoices | void;
      /** Called for each failure to resolve, create, append to, or rotate the file. Absent, a failure is ignored. */
      readonly onError?: (error: LoggingError) => undefined;
    }
  | {
      readonly to: 'console';
      readonly level?: WrittenLevel;
    };

/**
 * One destination, or a list written in declaration order. With no settings, one default file is used.
 *
 * @public
 */
type LoggingSettings = (
  | (Exclude<LoggingDestinationSettings, { readonly to: 'otel' }> & {
      readonly destinations?: never;
    })
  | {
      readonly destinations: readonly LoggingDestinationSettings[];
      readonly to?: never;
      readonly file?: never;
      readonly level?: never;
      readonly maxBytes?: never;
      readonly keep?: never;
      readonly user?: never;
      readonly group?: never;
      readonly mode?: never;
      readonly place?: never;
      readonly onError?: never;
    }
) & {
  /** The level variable's name, application-derived by default; false disables it. Files only. */
  readonly levelEnv?: string | false;
  /** The file variable's name, application-derived by default; false disables it. Redirects the first file. */
  readonly fileEnv?: string | false;
  /** Failures that show the file and run id: runtime by default, all, defects, or none. */
  readonly failureHint?: 'runtime' | 'always' | 'defects' | false;
};

/** The settings with their defaults filled: where the records go and what the destination needs. */
type LoggingPlan =
  | { readonly to: 'otel'; readonly logger: OpenTelemetryLogger; readonly level: WrittenLevel }
  | { readonly to: 'console'; readonly level: WrittenLevel }
  | {
      readonly to: 'file';
      /** The file as the fact on the root Command holds it. */
      readonly declared: DeclaredLogFile;
      readonly maxBytes: number;
      readonly keep: number;
      readonly onError: ((error: LoggingError) => undefined) | undefined;
    };

/** Fills each omitted setting with its default. */
function planOf(settings: LoggingDestinationSettings | undefined): LoggingPlan {
  if (settings?.to === 'otel') {
    return { level: settings.level ?? 'info', logger: settings.logger, to: 'otel' };
  }
  if (settings?.to === 'console') {
    return { level: settings.level ?? 'info', to: 'console' };
  }
  const { file, group, keep, level, maxBytes, mode, onError, place, user } = settings ?? {};
  return {
    declared: {
      file,
      group,
      level: level ?? 'info',
      mode,
      place: place === undefined ? undefined : registerPlace(place),
      user,
    },
    keep: keep ?? defaultKeep,
    maxBytes: maxBytes ?? defaultMaxBytes,
    onError,
    to: 'file',
  };
}

/** Fills defaults for each destination, retaining the single-destination shorthand. */
function plansOf(settings: LoggingSettings | undefined): readonly LoggingPlan[] {
  return settings !== undefined && 'destinations' in settings
    ? settings.destinations.map(planOf)
    : [planOf(settings)];
}

export type { LoggingDestinationSettings, LoggingPlan, LoggingSettings };
export { plansOf };
