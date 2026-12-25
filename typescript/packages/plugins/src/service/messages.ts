/*
 * The operator sentences of the service plugin. `tests/message-voice.test.ts` holds
 * this module to the failure message voice.
 */
import { escapeControlCharacters } from '@loomcli/core';

import { shown, shownPath } from '../wording.js';

/** A call's words joined by single spaces, each escaped and kept whole. */

type Child = 'install' | 'uninstall';

function serviceFromBuild(name: string, build: string): string {
  return `${shown(name)} is ${build === 'development' ? 'a development build' : 'a source build'}, so it cannot install a service that would outlive it. Build it with loom build, then run the built ${shown(name)} service install.`;
}

function unitChanged(name: string, path: string): string {
  return `${shownPath(path)} changed since ${shown(name)} service install wrote it, so install leaves it alone. Remove it, then run ${shown(name)} service install again.`;
}

function unitHoldsControl(name: string): string {
  return `${shown(name)} cannot write its service unit because a path, the description, or an environment variable holds a control character the unit cannot store. Remove the character, then run ${shown(name)} service install again.`;
}

/** A variable `environment` copies whose value the unit cannot hold. */
function variableNotUtf8(name: string, variable: string): string {
  return `${shown(name)} cannot write the value of ${shown(variable)} into its service unit, because the value is not UTF-8. Set ${shown(variable)} to a UTF-8 value, then run ${shown(name)} service install again.`;
}

function unitHomeNotAbsolute(name: string): string {
  return `${shown(name)} cannot find its service unit because HOME is not an absolute path. Set HOME to an absolute path, then run the command again.`;
}

function unitNotRegular(name: string, path: string): string {
  return `${shownPath(path)} is not a regular file, so install leaves it alone. Remove it, then run ${shown(name)} service install again.`;
}

/** A unit whose mode install may not change, because the system says another account owns it. */
function unitOwnedByAnother(name: string, path: string): string {
  return `Cannot set the mode of ${shownPath(path)} because another account owns the file. Remove it or change its owner, then run ${shown(name)} service install again.`;
}

function outputFolderBlocked(name: string, path: string): string {
  return `Cannot create the service output folder ${shownPath(path)} because a file sits where a folder is needed. Remove or rename the file, then run ${shown(name)} service install again.`;
}

function outputFolderUnwritable(name: string, path: string, readOnly: boolean): string {
  return readOnly
    ? `Cannot create the service output folder ${shownPath(path)} because the file system is read-only. Make the location writable, then run ${shown(name)} service install again.`
    : `Cannot create the service output folder ${shownPath(path)} because you do not have permission to write or search there. Make the location writable and searchable, then run ${shown(name)} service install again.`;
}

function serviceNotInstalled(name: string, label: string): string {
  return `${shown(label)} is not installed. Run ${shown(name)} service install first.`;
}

function platformUnsupported(name: string, platform: string): string {
  return `${shown(name)} cannot run a service on ${shown(platform)}. Run it on Linux with systemd or macOS with launchd.`;
}

function recordUnreadable(name: string, record: string, child: Child): string {
  return `${shownPath(record)} cannot be read, so ${shown(name)} will not change the files it lists. Remove it and the files it lists, then run ${shown(name)} service ${shown(child)} again.`;
}

function unitUnrecorded(name: string, path: string): string {
  return `${shownPath(path)} was not written by ${shown(name)} service install, so install leaves it alone. Remove it, or uninstall it with whatever installed it, then run ${shown(name)} service install again.`;
}

function unitUnrecordedUninstall(name: string, path: string): string {
  return `${shownPath(path)} was not written by ${shown(name)} service install, so uninstall leaves it alone. Remove it with whatever installed it.`;
}

const packages: Readonly<Record<string, string>> = {
  launchctl: 'launchd',
  loginctl: 'systemd',
  systemctl: 'systemd',
};

function managerMissing(name: string, program: string): string {
  return `${shown(name)} cannot find ${shown(program)}. Install ${shown(packages[program] ?? program)}, or run the command where it is available.`;
}

function managerExited(call: string, code: number, report: string): string {
  return `${shown(call)} exited with ${String(code)}. Run ${shown(report)} to see why.`;
}

