/**
 * `completion uninstall`: each shell's recorded script and startup line removed, and its plugin's
 * file deleted. A line in a startup file the plugin cannot change is released and printed for the
 * operator to remove. Every shell is checked before any is changed.
 */
import { dirname, sep } from 'node:path';

import { FatalError } from '@loomcli/core';
import type { Log } from '@loomcli/core';

import { recordDirectory } from '../application-folders.js';
import { realPath } from '../installation/disk.js';
import {
  adoptDirectories,
  checkAdoption,
  checkUninstall,
  readRecorded,
  recordedDirectories,
  uninstall,
} from '../installation/files.js';
import type { StartupLine, UninstallOutcome } from '../installation/files.js';
import { takingTurns } from '../installation/lock.js';
import { completionPhrase } from './phrases.js';
import {
  hasPluginFile,
  readShell,
  refuseWindows,
  removeNotice,
  reportLines,
  writeNotices,
} from './run.js';
import type { ChildRun, ShellRecord } from './run.js';
import { lockName, recordName, shells } from './shell-names.js';
import type { Shell } from './shell-names.js';
import { judgeStartup, mustRelease } from './startup.js';

/** A shell an uninstall removes, with the recorded lines it releases. */
interface Planned {
  readonly recorded: ShellRecord;
  readonly released: readonly StartupLine[];
}

/** The recorded lines in startup files the plugin cannot change that hold them, which it releases. */
function planShell(run: ChildRun, recorded: ShellRecord): Planned {
  const released = recorded.lines.filter((entry) =>
    mustRelease(judgeStartup(entry.path, entry.line, run.host.uid)),
  );
  return { recorded, released };
}

/** The count of an empty list. */
const none = 0;

/** States each recorded script: removed, left in place because someone changed it, or already gone. */
async function reportScripts(
  run: ChildRun,
  recorded: ShellRecord,
  outcome: Extract<UninstallOutcome, { status: 'uninstalled' }>,
): Promise<void> {
  for (const { path } of recorded.files) {
    if (outcome.removed.includes(path)) {
      await run.info(completionPhrase('removedFile', path));
    } else if (outcome.kept.includes(path)) {
      await run.warn(completionPhrase('scriptLeftInPlace', run.name, path));
    } else {
      await run.info(completionPhrase('scriptGone', path));
    }
  }
}

/** What the module's uninstall of one shell is asked, which its check reads too. */
function uninstallRequestOf(record: string, { recorded, released }: Planned) {
  return {
    plugin: recordName(recorded.shell),
    record,
    release: [...new Set(released.map(({ path }) => path))],
  };
}

/** Removes one shell's recorded script and lines through the module, then states each. */
async function removeShell(run: ChildRun, record: string, planned: Planned): Promise<void> {
  const { recorded, released } = planned;
  const outcome = uninstall({
    ...uninstallRequestOf(record, planned),
    log: run.log,
    signal: run.signal,
  });
  if (outcome.status === 'refused') {
    const [refused] = outcome.refused;
    throw new FatalError(
      completionPhrase('recordUnreadable', run.name, refused?.path ?? record, 'uninstall'),
    );
  }
  await reportScripts(run, recorded, outcome);
  await reportLines(run, outcome.lines, false);
  await writeNotices(
    run,
    released.map((entry) => removeNotice(run, entry)),
  );
}

/**
 * The shells an uninstall acts on, its argument's or, left out, every one, each whose plugin's file
 * exists, read before any is changed.
 */
function selectedShells(
  run: ChildRun,
  record: string,
  argument: Shell | undefined,
): readonly ShellRecord[] {
  const selected = argument === undefined ? shells : [argument];
  return selected
    .filter((shell) => hasPluginFile(record, shell))
    .map((shell) => readShell(run, { record, shell, verb: 'uninstall' }));
}

/** Whether a shell's plugin's file records anything: a script or a startup line. */
function recordsAnything(recorded: ShellRecord): boolean {
  return recorded.files.length > none || recorded.lines.length > none;
}

/** The scripts another shell's plugin's file records. */
function scriptsOf(record: string, shell: Shell): readonly string[] {
  const read = readRecorded({ plugin: recordName(shell), record });
  return read.status === 'read' ? read.files.map(({ path }) => path) : [];
}

/**
 * Whether a script sits under a folder, both read through every symbolic link, so a script reached
 * through a link to the folder, or to one of its parents, is seen under it.
 * The script's own folder is resolved, through its nearest existing parent when it is gone.
 */
