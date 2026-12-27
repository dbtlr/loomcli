/*
 * The operator sentences of `loom init` and the helpers that serve it. `loom pr
 * check` loads this module too. A launch never does. Every value is escaped. `tests/message-
 * voice.test.ts` holds this module to the failure message voice.
 */
import { escapeControlCharacters } from '@loomcli/core';

import { codeNote, systemCause } from '../../helpers/messages.js';

const escaped = escapeControlCharacters;

// Application readers.

function coreUnresolved(module: string): string {
  return `@loomcli/core does not resolve from the package, so install it before init reads ${escaped(module)}.`;
}

function coreWithoutApplication(module: string): string {
  return `The @loomcli/core the package resolves exports no Application to read ${escaped(module)} with.`;
}

function noApplicationExport(module: string): string {
  return `${escaped(module)} exports no Application, so export the Application the entry runs.`;
}

function manyApplicationExports(module: string, count: number): string {
  return `${escaped(module)} exports ${String(count)} Applications, so export one Application from it.`;
}

// Manifests.

function driftedManagedFile(path: string): string {
  return `warning: ${escaped(path)} differs from what loom init wrote. Run loom init --force to restore it, or delete its header to keep your edits.`;
}

// Commands: init.

function invalidDirectoryName(name: string): string {
  return `The directory name "${escaped(name)}" is not a valid package name, so rename the directory or write a package.json with the name to use.`;
}

function notEmptyWithoutPackage(cwd: string): string {
  return `${escaped(cwd)} is not empty and no package.json is at or above it, so create one with npm init -y, or your package manager's equivalent, and run loom init again.`;
}

const createPackageQuestion = 'No package.json is here or above it. Create one in this directory?';

const linterQuestion = 'Which linter should the scaffold use?';

// Commands: init in a Rust package.

function invalidCrateName(name: string): string {
  return `The directory name "${escaped(name)}" is not a valid crate name, so rename the directory or write a Cargo.toml with the name to use.`;
}

function notEmptyWithoutCargoManifest(cwd: string): string {
  return `${escaped(cwd)} is not empty and no Cargo.toml is at or above it, so create one with cargo init and run loom init again.`;
}

const cargoManifestAppeared = 'Cargo.toml appeared during setup. Run loom init again to use it.';

const createCargoManifestQuestion =
  'No Cargo.toml or package.json is here or above it. Create a Cargo.toml in this directory?';

function languageDisagrees(language: string, manifest: string, requested: string): string {
  return `This package is ${escaped(language)}, as ${escaped(manifest)} decides, so --language ${escaped(requested)} does not apply. Run loom init without --language.`;
}

function typescriptOption(spelling: string): string {
  return `${escaped(spelling)} applies to a TypeScript package, and this package is Rust. Run loom init without ${escaped(spelling)}.`;
}

function typescriptPiece(piece: string): string {
  return `The piece ${escaped(piece)} applies to a TypeScript package, and this package is Rust. Use application, entry, test, lint, package, changes, skill, or install.`;
}

function cargoPackageUnnamed(path: string): string {
  return `${escaped(path)} names no package, so add a [package] table with a name, or run loom init in a member package's directory.`;
}

function invalidCliPin(key: string, path: string): string {
  return `Set ${escaped(key)} in ${escaped(path)} to an exact CLI version such as "0.22.0".`;
}

function misplacedCliPin(path: string): string {
  return `Move package.metadata.loom.cli-version to [workspace.metadata.loom] in ${escaped(path)} so all members use the same CLI version.`;
}

function addedCargoKey(key: string, path = 'Cargo.toml'): string {
  return `Added ${escaped(key)} to ${escaped(path)}.`;
}

const cargoMissing =
  "cargo is not on the PATH, and loom init adds Loom's crates to Cargo.toml with it. Install Rust from https://rustup.rs, then run loom init again.";

function cargoAddFailed(output: string): string {
  return `${output}\n\ncargo add could not add Loom's crates to Cargo.toml. Fix what cargo reported, or declare the crates in Cargo.toml yourself, then run loom init again.`;
}

function cargoInstallerWithoutRepository(path: string): string {
  return `warning: ${escaped(path)} was not written because Cargo.toml names no GitHub repository. Set repository in its [package] table to a GitHub address such as https://github.com/owner/name, then run loom init again.`;
}

const testRunnerQuestion = 'Which test runner should the scaffold use?';

// Each sentence of a file init cannot write, remove, or read names the cause from the code.
function cannotWrite(path: string, code: string | undefined): string {
  switch (code) {
    case 'EISDIR': {
      return `Cannot write ${escaped(path)}${systemCause(code)}. Remove or rename the folder, then run loom init again.`;
    }
    case 'ENOTDIR': {
      return `Cannot write ${escaped(path)}${systemCause(code)}. Remove or rename the file on the way, then run loom init again.`;
    }
    case 'EACCES':
    case 'EPERM': {
      return `Cannot write ${escaped(path)}${systemCause(code)}. Give your user write access to it and its folder, and execute access to each folder above it, then run loom init again.`;
    }
    case 'EROFS': {
      return `Cannot write ${escaped(path)}${systemCause(code)}. Run loom init in a package on a writable file system.`;
    }
    case 'ENOSPC': {
      return `Cannot write ${escaped(path)}${systemCause(code)}. Free some space, then run loom init again.`;
    }
    default: {
      return `Cannot write ${escaped(path)}${codeNote(code)}. Check that you can write to it and its directory, then run loom init again.`;
    }
  }
}

