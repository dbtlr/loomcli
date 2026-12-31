/*
 * The skills plugin's composed wording: the step that installs a skill, the step that
 * removes one, and the steps
 * that force past folders in the way. Each note is a sentence of `messages.ts`, chosen in `status-notes.ts`.
 * `tests/message-voice.test.ts` reads this module as a message module.
 */
import { escapeControlCharacters } from '@loomcli/core';

import { shellWord } from '../shell-quoting.js';

interface NoteScope {
  readonly skill: string;
  /** The target the step acts on, or both when left out. */
  readonly target?: string | undefined;
  readonly project?: boolean;
  readonly root?: string | undefined;
}

/** The options of `skills install` as a command line types them. */
interface InstallOptions {
  readonly agent: string | undefined;
  readonly directory: string | undefined;
  readonly force: string | undefined;
  readonly project: string | undefined;
}
/**
 * The target-specific install step, whose control characters are escaped before composition. A
 * note is plain text, which the JSON view prints and the text view escapes whole. The root is one
 * shell word, quoted when it holds a space or another character a shell reads, so the step pastes.
 */
function installStep(name: string, scope: NoteScope, options: InstallOptions): string | undefined {
  if (
    (scope.root !== undefined && options.directory === undefined) ||
    (scope.target !== undefined && options.agent === undefined) ||
    (scope.project === true && options.project === undefined)
  ) {
    return undefined;
  }
  const directory =
    scope.root === undefined || options.directory === undefined
      ? ''
      : ` ${escapeControlCharacters(options.directory)} ${escapeControlCharacters(shellWord(scope.root))}`;
  const agent =
    scope.target === undefined || options.agent === undefined
      ? ''
      : ` ${escapeControlCharacters(options.agent)} ${escapeControlCharacters(scope.target)}`;
  const project =
    scope.project === true && options.project !== undefined
      ? ` ${escapeControlCharacters(options.project)}`
      : '';
  return `${escapeControlCharacters(name)} skills install ${escapeControlCharacters(scope.skill)}${project}${agent}${directory}`;
}

/** The step that removes a recorded skill at one target. */
function uninstallStep(
  name: string,
  {
    agent,
    skill,
    target,
  }: {
    /** The `--agent` of `skills uninstall` as a command line types it. */
    readonly agent: string | undefined;
    readonly skill: string;
    readonly target: string;
  },
): string | undefined {
  if (agent === undefined) {
    return undefined;
  }
  return `${escapeControlCharacters(name)} skills uninstall ${escapeControlCharacters(skill)} ${escapeControlCharacters(agent)} ${escapeControlCharacters(target)}`;
}

/** The skills whose folders refused at one target, in install order. */
interface RefusedSkills {
  readonly target: string;
  readonly skills: readonly string[];
}

/**
 * The steps that force past the folders in the way, plain as the install step is. They reach no
 * folder that did not refuse: one command for both targets when they refused the same skills, or
 * else one for each.
 */
function forceSteps(
  name: string,
  refused: readonly RefusedSkills[],
  options: InstallOptions,
): readonly string[] {
  if (options.force === undefined) {
    return [];
  }
  const force = escapeControlCharacters(options.force);
  const steps = refused.map(({ skills, target }) => ({
    install: `${escapeControlCharacters(name)} skills install ${skills.map(escapeControlCharacters).join(' ')}`,
    target,
  }));
  const [first, second] = steps;
  if (first !== undefined && first.install === second?.install) {
    return [`${first.install} ${force}`];
  }
  const { agent } = options;
  return agent === undefined
    ? []
    : steps.map(
        ({ install, target }) =>
          `${install} ${escapeControlCharacters(agent)} ${escapeControlCharacters(target)} ${force}`,
      );
}

export { forceSteps, installStep, uninstallStep };
export type { InstallOptions, NoteScope, RefusedSkills };
