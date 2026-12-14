/**
 * The update notices' cache: `update.json` in the application's cache directory, one line that
 * says when the newest release on a repository's channel was last looked up and what it was.
 */
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { errorCode, replaceFile } from '../installation/disk.js';
import { isRecord } from '../plain-data.js';
import { parseVersion } from './version.js';

/** The cache file's name in the application's cache directory. */
const cacheFile = 'update.json';

/** The cache format this plugin reads and writes. */
const knownFormat = 1;

/** How long a lookup stays fresh: 24 hours, in milliseconds. */
const freshFor = 86_400_000;

/**
 * The repository, channel, and tag prefix a cache answers for, as the running binary's release
 * facts hold them, the prefix empty for none.
 */
interface Lookup {
  readonly repository: string;
  readonly channel: string;
  readonly tagPrefix: string;
}

/**
 * What the cache says for the running binary's repository and channel: whether it is fresh, and,
 * when it is a cache for them whose only possible fault is its `checked`, the `latest` it names, a
 * version or `null` for a channel that had none.
 */
interface CacheReading {
  readonly fresh: boolean;
  readonly latest?: string | null;
}

/** The reading of a cache that is missing, damaged, or for another repository, channel, or prefix. */
const stale: CacheReading = { fresh: false };

/** Whether a value is a time in the `toISOString()` form, the form the cache writes. */
function isTime(value: unknown): value is string {
  if (typeof value !== 'string') {
    return false;
  }
  const time = Date.parse(value);
  return !Number.isNaN(time) && new Date(time).toISOString() === value;
}

/** Whether `checked` is a time less than 24 hours before `now` and not after it. */
function isFresh(checked: unknown, now: number): boolean {
  if (!isTime(checked)) {
    return false;
  }
  const time = Date.parse(checked);
  return time <= now && now - time < freshFor;
}

/** Whether a cache's `latest` is one it may hold: a version, or `null` for a channel with none. */
function isLatest(latest: unknown): latest is string | null {
  return latest === null || (typeof latest === 'string' && parseVersion(latest) !== undefined);
}

/** The JSON value of a cache's text, or `undefined` for text that does not parse. */
function parsed(content: string): unknown {
  try {
    return JSON.parse(content);
  } catch {
    return undefined;
  }
}

/** Whether a cache's members name the lookup's repository, channel, and tag prefix. */
function answersFor(value: Record<string, unknown>, lookup: Lookup): boolean {
  // An absent tagPrefix reads as no prefix, which is how a cache written before the member reads.
  const { channel, repository, tagPrefix = '' } = value;
  return (
    repository === lookup.repository && channel === lookup.channel && tagPrefix === lookup.tagPrefix
  );
}

/**
 * Judges a cache's text for a repository, channel, and tag prefix at `now`. Every member other than
 * the six it reads is passed over, in any order.
 */
function judgeCache(content: string, lookup: Lookup, now: number): CacheReading {
  const value = parsed(content);
  if (!isRecord(value)) {
    return stale;
  }
  const { checked, format, latest } = value;
  if (format !== knownFormat || !answersFor(value, lookup)) {
    return stale;
  }
  return isLatest(latest) ? { fresh: isFresh(checked, now), latest } : stale;
}

/**
 * What the cache path holds: nothing, something this version does not read as an update cache, or
 * a cache it reads, with its reading for the running binary's repository and channel.
 */
type CacheFound =
  | { readonly kind: 'missing' }
  | { readonly kind: 'ignored' }
  | { readonly kind: 'read'; readonly reading: CacheReading };

/** The cache file's path in `directory`. */
function cachePath(directory: string): string {
  return join(directory, cacheFile);
}

/** The text of the cache file, or what keeps it from being read. */
function cacheText(path: string): { readonly text: string } | CacheFound {
  try {
    return statSync(path).isFile() ? { text: readFileSync(path, 'utf8') } : { kind: 'ignored' };
  } catch (error) {
    return errorCode(error) === 'ENOENT' ? { kind: 'missing' } : { kind: 'ignored' };
  }
}

/**
 * Finds and judges the cache in `directory`. Something at the path that cannot be read, is not a
 * regular file, does not hold the cache's object, or holds another `format` is ignored; a `format`
 * 1 object is read, and stale when it is for another repository, channel, or tag prefix, or its
 * `latest` is not a version.
 */
function findCache(directory: string, lookup: Lookup, now: number): CacheFound {
  const found = cacheText(cachePath(directory));
  if (!('text' in found)) {
    return found;
  }
  const value = parsed(found.text);
  if (!isRecord(value) || value.format !== knownFormat) {
    return { kind: 'ignored' };
  }
  return { kind: 'read', reading: judgeCache(found.text, lookup, now) };
}

/** What one cache line records: when it looked, where, and the newest version, if any. */
interface CacheEntry extends Lookup {
  readonly checked: Date;
  readonly latest: string | null | undefined;
}

/**
 * The cache line, its members in the contract's order, with `null` for no version, and the tag
 * prefix last when the application has one.
 */
function cacheLine({ channel, checked, latest, repository, tagPrefix }: CacheEntry): string {
  const version = typeof latest === 'string' ? JSON.stringify(latest) : 'null';
  const prefix = tagPrefix === '' ? '' : `,"tagPrefix":${JSON.stringify(tagPrefix)}`;
  // The members keep the cache's order, which an object literal would not survive formatting in.
  return `{"format":${knownFormat},"checked":"${checked.toISOString()}","repository":${JSON.stringify(repository)},"channel":${JSON.stringify(channel)},"latest":${version}${prefix}}\n`;
}

/**
 * Replaces the cache in `directory` whole, creating the directory and its missing parents, through a
 * staging file in the directory and a rename, and answers the file's path. A failure throws the
 * runtime's error.
 */
function writeCache(directory: string, entry: CacheEntry): string {
  mkdirSync(directory, { recursive: true });
  const path = cachePath(directory);
  replaceFile(path, cacheLine(entry));
  return path;
}

export type { CacheEntry, CacheFound, CacheReading, Lookup };
export { cachePath, findCache, judgeCache, stale, writeCache };