function fileInTheWay(path: string, file: string): string {
  return `Cannot write ${escaped(path)}, because ${escaped(file)} is a file. Remove or rename it, then run loom init again.`;
}

function cannotRemove(path: string, code: string | undefined): string {
  switch (code) {
    case 'EACCES':
    case 'EPERM': {
      return `Cannot remove ${escaped(path)}${systemCause(code)}. Give your user write access to its folder, and execute access to each folder above it, then run loom init again.`;
    }
    case 'EROFS': {
      return `Cannot remove ${escaped(path)}${systemCause(code)}. Run loom init in a package on a writable file system.`;
    }
    default: {
      return `Cannot remove ${escaped(path)}${codeNote(code)}. Check that you can write to its directory, then run loom init again.`;
    }
  }
}

function cannotRead(path: string, code: string | undefined): string {
  switch (code) {
    case 'EISDIR': {
      return `Cannot read ${escaped(path)}${systemCause(code)}. Remove or rename the folder, then run loom init again.`;
    }
    case 'EACCES':
    case 'EPERM': {
      return `Cannot read ${escaped(path)}${systemCause(code)}. Give your user read access to it, and execute access to each folder above it, then run loom init again.`;
    }
    default: {
      return `Cannot read ${escaped(path)}${codeNote(code)}. Check that you can read it, then run loom init again.`;
    }
  }
}

function wroteFile(path: string): string {
  return `Wrote ${escaped(path)}.`;
}

function removedFile(path: string): string {
  return `Removed ${escaped(path)}.`;
}

function addedKey(key: string): string {
  return `Added ${escaped(key)} to package.json.`;
}

function staleSkillFile(path: string): string {
  return `warning: ${escaped(path)} differs from what loom init wrote, and the running loom no longer ships it. Run loom init --force to remove it, or delete its header to keep it.`;
}

// Commands: init's skill root and the skills it manages.

const skillRootQuestion = 'Where should loom init write the agent skills?';

const repositoryRootChoice =
  'The repository root, where agents working anywhere in it find the skills.';

const workspaceRootChoice =
  'The workspace root, where agents working anywhere in it find the skills.';

const packageDirectoryChoice =
  'The package directory, where agents find the skills only when they work in the package.';

function addedSkillRoot(file: string): string {
  return `Added paths.skillRoot to ${escaped(file)}.`;
}

function configWithoutObject(file: string): string {
  return `Cannot add paths.skillRoot to ${escaped(file)}, because it no longer holds a JSON object. Correct the file, then run loom init again.`;
}

function skillRootHint(value: string, kind: 'repository' | 'workspace'): string {
  if (kind === 'workspace') {
    return `The agent skills are in the package directory. To write them at ${escaped(value)} instead, where agents working from the workspace root find them, set paths.skillRoot to "<repository>" in loom.config.json.`;
  }
  return `The agent skills are in the package directory. To write them at ${escaped(value)} instead, where agents working from the repository root find them, set paths.skillRoot to "<repository>" in loom.config.json.`;
}

function skillRootKeyIsHome(file: string, value: string): string {
  return `paths.skillRoot in ${escaped(file)} names ${escaped(value)}, which is your home directory or a folder above it, where .agents/skills and .claude/skills are the global skill folders of every agent on this machine. Set paths.skillRoot to a folder below your home directory, such as the repository root, then run loom init again.`;
}

function skillRootRepositoryIsHome(file: string): string {
  return `paths.skillRoot in ${escaped(file)} names <repository>, which here is the package directory, your home directory or a folder above it, where .agents/skills and .claude/skills are the global skill folders of every agent on this machine. Run loom init in a package below your home directory, or set paths.skillRoot to a folder below it.`;
}

/**
 * What a run that read no key can do when its package directory is no place for the skills. A new
 * application ignores the configuration, and the lookup never reads a file in the home directory
 * itself, so each place is told only what works there.
 */
function skillRootIsHome(value: string, place: 'above' | 'home' | 'new'): string {
  switch (place) {
    case 'above': {
      return `The agent skills would go in ${escaped(value)}, the package directory, which is your home directory or a folder above it, where .agents/skills and .claude/skills are the global skill folders of every agent on this machine. Run loom init in a package below your home directory, or set paths.skillRoot in loom.config.json to a folder below it.`;
    }
    case 'home': {
      return `The agent skills would go in ${escaped(value)}, the package directory, which is your home directory or a folder above it, where .agents/skills and .claude/skills are the global skill folders of every agent on this machine. Run loom init in a package below your home directory, or set paths.skillRoot to a folder below it in a loom.config.json and pass that file with --config, because loom reads none in the home directory itself.`;
    }
    default: {
      return `The agent skills would go in ${escaped(value)}, the package directory, which is your home directory or a folder above it, where .agents/skills and .claude/skills are the global skill folders of every agent on this machine. Run loom init in a directory below your home directory.`;
    }
  }
}

