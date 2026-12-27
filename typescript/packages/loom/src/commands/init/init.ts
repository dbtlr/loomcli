import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

import { UsageError } from '@loomcli/core';
import type { ActionHandler } from '@loomcli/core';
import { confirm, select } from '@loomcli/prompts';

import { fragmentGuide } from '../../content/fragment-guide.js';
import { installerScript } from '../../content/installer-script.js';
import {
  applicationModule,
  applicationTest,
  entryModule,
  eslintConfig,
  newManifest,
  oxlintConfig,
  typescriptConfig,
} from '../../content/scaffold.js';
import type { ApplicationImport } from '../../content/scaffold.js';
import { readApplicationExports } from '../../helpers/application-exports.js';
import type { ApplicationExports } from '../../helpers/application-exports.js';
import {
  githubRepository,
  manifestOf,
  readManifest,
  scaffoldName,
} from '../../helpers/build-facts.js';
import { cargoManifestFile } from '../../helpers/cargo-manifest.js';
import { packagePaths } from '../../helpers/loom-config.js';
import type { LoomConfig, PackageLanguage, PostInstall } from '../../helpers/loom-config.js';
import { libraryVersion, loomVersion, typescriptRange } from '../../helpers/loom-version.js';
import { parseManifest } from '../../helpers/manifest.js';
import { nearestPackageDirectory, packageLanguage } from '../../helpers/package-directory.js';
import { report } from '../../helpers/report.js';
import type { RunHost } from '../../helpers/run-host.js';
import {
  addMissingKeys,
  applicationIdentifier,
  declaredTypescript,
  existingRunner,
  isNewCrateName,
  isNewPackageName,
  isTypescriptAlias,
  moduleSpecifier,
  scaffoldKeys,
  scaffoldLayout,
} from '../../helpers/scaffold.js';
import type { ScaffoldLayout } from '../../helpers/scaffold.js';
import { systemErrorCode } from '../../helpers/system-error.js';
import {
  defaultTooling,
  existingLinter,
  hasLintConfig,
  lintConfigPath,
  linters,
  testRunners,
  toolRanges,
} from '../../helpers/tooling.js';
import type { Linter, TestRunner, Tooling } from '../../helpers/tooling.js';
import type { init, Piece } from './command.js';
import {
  executableMode,
  isSelected,
  namedPieces,
  write,
  writeFile,
  writeManaged,
} from './files.js';
import type { FileRun } from './files.js';
import {
  addedKey,
  createCargoManifestQuestion,
  createPackageQuestion,
  installerWithoutRepository,
  invalidCrateName,
  invalidDirectoryName,
  languageDisagrees,
  linterQuestion,
  notEmptyWithoutCargoManifest,
  notEmptyWithoutPackage,
  plainTypescript,
  testRunnerQuestion,
  typescriptOption,
  typescriptPiece,
  unexportedApplication,
  unloadedApplication,
  unreadReason,
} from './messages.js';
import { initRust } from './rust.js';
import { planSkillRoot, readConfigFile } from './skill-root.js';
import type { PlanContext, SkillRootPlan } from './skill-root.js';
import { typescriptSkills, writeSkills } from './skills.js';

/** The compiler configuration the `check` script's `tsc --noEmit` runs against. */
const typescriptConfigPath = 'tsconfig.json';

/**
 * Where one init run in a TypeScript package acts, and how it reports, under `FileRun`. `layout`
 * places each file a key decides.
 */
interface Run extends FileRun, RunHost {
  readonly layout: ScaffoldLayout;
  readonly tooling: Tooling;
}

/**
 * What init learned of the application module, once for the run. A module init writes in the run,
 * or one the package lacks, is read as the scaffold's. An authored one that loads reads as how the
 * entry imports its Application. Otherwise it could not be loaded and why, or it loaded and exports
 * no single Application.
 */
type ApplicationRead =
  | { readonly imported: ApplicationImport; readonly kind: 'scaffold' }
  | { readonly imported: ApplicationImport; readonly kind: 'read' }
  | { readonly kind: 'unloaded'; readonly reason: string }
  | { readonly kind: 'unexported' };

