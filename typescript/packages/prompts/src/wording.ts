/*
 * The one escape the package repeats an operator's value through in marked text.
 * `tests/message-voice.test.ts` reads this module as a message module.
 */
import { escapeControlCharacters, style } from '@loomcli/core';

/**
 * A value as marked text shows it: control characters and Loom's style delimiters escaped, so it
 * prints as it is. An issue line repeats its values through `escapeControlCharacters` alone,
 * because the view that draws the line passes the whole of it through here.
 */
function literal(text: string): string {
  return style.escape(escapeControlCharacters(text));
}

export { literal };
