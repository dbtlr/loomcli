/*
 * The `loom` bin's operator sentences that every launch loads. Each command keeps its
 * other sentences in its own module. `tests/message-voice.test.ts` holds this module to the voice.
 */
import { escapeControlCharacters } from '@loomcli/core';

const escaped = escapeControlCharacters;

// System errors.

// A system error's code in parentheses, or nothing for a throw that carries no string code.
function codeNote(code: string | undefined): string {
  return code === undefined ? '' : ` (${escaped(code)})`;
}

/*
 * The cause of a system error in Loom's words, from its code, which every sentence about a file the
 * bin cannot use reads, so one cause reads the same at every site. A code no line names gives the
 * bare code in parentheses. The verb is what the call was doing, as `systemVerb` names it: a create
 * that finds no entry means the path or a folder on the way is a link to nothing, or a folder on the
 * way is missing, because the path itself is what the call would make.
 */
function systemCause(code: string | undefined, verb?: string): string {
  switch (code) {
    case 'ENOENT': {
      return verb === 'create'
        ? ', because it or a folder on the way to it is a link to a path that does not exist, or a folder on the way is missing'
        : ', because it does not exist';
    }
    case 'EISDIR': {
      return ', because it is a folder';
    }
    case 'ENOTDIR': {
      return ', because a path on the way is a file';
    }
    case 'EACCES':
    case 'EPERM': {
      return ', because permission was denied';
    }
    case 'EROFS': {
      return ', because the file system is read-only';
    }
    case 'ENOSPC': {
      return ', because no space is left';
    }
    case 'ENOEXEC': {
      return ', because it is not a program this system can run';
    }
    default: {
      return codeNote(code);
    }
  }
}

// What a failed system call was doing to its path, as a verb, such as read for a read of a file.
function systemVerb(syscall: string): string {
  switch (syscall) {
    case 'access':
    case 'lstat':
    case 'opendir':
    case 'read':
    case 'readlink':
    case 'scandir':
    case 'stat': {
      return 'read';
    }
    case 'mkdir':
    case 'mkdtemp': {
      return 'create';
    }
    case 'open': {
      return 'open';
    }
    case 'rm':
    case 'rmdir':
    case 'unlink': {
      return 'remove';
    }
    case 'write': {
      return 'write';
    }
    default: {
      return 'use';
    }
  }
}

/*
 * The step for a path the bin was denied, by what the call was doing: making or removing an entry
 * needs write access to the folder that holds it, and writing a file needs write access to the file
 * as well, since a new file is an entry in its folder.
 */
function permissionStep(verb: string): string {
  switch (verb) {
    case 'create':
    case 'remove': {
      return 'Check that your user can write to the folder that holds it and has execute access to each folder above that, then run the command again.';
    }
    case 'write': {
      return 'Check that your user can write to it and to the folder that holds it, and has execute access to each folder above that, then run the command again.';
    }
    default: {
      return `Check that your user can ${escaped(verb)} it and has execute access to each folder above it, then run the command again.`;
    }
  }
}

// The step for a file the bin cannot use, from the system error's code.
function fileStep(verb: string, code: string): string {
  switch (code) {
    case 'ENOENT': {
      return verb === 'create'
        ? 'Check where each link on the way points and that each folder on the way exists, then run the command again.'
        : 'Check the path and each folder on the way to it, then run the command again.';
    }
    case 'EISDIR': {
      return 'Name a file, not a folder, then run the command again.';
    }
    case 'ENOTDIR': {
      return 'Check each folder on the way to it, then run the command again.';
    }
    case 'EACCES':
    case 'EPERM': {
      return permissionStep(verb);
    }
    case 'EROFS': {
      return 'Name a path on a writable file system, then run the command again.';
    }
    case 'ENOSPC': {
      return 'Free some space, then run the command again.';
    }
    default: {
      return `Check that you can ${escaped(verb)} it, then run the command again.`;
    }
  }
}

function cannotUseFile(verb: string, path: string, code: string): string {
  return `Cannot ${escaped(verb)} ${escaped(path)}${systemCause(code, verb)}. ${fileStep(verb, code)}`;
}

function systemFailure(code: string): string {
  return `The command failed on a system error (${escaped(code)}). Check the files it reads and writes, then run it again.`;
}