/**
 * The package directory init acts on, whether init starts a new application in it, where the run
 * writes each file a key decides, and the release name, post-install declaration, and tag prefix
 * the installer script renders.
 */
interface Target {
  readonly directory: string;
  readonly fresh: boolean;
  readonly layout: ScaffoldLayout;
  readonly name: string | undefined;
  readonly postInstall: PostInstall | undefined;
  readonly tagPrefix: string | undefined;
}

/** Where init acts, before the configuration places its files. */
type Where = Pick<Target, 'directory' | 'fresh'>;

/** Where init acts, and the language whose adapter serves it. */
interface Place extends Where {
  readonly language: PackageLanguage;
}

/**
 * A `--language`, `--linter`, `--test-runner`, or `--only tsconfig` that does not apply to the
 * package's language, which fails with exit code 2 before init writes anything or asks.
 */
class LanguageOptionError extends UsageError {
  constructor(message: string) {
    super(message);
    this.name = 'LanguageOptionError';
  }
}

/** The rules and sentences of a new package in each language. */
const newPackages = {
  rust: {
    invalidName: invalidCrateName,
    isName: isNewCrateName,
    missing: notEmptyWithoutCargoManifest,
    question: createCargoManifestQuestion,
  },
  typescript: {
    invalidName: invalidDirectoryName,
    isName: isNewPackageName,
    missing: notEmptyWithoutPackage,
    question: createPackageQuestion,
  },
};

/**
 * A directory init starts a new application in, which fails when the language's package manager or
 * core would reject its name.
 */
function newPackageDirectory(directory: string, language: PackageLanguage): Place {
  const name = basename(directory);
  const rules = newPackages[language];
  if (!rules.isName(name)) {
    throw new Error(rules.invalidName(name));
  }
  return { directory, fresh: true, language };
}

/** What a run asks of init's place: the language `--language` names, and whether it was supplied. */
interface Requested {
  readonly config: LoomConfig;
  readonly language: PackageLanguage;
  readonly supplied: boolean;
}

/** The manifest that makes a package each language's. */
const manifestFiles: Record<PackageLanguage, string> = {
  rust: cargoManifestFile,
  typescript: 'package.json',
};

/** The name of each language, as a sentence about a package says it. */
const languageNames: Record<PackageLanguage, string> = { rust: 'Rust', typescript: 'TypeScript' };

/**
 * The package directory init acts on: the working directory when it is empty, so a new application
 * in the requested language starts there whatever lies above it, else the nearest package
 * directory, in the language its manifest decides, else `undefined` when the directory is neither
 * empty nor inside a package. A supplied `--language` that disagrees with the manifest fails.
 */
function initTarget(cwd: string, requested: Requested): Place | undefined {
  const directory = resolve(cwd);
  if (readdirSync(directory).length === 0) {
    return newPackageDirectory(directory, requested.language);
  }
  const nearest = nearestPackageDirectory(directory);
  if (nearest === undefined) {
    return undefined;
  }
  const language = packageLanguage(nearest, requested.config.language);
  if (requested.supplied && language !== requested.language) {
    throw new LanguageOptionError(
      languageDisagrees(languageNames[language], manifestFiles[language], requested.language),
    );
  }
  return { directory: nearest, fresh: false, language };
}

/** What a run's questions read from its action context, which `@loomcli/prompts` does not name. */
type QuestionContext = Parameters<typeof confirm>[0];

/**
 * The package directory a run acts on. A directory that is neither empty nor inside a package
 * becomes a new one only at a terminal, when the operator accepts the question; declined, off a
 * terminal, or under `--no-input`, init fails and names the command that creates the manifest of
 * the requested language. `refuse` checks the options against the language before the question.
 */
async function chosenPlace(
  context: QuestionContext,
  cwd: string,
  requested: Requested,
  refuse: (language: PackageLanguage) => void,
): Promise<Place> {
  const target = initTarget(cwd, requested);
  if (target !== undefined) {
    return target;
  }
  const rules = newPackages[requested.language];
  const refusal = new Error(rules.missing(cwd));
  if (!context.interactive) {
    throw refusal;
  }
  const created = newPackageDirectory(resolve(cwd), requested.language);
  refuse(created.language);
  const accepted = await confirm(context, { default: true, message: rules.question });
  if (!accepted) {
    throw refusal;
  }
  return created;
}

