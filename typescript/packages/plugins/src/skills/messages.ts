/*
 * The operator sentences of the skills plugin. `tests/message-voice.test.ts` holds
 * this module to the failure message voice.
 */
import { escapeControlCharacters } from '@loomcli/core';

import { shown, shownPath } from '../wording.js';

function skillsInTheWay(name: string, verb: 'install' | 'update'): string {
  return `${shown(name)} skills ${shown(verb)} changed nothing, because folders it did not install, or whose command references changed since it installed them, are in the way. Copy any file you want to keep out of them, then remove them or run ${shown(name)} skills install --force to replace them.`;
}

function projectIsGlobal(name: string, folder: string): string {
  return `${shown(name)} skills install --project would write to ${shownPath(folder)}, the folder ${shown(name)} skills install keeps for your home folder. Run it inside a repository, name one with --directory, or leave out --project.`;
}

function recordUnreadable(name: string, record: string, verb: 'install' | 'uninstall'): string {
  return `${shownPath(record)} cannot be read, so ${shown(name)} will not change the folders it lists. Remove it and the folders it lists, then run ${shown(name)} skills ${shown(verb)} again.`;
}

const directoryWithoutProjectIssue = 'Add --project, or leave out --directory.';

const directoryWithoutProject =
  'Option "--directory" needs --project. Add --project, or leave out --directory.';

const directoryMissingIssue = 'Name a directory that exists.';

function directoryMissing(start: string): string {
  return `Option "--directory" names ${escapeControlCharacters(start)}, which is not a directory. Name a directory that exists.`;
}

function folderGone(folder: string): string {
  return `${shownPath(folder)} was already gone.`;
}

function installedSkill(name: string, target: string, folder: string): string {
  return `Installed ${shown(name)} for ${shown(target)} in ${shownPath(folder)}.`;
}

function installedSkillOver(name: string, target: string, folder: string): string {
  return `Installed ${shown(name)} for ${shown(target)} in ${shownPath(folder)}, replacing the copy that was there.`;
}

function noSkillsToRemove(name: string): string {
  return `${shown(name)} has no skills installed in your home folder, so there is nothing to remove.`;
}

function noSkillsToUpdate(name: string): string {
  return `${shown(name)} has no skills installed in your home folder, so there is nothing to update. Run ${shown(name)} skills install to install them.`;
}

function folderNotInstalled(name: string, folder: string): string {
  return `${shownPath(folder)} was not installed by ${shown(name)} skills install.`;
}

function removedFolder(folder: string): string {
  return `Removed ${shownPath(folder)}.`;
}

function replacedFolder(name: string, folder: string): string {
  return `Replaced ${shownPath(folder)}, which ${shown(name)} skills install did not install.`;
}

function sameSkillsFolder(name: string, agents: string, claude: string): string {
  return `${shownPath(agents)} is the same folder as ${shownPath(claude)}, so ${shown(name)} acts on it once, for claude.`;
}

function folderUnchanged(folder: string): string {
  return `${shownPath(folder)} is unchanged.`;
}

function updatedSkill(name: string, target: string, folder: string): string {
  return `Updated ${shown(name)} for ${shown(target)} in ${shownPath(folder)}.`;
}

function skillsNotRefreshed(path: string, name: string): string {
  return `The skills were not refreshed because ${escapeControlCharacters(path)} could not start. Run ${escapeControlCharacters(name)} skills update.\n`;
}

/**
 * The `-vv` line of an author's file `install` or `update` left out of a skill, because the plugin
 * owns its name for the skill's command references, with the fields `path` and `skill`.
 */
const skillFileLeftOut =
  'Left out {path}, which the skill {skill} supplies, because the plugin owns that name for its command references.';

/** The refresh's `-vv` line when the installation record holds none of the plugin's files. */
const skillsRefreshSkipped = 'Skipped the skills refresh: nothing is installed.';

/** The `warn` log event of a refresh whose child failed or could not start. */
const skillsRefreshFailed = 'Skills were not refreshed after the update.';

function referenceChanged(name: string, file: string): string {
  return `${shownPath(file)} changed since ${shown(name)} skills install wrote it.`;
}
function replacedModified(name: string, folder: string): string {
  return `Replaced ${shownPath(folder)}, whose command references changed since ${shown(name)} skills install wrote them.`;
}
function modifiedKept(name: string, folder: string): string {
  return `${shownPath(folder)} was left in place, because command references in it changed since ${shown(name)} skills install wrote them. Copy what you want to keep, then remove the folder.`;
}

