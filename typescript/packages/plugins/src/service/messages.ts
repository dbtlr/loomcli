/*
 * The operator sentences of the service plugin. `tests/message-voice.test.ts` holds
 * this module to the failure message voice.
 */
import { escapeControlCharacters } from '@loomcli/core';

import { shellWord } from '../shell-quoting.js';
import { shown, shownPath } from '../wording.js';

/** A call's words joined by single spaces, each escaped and kept whole. */

type Child = 'install' | 'uninstall';

/** Every child of the `service` group, as a system service's sentences name one. */
type ServiceChild = Child | 'restart' | 'start' | 'status' | 'stop';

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

/*
 * A system service's form of each sentence above that names a Command. `command` is the whole
 * Command in the form that works, such as `sudo notes service install --system --account svc`.
 */

/** The build's own Command follows `the built`, so `sudo` closes the sentence. */
function systemServiceFromBuild(name: string, build: string, command: string): string {
  return `${shown(name)} is ${build === 'development' ? 'a development build' : 'a source build'}, so it cannot install a service that would outlive it. Build it with loom build, then run the built ${shown(command)} with sudo.`;
}

function systemBuildNeedsHost(name: string, build: string): string {
  return `${shown(name)} is ${build === 'development' ? 'a development build' : 'a source build'}, so it cannot install a service that would outlive it. Build it with loom build, then use the built program to install the system service through the host.`;
}

function systemUnitChanged(name: string, path: string, command: string): string {
  return `${shownPath(path)} changed since ${shown(name)} service install wrote it, so install leaves it alone. Remove it, then run ${shown(command)} again.`;
}

function systemUnitHoldsControl(name: string, command: string): string {
  return `${shown(name)} cannot write its service unit because a path, the description, or an environment variable holds a control character the unit cannot store. Remove the character, then run ${shown(command)} again.`;
}

function systemVariableNotUtf8(name: string, variable: string, command: string): string {
  return `${shown(name)} cannot write the value of ${shown(variable)} into its service unit, because the value is not UTF-8. Set ${shown(variable)} to a UTF-8 value, then run ${shown(command)} again.`;
}

function systemUnitNotRegular(path: string, command: string): string {
  return `${shownPath(path)} is not a regular file, so install leaves it alone. Remove it, then run ${shown(command)} again.`;
}

function systemUnitOwnedByAnother(path: string, command: string): string {
  return `Cannot set the mode of ${shownPath(path)} because another account owns the file. Remove it or change its owner, then run ${shown(command)} again.`;
}

function systemUnitUnrecorded(name: string, path: string, command: string): string {
  return `${shownPath(path)} was not written by ${shown(name)} service install, so install leaves it alone. Remove it, or uninstall it with whatever installed it, then run ${shown(command)} again.`;
}

function systemOutputFolderBlocked(path: string, command: string): string {
  return `Cannot create the service output folder ${shownPath(path)} because a file sits where a folder is needed. Remove or rename the file, then run ${shown(command)} again.`;
}

function systemOutputFolderUnwritable(path: string, readOnly: boolean, command: string): string {
  return readOnly
    ? `Cannot create the service output folder ${shownPath(path)} because the file system is read-only. Make the location writable, then run ${shown(command)} again.`
    : `Cannot create the service output folder ${shownPath(path)} because you do not have permission to write or search there. Make the location writable and searchable, then run ${shown(command)} again.`;
}

function systemRecordUnreadable(name: string, record: string, command: string): string {
  return `${shownPath(record)} cannot be read, so ${shown(name)} will not change the files it lists. Remove it and the files it lists, then run ${shown(command)} again.`;
}

function systemServiceNotInstalled(label: string, command: string): string {
  return `${shown(label)} is not installed as a system service. Run ${shown(command)} first.`;
}

function systemCheckServiceStopped(label: string, state: string, command: string): string {
  return `${shown(label)} is ${shown(state)}. Run ${shown(command)} to start it.`;
}

/** A child that changes a system service, run by another user than root. */
function systemNeedsRoot(name: string, child: ServiceChild): string {
  return `${shown(name)} cannot ${shown(child)} a system service without root. Run the command again with sudo.`;
}

/** The issue of an `--account` value that names no account. */
const accountNameIssue =
  'Expected an account name with no "/" or space that does not start with "-".';