/**
 * Refuses, in a Rust package, the options that belong to the TypeScript adapter: `--linter`,
 * `--test-runner`, and the piece `tsconfig`.
 */
function refuseTypescriptOptions(
  language: PackageLanguage,
  supplied: { readonly linter: boolean; readonly runner: boolean },
  only: readonly Piece[],
) {
  if (language !== 'rust') {
    return;
  }
  if (supplied.linter) {
    throw new LanguageOptionError(typescriptOption('--linter'));
  }
  if (supplied.runner) {
    throw new LanguageOptionError(typescriptOption('--test-runner'));
  }
  if (only.includes('tsconfig')) {
    throw new LanguageOptionError(typescriptPiece('tsconfig'));
  }
}

/**
 * Checks the package's `package.json` before init asks or writes anything: it must be a JSON
 * object, and it must name the application when a piece the run writes reads the name.
 */
function checkManifest(target: Where, only: readonly Piece[]) {
  if (target.fresh) {
    return;
  }
  const manifest = readManifest(target.directory);
  if (namedPieces.some((piece) => isSelected(only, piece))) {
    scaffoldName(manifest);
  }
}

/**
 * Keeps the installer script current for the application's name, the package's GitHub repository,
 * and the configuration's release name, tag prefix, and post-install declaration, through `writeManaged`. Each
 * write sets mode 755, and an unchanged script is left alone, mode and all. A package that names no GitHub
 * repository gets no script and a warning, so an author who sets `repository` gets the script on
 * the next run.
 */
function writeInstaller(run: Run, config: Pick<LoomConfig, 'name' | 'postInstall' | 'tagPrefix'>) {
  const manifest = readManifest(run.directory);
  const repository = githubRepository(manifest);
  if (repository === undefined) {
    run.warn(installerWithoutRepository(run.layout.installer));
    return;
  }
  writeManaged(
    run,
    run.layout.installer,
    installerScript(scaffoldName(manifest), repository, {
      postInstall: config.postInstall,
      releaseName: config.name,
      tagPrefix: config.tagPrefix,
    }),
    { mode: executableMode },
  );
}

/** Where the side-by-side TypeScript install that typescript-eslint needs is described. */
const eslintPluginGuide =
  'https://github.com/dbtlr/loomcli/blob/main/typescript/docs/reference/eslint-plugin.md';

/**
 * Warns when the linter is ESLint and the package already declares `typescript` as anything but
 * the TypeScript 6 compatibility alias. Init never overwrites a key, so the package keeps its
 * compiler, and typescript-eslint, which supports TypeScript below 6.1, fails on TypeScript 7
 * when `eslint .` runs.
 */
function warnPlainTypescript(run: Run, target: Where) {
  if (run.tooling.linter !== 'eslint' || target.fresh) {
    return;
  }
  const range = declaredTypescript(targetManifest(target));
  if (range === undefined || isTypescriptAlias(range)) {
    return;
  }
  run.warn(plainTypescript(range, toolRanges['@typescript/typescript6'], eslintPluginGuide));
}

/** The versions every scaffold this loom writes pins. */
const versions = { libraries: libraryVersion, loom: loomVersion, typescript: typescriptRange };

/** Adds the scaffold's `package.json` keys the package lacks, one line for each key added. */
function writeKeys(run: Run) {
  const source = readFileSync(join(run.directory, 'package.json'), 'utf8');
  const name = scaffoldName(readManifest(run.directory));
  const { added, text } = addMissingKeys(
    source,
    scaffoldKeys(name, versions, run.tooling, run.layout),
  );
  if (added.length > 0) {
    writeFile(run, 'package.json', text);
  }
  for (const key of added) {
    run.line(addedKey(key));
  }
}

/**
 * Why a read of the application module failed, for the warning: the sentence the read failed with,
 * which a system error does not have, so it gives the general reason with its code.
 */
