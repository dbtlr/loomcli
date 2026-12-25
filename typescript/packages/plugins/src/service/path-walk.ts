/*
 * Who can change a path: the walk from the file system's root to a file, through every link, that
 * finds the first folder or file an account other than root can change.
 */
import { lstatSync, readlinkSync } from 'node:fs';
import type { Stats } from 'node:fs';
import { dirname, isAbsolute, join, relative } from 'node:path';

import { reading } from '../installation/reach.js';
import type { SystemPlaces } from './places.js';

/** One real folder or file the walk reached, never a link. */
interface Reached {
  readonly path: string;
  readonly stats: Stats;
}

const root = '/';

/** The write permission of a file's group and of others. */
const sharedWrite = 0o022;
const noWrite = 0;

/** How many links a path may lead through, as Linux counts them, so links in a circle end. */
const mostLinks = 40;
const noLinks = 0;
const oneLink = 1;

function partsOf(path: string): string[] {
  return path.split('/').filter((part) => part !== '' && part !== '.');
}

function reach(path: string): Reached {
  return { path, stats: reading(path, () => lstatSync(path)) };
}

/** What the walk reaches below `at`, following each link to where it leads. */
function reachBelow(
  at: Reached,
  [part, ...rest]: readonly string[],
  links: number,
): readonly Reached[] {
  if (part === undefined || !at.stats.isDirectory()) {
    return [];
  }
  const path = part === '..' ? dirname(at.path) : join(at.path, part);
  const stats = reading(path, () => lstatSync(path, { throwIfNoEntry: false }));
  if (stats === undefined) {
    return [];
  }
  if (!stats.isSymbolicLink()) {
    return [{ path, stats }, ...reachBelow({ path, stats }, rest, links)];
  }
  const target = links === noLinks ? undefined : reading(path, () => readlinkSync(path));
  return target === undefined
    ? []
    : reachBelow(
        isAbsolute(target) ? reach(root) : at,
        [...partsOf(target), ...rest],
        links - oneLink,
      );
}

/**
 * Every real folder and file on the way to an absolute path, from the root, itself last. The walk
 * ends early at a part that is not there, and at a file where a folder is needed.
 */
function walk(path: string): readonly Reached[] {
  const start = reach(root);
  return [start, ...reachBelow(start, partsOf(path), mostLinks)];
}

/** Whether an account other than root can change what the walk reached, judged from `start` down. */
function isChangeable({ path, stats }: Reached, { owner, start }: SystemPlaces): boolean {
  const above = relative(start, path).startsWith('..');
  return !above && (stats.uid !== owner || (stats.mode & sharedWrite) !== noWrite);
}

/** The first folder or file on the way to `path`, itself included, that others than root can change. */
function firstChangeable(path: string, places: SystemPlaces): string | undefined {
  return walk(path).find((each) => isChangeable(each, places))?.path;
}

export type { Reached };
export { firstChangeable, isChangeable, walk };
