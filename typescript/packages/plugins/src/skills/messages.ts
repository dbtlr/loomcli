/*
 * The operator sentences of the skills plugin. `tests/message-voice.test.ts` holds
 * this module to the failure message voice.
 */
import { escapeControlCharacters } from '@loomcli/core';

import { shown, shownPath } from '../wording.js';

function skillsInTheWay(
  name: string,
  verb: 'install' | 'update',
  steps: readonly string[],
): string {
  const [first] = steps;
  if (first === undefined) {
    return `${shown(name)} skills ${shown(verb)} changed nothing, because folders it did not install, or whose command references changed since it installed them, are in the way. Copy any file you want to keep out of them, then remove them.`;
  }
  return `${shown(name)} skills ${shown(verb)} changed nothing, because folders it did not install, or whose command references changed since it installed them, are in the way. Copy any file you want to keep out of them, then remove them or run ${steps.map(shown).join(' and ')} to replace them.`;
}

/** The options a project's refusal names, as the application spells them. */
interface ProjectOptions {
  /** `--project` as the refused command line types it. */
  readonly project: string;
  /** `--directory` as a command line types it. */
  readonly directory: string;
  /** `--project` as the step to leave it out names it. */
  readonly without: string;
}

function projectIsGlobal(
  name: string,
  folder: string,
  { directory, project, without }: ProjectOptions,
): string {
  return `${shown(name)} skills install ${shown(project)} would write to ${shownPath(folder)}, the folder ${shown(name)} skills install keeps for your home folder. Run it inside a repository, name one with ${shown(directory)}, or leave out ${shown(without)}.`;
}

function recordUnreadable(name: string, record: string, verb: 'install' | 'uninstall'): string {
  return `${shownPath(record)} cannot be read, so ${shown(name)} will not change the folders it lists. Remove it and the folders it lists, then run ${shown(name)} skills ${shown(verb)} again.`;
}

function projectNeedsRepository(name: string, folder: string): string {
  return `${shownPath(folder)} is the folder ${shown(name)} skills install keeps for your home folder. Run the command inside a repository.`;
}

function directoryUnavailableIssue(directory: string): string {
  return `Leave out ${escapeControlCharacters(directory)}.`;
}

function directoryUnavailable(directory: string): string {
  return `Option "${escapeControlCharacters(directory)}" needs a project install. ${directoryUnavailableIssue(directory)}`;
}

function directoryWithoutProjectIssue(directory: string, project: string): string {
  return `Add ${escapeControlCharacters(project)}, or leave out ${escapeControlCharacters(directory)}.`;
}

function directoryWithoutProject(directory: string, project: string): string {
  return `Option "${escapeControlCharacters(directory)}" needs ${escapeControlCharacters(project)}. Add ${escapeControlCharacters(project)}, or leave out ${escapeControlCharacters(directory)}.`;
}

const directoryMissingIssue = 'Name a directory that exists.';

