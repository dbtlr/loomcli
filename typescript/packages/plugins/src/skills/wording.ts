/*
 * The skills plugin's status-note wording: the install step the
 * notes repeat. Each note is a sentence of `messages.ts`, chosen in `status-notes.ts`.
 * `tests/message-voice.test.ts` reads this module as a message module.
 */
import { escapeControlCharacters } from '@loomcli/core';

import { shellWord } from '../shell-quoting.js';

interface NoteScope {
  readonly target: string;
  readonly project: boolean;
  readonly root?: string | undefined;
}
/**
 * The target-specific install step, whose control characters are escaped before composition. A
 * note is plain text, which the JSON view prints and the text view escapes whole. The root is one
 * shell word, quoted when it holds a space or another character a shell reads, so the step pastes.
 */
function installStep(name: string, scope: NoteScope): string {
  const directory =
    scope.root === undefined
      ? ''
      : ` --directory ${escapeControlCharacters(shellWord(scope.root))}`;
  return `${escapeControlCharacters(name)} skills install${scope.project ? ' --project' : ''} --agent ${escapeControlCharacters(scope.target)}${directory}`;
}

export { installStep };
export type { NoteScope };
