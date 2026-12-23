/*
 * The wording several plugins' sentences share. `tests/message-voice.test.ts` reads this module as
 * a message module.
 */
import { escapeControlCharacters, nowrap, style } from '@loomcli/core';

/**
 * A path or URL as a sentence repeats it: control characters and Loom's style delimiters escaped,
 * so it reads as it is, and kept whole when the line breaks.
 */
function shownPath(path: string): string {
  return nowrap(style.escape(escapeControlCharacters(path)));
}

export { shownPath };