function fileGone(path: string): string {
  return `${shownPath(path)} was already gone.`;
}

function fileKept(name: string, path: string): string {
  return `Kept ${shownPath(path)} because it changed since ${shown(name)} service install wrote it. Remove it yourself when it is no longer needed.`;
}

function noServiceToRemove(label: string): string {
  return `${shown(label)} is not installed, so there is nothing to remove.`;
}

function removedFile(path: string): string {
  return `Removed ${shownPath(path)}.`;
}

function restartedService(label: string): string {
  return `Restarted ${shown(label)}.`;
}

function startedService(label: string): string {
  return `Started ${shown(label)}.`;
}

function startedServiceWithPid(label: string, pid: number): string {
  return `Started ${shown(label)} (pid ${String(pid)}).`;
}

function restartedServiceWithPid(label: string, pid: number): string {
  return `Restarted ${shown(label)} (pid ${String(pid)}).`;
}

function replacedDuringCheck(label: string, report: string, exit: number | undefined): string {
  return `${shown(label)} ${exit === undefined ? '' : `exited with ${shown(String(exit))} and `}restarted during the check. Run ${shown(report)} to see why.`;
}

interface StartReport {
  /** The service's label. */
  readonly label: string;
  /** The command that reports the unit's state. */
  readonly report: string;
  /** The last process's exit code when reported by the manager. */
  readonly exit: number | undefined;
}

interface RestartDetails extends StartReport {
  /** The application that installed the service. */
  readonly name: string;
  /** The manager restarting the service. */
  readonly manager: string;
}

function startKeepsRestarting({ name, label, manager, report, exit }: RestartDetails): string {
  return `${shown(label)} started, then exited${exit === undefined ? '' : ` with ${shown(String(exit))}`}, and ${shown(manager)} keeps restarting it. Run ${shown(report)} to see why, or ${shown(name)} service stop to stop it.`;
}

interface NotRunning extends StartReport {
  /** The manager's state word. */
  readonly state: string;
}

function startNotRunning({ label, state, report, exit }: NotRunning): string {
  return `${shown(label)} ${exit === undefined ? 'is' : `exited with ${shown(String(exit))} and is now`} ${shown(state)}. Run ${shown(report)} to see why.`;
}

function checkServiceStopped(name: string, label: string, state: string): string {
  return `${shown(label)} is ${shown(state)}. Run ${shown(name)} service start to start it.`;
}

function checkServiceState(label: string, state: string, report: string): string {
  return `The state of ${shown(label)} is ${shown(state)}. Run ${shown(report)} to see why.`;
}

/** `start` or `restart` on launchd with no login session, where nothing can be loaded. */
function noSessionToStart(label: string, verb: 'restart' | 'start'): string {
  return `${shown(label)} cannot ${shown(verb)} because there is no login session. Log in to start it.`;
}

/** A status check of a launchd agent that is not loaded because there is no login session. */
function checkNoSession(label: string): string {
  return `${shown(label)} is not loaded because there is no login session. Log in to start it.`;
}

/** Status's summary of an installed launchd agent that waits for the next login. */
const notLoadedAtLogin = 'not loaded, starts at next login';

/** The install view's headline for a unit the start window saw running. */
function installedStarted(label: string, pid: number | undefined): string {
  return pid === undefined
    ? `Installed ${escapeControlCharacters(label)} and started it.`
    : `Installed ${escapeControlCharacters(label)} and started it (pid ${escapeControlCharacters(String(pid))}).`;
}

/** The install view's headline for a launchd agent that starts at the next login. */
function installedAtLogin(label: string): string {
  return `Installed ${escapeControlCharacters(label)}. It starts at the next login.`;
}

/** The install view's unit row: the path, and whether this run wrote it. */
function installedUnitRow(path: string, written: boolean): string {
  return `${escapeControlCharacters(path)} ${written ? '(written)' : '(unchanged)'}`;
}

/** The install view's last row: the command that reports on the service. */
function installedNext(command: string, atLogin: boolean): string {
  return `Run ${escapeControlCharacters(command)}${atLogin ? ' after logging in' : ''} to check on it.`;
}

