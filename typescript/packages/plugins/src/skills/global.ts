/*
 * The global children: `install`, `update`, and `uninstall` act on the skill folders under the
 * operator's home, which the installation record lists as installed folders, one plugin's file for
 * each target.
 */
import { join } from 'node:path';

import { FatalError } from '@loomcli/core';
import type { CommandGraph, Host, Log, Phrase } from '@loomcli/core';

import { recordDirectory } from '../application-folders.js';
import { realPath } from '../installation/disk.js';
import {
  checkInstall,
  hasPendingRecord,
  install,
  pendingFolders,
  readRecorded,
} from '../installation/files.js';
import type { InstallOutcome, Refusal } from '../installation/files.js';
import { changedReferences } from '../installation/folders.js';
import { takingTurns } from '../installation/lock.js';
import type { RecordedFolder } from '../installation/record.js';
import type { OwnSpellings } from '../own-option.js';
import { skillOf } from './choice.js';
import type { Choice } from './choice.js';
import { isOwned, loadSkills, withModes } from './load.js';
import type { LoadedSkill } from './load.js';
import { skillsPhrase } from './phrases.js';
import { checkRemoval, removeFolders, stateReleased } from './removals.js';
import type { Declared } from './settings.js';
import { checkAgain, recordAgain, sharePlans } from './shared-folders.js';
import type { Shared } from './shared-folders.js';
import { installOptions } from './spellings.js';
import {
  folderPath,
  isIdle,
  isUnchanged,
  onlyRemoves,
  records,
  unrecorded,
  wantedAt,
} from './target-plan.js';
import type { NamedFolder, Recorded, Wanted } from './target-plan.js';
import { globalPlaces, lockName, recordName, selectedTargets } from './targets.js';
import type { Place, Target } from './targets.js';
import { forceSteps, installStep } from './wording.js';

/** What a child reads from its action: the application, the run, and the lanes it writes. */
interface ChildRun {
  readonly name: string;
  /** The run's graph, which the generated command references come from. */
  readonly graph: CommandGraph;
  readonly host: Host;
  readonly signal: AbortSignal;
  /** How the run's sentences and steps spell the plugin's options. */
  readonly spell: OwnSpellings;
  /** The action's log, which records each file the child writes or removes. */
  readonly log: Log;
  readonly info: (message: string | Phrase) => Promise<void>;
  readonly success: (message: string | Phrase) => Promise<void>;
  readonly warn: (message: string | Phrase) => Promise<void>;
}

/** The count of an empty list. */
const none = 0;

/** The Commands that write the skills of a target. */
type WritingVerb = 'install' | 'update';

/** The folders of the loaded skills at a target, each at its path there. */
function foldersAt({ place, recorded }: Recorded, loaded: readonly LoadedSkill[]): NamedFolder[] {
  return loaded.map(({ files, name }) => ({
    files,
    name,
    path: folderPath(place.directory, name, recorded),
  }));
}

/** The skills a child acts on, with their files, and the name of every declared skill, in install order. */
interface RunSkills {
  readonly skills: readonly LoadedSkill[];
  readonly declared: readonly string[];
}

/**
 * The files of every skill the child acts on, the generated files included, from the run's build
 * and graph, with a `-vv` line for each author's file left out at a name the plugin owns, in install
 * order.
 */
async function loadForRun(run: ChildRun, declared: Declared, choice: Choice): Promise<RunSkills> {
  const loaded = await loadSkills(declared, {
    build: run.host.release.build,
    choice,
    graph: run.graph,
  });
  for (const { path, skill } of loaded.leftOut) {
    run.log.trace(skillsPhrase('skillFileLeftOut'), { path, skill });
  }
  const skills = loaded.skills.map(({ files, name }): LoadedSkill => ({
    files: withModes(files).map((file) => {
      if (
        declared.selections.some(
          (selection) => selection.name === name && selection.commands.length > none,
        ) &&
        isOwned(file.path, run.name)
      ) {
        return {
          content: file.content,
          generated: true,
          mode: file.mode,
          path: file.path,
        };
      }
      return file;
    }),
    name,
  }));
  return { declared: loaded.declared, skills };
}

/** The run and the record's directory, which every read of a plugin's file needs. */
interface Where {
  readonly run: ChildRun;
  readonly record: string;
}

/**
 * The checks every global child makes before it loads or reads anything: the selected targets'
 * directories, then the record's directory.
 */
function prepare(
  run: ChildRun,
  agent: Target | undefined,
): Where & { readonly places: readonly Place[] } {
  const places = globalPlaces(run.name, run.host, selectedTargets(agent));
  return { places, record: recordDirectory(run.name, run.host), run };
}

/**
 * The places a child acts on: both, or the first alone when a link makes the two skills
 * directories one folder, which it states.
 */
