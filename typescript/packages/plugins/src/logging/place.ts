/*
 * The author's `place` function, and the number that stands for it in the log file fact, which holds
 * plain data alone.
 */
import type { Host } from '@loomcli/core';

/**
 * The place an application runs in, as the author's `place` receives it.
 *
 * @public
 * @sealed
 */
interface LogPlaceContext {
  /** Whether the run is the application's system service. */
  readonly system: boolean;
  /** The user ID of the run, or of the service's account. */
  readonly uid: number | undefined;
  /** The home of the run, or of the service's account. */
  readonly home: string;
  /** The environment, which for a system service holds at least the variables its unit sets. */
  readonly env: Host['env'];
  /** The platform, such as `linux` or `darwin`. */
  readonly platform: string;
  /** The path the other settings give, `undefined` when it cannot be resolved. */
  readonly path: string | undefined;
}

/**
 * What the author's `place` returns: each member replaces the setting of its name.
 *
 * @public
 */
interface LogPlaceChoices {
  /** The log file, resolved as the `file` setting is. */
  readonly file?: string;
  /** The user ID that owns each file and folder root creates. A system service ignores it. */
  readonly user?: number;
  /** The group ID of each new file and folder. */
  readonly group?: number;
  /** The permission bits of each new log file. */
  readonly mode?: number;
}

/** The author's function, called each time the plugin resolves the file. */
type LogPlace = (context: LogPlaceContext) => LogPlaceChoices | void;

/** Every `place` this process has installed. The author's plugins bound its length. */
const places: LogPlace[] = [];

/** Keeps the function, and answers the number that stands for it in this process. */
function registerPlace(place: LogPlace): number {
  return places.push(place);
}

/** What the function a fact's number stands for returns, or no choice when it stands for none. */
function choicesOf(place: number | undefined, context: LogPlaceContext): LogPlaceChoices {
  const first = 1;
  return (place === undefined ? undefined : places[place - first]?.(context)) ?? {};
}

export type { LogPlace, LogPlaceChoices, LogPlaceContext };
export { choicesOf, registerPlace };
