/*
 * The operator sentences of the installed-files module. Each caller is a different
 * command, so a step names no command. `tests/message-voice.test.ts` holds this module to the
 * failure message voice.
 */
import { shownPath } from '../wording.js';

/** A read, a write, or a removal at a path one of whose folders is a file. */
function pathBlocked(path: string): string {
  return `Cannot reach ${shownPath(path)} because a file sits where one of its folders is needed. Remove or rename that file, then run the command again.`;
}

/** A read, a write, or a removal at a path one of whose folders is a link to a folder that is gone. */
function pathDangling(path: string): string {
  return `Cannot reach ${shownPath(path)} because one of its folders is a link to a folder that does not exist. Create that folder or remove the link, then run the command again.`;
}

/** A read at a path the run's user may not reach or read. */
function readUnreadable(path: string): string {
  return `Cannot read ${shownPath(path)} because you do not have permission to reach or read it. Make it readable, then run the command again.`;
}

function writeUnwritable(path: string, readOnly: boolean): string {
  return readOnly
    ? `Cannot write ${shownPath(path)} because the file system is read-only. Make the location writable, then run the command again.`
    : `Cannot write ${shownPath(path)} because you do not have permission to write or search there. Make the location writable and searchable, then run the command again.`;
}

/**
 * A folder write that another run's cleanup or write overtook: it took the staging folder or moved
 * the folder aside, or it put its own folder at the path first.
 */
function folderChangedMeanwhile(path: string): string {
  return `Cannot write ${shownPath(path)} because another run changed the folder at the same time. Wait for that run to finish, then run the command again.`;
}

/** A JSON file the operator owns whose bytes are not those the run read. */
function jsonFileChanged(path: string): string {
  return `Cannot change ${shownPath(path)} because it changed while it was being read. Run the command again.`;
}

/** What a command says once while another changes the files it would. */
const waitingForAnother = 'Waiting for another command to finish changing the same files.';

/** A command that waited for another as long as it may. A lock its process no longer explains goes by hand. */
function changedByAnother(lock: string): string {
  return `Cannot change the installed files because another command is still changing them. Wait for that command to finish, then run the command again. If no other command is running, delete ${shownPath(lock)} first.`;
}

export {
  changedByAnother,
  folderChangedMeanwhile,
  jsonFileChanged,
  pathBlocked,
  pathDangling,
  readUnreadable,
  waitingForAnother,
  writeUnwritable,
};