/** A name the user database does not hold, or whose entry has no absolute home. */
function accountMissing(account: string, option: string): string {
  return `There is no account ${shown(account)} that can run a service on this computer. Create the account, or name another one with ${shown(option)}.`;
}

function accountMissingFromHost(account: string): string {
  return `There is no account ${shown(account)} that can run a service on this computer. Create the account, or choose another account through the host.`;
}

/** The first file of the program the account cannot execute, or cannot read. */
function accountCannotRun(name: string, account: string, path: string): string {
  return `${shown(account)} cannot run ${shownPath(path)}. Install ${shown(name)} in a folder every account can open, such as /usr/local/bin, then run the command again.`;
}

/** The working directory the author chose, which the account cannot open. */
function accountCannotOpen(account: string, label: string, path: string): string {
  return `${shown(account)} cannot open ${shownPath(path)}, which ${shown(label)} runs from. Give ${shown(account)} access to that folder, then run the command again.`;
}

/** The first folder on the way to the output that an account other than root can change. */
function outputFolderChangeable(name: string, folder: string): string {
  return `${shown(name)} cannot keep its service output in ${shownPath(folder)}, because an account other than root can change that folder. Give the folder to root and let only root write to it, then run the command again.`;
}

/** Something at the output's path that is no regular file of the account's. */
function outputNotOwned(account: string, path: string): string {
  return `${shownPath(path)} is not a file that ${shown(account)} owns. Remove it, then run the command again.`;
}

/** The output file the unit names, which is gone when `start` or `restart` runs. */
function outputMissing(path: string, command: string): string {
  return `${shownPath(path)} is missing, and only install creates it. Run ${shown(command)}.`;
}

/** A child run without `--system` when the system service is the one installed. */
function installedAsSystemOnly(label: string): string {
  return `${shown(label)} is installed as a system service. Use the system service manager to control it.`;
}

function installedAsSystem(label: string, command: string): string {
  return `${shown(label)} is installed as a system service. Run ${shown(command)}.`;
}

/** The same for `status`, as its note, and as the failure of `--check`. */
function installedAsSystemNote(label: string, command: string): string {
  return `${shown(label)} is installed as a system service. Run ${shown(command)} to check on it.`;
}

/** An install of a user service by root in a home that is another user's, as under sudo on macOS. */
function rootInAnotherHome(name: string, home: string): string {
  return `${shown(name)} cannot install a user service as root in ${shownPath(home)}. Run the command again without sudo.`;
}

