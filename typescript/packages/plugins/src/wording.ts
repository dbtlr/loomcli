/*
 * The wording several plugins' sentences share. `tests/message-voice.test.ts` reads this module as
 * a message module.
 */
import { escapeControlCharacters, nowrap, style } from '@loomcli/core';

/**
 * A value as a sentence in marked text repeats it: control characters and Loom's style delimiters
 * escaped, so it prints as it is. A `FatalError`'s sentence, a lane message, and a hint are marked
 * text. A sentence core or a view escapes whole afterwards calls `escapeControlCharacters` instead.
 */
function shown(value: string): string {
  return style.escape(escapeControlCharacters(value));
}

/** A path or URL as `shown` repeats it, kept whole when the line breaks. */
function shownPath(path: string): string {
  return nowrap(shown(path));
}

export { shown, shownPath };