function sitsUnder(script: string, folder: string): boolean {
  const scriptFolder = realPath(dirname(script));
  const realFolder = realPath(folder);
  return scriptFolder === realFolder || scriptFolder.startsWith(`${realFolder}${sep}`);
}

/** The directories one other shell's plugin's file receives in a handover. */
interface Handover {
  readonly plugin: string;
  readonly directories: readonly string[];
}

/**
 * Plans the handover of each folder a shell's plugin's file records it created to the plugin's
 * file of another installed shell whose script sits under it, and changes nothing. Every other
 * shell's plugin's file is read, and each one that receives a folder is checked, so a path one of
 * them cannot reach, or a leftover one of them cannot remove, fails the run with no plugin's file
 * changed.
 */
function planHandovers(record: string, shell: Shell): readonly Handover[] {
  const remaining = new Set(recordedDirectories({ plugin: recordName(shell), record }));
  const heirs = shells
    .filter((other) => other !== shell)
    .map((heir) => ({ heir, scripts: scriptsOf(record, heir) }));
  const handovers: Handover[] = [];
  for (const { heir, scripts } of heirs) {
    const held = [...remaining].filter((folder) =>
      scripts.some((script) => sitsUnder(script, folder)),
    );
    if (held.length > none && checkAdoption({ plugin: recordName(heir), record })) {
      handovers.push({ directories: held, plugin: recordName(heir) });
      for (const folder of held) {
        remaining.delete(folder);
      }
    }
  }
  return handovers;
}

/**
 * Hands each folder a shell's plugin's file records it created to the plugin's file of another
 * installed shell whose script sits under it, before the shell's file is deleted. That folder
 * still holds the other shell's script, or its folders, after this uninstall, and the other
 * shell's uninstall removes it once it is empty. Every handover is planned and checked before any
 * plugin's file is written.
 */
function handOverFolders(log: Log, record: string, shell: Shell): void {
  for (const handover of planHandovers(record, shell)) {
    adoptDirectories({ ...handover, log, record });
  }
}

/**
 * Resolves, before any shell is removed, each path a later shell's handover will resolve once the
 * shells before it are gone: each folder a selected shell's plugin's file records, against the
 * scripts of the shells removed after it. A folder a shell receives during the run is resolved
 * here from the plugin's file that first hands it over. A path that cannot be resolved fails the
 * run with every shell in place.
 */
function checkHandoverPaths(record: string, [donor, ...later]: readonly Planned[]): void {
  if (donor === undefined) {
    return;
  }
  const scripts = later.flatMap((entry) => entry.recorded.files);
  const folders =
    scripts.length > none
      ? recordedDirectories({ plugin: recordName(donor.recorded.shell), record })
      : [];
  for (const folder of folders) {
    for (const script of scripts) {
      sitsUnder(script.path, folder);
    }
  }
  checkHandoverPaths(record, later);
}

/**
 * The module's reads and checks of every shell an uninstall removes, and the paths of each later
 * handover resolved, before it removes any.
 */
function checkShells(record: string, planned: readonly Planned[]): void {
  for (const entry of planned) {
    checkUninstall(uninstallRequestOf(record, entry));
  }
  checkHandoverPaths(record, planned);
}

/**
 * `uninstall`: the platform, then the record's directory and each selected shell's plugin's file
 * read, the module's reads and checks of each shell's removals made, and the paths of each later
 * handover resolved, before any is changed, then each shell whose plugin's file exists removed and
 * stated, its
 * shared folders handed first to a shell that outlives it. With nothing recorded, it states there
 * was nothing to remove.
 */
async function uninstallShells(run: ChildRun, argument: Shell | undefined): Promise<void> {
  refuseWindows(run, argument);
  const record = recordDirectory(run.name, run.host);
  await takingTurns(run, { plugin: lockName, record }, async () => {
    const selected = selectedShells(run, record, argument);
    const planned = selected.map((recorded) => planShell(run, recorded));
    checkShells(record, planned);
    for (const entry of planned) {
      handOverFolders(run.log, record, entry.recorded.shell);
      await removeShell(run, record, entry);
    }
    if (!selected.some(recordsAnything)) {
      await run.success(completionPhrase('noCompletionToRemove', run.name));
    }
  });
}

export { uninstallShells };
