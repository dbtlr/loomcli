import { Command } from '@loomcli/core';
import { createValidator } from '@loomcli/validators';

import { loomConfig } from '../../helpers/loom-config.js';
import { useLanguage, useLinter, usePiece, useTestRunner } from '../../helpers/messages.js';
import { defaultTooling, linters, testRunners } from '../../helpers/tooling.js';

/*
 * The action imports its work when it runs, so a run of any other command, help included, loads
 * none of it.
 */

/** The pieces init writes, in the order it writes them. */
const pieces = [
  'package',
  'application',
  'entry',
  'tsconfig',
  'test',
  'lint',
  'changes',
  'skill',
  'install',
] as const;

/**
 * A validator for one value of a string option out of a fixed set. A multiple option validates each
 * value as the string the operator typed, so the validator reads a string and publishes a plain
 * string, and the match against the values decides it.
 */
function choiceOption<const Value extends string>(values: readonly Value[], message: string) {
  return createValidator({
    inputSchema: { type: 'string' },
    parse: (raw) => {
      const match = values.find((each) => each === raw);
      return match === undefined ? { issues: [{ message }] } : { value: match };
    },
  });
}

/** The languages init scaffolds, the TypeScript one by default, under ADR-0223. */
const languages = ['typescript', 'rust'] as const;

/** One `--language` value. */
const languageOption = choiceOption(languages, useLanguage);

/** One `--only` value. */
const pieceOption = choiceOption(pieces, usePiece);

/** One `--linter` value. */
const linterOption = choiceOption(linters, useLinter);

/** One `--test-runner` value. */
const runnerOption = choiceOption(testRunners, useTestRunner);

export const init = new Command('init', {
  description:
    'Scaffold a new application in an empty directory, or add the pieces a package lacks.',
  uses: [loomConfig],
})
  .option('language', {
    default: 'typescript',
    description:
      'Scaffold a new application in this language: typescript or rust. In a package, its manifest decides.',
    type: 'string',
    validate: languageOption,
  })
  .option('only', {
    description:
      'Write only this piece: application, entry, tsconfig, test, lint, package, changes, skill, or install. tsconfig applies to a TypeScript package alone.',
    multiple: true,
    type: 'string',
    validate: pieceOption,
  })
  .option('linter', {
    default: defaultTooling.linter,
    description:
      'Wire this linter: oxlint or eslint. A lint configuration the package holds decides it, and at a terminal init asks when nothing does.',
    type: 'string',
    validate: linterOption,
  })
  .option('test-runner', {
    default: defaultTooling.runner,
    description:
      'Wire this test runner: bun or vitest. A package that declares vitest or @types/bun uses that runner, and at a terminal init asks when nothing decides.',
    type: 'string',
    validate: runnerOption,
  })
  .option('force', {
    description:
      'Re-render a managed file that was edited, remove an edited skill file that this loom no longer ships, or replace a Claude Code skill link that points elsewhere. Scaffold files are never overwritten.',
    type: 'boolean',
  })
  .action(async (context) => {
    const { initPackage } = await import('./init.js');
    await initPackage(context);
  });

/** One piece init writes. */
export type Piece = (typeof pieces)[number];