const gitMissing =
  'git is not on the PATH, and loom reads the repository with it. Install git and run the command again.';

function cannotRun(program: string, code: string | undefined): string {
  return `Cannot run ${escaped(program)}${codeNote(code)}. Check that ${escaped(program)} is installed and that you can run it, then run the command again.`;
}

// Build facts and targets.

const noRepositoryField =
  'package.json has no repository field, so pass --repository <owner/name> to name the repository the release belongs to.';

const unreadableRepositoryField =
  'The package.json repository field does not read as owner/name, so pass --repository <owner/name>.';

const noVersionField = 'package.json has no version field, so set version to build a release.';

function invalidVersionField(version: unknown): string {
  return `The package.json version field ${escaped(JSON.stringify(version))} is not a semantic version, so set it to one, such as 1.0.0.`;
}

const noBinName =
  'package.json names no application in bin, a string or an object with one key, so pass --name <name>, or set name in loom.config.json.';

const noApplicationName =
  'package.json names no application in bin or name, so set its name field and run loom init again.';

const acceptedTargets =
  'Use node, bun, npm, or a Bun compile target bun-<os>-<arch> for linux or darwin on x64 or arm64, with -musl on linux and -baseline or -modern on x64, such as bun-linux-x64.';

function refusedTarget(value: string): string {
  const problem =
    value === 'browser'
      ? 'browser is refused, because a Loom application runs as a command.'
      : `${escaped(JSON.stringify(value))} is not a target.`;
  return [problem, acceptedTargets].join(' ');
}

function noHostTarget(name: string): string {
  return `Bun compiles for no target on this host (${escaped(name)}), so pass --target.`;
}

// Modules and the package directory.

function noPackageManifest(cwd: string): string {
  return `No package.json or Cargo.toml at or above ${escaped(cwd)}. Run loom inside a package directory.`;
}

function bothManifestsDependOnCore(packageJson: string, cargoToml: string): string {
  return `Both ${escaped(packageJson)} and ${escaped(cargoToml)} depend on Loom's core, so the package's language is unclear. Set language to typescript or rust in loom.config.json, then run loom again.`;
}

function neitherManifestDependsOnCore(packageJson: string, cargoToml: string): string {
  return `Neither ${escaped(packageJson)} nor ${escaped(cargoToml)} depends on Loom's core, so the package's language is unclear. Set language to typescript or rust in loom.config.json, then run loom again.`;
}

// Manifests.

const expectedVersionString = 'package.json: expected a version string.';

function manifestNotJson(path: string): string {
  return `${escaped(path)} is not valid JSON, so fix it there and run loom again.`;
}

function manifestNotJsonAt(
  path: string,
  { column, expected, line }: { column: number; expected: string; line: number },
): string {
  return `${escaped(path)} is not valid JSON: line ${String(line)}, column ${String(column)} needs ${escaped(expected)}, so fix it there and run loom again.`;
}

function manifestNotObject(path: string): string {
  return `${escaped(path)} is not a JSON object, so write its fields between { and } and run loom again.`;
}

// A list of names as a sentence reads it: one, two joined by and, or more with a serial comma.
function listed(names: readonly string[]): string {
  const shown = names.map((name) => escaped(name));
  const last = shown.pop() ?? '';
  if (shown.length === 0) {
    return last;
  }
  return [shown.join(', '), last].join(shown.length === 1 ? ' and ' : ', and ');
}

function cargoManifestNotToml(
  path: string,
  { column, line }: { column: number; line: number },
): string {
  return `${escaped(path)} is not valid TOML at line ${String(line)}, column ${String(column)}, so fix it there and run loom again.`;
}

function severalBinaryTargets(path: string, targets: readonly string[]): string {
  return `${escaped(path)} has several binary targets, ${listed(targets)}, and a release ships one. Keep one binary target in the package, then run loom again.`;
}

function noBinaryTarget(path: string): string {
  return `${escaped(path)} has no binary target. Add src/main.rs or a [[bin]] entry, then run loom again.`;
}

function noCargoVersion(path: string): string {
  return `${escaped(path)} sets no version in [package]. Set one, such as version = "0.1.0", then run loom again.`;
}

function noWorkspaceRoot(path: string, field: string): string {
  return `${escaped(path)} inherits ${escaped(field)} from its workspace, but no Cargo.toml at or above it holds a [workspace] table that takes it in. Set ${escaped(field)} in [package], add the workspace root, or take the package out of a root's exclude, then run loom again.`;
}