function unloadedReason(error: unknown): string {
  const code = systemErrorCode(error);
  return error instanceof Error && code === undefined ? error.message : unreadReason(code);
}

/**
 * What an application module the author already holds gives, learned by loading it: the name the
 * entry and the test import its one Application under, else its default export. A module that
 * could not be loaded, because core does not resolve, Bun is missing, or the module throws, reads
 * `unloaded` with the reason, a declaration fault's Developer Diagnostic included, and one that
 * loads but exports no single Application reads `unexported`.
 */
async function authoredRead(run: Run, name: string): Promise<ApplicationRead> {
  let result: ApplicationExports | undefined = undefined;
  try {
    result = await readApplicationExports(run, {
      directory: run.directory,
      module: run.layout.application,
      path: join(run.directory, run.layout.application),
    });
  } catch (error) {
    // A cancelled read stops init where it is, with no warning and nothing more written.
    run.signal.throwIfAborted();
    return { kind: 'unloaded', reason: unloadedReason(error) };
  }
  if ('failure' in result) {
    return result.loaded ? { kind: 'unexported' } : { kind: 'unloaded', reason: result.failure };
  }
  const named = result.names.find((exported) => exported !== 'default');
  if (named !== undefined) {
    return { imported: { identifier: named, kind: 'named' }, kind: 'read' };
  }
  const identifier = applicationIdentifier(name);
  return { imported: { identifier, kind: 'default' }, kind: 'read' };
}

/**
 * The reason a module could not be loaded, as one sentence for a warning: its first line that is
 * not a Developer Diagnostic's banner, without a closing period.
 */
function reasonLine(reason: string) {
  const line = reason.split('\n').find((text) => text.trim() !== '' && !text.startsWith('-- '));
  return (line ?? unreadReason(undefined)).trim().replace(/\.$/u, '');
}

/**
 * The application module as the entry and the test read it, learned once
 * for the run and only when a file needs it: the scaffold's when init writes the application module
 * too or the package holds none, and what loading it found when the author already holds one.
 */
function applicationReader(run: Run, authored: boolean): () => Promise<ApplicationRead> {
  let outcome: ApplicationRead | undefined = undefined;
  return async () => {
    const name = scaffoldName(readManifest(run.directory));
    outcome ??= authored
      ? await authoredRead(run, name)
      : {
          imported: { identifier: applicationIdentifier(name), kind: 'named' },
          kind: 'scaffold',
        };
    return outcome;
  };
}

/**
 * The import a file writes for the Application, or `undefined` after a warning that the file was
 * not written. An authored application module init cannot read draws a warning and no file.
 */
function importedApplication(
  run: Run,
  file: { readonly noun: string; readonly path: string },
  outcome: ApplicationRead,
): ApplicationImport | undefined {
  if (outcome.kind === 'read' || outcome.kind === 'scaffold') {
    return outcome.imported;
  }
  const { noun, path } = file;
  const { application } = run.layout;
  if (outcome.kind === 'unloaded') {
    run.warn(unloadedApplication(path, application, reasonLine(outcome.reason), noun));
  } else {
    run.warn(unexportedApplication(path, application, noun));
  }
  return undefined;
}

/** Writes the entry when it is missing, importing the application module by its relative path. */
async function writeEntry(run: Run, reading: () => Promise<ApplicationRead>) {
  const { application, entry } = run.layout;
  if (existsSync(join(run.directory, entry))) {
    return;
  }
  const imported = importedApplication(run, { noun: 'entry', path: entry }, await reading());
  if (imported !== undefined) {
    write(run, entry, entryModule(imported, moduleSpecifier(entry, application)));
  }
}

/**
 * Writes the test of the assembly check when it is missing, for the run's test runner, importing
 * the application module by its relative path.
 */
async function writeTest(run: Run, reading: () => Promise<ApplicationRead>) {
  const { application, test } = run.layout;
  if (existsSync(join(run.directory, test))) {
    return;
  }
  const imported = importedApplication(run, { noun: 'test', path: test }, await reading());
  if (imported !== undefined) {
    const specifier = moduleSpecifier(test, application);
    write(run, test, applicationTest(run.tooling.runner, imported, specifier));
  }
}

