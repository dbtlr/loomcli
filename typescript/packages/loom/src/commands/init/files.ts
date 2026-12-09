import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { driftWarning, hasDrifted, readManaged, renderManaged } from '../../helpers/managed.js';
import type { ManagedSyntax } from '../../helpers/managed.js';
import { systemErrorCode } from '../../helpers/system-error.js';
import type { Piece } from './command.js';
import { cannotRead, cannotWrite, fileInTheWay, wroteFile } from './messages.js';

/*
 * How `loom init` writes a file, for each language adapter: a scaffold file once, a managed file
 * kept current, and each failure named with the file, the cause, and a step.
 */

/** The pieces that read the application's name from the package's manifest. */
const namedPieces: readonly Piece[] = ['package', 'application', 'entry', 'test', 'install'];

/** The changelog skill, where coding agents look for skills, whatever the configuration holds. */
const skillPath = '.agents/skills/loom-changelog/SKILL.md';

/** The mode init writes the installer script with, so an operator can run it directly. */
const executableMode = 0o755;

/**
 * Where an init run writes, and how it reports. Each line is written as the file or key lands, so a
 * failure later in the run follows the lines of what was already written. Every path a line names
 * is relative to the package directory.
 */
interface FileRun {
  readonly directory: string;
  readonly force: boolean;
  readonly line: (text: string) => void;
  readonly warn: (text: string) => void;
}

/** Whether a run over `only` writes the piece: every piece is written when `only` is empty. */
function isSelected(only: readonly Piece[], piece: Piece) {
  return only.length === 0 || only.includes(piece);
}

/** What a path is, or `undefined` when it is missing or cannot be read. */
function statOf(absolute: string) {
  try {
    return statSync(absolute, { throwIfNoEntry: false });
  } catch {
    return undefined;
  }
}

/**
 * The first path on the way to `path`, from the package directory, that exists and is not a
 * directory, or `undefined` when every path on the way is a directory, missing, or unreadable.
 */
function fileOnTheWay(run: FileRun, path: string): string | undefined {
  const parts = path.split('/').slice(0, -1);
  for (let index = 1; index <= parts.length; index += 1) {
    const on = parts.slice(0, index).join('/');
    const stats = statOf(join(run.directory, on));
    if (stats === undefined) {
      return undefined;
    }
    if (!stats.isDirectory()) {
      return on;
    }
  }
  return undefined;
}

/**
 * The sentence of a write that failed: the file on the way when a folder could not be made because
 * of it, else the cause the system error's code names.
 */
function writeFailure(run: FileRun, path: string, error: unknown): string {
  const code = systemErrorCode(error);
  const file = code === 'ENOTDIR' || code === 'EEXIST' ? fileOnTheWay(run, path) : undefined;
  return file === undefined ? cannotWrite(path, code) : fileInTheWay(path, file);
}

/**
 * Writes a file under the package directory, creating its directory, and sets its mode when one is
 * given, whether the file is new or rewritten. A failure names the file and the cause.
 */
function writeFile(run: FileRun, path: string, text: string, mode?: number) {
  const absolute = join(run.directory, path);
  try {
    mkdirSync(dirname(absolute), { recursive: true });
    writeFileSync(absolute, text);
    if (mode !== undefined) {
      chmodSync(absolute, mode);
    }
  } catch (error) {
    throw new Error(writeFailure(run, path, error), { cause: error });
  }
}

/** Reads a file under the package directory that init manages. A failure names the file and the cause. */
function readFile(run: FileRun, path: string): string {
  try {
    return readFileSync(join(run.directory, path), 'utf8');
  } catch (error) {
    throw new Error(cannotRead(path, systemErrorCode(error)), { cause: error });
  }
}

/** Writes a file and the line that says so. */
function write(run: FileRun, path: string, text: string, mode?: number) {
  writeFile(run, path, text, mode);
  run.line(wroteFile(path));
}

/** Writes a scaffold file and the line that says so, only when the file is missing. */
function writeOnce(run: FileRun, path: string, text: string) {
  if (!existsSync(join(run.directory, path))) {
    write(run, path, text);
  }
}

/**
 * Keeps a managed file current: writes it when it is missing, re-renders it while its checksum
 * matches, and warns about a drifted one, re-rendering it under `--force`. A file without a header
 * is the author's, so init never writes it. A mode, when given, applies on every write, and the
 * syntax names the comment a file without a `#!` line carries its header in.
 */
function writeManaged(
  run: FileRun,
  path: string,
  content: string,
  { mode, syntax }: { mode?: number; syntax?: ManagedSyntax } = {},
) {
  const absolute = join(run.directory, path);
  const rendered = renderManaged(content, syntax);
  if (!existsSync(absolute)) {
    write(run, path, rendered, mode);
    return;
  }
  const text = readFile(run, path);
  const file = readManaged(text, syntax);
  if (file === undefined || text.replaceAll('\r\n', '\n') === rendered) {
    return;
  }
  if (hasDrifted(file) && !run.force) {
    run.warn(driftWarning(path));
    return;
  }
  write(run, path, rendered, mode);
}

export {
  executableMode,
  isSelected,
  namedPieces,
  readFile,
  skillPath,
  write,
  writeFile,
  writeManaged,
  writeOnce,
};
export type { FileRun };