async function actingPlaces(
  run: ChildRun,
  places: readonly Place[],
  message: 'sameSkillsFolder' | 'statusSameFolder' = 'sameSkillsFolder',
): Promise<readonly Place[]> {
  const [first, second] = places;
  if (first === undefined || second === undefined) {
    return places;
  }
  if (realPath(first.directory) !== realPath(second.directory)) {
    return places;
  }
  await run.info(skillsPhrase(message, run.name, second.directory, first.directory));
  return [first];
}

/** The folders each place's plugin's file lists, or the refusal of a file that cannot be read. */
function recordedBy(
  where: Where,
  places: readonly Place[],
  verb: 'install' | 'uninstall',
): readonly Recorded[] {
  return places.map((place) => {
    const request = { plugin: recordName(place.target), record: where.record };
    const read = readRecorded(request);
    if (read.status === 'refused') {
      throw new FatalError(
        skillsPhrase('recordUnreadable', where.run.name, read.refused.path, verb),
      );
    }
    return {
      named: pendingFolders(request),
      pending: hasPendingRecord(request),
      place,
      recorded: read.folders ?? [],
    };
  });
}

/** The refusal an install returns, as the failure the child reports. */
function failureOf(
  run: ChildRun,
  verb: WritingVerb,
  { place, refused, wanted }: Wanted & { readonly refused: readonly Refusal[] },
): Error {
  const [first] = refused;
  if (first?.reason === 'damaged' || first?.reason === 'unknown-format') {
    return new FatalError(skillsPhrase('recordUnreadable', run.name, first.path, 'install'));
  }
  const paths = new Set(refused.map(({ path }) => path));
  const skills = wanted.filter(({ path }) => paths.has(path)).map(({ name }) => name);
  const options = installOptions(run.spell);
  return new FatalError(
    skillsPhrase(
      'skillsInTheWay',
      run.name,
      verb,
      forceSteps(run.name, [{ skills, target: place.target }], options),
    ),
  );
}

/** What `install` and `update` read from the command line. */
interface InstallRequest {
  readonly skills: Declared;
  readonly choice: Choice;
  readonly verb: WritingVerb;
  readonly agent: Target | undefined;
  readonly force: boolean;
}

/** What a write of a target reads: the run and record, the Command's verb, and the force mode. */
interface Writing extends Where {
  readonly verb: WritingVerb;
  readonly force: boolean;
}

/** States the folders an install left in place, removed, and released. */
async function reportRemovals(
  run: ChildRun,
  entry: Wanted,
  { kept, removed }: Extract<InstallOutcome, { status: 'installed' }>,
): Promise<void> {
  const shown = new Map(entry.removing.map((folder) => [folder.path, folder.shown]));
  for (const folder of kept) {
    await run.warn(skillsPhrase('modifiedKept', run.name, shown.get(folder) ?? folder));
  }
  for (const folder of removed) {
    await run.info(skillsPhrase('removedFolder', shown.get(folder) ?? folder));
  }
  await stateReleased(run, entry);
}

/** States the folders the install replaced, wrote, and removed. */
async function reportInstall(
  writing: Writing,
  entry: Wanted & { readonly modified: ReadonlySet<string> },
  outcome: Extract<InstallOutcome, { status: 'installed' }>,
): Promise<void> {
  const { run } = writing;
  for (const folder of outcome.replaced ?? []) {
    await run.info(
      entry.modified.has(folder)
        ? skillsPhrase('replacedModified', run.name, folder)
        : skillsPhrase('replacedFolder', run.name, folder),
    );
  }
  for (const { name, path } of entry.wanted) {
    await run.success(
      writing.verb === 'update'
        ? skillsPhrase('updatedSkill', name, entry.place.target, path)
        : skillsPhrase('installedSkill', name, entry.place.target, path),
    );
  }
  await reportRemovals(run, entry, outcome);
}

/** What the module's install of one target is asked to write, which its check reads too. */
function installRequestOf(writing: Writing, entry: Wanted) {
  return {
    files: [],
    folders: entry.wanted,
    force: writing.force,
    plugin: recordName(entry.place.target),
    record: writing.record,
    releaseFolders: entry.releasing.map(({ path }) => path),
    remove: entry.removing.map(({ path }) => path),
  };
}

/** Writes the skills of one target through the module, and states what it did. */
async function writeFolders(writing: Writing, entry: Wanted): Promise<void> {
  const { run } = writing;
  const paths = new Set(entry.wanted.map(({ path }) => path));
  const modified = new Set(
    entry.recorded
      .filter((held) => paths.has(held.path) && changedReferences(held).length > none)
      .map(({ path }) => path),
  );
  const outcome = install({
    ...installRequestOf(writing, entry),
    log: run.log,
    signal: run.signal,
  });
  if (outcome.status === 'refused') {
    throw failureOf(run, writing.verb, { ...entry, refused: outcome.refused });
  }
  await reportInstall(writing, { ...entry, modified }, outcome);
}