function linkedSkill(link: string, target: string): string {
  return `Linked ${escaped(link)} to ${escaped(target)}.`;
}

function foreignSkillLink(link: string, current: string, target: string): string {
  return `warning: ${escaped(link)} links to ${escaped(current)}, not to ${escaped(target)}, so it was left as it is. Run loom init --force to replace the link, which leaves what it links to in place.`;
}

function skillLinkInTheWay(link: string, target: string): string {
  return `warning: ${escaped(link)} is in the way of the link to ${escaped(target)}, so it was left as it is. Remove or rename it, then run loom init again.`;
}

function linkedClaudeFolder(claude: string, agents: string): string {
  return `warning: ${escaped(claude)} is reached through a symbolic link that does not lead to ${escaped(agents)}, so the Claude Code links were not made there. Make ${escaped(claude)} a real folder, or a link to ${escaped(agents)}, then run loom init again.`;
}

function newerSkillFolder(folder: string, written: string, running: string): string {
  return `warning: ${escaped(folder)} was written by loom ${escaped(written)}, newer than this loom ${escaped(running)}, so it was left as it is. Upgrade loom to ${escaped(written)} or later, then run loom init again.`;
}

function movedSkillCopy(path: string, moved: string): string {
  return `warning: ${escaped(path)} differs from what loom init wrote, and loom init now writes this skill at ${escaped(moved)}. Run loom init --force to remove the package's copy, or delete its header to keep it.`;
}

function earlierSkillFolder(folder: string, replacement: string): string {
  return `warning: ${escaped(folder)} holds the authoring skill an earlier loom wrote, which is now ${escaped(replacement)}, and loom init removed nothing there, because a file in it was edited or is not init's, or a symbolic link reaches it. Remove ${escaped(folder)} by hand, or, when no symbolic link reaches it, run loom init --force to remove init's files there.`;
}

function installerWithoutRepository(path: string): string {
  return `warning: ${escaped(path)} was not written because package.json names no GitHub repository. Set repository to a GitHub address such as owner/name, then run loom init again.`;
}

function plainTypescript(range: string, alias: string, guide: string): string {
  return `warning: package.json declares typescript as ${escaped(range)}, and typescript-eslint supports TypeScript below 6.1, so eslint . fails on TypeScript 7. Set typescript to npm:@typescript/typescript6@${escaped(alias)} and add @typescript/native as npm:typescript@${escaped(range)}, which keeps tsc on your compiler. See ${escaped(guide)}.`;
}

// The reason a read that failed on a system error gives, with its code when it carries one.
function unreadReason(code: string | undefined): string {
  return `it could not be read${codeNote(code)}`;
}

function unloadedApplication(
  path: string,
  application: string,
  reason: string,
  noun: string,
): string {
  return `warning: ${escaped(path)} was not written because ${escaped(application)} could not be loaded: ${escaped(reason)}. Install the package and run loom init again, or write the ${escaped(noun)} by hand.`;
}

function unexportedApplication(path: string, application: string, noun: string): string {
  return `warning: ${escaped(path)} was not written because ${escaped(application)} exports no Application loom can read. Write the ${escaped(noun)} by hand.`;
}

export {
  addedCargoKey,
  addedKey,
  addedSkillRoot,
  cannotRead,
  cannotRemove,
  cannotWrite,
  cargoAddFailed,
  cargoInstallerWithoutRepository,
  cargoManifestAppeared,
  cargoMissing,
  cargoPackageUnnamed,
  configWithoutObject,
  coreUnresolved,
  coreWithoutApplication,
  createCargoManifestQuestion,
  createPackageQuestion,
  driftedManagedFile,
  earlierSkillFolder,
  fileInTheWay,
  foreignSkillLink,
  installerWithoutRepository,
  invalidCliPin,
  invalidCrateName,
  invalidDirectoryName,
  languageDisagrees,
  linkedClaudeFolder,
  linkedSkill,
  linterQuestion,
  manyApplicationExports,
  movedSkillCopy,
  newerSkillFolder,
  misplacedCliPin,
  noApplicationExport,
  notEmptyWithoutCargoManifest,
  notEmptyWithoutPackage,
  packageDirectoryChoice,
  plainTypescript,
  removedFile,
  repositoryRootChoice,
  skillLinkInTheWay,
  skillRootHint,
  skillRootIsHome,
  skillRootKeyIsHome,
  skillRootQuestion,
  skillRootRepositoryIsHome,
  staleSkillFile,
  testRunnerQuestion,
  typescriptOption,
  typescriptPiece,
  unexportedApplication,
  unloadedApplication,
  unreadReason,
  workspaceRootChoice,
  wroteFile,
};