/** The note under a project skill that is missing, with the step that installs it. */
function projectSkillMissing(install: string): string {
  return `Run ${install} to install it.`;
}

/** The note under a project skill whose path holds something that is not a folder. */
function projectSkillUnmanaged(name: string, install: string): string {
  return `${escapeControlCharacters(name)} skills install --project did not write this, because it is not a folder. Run ${install} to replace it.`;
}

/** The note under a project skill that differs from this version's. */
function projectSkillOutdated(install: string): string {
  return `Run ${install} to replace it with this version's.`;
}

/** The note under a global skill that is missing; the global notes explain refusals first. */
function globalSkillMissing(install: string): string {
  return `Run ${install} to install it, once no skill reads modified or unmanaged.`;
}

/** The note under a global skill whose path the installation record does not list. */
function globalSkillUnmanaged(install: string): string {
  return `The installation record does not list what is at this path. Remove it, or run ${install} --force to replace it.`;
}

/** The note under a global skill whose command references changed. */
function globalSkillModified(name: string, install: string): string {
  return `Its command references changed since ${escapeControlCharacters(name)} skills install wrote them, so ${escapeControlCharacters(name)} skills update will not replace it. Copy the changed files elsewhere to keep them, then run ${install} --force to replace the folder.`;
}

/** The note under a global skill that differs from this version's. */
function globalSkillOutdated(name: string): string {
  return `Run ${escapeControlCharacters(name)} skills update to bring it up to date, once no skill reads modified or unmanaged.`;
}

function statusRecordUnreadable(name: string, path: string): string {
  return `${shownPath(path)} cannot be read, so ${shown(name)} cannot tell which skills it installed. Remove it and the folders it lists, then run ${shown(name)} skills install again.`;
}
function statusSameFolder(name: string, agents: string, claude: string): string {
  return `${shownPath(agents)} is the same folder as ${shownPath(claude)}, so ${shown(name)} reports on it once, for claude.`;
}
function obsoleteSkill(name: string, folder: string, modified: boolean): string {
  return modified
    ? `${shown(name)} skills install recorded ${shownPath(folder)}, a skill this version no longer declares, and command references in it changed, so ${shown(name)} skills update will leave it in place. Copy what you want to keep, then remove the folder.`
    : `${shown(name)} skills install recorded ${shownPath(folder)}, a skill this version no longer declares. Run ${shown(name)} skills update to remove it, once no skill reads modified or unmanaged.`;
}
function statusProjectIsGlobal(name: string, folder: string): string {
  return `${shown(name)} skills status --project would read ${shownPath(folder)}, the folder ${shown(name)} skills install keeps for your home folder. Run it inside a repository, name one with --directory, or leave out --project.`;
}

/** The row label of a skill's folder in the status text view. */
const folderLabel = 'folder';

/** The row label of a file whose command references changed in the status text view. */
const changedLabel = 'changed';

/** The row label of a note in the status text view. */
const noteLabel = 'note';

export {
  changedLabel,
  folderLabel,
  noteLabel,
  directoryMissing,
  directoryMissingIssue,
  directoryWithoutProject,
  directoryWithoutProjectIssue,
  folderGone,
  folderNotInstalled,
  folderUnchanged,
  installedSkill,
  installedSkillOver,
  noSkillsToRemove,
  noSkillsToUpdate,
  projectIsGlobal,
  recordUnreadable,
  removedFolder,
  replacedFolder,
  sameSkillsFolder,
  skillFileLeftOut,
  skillsInTheWay,
  skillsNotRefreshed,
  skillsRefreshSkipped,
  skillsRefreshFailed,
  updatedSkill,
  referenceChanged,
  replacedModified,
  modifiedKept,
  globalSkillMissing,
  globalSkillModified,
  globalSkillOutdated,
  globalSkillUnmanaged,
  projectSkillMissing,
  projectSkillOutdated,
  projectSkillUnmanaged,
  statusRecordUnreadable,
  statusSameFolder,
  obsoleteSkill,
  statusProjectIsGlobal,
};