/** Brings one target to its plan, or states that its skills are unchanged. */
async function writeTarget(writing: Writing, entry: Wanted): Promise<void> {
  const { record, run } = writing;
  if (isUnchanged(entry)) {
    for (const { path } of entry.wanted) {
      await run.info(skillsPhrase('folderUnchanged', path));
    }
  } else if (onlyRemoves(entry)) {
    await removeFolders({ entry, record, run });
  } else {
    await writeFolders(writing, entry);
  }
}

/** What an install or update does: the targets it acts on, and what it loaded for them. */
interface Chosen extends Shared {
  readonly loaded: RunSkills;
}

/** What an install or update knows before it reads the record. */
interface Ready {
  readonly acting: readonly Place[];
  /** Whether both targets reach one skills directory, so the child acts there once. */
  readonly actsOnce: boolean;
  readonly loaded: RunSkills;
}

/**
 * The targets an install or update acts on, each with what it does there, from the record.
 * `update` keeps the targets that record a skill it acts on, and writes no other skill there. A
 * child that names no skill removes the skills no longer declared.
 */
function chosenTargets(
  where: Where,
  { choice, verb }: InstallRequest,
  { acting, actsOnce, loaded }: Ready,
): Chosen {
  const acts = new Set(loaded.skills.map(({ name }) => name));
  const removes = (folder: RecordedFolder) =>
    acts.has(skillOf(folder)) ||
    (choice.named.length === none && !loaded.declared.includes(skillOf(folder)));
  const targets = recordedBy(where, acting, 'install').map((entry) => {
    const skills =
      verb === 'update' ? loaded.skills.filter(({ name }) => records(entry, name)) : loaded.skills;
    return wantedAt(entry, foldersAt(entry, skills), removes);
  });
  const shared = sharePlans(where, targets, actsOnce);
  return {
    ...shared,
    loaded,
    targets: verb === 'update' ? shared.targets.filter((entry) => !isIdle(entry)) : shared.targets,
  };
}

/** Refuses, before any write, every folder something else holds, stating each one. */
async function refuseUnrecorded(
  run: ChildRun,
  request: InstallRequest,
  chosen: readonly Wanted[],
): Promise<void> {
  const refused = request.force ? [] : unrecorded(chosen);
  for (const refusal of refused.flatMap(({ refusals }) => refusals)) {
    await run.warn(
      refusal.reason === 'changed'
        ? skillsPhrase('referenceChanged', run.name, join(refusal.path, refusal.file))
        : skillsPhrase('folderNotInstalled', run.name, refusal.path),
    );
  }
  if (refused.length > none) {
    const options = installOptions(run.spell);
    throw new FatalError(
      skillsPhrase(
        'skillsInTheWay',
        run.name,
        request.verb,
        forceSteps(run.name, refused, options),
      ),
    );
  }
}

/** The module's reads and checks of every target an install writes, before it writes any. */
function checkTargets(writing: Writing, chosen: readonly Wanted[]): void {
  for (const entry of chosen.filter((target) => !isUnchanged(target))) {
    if (onlyRemoves(entry)) {
      checkRemoval({ entry, record: writing.record });
    } else {
      checkInstall(installRequestOf(writing, entry));
    }
  }
}

/** Writes every target, once each refusal and the module's checks of every target are past. */
async function writeTargets(where: Where, request: InstallRequest, shared: Shared): Promise<void> {
  const { beside, targets } = shared;
  await refuseUnrecorded(where.run, request, targets);
  const writing = { ...where, force: request.force, verb: request.verb };
  checkTargets(writing, [...targets, ...beside]);
  checkAgain(where.record, shared);
  recordAgain(where, shared);
  for (const entry of [...targets, ...beside]) {
    await writeTarget(writing, entry);
  }
}

/** States that an install wrote nothing because every declared skill waits to be named. */
async function reportNoDefault(
  run: ChildRun,
  {
    choice,
    declared,
    loaded,
  }: {
    readonly choice: Choice;
    readonly declared: readonly string[];
    readonly loaded: readonly LoadedSkill[];
  },
): Promise<void> {
  if (choice.named.length === none && declared.length > none && loaded.length === none) {
    await run.info(skillsPhrase('everySkillOptional', run.name, declared));
  }
}

/** An uninstalled skill may have no step that reaches just the target of this update. */
async function offerInstall(
  run: ChildRun,
  skill: string,
  target: Target | undefined,
): Promise<void> {
  const step = installStep(run.name, { skill, target }, installOptions(run.spell));
  await run.info(
    step === undefined
      ? skillsPhrase('skillAvailableWithoutStep', run.name, skill)
      : skillsPhrase('skillAlsoAvailable', run.name, skill, step),
  );
}

