/*
 * The checks the plugins share for text the runtime could not decode, which can name another file
 * than the bytes it stands for.
 */
import { FatalError } from '@loomcli/core';
import type { Host } from '@loomcli/core';

import { commonPhrase } from './phrases.js';

const afterFirst = 1;

/** The words that start the application `name` again, or the refusal of a path outside UTF-8. */
function requiredProgram(name: string, { program, undecoded }: Host): readonly string[] {
  if (undecoded?.program !== undefined) {
    throw new FatalError(commonPhrase('programNotUtf8', name, undecoded.program));
  }
  return program;
}

/**
 * The program's words, to compare and to show. A first word outside UTF-8 shows each such byte as
 * `\xFF`, so its command differs from the replaced text an older install wrote. It equals the
 * command of a path that spells `\xFF` out.
 */
function shownProgram({ program, undecoded }: Host): readonly string[] {
  return undecoded?.program === undefined
    ? program
    : [undecoded.program, ...program.slice(afterFirst)];
}

export { requiredProgram, shownProgram };