function directoryMissing(start: string, directory: string): string {
  return `Option "${escapeControlCharacters(directory)}" names ${escapeControlCharacters(start)}, which is not a directory. Name a directory that exists.`;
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

/** The line of an uninstall with none to remove, at the one target `--agent` gave or at both. */
function noSkillsToRemove(name: string, target?: string): string {
  const where = target === undefined ? 'in your home folder' : `for ${shown(target)}`;
  return `${shown(name)} has no skills installed ${where}, so there is nothing to remove.`;
}

function noSkillsToUpdate(name: string): string {
  return `${shown(name)} has no skills installed in your home folder, so there is nothing to update. Run ${shown(name)} skills install to install them.`;
}

/** The line `update` prints for a default skill no target it acts on records, with its install step. */
function skillAlsoAvailable(name: string, skill: string, install: string): string {
  return `${shown(name)} also has the skill ${shown(skill)}, which is not installed. Run ${shown(install)} to install it.`;
}

function skillAvailableWithoutStep(name: string, skill: string): string {
  return `${shown(name)} also has the skill ${shown(skill)}, which is not installed.`;
}

function skillNotUpdated(name: string, skill: string): string {
  return `${shown(name)} has not installed the skill ${shown(skill)} in your home folder, so there is nothing to update. Run ${shown(name)} skills install ${shown(skill)} to install it.`;
}

/** The line of a named uninstall of a skill that is not installed, at the one target `--agent` gave or at both. */
function skillNotRemoved(name: string, skill: string, target?: string): string {
  const where = target === undefined ? 'in your home folder' : `for ${shown(target)}`;
  return `${shown(name)} has not installed the skill ${shown(skill)} ${where}, so there is nothing to remove.`;
}

function everySkillOptional(name: string, skills: readonly string[]): string {
  return `Every skill of ${shown(name)} is optional, so none was installed. Name one to install it: ${skills.map(shown).join(', ')}.`;
}

/** The failure line of a name the operator gave that is no skill of the application. */
function unknownSkill(name: string, skill: string, declared: readonly string[]): string {
  return `Argument "skill" names ${escapeControlCharacters(skill)}, which is not a skill of ${escapeControlCharacters(name)}. Name one of: ${declared.map(escapeControlCharacters).join(', ')}.`;
}

/** The issue of such a name, which a reader of the structured failure sees without the argument. */
function unknownSkillIssue(name: string, skill: string, declared: readonly string[]): string {
  return `${escapeControlCharacters(skill)} is not a skill of ${escapeControlCharacters(name)}. Name one of: ${declared.map(escapeControlCharacters).join(', ')}.`;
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

/** The line of a folder the other target uses, when no CLI step can select that target. */
function sharedWithoutStep(folder: string, target: string): string {
  return `${shownPath(folder)} was left in place, because it is the same folder as the skill installed for ${shown(target)}.`;
}
function sharedKept(folder: string, target: string, uninstall: string): string {
  return `${shownPath(folder)} was left in place, because it is the same folder as the skill installed for ${shown(target)}. Run ${shown(uninstall)} to remove it.`;
}
/** The line of such a folder whose command references changed. */
function sharedModifiedWithoutStep(name: string, folder: string, target: string): string {
  return `${shownPath(folder)} was left in place, because it is the same folder as the skill installed for ${shown(target)}, and command references in it changed since ${shown(name)} skills install wrote them.`;
}

function sharedModifiedKept(
  name: string,
  folder: string,
  target: string,
  uninstall: string,
): string {
  return `${shownPath(folder)} was left in place, because it is the same folder as the skill installed for ${shown(target)}, and command references in it changed since ${shown(name)} skills install wrote them. Copy what you want to keep, then run ${shown(uninstall)}.`;
}
/** The failure of a child that cannot read whether the other target uses a folder it would remove. */
function sharedRecordUnreadable(
  name: string,
  record: string,
  target: string,
  folder: string,
): string {
  return `${shownPath(record)} cannot be read, so ${shown(name)} cannot tell whether ${shown(target)} uses ${shownPath(folder)}. Repair or remove that file, then run the command again.`;
}

/** The note under a project skill that is missing, with the step that installs it. */
function projectSkillMissing(install: string): string {
  return `Run ${install} to install it.`;
}

/** The note under an optional skill nobody installed, at either scope. */
function skillAvailable(install: string): string {
  return `Run ${install} to add it.`;
}

/** The note under a project skill whose path holds something that is not a folder. */
function projectSkillUnmanaged(name: string, install: string, project: string): string {
  return `${escapeControlCharacters(name)} skills install ${escapeControlCharacters(project)} did not write this, because it is not a folder. Run ${install} to replace it.`;
}

/** The note under a project skill that differs from this version's. */
function projectSkillOutdated(install: string): string {
  return `Run ${install} to replace it with this version's.`;
}

/** The note under a global skill that is missing. */
function globalSkillMissing(install: string): string {
  return `Run ${install} to install it.`;
}

/** The note under a global skill whose path the installation record does not list. */
function globalSkillUnmanaged(install: string, force: string): string {
  return `The installation record does not list what is at this path. Remove it, or run ${install} ${escapeControlCharacters(force)} to replace it.`;
}

/** The note under a global skill whose command references changed. */
function globalSkillModified(name: string, install: string, force: string): string {
  return `Its command references changed since ${escapeControlCharacters(name)} skills install wrote them, so ${escapeControlCharacters(name)} skills update will not replace it. Copy the changed files elsewhere to keep them, then run ${install} ${escapeControlCharacters(force)} to replace the folder.`;
}

/** The note under a global skill that differs from this version's. */
function globalSkillOutdated(name: string, skill: string): string {
  return `Run ${escapeControlCharacters(name)} skills update ${escapeControlCharacters(skill)} to bring it up to date, once no copy of it reads modified.`;
}

function statusRecordUnreadable(name: string, path: string): string {
  return `${shownPath(path)} cannot be read, so ${shown(name)} cannot tell which skills it installed. Remove it and the folders it lists, then run ${shown(name)} skills install again.`;
}
function statusSameFolder(name: string, agents: string, claude: string): string {
  return `${shownPath(agents)} is the same folder as ${shownPath(claude)}, so ${shown(name)} reports on it once, for claude.`;
}
/**
 * The line of a recorded skill the application no longer declares, with the step that removes one
 * whose command references did not change.
 */
function obsoleteWithoutStep(name: string, folder: string): string {
  return `${shown(name)} skills install recorded ${shownPath(folder)}, a skill this version no longer declares.`;
}
function obsoleteSkill(name: string, folder: string, modified: boolean, uninstall: string): string {
  return modified
    ? `${shown(name)} skills install recorded ${shownPath(folder)}, a skill this version no longer declares, and command references in it changed, so ${shown(name)} skills update will leave it in place. Copy what you want to keep, then remove the folder.`
    : `${shown(name)} skills install recorded ${shownPath(folder)}, a skill this version no longer declares. Run ${shown(uninstall)} to remove it.`;
}
function statusProjectIsGlobal(
  name: string,
  folder: string,
  { directory, project, without }: ProjectOptions,
): string {
  return `${shown(name)} skills status ${shown(project)} would read ${shownPath(folder)}, the folder ${shown(name)} skills install keeps for your home folder. Run it inside a repository, name one with ${shown(directory)}, or leave out ${shown(without)}.`;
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
  directoryUnavailable,
  directoryUnavailableIssue,
  projectNeedsRepository,
  directoryWithoutProjectIssue,
  everySkillOptional,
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
  skillAlsoAvailable,
  skillAvailableWithoutStep,
  skillAvailable,
  skillFileLeftOut,
  skillNotRemoved,
  skillNotUpdated,
  skillsInTheWay,
  skillsNotRefreshed,
  skillsRefreshSkipped,
  skillsRefreshFailed,
  unknownSkill,
  unknownSkillIssue,
  updatedSkill,
  referenceChanged,
  replacedModified,
  modifiedKept,
  sharedKept,
  sharedWithoutStep,
  obsoleteWithoutStep,
  sharedModifiedKept,
  sharedModifiedWithoutStep,
  sharedRecordUnreadable,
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