/** Writes the lint configuration of the run's linter when the package holds none for it. */
function writeLint(run: Run) {
  const { linter } = run.tooling;
  if (!hasLintConfig(run.directory, linter)) {
    const text = linter === 'oxlint' ? oxlintConfig : eslintConfig(run.layout.source);
    write(run, lintConfigPath(linter), text);
  }
}

/**
 * Starts a new application in an empty directory with its `package.json`, named for the directory,
 * before any piece, so the application's name always comes from `package.json`.
 */
function writeNewManifest(run: Run) {
  write(run, 'package.json', newManifest(basename(run.directory)));
}

/** The `package.json` text a run starts from: the new manifest in a new package directory. */
function manifestSource({ directory, fresh }: Where) {
  return fresh
    ? newManifest(basename(directory))
    : readFileSync(join(directory, 'package.json'), 'utf8');
}

/** The `package.json` object a run starts from. */
function targetManifest(target: Where) {
  return parseManifest(manifestSource(target), join(target.directory, 'package.json'));
}

/**
 * What a package already settles about its tooling, which init follows without asking: the linter
 * of a lint configuration file, which a directory that gains its `package.json` may already hold,
 * and the runner a dependency field declares, vitest or Bun's types.
 */
function existingTooling(target: Where): Partial<Tooling> {
  const linter = existingLinter(target.directory);
  const runner = existingRunner(targetManifest(target));
  return {
    ...(linter === undefined ? {} : { linter }),
    ...(runner === undefined ? {} : { runner }),
  };
}

/**
 * Whether the `package.json` keys init adds differ between two toolings, which is when the `check`
 * script or a development dependency depends on the answer.
 */
function keysDiffer(target: Target, first: Tooling, second: Tooling) {
  const source = manifestSource(target);
  const name = scaffoldName(manifestOf(source, join(target.directory, 'package.json')));
  const textFor = (tooling: Tooling) =>
    addMissingKeys(source, scaffoldKeys(name, versions, tooling, target.layout)).text;
  return textFor(first) !== textFor(second);
}

/**
 * Which tooling questions init needs to ask: one for each choice that the files and keys init will
 * write depend on. The lint configuration depends on the linter and the test on the runner, and the
 * `package.json` keys depend on both while they are missing.
 */
function neededQuestions(
  target: Target,
  only: readonly Piece[],
): { linter: boolean; runner: boolean } {
  const selected = (piece: Piece) => isSelected(only, piece);
  const keysMatter = selected('package');
  const { linter, runner } = defaultTooling;
  return {
    linter:
      selected('lint') ||
      (keysMatter && keysDiffer(target, defaultTooling, { linter: 'eslint', runner })),
    runner:
      (selected('test') && !existsSync(join(target.directory, target.layout.test))) ||
      (keysMatter && keysDiffer(target, defaultTooling, { linter, runner: 'vitest' })),
  };
}

/** One init run over the pieces it is limited to, all of them by default. */
async function runInit(
  run: Omit<Run, 'directory' | 'layout'> & {
    only: readonly Piece[];
    skills: SkillRootPlan | undefined;
    target: Target;
  },
) {
  const { directory, fresh, layout } = run.target;
  const context: Run = {
    directory,
    force: run.force,
    host: run.host,
    layout,
    line: run.line,
    onShutdown: run.onShutdown,
    signal: run.signal,
    tooling: run.tooling,
    warn: run.warn,
  };
  const selected = (piece: Piece) => isSelected(run.only, piece);
  if (fresh) {
    writeNewManifest(context);
  }
  const authored = existsSync(join(directory, layout.application));
  const reading = applicationReader(context, authored);
  if (selected('package') || selected('lint')) {
    warnPlainTypescript(context, run.target);
  }
  if (selected('package')) {
    writeKeys(context);
  }
  if (selected('application') && !authored) {
    const name = scaffoldName(readManifest(directory));
    write(context, layout.application, applicationModule(name, applicationIdentifier(name)));
  }
  if (selected('entry')) {
    await writeEntry(context, reading);
  }
  if (selected('tsconfig') && !existsSync(join(directory, typescriptConfigPath))) {
    write(context, typescriptConfigPath, typescriptConfig(layout.source));
  }
  if (selected('test')) {
    await writeTest(context, reading);
  }
  if (selected('lint')) {
    writeLint(context);
  }
  if (selected('changes')) {
    writeManaged(context, layout.guide, fragmentGuide(layout.guideChangelog));
  }
  if (run.skills !== undefined) {
    writeSkills(context, run.skills, await typescriptSkills());
  }
  if (selected('install')) {
    writeInstaller(context, run.target);
  }
}

