import { lstat, readFile, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

import { escapeControlCharacters, InputError, phrasedIssue } from '@loomcli/core';
import type { ContextualStyle, Host, Log, Out } from '@loomcli/core';

import { homeOf } from '../application-folders.js';
import type { NamedOption } from '../own-option.js';
import { chooseParser } from './formats.js';
import type { Problem } from './messages.js';
import { splitExtension } from './names.js';
import { configPhrase } from './phrases.js';
import type { Clause, ConfigurationReader, Reading, Unread } from './reading.js';
import type { Reach } from './scopes.js';
import { strictFailure } from './strict.js';
import { isSilent } from './wording.js';

/**
 * The configuration plugin's lookup: the one file a run reads. `--config` names it, or else the
 * variable does, or else the first of the pattern's candidates found in the scopes the author
 * chose: the project scope's walk from the start directory, then the user scope's home directory
 * and user folder. A file the variable names or the lookup discovers that cannot be used warns and
 * ends the lookup with no configuration, or fails the run under `strict`, and the named file fails
 * the run.
 */

/** One file the lookup reads: where it is, and how a label or a diagnostic shows it, escaped. */
interface ConfigFile {
  readonly path: string;
  readonly shown: string;
}

/** The file a run reads from, and the object its text holds. */
interface UsableFile {
  readonly file: ConfigFile;
  readonly object: Record<string, unknown>;
}

/** What decides the file one run reads. */
interface Lookup {
  /** The pattern's candidates, relative paths in the order the lookup tries them. */
  readonly candidates: readonly string[];
  /** The directory option's value, which replaces `host.cwd` as the walk's start. */
  readonly directory: string | undefined;
  /** The value of the author-named variable, empty or unset when it names nothing. */
  readonly fromVariable: string | undefined;
  readonly host: Host;
  /** The application's name, which the user folder and the notice use. */
  readonly app: string;
  /** Whether a lookup that finds no file says so. */
  readonly notice: boolean;
  /** The scopes the lookup reads and the markers that end its walk. */
  readonly reach: Reach;
  /** The readers of the formats beyond JSON the application reads. */
  readonly readers: readonly ConfigurationReader[];
  /** The file `--config` named, which is the run's only file. */
  readonly named: string | undefined;
  /** Whether `--no-config` asked the run to read no file. */
  readonly ignored: boolean;
  /** The option that names the file, as a problem names it, or nothing where the application removed it. */
  readonly fileOption: NamedOption | undefined;
  /** How a problem names one of the plugin's options, by the name the plugin declares. */
  readonly namedBy: (declared: 'config' | 'no-config') => NamedOption;
  /** Whether any `strict` setting is on, so a discovered file that cannot be used fails the run. */
  readonly strict: boolean;
}

/** The channels a warning about a discovered file is written through. */
interface Channels {
  readonly out: Out;
  readonly log: Log;
  readonly style: ContextualStyle;
}

/** Whether a failure means nothing is at the path, a missing directory or a file in its place included. */
function isAbsent(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('code' in error)) {
    return false;
  }
  return error.code === 'ENOENT' || error.code === 'ENOTDIR';
}

/** One file at a path, shown with each control character escaped. */
function configFile(path: string, shown: string): ConfigFile {
  return { path, shown: escapeControlCharacters(shown) };
}

/**
 * The candidates in one directory, in candidate order. A file the walk finds in the working
 * directory shows as the candidate names it, and every other file as its full path.
 */
function filesIn(
  directory: string,
  candidates: readonly string[],
  { host, walked }: { host: Host; walked: boolean },
): ConfigFile[] {
  const working = walked && directory === resolve(host.cwd);
  return candidates.map((candidate) => {
    const path = resolve(directory, candidate);
    return configFile(path, working ? candidate : path);
  });
}