function workspaceKeyNamesNoRoot(manifest: string, root: string): string {
  return `${escaped(manifest)} sets workspace to a directory whose ${escaped(root)} is missing or holds no [workspace] table. Point workspace at the workspace root's directory, then run loom again.`;
}

function cargoRequirementUnwritable(path: string, name: string): string {
  return `${escaped(path)} writes the version requirement of ${escaped(name)} in a form loom cannot set. Write it as a plain string, such as version = "0.1.0", then cut again.`;
}

function noWorkspaceVersion(root: string, member: string): string {
  return `${escaped(root)} sets no version in [workspace.package], which ${escaped(member)} inherits. Set one there, such as version = "0.1.0", then run loom again.`;
}

function cargoVersionUnwritable(path: string, version: string): string {
  return `${escaped(path)} writes its version in a form loom cannot set. Write it as a plain string, such as version = "${escaped(version)}", then cut again.`;
}

const notAnObject = 'Invalid type: Expected Object';

function notAString(value: unknown): string {
  return `Invalid type: Expected string but received ${escaped(JSON.stringify(value))}`;
}

const notAWordList = 'Expected a non-empty array of strings';

const notPortableName =
  'Expected a name of letters, digits, ".", "_", and "-", not starting with "-" or "."';

const notTagPrefix =
  'Expected one or more names of letters, digits, ".", "_", and "-", each followed by "/" and not starting with "-" or "."';

const repeatedPlatform = 'Expected each platform once';

const platformsNeedLauncher = 'Expected npm.launcher to be true beside npm.platforms';

// Repository reads.

function gitFailed(command: string, output: string): string {
  return `git ${escaped(command)} failed, so fix what git reported and run the command again: ${output}`;
}

function expectedRegularFile(path: string): string {
  return `${escaped(path)}: expected a regular file.`;
}

const releaseShallow = 'Release preparation requires full Git history.';

function symlinkedPackage(name: string): string {
  return `packages/${escaped(name)}: symlinks are not supported, so replace the link with the package's own directory.`;
}

const libraryNamesRepeat = 'Publishable library names must be unique.';

const libraryVersionsDiffer = 'Publishable library versions must match.';

function noPublicPackage(packages: string): string {
  return `No publishable package in ${escaped(packages)}, so run the command in a workspace directory, the one that holds pnpm-workspace.yaml, whose ${escaped(packages)} holds a package that is not private.`;
}

function outsideWorkspace(command: string): string {
  return `Run ${escaped(command)} from the workspace directory, the one that holds pnpm-workspace.yaml.`;
}

function unstableVersion(path: string, version: string): string {
  return `${escaped(path)}: the version must be a stable 0.x version, not ${escaped(version)}.`;
}

// Commands: option and argument issues.

const useBuild = 'Use development or distributed.';

const useUnit = 'Use libraries or loom.';

const useOwnerName = 'Use owner/name, such as acme/notes.';

const useVersion =
  'Use MAJOR.MINOR.PATCH with an optional -prerelease part, such as 1.5.0 or 1.5.0-rc.1, and no leading v or build metadata.';

const usePiece =
  'Use application, entry, tsconfig, test, lint, package, changes, skill, or install.';

const useLanguage = 'Use typescript or rust.';

const useLinter = 'Use oxlint or eslint.';

const useTestRunner = 'Use bun or vitest.';

const useWholeNumber = 'Supply a whole number.';

const useHttpUrl = 'Use an http or https URL.';