/**
 * The lines an update ends with: each named skill no target records, or, when none was named, each
 * default skill none of the targets it acted on records.
 */
async function reportNotInstalled(
  run: ChildRun,
  request: InstallRequest,
  { loaded, targets }: Chosen,
): Promise<void> {
  const absent = loaded.skills
    .map(({ name }) => name)
    .filter((name) => !targets.some((entry) => records(entry, name)));
  if (request.choice.named.length > none) {
    for (const name of absent) {
      await run.success(skillsPhrase('skillNotUpdated', run.name, name));
    }
    return;
  }
  const [only, ...others] = targets;
  const target = others.length === none ? only?.place.target : undefined;
  for (const name of absent.filter((skill) => !request.skills.optional.has(skill))) {
    await offerInstall(run, name, target);
  }
}

/** Does a child's work on the recorded skills of both targets while no other command does any. */
async function inTurn({ record, run }: Where, work: () => Promise<void>): Promise<void> {
  await takingTurns(run, { plugin: lockName, record }, work);
}

/**
 * What an install or update does once it holds the lock: the record, every refusal, and the
 * module's reads and checks of every target it writes, before any write, so a target it cannot
 * reach or write fails the run with no target changed, then each target written or stated
 * unchanged. `update` acts only on the skills each target records.
 */
async function installRecorded(where: Where, request: InstallRequest, ready: Ready): Promise<void> {
  const { run } = where;
  const chosen = chosenTargets(where, request, ready);
  const { choice, verb } = request;
  if (chosen.targets.length === none && choice.named.length === none) {
    await run.success(skillsPhrase('noSkillsToUpdate', run.name));
    return;
  }
  await writeTargets(where, request, chosen);
  const { declared, skills: loaded } = chosen.loaded;
  await (verb === 'update'
    ? reportNotInstalled(run, request, chosen)
    : reportNoDefault(run, { choice, declared, loaded }));
}

/**
 * `install` and `update` at global scope: the checks and the loaders, whose time keeps no other
 * command waiting, then the work on the record in its turn.
 */
async function installGlobal(run: ChildRun, request: InstallRequest): Promise<void> {
  const { places, ...where } = prepare(run, request.agent);
  const acting = await actingPlaces(run, places);
  const loaded = await loadForRun(run, request.skills, request.choice);
  await inTurn(where, async () => {
    await installRecorded(where, request, {
      acting,
      actsOnce: acting.length < places.length,
      loaded,
    });
  });
}

/** Removes what the child acts on at every target, once the module has checked them all. */
async function removeTargets({ record, run }: Where, shared: Shared): Promise<void> {
  const { targets } = shared;
  for (const entry of targets) {
    checkRemoval({ entry, record });
  }
  checkAgain(record, shared);
  recordAgain({ record, run }, shared);
  for (const entry of targets) {
    await removeFolders({ entry, record, run });
  }
}

/** What `uninstall` reads from the command line. */
interface UninstallRequest {
  readonly choice: Choice;
  readonly agent: Target | undefined;
}

/** What an uninstall does at each target that records a skill it acts on. */
function removalPlan(where: Where, places: readonly Place[], choice: Choice): Shared {
  const planned = recordedBy(where, places, 'uninstall').map((entry) =>
    wantedAt(entry, [], (folder) => choice.acts(skillOf(folder))),
  );
  const shared = sharePlans(where, planned, false);
  return { ...shared, targets: shared.targets.filter((entry) => !isIdle(entry)) };
}

/**
 * `uninstall`: the module reads and checks every target first, so a folder one target cannot
 * remove fails the run with nothing removed, then removes the recorded folders the child acts on at
 * each target, and the child states each, and each named skill no target records.
 */
async function uninstallRecorded(
  where: Where,
  places: readonly Place[],
  { agent, choice }: UninstallRequest,
): Promise<void> {
  const { run } = where;
  const shared = removalPlan(where, places, choice);
  if (shared.targets.length === none && choice.named.length === none) {
    await run.success(skillsPhrase('noSkillsToRemove', run.name, agent));
    return;
  }
  await removeTargets(where, shared);
  const absent = choice.named.filter(
    (name) => !shared.targets.some((entry) => records(entry, name)),
  );
  for (const name of absent) {
    await run.success(skillsPhrase('skillNotRemoved', run.name, name, agent));
  }
}

/** `uninstall` at global scope: the checks, then the work on the record in its turn. */
async function uninstallGlobal(run: ChildRun, request: UninstallRequest): Promise<void> {
  const { places, ...where } = prepare(run, request.agent);
  await actingPlaces(run, places);
  await inTurn(where, async () => {
    await uninstallRecorded(where, places, request);
  });
}

export type { ChildRun, RunSkills };
export { actingPlaces, installGlobal, loadForRun, prepare, reportNoDefault, uninstallGlobal };