/** The row label of the install view's next step. */
const nextLabel = 'next';

function stoppedService(label: string): string {
  return `Stopped ${shown(label)}.`;
}

function unitUnchanged(path: string): string {
  return `${shownPath(path)} is unchanged.`;
}

function wroteUnit(path: string): string {
  return `Wrote ${shownPath(path)}.`;
}

/** The `debug` log template for one service manager call, the `-v` line once it ends. */
const ranManagerCall = 'Ran {call}.';

interface UnreadableCall {
  /** The service manager the call ran, such as systemctl. */
  readonly manager: string;
  /** The unit or label the call named. */
  readonly target: string;
  /** What the service manager reported. */
  readonly report: string;
}

function lingerNote(label: string): string {
  return `Lingering is off, so ${escapeControlCharacters(label)} stops when you log out. Run loginctl enable-linger to keep it running.`;
}

function noSessionNote(label: string): string {
  return `There is no login session, so ${escapeControlCharacters(label)} starts when you log in.`;
}

function timedOutNote({ manager, report, target }: UnreadableCall, seconds: number): string {
  return `${escapeControlCharacters(manager)} did not report ${escapeControlCharacters(target)} within ${String(seconds)} seconds, so status ended the call. Run ${escapeControlCharacters(report)} to see why.`;
}

function startReadTimedOut(
  { manager, report, target }: UnreadableCall,
  seconds: number,
  verb: string,
): string {
  return `${shown(manager)} did not report ${shown(target)} within ${String(seconds)} seconds, so ${shown(verb)} ended the call. Run ${shown(report)} to see why.`;
}

function callUnreadableNote({ manager, report, target }: UnreadableCall, code: number): string {
  return `${escapeControlCharacters(manager)} could not report ${escapeControlCharacters(target)} (exit ${String(code)}). Run ${escapeControlCharacters(report)} to see why.`;
}

/** The output path and its absence, when the manager has yet to open the file. */
function outputFileRow(path: string, exists: boolean): string {
  return `${escapeControlCharacters(path)}${exists ? '' : ' (file missing)'}`;
}

/** The row label of the configured console output file. */
const outputLabel = 'output';

/** The log path remains useful before the first record creates the file. */
function logFileRow(path: string, exists: boolean): string {
  return `${escapeControlCharacters(path)}${exists ? '' : ' (no records yet)'}`;
}

/** The capture of the unmodified unit's console output. */
function managerLogRow(capture: 'journald' | 'none'): string {
  return capture === 'journald'
    ? 'Service console output goes to journald.'
    : 'Service console output goes nowhere: launchd discards it.';
}

/** The row label of the unit's path in the status text view. */
const unitLabel = 'unit';

/** The row label of a log in the status text view. */
const logLabel = 'log';

/** The row label of a note in the status text view. */
const noteLabel = 'note';

export type { Child, UnreadableCall };
export {
  variableNotUtf8,
  checkNoSession,
  checkServiceState,
  checkServiceStopped,
  installedAtLogin,
  installedNext,
  installedStarted,
  installedUnitRow,
  nextLabel,
  noSessionToStart,
  notLoadedAtLogin,
  fileGone,
  outputFileRow,
  outputFolderBlocked,
  outputFolderUnwritable,
  outputLabel,
  logLabel,
  noteLabel,
  unitLabel,
  fileKept,
  lingerNote,
  managerExited,
  managerMissing,
  noServiceToRemove,
  noSessionNote,
  platformUnsupported,
  ranManagerCall,
  recordUnreadable,
  removedFile,
  replacedDuringCheck,
  restartedService,
  restartedServiceWithPid,
  serviceFromBuild,
  serviceNotInstalled,
  startedService,
  startedServiceWithPid,
  startKeepsRestarting,
  startNotRunning,
  startReadTimedOut,
  stoppedService,
  timedOutNote,
  unitChanged,
  unitHoldsControl,
  unitHomeNotAbsolute,
  unitNotRegular,
  unitOwnedByAnother,
  unitUnchanged,
  unitUnrecorded,
  unitUnrecordedUninstall,
  callUnreadableNote,
  logFileRow,
  managerLogRow,
  wroteUnit,
};
