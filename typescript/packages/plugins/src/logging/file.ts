import {
  appendFileSync,
  closeSync,
  lstatSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
} from 'node:fs';
import { dirname, parse } from 'node:path';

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

/** The file a sink's path leads to, and who a file created there belongs to. */
interface Target {
  readonly path: string;
  readonly ownership: Ownership;
}

/**
 * The file the records go to: the one a link at the path leads to, so a rotation keeps the link. A
 * file created in its place belongs to its owner, because the folder can be someone else's, except in
 * a service whose account is not root, which cannot give a file away. A link
 * to a missing file is left to `openLog`.
 */
function targetOf({ ownership, path }: FileSink): Target {
  try {
    if (lstatSync(path).isSymbolicLink()) {
      const { gid, uid } = statSync(path);
      const { group = gid, user = uid } = ownership;
      return {
        ownership:
          ownership.service && !ownership.asRoot ? ownership : { ...ownership, group, user },
        path: realpathSync(path),
      };
    }
  } catch {
    // Nothing is there yet, or the append that follows reports why it cannot be read.
  }
  return { ownership, path };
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
function rotateWhenFull(
  { keep, maxBytes, path, report }: FileSink,
  target: Target,
  bytes: number,
): boolean {
  const size = sizeOf(target.path);
  // A file with nothing in it has nothing to rotate, so an oversize record lands whole in it.
  if (size === EMPTY || size + bytes <= maxBytes) {
    return false;
  }
  try {
    return rotate(target.path, keep);
  } catch (error) {
    report(new LoggingError('rotate', { cause: error, path }));
    return false;
  }
}

/** What one append threw, or `undefined` when it wrote the record. */
function appendFailure({ ownership, path }: Target, record: string): unknown {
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

/**
 * Appends the record with one synchronous write, creating a missing directory once. It answers the
 * failure of the step that failed, or `undefined` when the record was written.
 */
function append(path: string, target: Target, record: string): LoggingError | undefined {
  let failure = appendFailure(target, record);
  if (isMissing(failure)) {
    const uncreated = createFolders(dirname(target.path), target.ownership);
    if (uncreated !== undefined) {
      return uncreated;
    }
    failure = appendFailure(target, record);
  }
  return failure === undefined ? undefined : new LoggingError('append', { cause: failure, path });
}

/**
 * Writes one record to the file before returning: it rotates first when the record would pass
 * `maxBytes`, then appends. A failed step goes to the sink's `report`, and the next record tries
 * again. A failed rotation still appends, so a record goes unwritten only when the append itself fails.
 */
function writeRecord(sink: FileSink, record: string): Written {
  const target = targetOf(sink);
  const rotated = rotateWhenFull(sink, target, Buffer.byteLength(record));
  const failure = append(sink.path, target, record);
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