/** What init's action context gives the skill root's plan. */
type InitContext = Parameters<ActionHandler<typeof init>>[0];

/**
 * What the skill root's plan reads from the run: the configuration the run reads, the file it read
 * it from, the host, and whether the operator can be asked. A new application reads no file.
 */
function skillRootContext(context: InitContext, place: Where, config: LoomConfig): PlanContext {
  const noConfig = context.supplied.options['no-config'] === true;
  return {
    config,
    configFile: readConfigFile(context.host, place.directory, {
      config: context.supplied.options.config,
      fresh: place.fresh,
      noConfig,
    }),
    directory: place.directory,
    fresh: place.fresh,
    host: context.host,
    interactive: context.interactive,
    noConfig,
    question: context,
  };
}

/**
 * Scaffolds a new application in an empty directory, or adds the pieces a package lacks, asking at
 * a terminal for the tooling nothing else decides.
 */
export const initPackage: ActionHandler<typeof init> = async (context) => {
  const { host, onShutdown, options, out, provided, signal, supplied } = context;
  const line = (text: string) => host.stdout.write(`${text}\n`);
  const warn = (text: string) => host.stderr.write(`${text}\n`);
  await report({ out, signal }, async () => {
    const refuse = (language: PackageLanguage) => {
      const linter = supplied.options.linter !== undefined;
      const runner = supplied.options['test-runner'] !== undefined;
      refuseTypescriptOptions(language, { linter, runner }, options.only);
    };
    const requested = {
      config: provided.config,
      language: options.language,
      supplied: supplied.options.language !== undefined,
    };
    const place = await chosenPlace(context, host.cwd, requested, refuse);
    refuse(place.language);
    // A new application uses every convention: the file the lookup finds describes the package above it.
    const config = place.fresh ? {} : provided.config;
    const target = {
      ...place,
      layout: scaffoldLayout(place.directory, packagePaths(place.directory, config)),
      name: config.name,
      postInstall: config.postInstall,
      tagPrefix: config.tagPrefix,
    };
    const planSkills = async () =>
      isSelected(options.only, 'skill')
        ? planSkillRoot(skillRootContext(context, place, config))
        : undefined;
    if (place.language === 'rust') {
      const { directory } = place;
      const run = { directory, force: options.force, host, line, onShutdown, signal, warn };
      await initRust(run, { ...target, planSkills }, options.only);
      return '';
    }
    checkManifest(place, options.only);
    const existing = existingTooling(target);
    const needed = neededQuestions(target, options.only);
    // Precedence: a supplied option, the package's own setting, a terminal question, the default.
    let linter: Linter = options.linter;
    if (supplied.options.linter === undefined && existing.linter !== undefined) {
      linter = existing.linter;
    } else if (needed.linter && context.interactive) {
      linter = await select(context, {
        choices: linters,
        message: linterQuestion,
        option: 'linter',
        skipIfSupplied: true,
      });
    }
    let runner: TestRunner = options['test-runner'];
    if (supplied.options['test-runner'] === undefined && existing.runner !== undefined) {
      runner = existing.runner;
    } else if (needed.runner && context.interactive) {
      runner = await select(context, {
        choices: testRunners,
        message: testRunnerQuestion,
        option: 'test-runner',
        skipIfSupplied: true,
      });
    }
    const skills = await planSkills();
    await runInit({
      force: options.force,
      host,
      line,
      onShutdown,
      only: options.only,
      signal,
      skills,
      target,
      tooling: { linter, runner },
      warn,
    });
    return '';
  });
};
