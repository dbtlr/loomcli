/**
 * `self-update --refresh-notice`: the lookup the update notices' middleware starts in a detached
 * child, which resolves the newest release on the running application's channel and writes the cache.
 */
import { applicationDirectory } from '@loomcli/core';
import type { Host, Log } from '@loomcli/core';

import { fileWritten } from '../change-events.js';
import { writeCache } from './cache.js';
import type { CacheEntry } from './cache.js';
import { fatal } from './fatal.js';
import { selfUpdatePhrase } from './phrases.js';
import type { Requesting } from './request.js';
import { latestRelease } from './resolve.js';

/**
 * What the refresh reads: the graph's name, the run's host and log, and the requests' signal and
 * naming.
 */
interface RefreshRun {
  readonly name: string;
  readonly host: Host;
  readonly log: Log;
  readonly requesting: Requesting;
  /** `--refresh-notice` as a command line types it. */
  readonly option: string | undefined;
}

/**
 * Writes the cache and records it, or throws the cache failure with the runtime's error as its
 * cause.
 */
function writeOrFail(
  { log, name, option }: Pick<RefreshRun, 'log' | 'name' | 'option'>,
  directory: string,
  entry: CacheEntry,
): void {
  try {
    fileWritten(log, { path: writeCache(directory, entry) });
  } catch (error) {
    throw fatal(
      option === undefined
        ? selfUpdatePhrase('cacheUnwritableWithoutStep', name, directory)
        : selfUpdatePhrase('cacheUnwritable', name, directory, option),
      error,
    );
  }
}

/**
 * Resolves the newest release on `host.release.release.channel`, fetching only what resolving the channel
 * needs, and writes the cache with the time it finished. It reads no installation and hashes
 * nothing. A channel with no release writes `null`; a request that fails throws and writes nothing;
 * a write that fails is the cache failure, the runtime's error kept as its cause.
 */
async function refreshNotice(run: RefreshRun): Promise<void> {
  const { name, host, log, option, requesting } = run;
  const { release } = host.release;
  if (release === undefined) {
    throw fatal(selfUpdatePhrase('noReleaseFacts', name));
  }
  const directory = applicationDirectory('cache', name, host);
  if ('variable' in directory) {
    throw fatal(selfUpdatePhrase('cacheNotAbsolute', name, directory.variable));
  }
  const { channel, repository, tagPrefix = '' } = release;
  const found = await latestRelease({ repository, tagPrefix }, channel, requesting);
  writeOrFail({ log, name, option }, directory.path, {
    channel,
    checked: new Date(),
    latest: found?.version.text,
    repository,
    tagPrefix,
  });
}

export { refreshNotice };