/** The same install when the author allows a system service, which the operator may have meant. */
function rootInAnotherHomeOrSystem(name: string, home: string, command: string): string {
  return `${shown(name)} cannot install a user service as root in ${shownPath(home)}. Run the command again without sudo, or run ${shown(command)} for a system service.`;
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

/** A program that is no service manager, such as the user database's reader, that cannot be started. */
function programMissing(name: string, program: string): string {
  return `${shown(name)} cannot start ${shown(program)}. Check that it is installed and that root can run it, then run the command again.`;
}

/** A call of such a program that exits with a code the plugin does not expect. */
function programExited(call: string, code: number): string {
  return `${shown(call)} exited with ${String(code)}. Run it as root to see why.`;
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

interface SystemRestartDetails extends StartReport {
  /** The Command that stops the service, such as `sudo notes service stop --system`. */
  readonly command: string;
  /** The manager restarting the service. */
  readonly manager: string;
}

function systemStartKeepsRestarting({
  command,
  exit,
  label,
  manager,
  report,
}: SystemRestartDetails): string {
  return `${shown(label)} started, then exited${exit === undefined ? '' : ` with ${shown(String(exit))}`}, and ${shown(manager)} keeps restarting it. Run ${shown(report)} to see why, or ${shown(command)} to stop it.`;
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

interface RootProgram {
  /** The Command that installs the service as root again. */
  readonly command: string;
  /** The service's label. */
  readonly label: string;
  /** The application's name. */
  readonly name: string;
  /** The first path on the way to the program that another account can change. */
  readonly path: string;
}

function rootProgramNote({ command, label, name, path }: RootProgram): string {
  return `An account other than root can change ${escapeControlCharacters(path)}, so it can run a program of its own as root through ${escapeControlCharacters(label)}. Install ${escapeControlCharacters(name)} in a folder that root alone can change, such as /usr/local/bin, then run ${escapeControlCharacters(command)} again.`;
}

/** What the account cannot write its log in. */
interface UnwritableLog {
  /** The account the service runs as. */
  readonly account: string;
  /** The log file's folder. */
  readonly folder: string;
  /** The service's label. */
  readonly label: string;
  /** The log file. */
  readonly path: string;
}

function logUnwritableNote({ account, folder, label, path }: UnwritableLog): string {
  return `${escapeControlCharacters(account)} cannot write to ${escapeControlCharacters(path)}, so ${escapeControlCharacters(label)} keeps no log there. Create the folder ${escapeControlCharacters(folder)} if it is missing, give ${escapeControlCharacters(account)} write access to it, and move away any file already at that path.`;
}

/** The log whose folder holds the service's output. */
interface LogBesideOutput {
  /** The log file's folder. */
  readonly folder: string;
  /** The service's label. */
  readonly label: string;
  /** The output file, in the folder or below it. */
  readonly output: string;
  /** The log file. */
  readonly path: string;
}

function logBesideOutputNote({ folder, label, output, path }: LogBesideOutput): string {
  return `${escapeControlCharacters(label)} keeps no log at ${escapeControlCharacters(path)}, because only root can change ${escapeControlCharacters(folder)}, which holds its output, ${escapeControlCharacters(output)}. Give the log a folder that does not hold the output.`;
}

/** The log whose folder holds another log's folder. */
interface LogAboveLog {
  /** The other log file, below the folder. */
  readonly below: string;
  /** The log file's folder. */
  readonly folder: string;
  /** The service's label. */
  readonly label: string;
  /** The log file. */
  readonly path: string;
}

function logAboveLogNote({ below, folder, label, path }: LogAboveLog): string {
  return `${escapeControlCharacters(label)} keeps no log at ${escapeControlCharacters(path)}, because only root can change ${escapeControlCharacters(folder)}, which holds the folder of another log, ${escapeControlCharacters(below)}. Give each log a folder that does not hold another's.`;
}

/** The folder that gives new files another group than the author's. */
interface OtherGroup {
  /** The log file's folder. */
  readonly folder: string;
  /** The group ID the author set. */
  readonly group: number;
  /** Whether new files take the folder's group without the set-group-ID bit, as on macOS. */
  readonly inherits: boolean;
  /** The log file. */
  readonly path: string;
}

function logGroupNote({ folder, group, inherits, path }: OtherGroup): string {
  return `The group ${String(group)} cannot read the log at ${escapeControlCharacters(path)}, because new files in ${escapeControlCharacters(folder)} do not take that group. Run sudo chgrp ${String(group)} ${escapeControlCharacters(shellWord(folder))}${inherits ? '' : `, then sudo chmod g+s ${escapeControlCharacters(shellWord(folder))}`}, then move away any file at ${escapeControlCharacters(path)}.`;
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

/** The row label of the account a system service runs as. */
const accountLabel = 'account';

/** The row label of a log in the status text view. */
const logLabel = 'log';

/** The row label of a note in the status text view. */
const noteLabel = 'note';

export type { Child, RestartDetails, ServiceChild, UnreadableCall };
export {
  accountCannotOpen,
  accountCannotRun,
  accountLabel,
  accountMissing,
  accountMissingFromHost,
  accountNameIssue,
  installedAsSystem,
  installedAsSystemOnly,
  installedAsSystemNote,
  outputFolderChangeable,
  outputMissing,
  outputNotOwned,
  programExited,
  programMissing,
  rootInAnotherHome,
  rootInAnotherHomeOrSystem,
  rootProgramNote,
  logAboveLogNote,
  logBesideOutputNote,
  logGroupNote,
  logUnwritableNote,
  systemCheckServiceStopped,
  systemNeedsRoot,
  systemOutputFolderBlocked,
  systemOutputFolderUnwritable,
  systemRecordUnreadable,
  systemServiceFromBuild,
  systemBuildNeedsHost,
  systemServiceNotInstalled,
  systemStartKeepsRestarting,
  systemUnitChanged,
  systemUnitHoldsControl,
  systemUnitNotRegular,
  systemUnitOwnedByAnother,
  systemUnitUnrecorded,
  systemVariableNotUtf8,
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