/** Whether a directory is the home directory or inside it, compared as `node:path` resolves them. */
function isInside(directory: string, home: string): boolean {
  const path = relative(home, directory);
  return path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

/**
 * The directories the walk may look in, nearest first: the start directory and each ancestor, up
 * to the directory below home when the start is inside it, and up to the root otherwise. The home
 * directory belongs to the user scope, so a start at home walks nowhere. No ancestor of the
 * ceiling is looked in: a start at or inside the ceiling climbs to the ceiling and no higher, a
 * start that is an ancestor of the ceiling walks nowhere, and any other start outside the ceiling
 * is looked in alone. The walk ends at the first of home, the ceiling, and the root that it meets.
 */
function walkDirectories(
  start: string,
  home: string | undefined,
  ceiling: string | undefined,
): string[] {
  const bound = home !== undefined && isInside(start, home) ? home : undefined;
  if (ceiling !== undefined && !isInside(start, ceiling)) {
    return start === bound || isAncestor(start, ceiling) ? [] : [start];
  }
  const directories: string[] = [];
  for (let directory = start; directory !== bound; directory = dirname(directory)) {
    directories.push(directory);
    if (directory === ceiling || dirname(directory) === directory) {
      break;
    }
  }
  return directories;
}

/** Whether a directory is a strict ancestor of another, compared as `node:path` resolves them. */
function isAncestor(directory: string, of: string): boolean {
  return directory !== of && isInside(of, directory);
}

/** The extensions the user file may carry. */
const userExtensions = new Set(['json', 'jsonc', 'toml', 'yaml', 'yml']);

/**
 * The user file's candidates, `config.<ext>`: each of the pattern's candidates names one extension,
 * its own when the plugin reads it and `json` otherwise, and an extension named twice counts once.
 */
function userCandidates(candidates: readonly string[]): string[] {
  const extensions = candidates.map((candidate) => {
    const extension = splitExtension(candidate)?.extension ?? '';
    return userExtensions.has(extension) ? extension : 'json';
  });
  return [...new Set(extensions)].map((extension) => `config.${extension}`);
}

/**
 * The folder of the application's own files under the user's configuration folder:
 * `$XDG_CONFIG_HOME/<app>`, or `<home>/.config/<app>` when the variable is unset, empty, or
 * relative. None when there is neither.
 */
function userFolder(app: string, host: Host, home: string | undefined): string | undefined {
  const xdg = host.env.XDG_CONFIG_HOME;
  if (xdg !== undefined && isAbsolute(xdg)) {
    return join(xdg, app);
  }
  return home === undefined ? undefined : join(home, '.config', app);
}

/**
 * Whether something is at a path, through a symbolic link by default. A failure other than absence
 * counts as present, so a read reports it and a walk stops there.
 */
async function isPresent(path: string, look: typeof stat = stat): Promise<boolean> {
  try {
    await look(path);
    return true;
  } catch (error) {
    return !isAbsent(error);
  }
}

/** Whether a directory holds an entry of a marker's name: a file, a directory, or any symbolic link. */
async function holdsMarker(directory: string, markers: readonly string[]): Promise<boolean> {
  for (const marker of markers) {
    if (await isPresent(join(directory, marker), lstat)) {
      return true;
    }
  }
  return false;
}

/** The file's text as UTF-8, or the clause that says why it could not be read. */
async function readText(path: string): Promise<{ text: string } | { clause: Clause }> {
  try {
    return { text: await readFile(path, 'utf8') };
  } catch (error) {
    return { clause: isAbsent(error) ? 'missing' : 'unreadable' };
  }
}

/**
 * Reads one file once and answers with its object, the clause that says why it is skipped, or the
 * format its extension names that no reader passed reads, which is known before any read.
 */
async function read(
  file: ConfigFile,
  readers: readonly ConfigurationReader[],
): Promise<Reading | Unread> {
  const parser = chooseParser(file.path, readers);
  if (parser.kind === 'unread') {
    return parser;
  }
  const text = await readText(file.path);
  return 'clause' in text ? { clause: text.clause, kind: 'unusable' } : parser.parse(text.text);
}

/**
 * The failure a `--config` file that cannot be used raises: a usage failure on the option itself,
 * named as the application spells it.
 */
function namedFailure(
  file: ConfigFile,
  problem: Problem,
  { name, spelling }: NamedOption,
): InputError {
  return new InputError(configPhrase('namedFileFailure', spelling, file.shown, problem), [
    {
      input: { global: true, kind: 'option', name },
      issues: [phrasedIssue(configPhrase('namedFileIssue', file.shown, problem))],
      reason: 'invalid',
      spelling,
    },
  ]);
}

/**
 * The failure `--config` and `--no-config` together raise: a usage failure in the form core gives
 * an exclusive option group, since the two cannot both hold.
 */
function bothFailure(namedBy: Lookup['namedBy']): InputError {
  const named = [namedBy('config'), namedBy('no-config')];
  const spellings = named.map(({ spelling }) => spelling);
  return new InputError(configPhrase('exclusiveFileOptions', spellings), [
    {
      inputs: named.map(({ name }) => ({ global: true, kind: 'option', name })),
      reason: 'exclusive',
      spellings,
      supplied: spellings,
    },
  ]);
}

/** The run under `--no-config`, which reads no file, and fails when `--config` names one too. */
function ignoredFile(lookup: Lookup): undefined {
  if (lookup.named !== undefined) {
    throw bothFailure(lookup.namedBy);
  }
  return undefined;
}

/** The file `--config` named, which answers alone, resolved against the host's working directory. */
async function namedFile(named: string, lookup: Lookup): Promise<UsableFile> {
  const file = configFile(resolve(lookup.host.cwd, named), named);
  const reading = await read(file, lookup.readers);
  if (reading.kind !== 'usable') {
    throw namedFailure(file, reading, lookup.namedBy('config'));
  }
  return { file, object: reading.object };
}

/** Logs the `trace` line for one place the lookup looked and found nothing. */
function traceAbsent(file: ConfigFile, { log }: Channels): void {
  log.trace(configPhrase('lookedFor'), { file: file.shown });
}

const nothingFound = 0;

/**
 * The candidates something is at, in candidate order, each checked without reading it. Each
 * absent candidate before the first present one writes its `-vv` line; the lookup has found its
 * file once one is present, so a later absent candidate writes none.
 */
async function presentFiles(
  files: readonly ConfigFile[],
  channels: Channels,
): Promise<ConfigFile[]> {
  const present: ConfigFile[] = [];
  for (const file of files) {
    if (await isPresent(file.path)) {
      present.push(file);
    } else if (present.length === nothingFound) {
      traceAbsent(file, channels);
    }
  }
  return present;
}

/** The one warning about the later present candidates a directory skips unread, when there are any. */
async function warnSkipped(
  found: ConfigFile,
  skipped: readonly ConfigFile[],
  { out, style }: Channels,
): Promise<void> {
  const [first] = skipped;
  if (first === undefined) {
    return;
  }
  await out.warn(
    configPhrase(
      'skippedCandidates',
      skipped.map((file) => file.shown),
      found.shown,
      style,
    ),
  );
}

/**
 * How a step of the lookup ended: with a file, with a broken file's warning and no configuration,
 * or with the variable's missing file, which ends the lookup having found nothing.
 */
type Outcome =
  | { readonly kind: 'absent' }
  | { readonly kind: 'ended' }
  | { readonly kind: 'file'; readonly usable: UsableFile };

/**
 * A discovered file read once: its object, or the end of the lookup after one warning when it
 * cannot be used, or the run's failure under `strict`. One that does not exist is silent, and the
 * lookup goes on.
 */
async function discoveredFile(
  file: ConfigFile,
  lookup: Lookup,
  channels: Channels,
): Promise<Outcome | undefined> {
  const reading = await read(file, lookup.readers);
  if (reading.kind === 'usable') {
    return { kind: 'file', usable: { file, object: reading.object } };
  }
  if (isSilent(reading)) {
    traceAbsent(file, channels);
    return undefined;
  }
  if (lookup.strict) {
    throw strictFailure(
      [configPhrase('brokenFileLine', file.shown, reading)],
      [],
      lookup.fileOption,
    );
  }
  await channels.out.warn(configPhrase('skippedUnusable', file.shown, reading, channels.style));
  return { kind: 'ended' };
}

/**
 * The outcome one directory gives, or `undefined` when it holds nothing. The first present
 * candidate is the file found there. Every later present one is skipped unread with one warning,
 * ahead of any warning about the found file.
 */
async function directoryFile(
  files: readonly ConfigFile[],
  lookup: Lookup,
  channels: Channels,
): Promise<Outcome | undefined> {
  const [found, ...skipped] = await presentFiles(files, channels);
  if (found === undefined) {
    return undefined;
  }
  await warnSkipped(found, skipped, channels);
  return discoveredFile(found, lookup, channels);
}

/** The file the variable names, read alone: a missing one ends the lookup with no notice. */
async function variableFile(value: string, lookup: Lookup, channels: Channels): Promise<Outcome> {
  const file = configFile(resolve(lookup.host.cwd, value), value);
  return (await discoveredFile(file, lookup, channels)) ?? { kind: 'absent' };
}

/** One directory a discovered step looks in, with the candidates it tries there, in order. */
interface Step {
  readonly directory: string;
  readonly candidates: readonly string[];
  /** Whether the walk looks here, so a file in the working directory shows as its candidate. */
  readonly walked: boolean;
}

/** The home directory as `node:path` resolves it, or none when the host has no absolute one. */
function resolvedHome(host: Host): string | undefined {
  const home = homeOf(host);
  return home === undefined ? undefined : resolve(home);
}

/** The directory the walk starts in: the directory option's value, or else `host.cwd`. */
function startDirectory(lookup: Lookup): string {
  return resolve(lookup.host.cwd, lookup.directory ?? '.');
}

/**
 * The directories the project walk looks in, bounded by the host's ceiling when it names one. A
 * relative ceiling resolves against `host.cwd`, as the walk's start does.
 */
function projectDirectories(lookup: Lookup, home: string | undefined): string[] {
  const { ceiling, cwd } = lookup.host;
  const bound = ceiling === undefined ? undefined : resolve(cwd, ceiling);
  return walkDirectories(startDirectory(lookup), home, bound);
}

/**
 * The project scope's steps: the walk's directories, nearest first, ending after a directory that
 * holds a root marker. The marker is checked after the directory is looked in.
 */
async function* projectSteps(lookup: Lookup, home: string | undefined): AsyncGenerator<Step> {
  const { candidates, reach } = lookup;
  for (const directory of projectDirectories(lookup, home)) {
    yield { candidates, directory, walked: true };
    if (await holdsMarker(directory, reach.markers)) {
      return;
    }
  }
}

/**
 * The user scope's steps: the home directory, then the user folder. The home file shows as its
 * candidate when it is in `host.cwd` and the start is inside home, as a walked file would.
 */
function userSteps(lookup: Lookup, home: string | undefined): Step[] {
  const steps: Step[] = [];
  if (home !== undefined) {
    const walked = isInside(startDirectory(lookup), home);
    steps.push({ candidates: lookup.candidates, directory: home, walked });
  }
  const user = userFolder(lookup.app, lookup.host, home);
  if (user !== undefined) {
    steps.push({ candidates: userCandidates(lookup.candidates), directory: user, walked: false });
  }
  return steps;
}

/** The steps the discovered files are looked for in, the project scope's before the user scope's. */
async function* searchSteps(lookup: Lookup): AsyncGenerator<Step> {
  const home = resolvedHome(lookup.host);
  if (lookup.reach.project) {
    yield* projectSteps(lookup, home);
  }
  if (lookup.reach.user) {
    yield* userSteps(lookup, home);
  }
}

/**
 * The step the notice names its file in: the first directory the lookup looks in, which is the
 * start directory unless the walk looks nowhere, and then the home directory, or else the user
 * folder, under the user scope. None when the lookup looks nowhere.
 */
function noticeStep(lookup: Lookup): Step | undefined {
  const home = resolvedHome(lookup.host);
  const [start] = lookup.reach.project ? projectDirectories(lookup, home) : [];
  if (start !== undefined) {
    return { candidates: lookup.candidates, directory: start, walked: true };
  }
  const [first] = lookup.reach.user ? userSteps(lookup, home) : [];
  return first;
}

/**
 * Writes the line that says no file was found, naming the first candidate where the lookup starts,
 * and answers whether it wrote one: a lookup that looks nowhere names no file, so it writes none.
 */
async function announceNoFile(lookup: Lookup, { out, style }: Channels): Promise<boolean> {
  const step = noticeStep(lookup);
  const [first] =
    step === undefined
      ? []
      : filesIn(step.directory, step.candidates, { host: lookup.host, walked: step.walked });
  if (first === undefined) {
    return false;
  }
  await out.info(configPhrase('noFileNotice', first.shown, lookup.app, style));
  return true;
}

/**
 * Says that the lookup found no file: the notice when `notice` asks for it and the search found
 * none, and else the `-v` line, which the notice opens with.
 */
async function reportNoFile(
  lookup: Lookup,
  outcome: Outcome | undefined,
  channels: Channels,
): Promise<void> {
  const noticed =
    outcome === undefined && lookup.notice && (await announceNoFile(lookup, channels));
  if (!noticed) {
    channels.log.debug(configPhrase('noFileFound'));
  }
}

/** Logs the `debug` line that names the file the run reads, and answers it. */
function announceRead(usable: UsableFile, { log }: Channels): UsableFile {
  log.debug(configPhrase('readFrom'), { file: usable.file.shown });
  return usable;
}

/** The outcome of the first discovered step that holds a file, or `undefined` when none does. */
async function searched(lookup: Lookup, channels: Channels): Promise<Outcome | undefined> {
  for await (const step of searchSteps(lookup)) {
    const outcome = await directoryFile(
      filesIn(step.directory, step.candidates, { host: lookup.host, walked: step.walked }),
      lookup,
      channels,
    );
    if (outcome !== undefined) {
      return outcome;
    }
  }
  return undefined;
}

/**
 * The one file a run reads, or `undefined` when it finds none it can use. `--no-config` reads no
 * file and writes no notice, and with `--config` beside it fails the run. The named file answers
 * alone and fails the run when it cannot be used. Then the variable's file answers alone, and the
 * walk, the home directory, and the user folder answer in that order, each under its scope. A file
 * that cannot be used ends the lookup with a warning, or fails the run under `strict`, and no later
 * step answers in its place.
 */
async function findFile(lookup: Lookup, channels: Channels): Promise<UsableFile | undefined> {
  if (lookup.ignored) {
    return ignoredFile(lookup);
  }
  if (lookup.named !== undefined) {
    return announceRead(await namedFile(lookup.named, lookup), channels);
  }
  return discoveredOne(lookup, channels);
}

/**
 * The file the variable names, or else the first one the search finds, named at `-v`. A lookup
 * that finds none says so, at `-v` or through the notice, unless a broken file's warning already
 * said the run reads no configuration.
 */
async function discoveredOne(lookup: Lookup, channels: Channels): Promise<UsableFile | undefined> {
  const { fromVariable } = lookup;
  // The variable's file always ends the lookup, so only a search that finds nothing is noticed.
  const outcome =
    fromVariable === undefined || fromVariable === ''
      ? await searched(lookup, channels)
      : await variableFile(fromVariable, lookup, channels);
  if (outcome?.kind === 'file') {
    return announceRead(outcome.usable, channels);
  }
  // A broken file's warning already says the run reads no configuration.
  if (outcome?.kind !== 'ended') {
    await reportNoFile(lookup, outcome, channels);
  }
  return undefined;
}

export { findFile };
export type { UsableFile };
