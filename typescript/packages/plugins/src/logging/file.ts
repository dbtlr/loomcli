import { appendFileSync, closeSync, renameSync, statSync, unlinkSync } from 'node:fs';
import { parse } from 'node:path';

import { createFolders, isMissing, openLog } from './created.js';
import type { Ownership } from './created.js';
import { LoggingError } from './error.js';

/** Where a failure goes: the author's `onError`, or nowhere. */
type Report = (error: LoggingError) => void;

/** The log file, what it keeps, and where a failed step goes. */
interface FileSink {
  readonly path: string;
  /** The size past which the file rotates. */
  readonly maxBytes: number;
  /** How many rotated copies stay. */
  readonly keep: number;
  /** Who a file or folder this write creates belongs to. */
  readonly ownership: Ownership;
  readonly report: Report;
}

const EMPTY = 0;
const FIRST = 1;

/**
 * The name of the `number`th rotated copy: the number goes before the file's last extension,
 * `collector.1.jsonl`, or after a name that has none, `hub.1`.
 */
function copyName(path: string, number: number): string {
  const { dir, ext, name } = parse(path);
  // Joining the two would drop a `..` the system resolves after a link.
  return `${dir}/${name}.${number}${ext}`;
}

/** The size of a regular file now, or 0 when it is absent or must not rotate. */
function sizeOf(path: string): number {
  try {
    const stat = statSync(path);
    return stat.isFile() ? stat.size : EMPTY;
  } catch {
    return EMPTY;
  }
}

/**
 * Runs a file operation that a missing source does not fail: the file it names is already gone.
 * It answers whether the operation ran, and `false` when the source was missing.
 */
function unlessMissing(operation: () => void): boolean {
  try {
    operation();
    return true;
  } catch (error) {
    if (!isMissing(error)) {
      throw error;
    }
    return false;
  }
}

/**
 * Deletes the copy past `keep`, shifts each older copy up one, and renames the file to the first
 * copy. With `keep` 0 the file is deleted, as logrotate's `rotate 0` does. A copy that is not there
 * is skipped, and so is a file that is not there: another process rotated it first, and the record
 * then goes to the file now at the path. It answers whether it renamed or deleted the file itself.
 */
function rotate(path: string, keep: number): boolean {
  if (keep < FIRST) {
    return unlessMissing(() => unlinkSync(path));
  }
  unlessMissing(() => unlinkSync(copyName(path, keep)));
  for (let number = keep - FIRST; number >= FIRST; number -= FIRST) {
    unlessMissing(() => renameSync(copyName(path, number), copyName(path, number + FIRST)));
  }
  return unlessMissing(() => renameSync(path, copyName(path, FIRST)));
}

/**
 * Rotates the file when the record would take it past `maxBytes`, reporting a failure. It answers
 * whether a rotation renamed or deleted the file.
 */
function rotateWhenFull({ keep, maxBytes, path, report }: FileSink, bytes: number): boolean {
  const size = sizeOf(path);
  // A file with nothing in it has nothing to rotate, so an oversize record lands whole in it.
  if (size === EMPTY || size + bytes <= maxBytes) {
    return false;
  }
  try {
    return rotate(path, keep);
  } catch (error) {
    report(new LoggingError('rotate', { cause: error, path }));
    return false;
  }
}

/** What one append threw, or `undefined` when it wrote the record. */
function appendFailure({ ownership, path }: FileSink, record: string): unknown {
  try {
    const descriptor = openLog(path, ownership);
    try {
      appendFileSync(descriptor, record);
    } finally {
      closeSync(descriptor);
    }
    return undefined;
  } catch (error) {
    return error;
  }
}

/** Creates the missing folders, then appends, and answers the failure of the step that failed. */
function createAndAppend(sink: FileSink, record: string): LoggingError | undefined {
  const { ownership, path } = sink;
  const uncreated = createFolders(path, ownership);
  if (uncreated !== undefined) {
    return uncreated;
  }
  const failure = appendFailure(sink, record);
  return failure === undefined ? undefined : new LoggingError('append', { cause: failure, path });
}

/**
 * Appends the record with one synchronous write, creating what is missing. It answers the failure
 * of the step that failed, or `undefined` when the record was written. Creating is tried twice,
 * because a run as root that starts at the same time can replace a folder this run just made.
 */
function append(sink: FileSink, record: string): LoggingError | undefined {
  const failure = appendFailure(sink, record);
  if (failure === undefined) {
    return undefined;
  }
  if (!isMissing(failure)) {
    return new LoggingError('append', { cause: failure, path: sink.path });
  }
  return createAndAppend(sink, record) === undefined ? undefined : createAndAppend(sink, record);
}

/**
 * Writes one record to the file before returning: it rotates first when the record would pass
 * `maxBytes`, then appends. A failed step goes to the sink's `report`, and the next record tries
 * again. A failed rotation still appends, so a record goes unwritten only when the append itself fails.
 */
function writeRecord(sink: FileSink, record: string): Written {
  const rotated = rotateWhenFull(sink, Buffer.byteLength(record));
  const failure = append(sink, record);
  if (failure !== undefined) {
    sink.report(failure);
  }
  return { appended: failure === undefined, rotated };
}

/** What writing one record did: whether a rotation moved the file, and whether the record landed. */
interface Written {
  readonly rotated: boolean;
  readonly appended: boolean;
}

export type { FileSink, Report, Written };
export { writeRecord };
