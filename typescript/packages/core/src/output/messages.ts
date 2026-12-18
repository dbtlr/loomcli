/*
 * The sentences core's output says to the operator. Each export is a sentence a
 * phrasebook may hold. `tests/message-voice.test.ts` holds this module to the
 * failure message voice.
 */
import { routedSubject } from '../failures/wording.js';

function incompleteOutput(path: readonly string[], yielded: number, written: number): string {
  return `Output is incomplete: ${routedSubject(path)} stopped after ${yielded} rows, ${written} written.`;
}

export { incompleteOutput };