export {
  acceptedTargets,
  bothManifestsDependOnCore,
  cannotRun,
  cargoManifestNotToml,
  cargoRequirementUnwritable,
  cargoVersionUnwritable,
  cannotUseFile,
  codeNote,
  expectedRegularFile,
  expectedVersionString,
  gitFailed,
  gitMissing,
  invalidVersionField,
  libraryNamesRepeat,
  libraryVersionsDiffer,
  manifestNotJson,
  manifestNotJsonAt,
  manifestNotObject,
  noApplicationName,
  neitherManifestDependsOnCore,
  noBinaryTarget,
  noBinName,
  noCargoVersion,
  noHostTarget,
  noPackageManifest,
  noPublicPackage,
  noRepositoryField,
  noVersionField,
  noWorkspaceRoot,
  noWorkspaceVersion,
  workspaceKeyNamesNoRoot,
  notAString,
  notAWordList,
  notPortableName,
  notTagPrefix,
  notAnObject,
  outsideWorkspace,
  platformsNeedLauncher,
  refusedTarget,
  releaseShallow,
  repeatedPlatform,
  severalBinaryTargets,
  symlinkedPackage,
  systemCause,
  systemFailure,
  systemVerb,
  unreadableRepositoryField,
  unstableVersion,
  useBuild,
  useHttpUrl,
  useLanguage,
  useLinter,
  useOwnerName,
  usePiece,
  useTestRunner,
  useUnit,
  useVersion,
  useWholeNumber,
};

export const skillsUnavailable =
  'The application records no skills plugin. Install a current @loomcli/plugins and declare skills(), then export again.';
export const noSkills =
  'The application declares no skills. Add a skill to skills(), then export again.';
export function unknownSkill(name: string): string {
  return `Skill "${escaped(name)}" is not declared. Name a declared skill or omit --skill to export all skills.`;
}
export function exportedSkills(path: string): string {
  return `Exported skills to ${escaped(path)}.\n`;
}

export function sourceSkillsOutput(path: string): string {
  return `Cannot export to ${escaped(path)}: export would write into the application's skills folder, which holds the source. Name another directory.`;
}
export function occupiedSkillOutput(path: string): string {
  return `Cannot replace ${escaped(path)}: it is not a skill folder, which holds a SKILL.md. Move or remove it, or name another directory.`;
}

// A skill `loom` ships whose `metadata.version` init cannot read: a fault in `loom`'s own package.
// The `reason` is the sentence tail that `skillVersion` gives.
export function skillSourceVersionUnusable(path: string, reason: string): string {
  return `${escaped(path)} ${escaped(reason)}, so loom init cannot name the release its links point to. Set metadata.version in that file to a quoted version, such as "0.21.0".`;
}

// The Rust adapter's read of an application through its reader crate.
// `command` is the command that reads, loom docs or loom skills export.

export const rustSkillsUnavailable =
  'The application records no skills plugin. Add loomcli-plugins with its skills feature and declare skills(), then export again.';
export function rustApplicationOption(command: string): string {
  return `--application applies to a TypeScript package, and this package is a Rust package, so run ${escaped(command)} without --application.`;
}
export function cargoMissingToRead(command: string): string {
  return `cargo is not on the PATH, and ${escaped(command)} reads a Rust package with it. Install Rust from https://rustup.rs and run ${escaped(command)} again.`;
}
export function cargoMetadataFailed(command: string): string {
  return `cargo metadata could not read the package, so ${escaped(command)} could not read the application. Fix what cargo reported, then run ${escaped(command)} again.`;
}
export function noLoomcliPlugins(command: string): string {
  return `The package resolves no loomcli-plugins that renders command references. Add it with cargo add loomcli-plugins, then run ${escaped(command)} again.`;
}
export function noLibraryTarget(manifest: string, command: string): string {
  return `${escaped(manifest)} has no library target, so ${escaped(command)} cannot call application(). Export application() from a library target, such as src/lib.rs, then run ${escaped(command)} again.`;
}
export function readerNotBuilt(command: string): string {
  return `cargo could not build the reader crate that reads the application, so ${escaped(command)} wrote nothing. Fix what cargo reported, then run ${escaped(command)} again.`;
}
export function readerEnded(code: number, command: string): string {
  return `The reader crate exited with ${String(code)} before it wrote what it read, so ${escaped(command)} wrote nothing. Check that application() returns without ending the process, then run ${escaped(command)} again.`;
}
export const docsUnavailable =
  'The package resolves no @loomcli/plugins that renders command references. Install a current @loomcli/plugins, then run loom docs again.';
export function authorFileInTheWay(path: string): string {
  return `Cannot write ${escaped(path)}, because it is not a file loom docs generated. Move or rename it, then run loom docs again.`;
}
export function wroteDocs(path: string, written: number, removed: number): string {
  return removed === 0
    ? `Wrote ${String(written)} command reference files to ${escaped(path)}.\n`
    : `Wrote ${String(written)} command reference files to ${escaped(path)} and removed ${String(removed)} earlier.\n`;
}
