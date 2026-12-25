/*
 * The phrases behind the English text a view's data holds, kept beside the data in `WeakMap`s so
 * the data holds no member beyond its own: its JSON and deep equality are the literal object's. A
 * list is its own key, so its phrases travel through a spread of the object around it. A string
 * cannot be a key, so its phrase belongs to the object and the member that hold it.
 */
import type { ViewContext } from '../output/types.js';
import { Phrase } from './phrase.js';

/**
 * The type a member of `phrasedData` has in the data it makes: a phrase is its English text, a list
 * that may hold phrases is a list of text, and every other type is unchanged.
 *
 * @public
 */
type EnglishText<Value> = Value extends Phrase
  ? string
  : Value extends readonly (infer Item)[]
    ? [Extract<Item, Phrase>] extends [never]
      ? Value
      : readonly (string | Exclude<Item, Phrase>)[]
    : Value;

/**
 * What `localizedText` answers for a member of this type: text for text, a list for a list, and
 * `undefined` for `undefined`.
 *
 * @public
 */
type LocalizedText<Value> = Value extends string
  ? string
  : Value extends readonly string[]
    ? readonly string[]
    : undefined;

/** The phrase behind each string member of an object, by the member's name. */
const memberPhrases = new WeakMap<object, ReadonlyMap<string, Phrase>>();

/** The phrases of each list, in the list's order. */
const listPhrases = new WeakMap<object, readonly Phrase[]>();

/** Keeps the phrases behind an object's string members. */
function keepPhrases(data: object, phrases: ReadonlyMap<string, Phrase>): void {
  memberPhrases.set(data, phrases);
}

/** The phrase behind an object's member while `text` still equals the phrase's English text. */
function keptPhrase(data: object, member: string, text: string): Phrase | undefined {
  const phrase = memberPhrases.get(data)?.get(member);
  return phrase?.text === text ? phrase : undefined;
}

/** A list with each phrase as its English text, its phrases kept beside it. */
function englishList(list: readonly unknown[]): readonly unknown[] {
  const english = list.map((entry) => (entry instanceof Phrase ? entry.text : entry));
  listPhrases.set(
    english,
    list.filter((entry) => entry instanceof Phrase),
  );
  return english;
}

/**
 * Makes a view's data from its members: a new object with the members of `fields` in their order,
 * where each phrase, alone or in a list, is its English text. Core keeps the phrases beside the
 * data, so `localizedText` answers them in the run's language while the data and its JSON stay
 * English. It does not look inside any other member.
 *
 * @example
 * ```ts
 * import { phrasedData, phrases } from '@loomcli/core';
 *
 * import * as notes from './notes/messages.js';
 *
 * const say = phrases('notes').module('notes', notes);
 * const status = phrasedData({ synced: false, notes: [say('checkLater')] });
 * ```
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/localization.md#translated-text-in-a-views-data
 * @public
 */
function phrasedData<Fields extends object>(
  fields: Fields,
): { [Member in keyof Fields]: EnglishText<Fields[Member]> };
function phrasedData(fields: object): object {
  const phrases = new Map<string, Phrase>();
  const data = Object.fromEntries(
    Object.entries(fields).map(([member, value]: [string, unknown]) => {
      if (value instanceof Phrase) {
        phrases.set(member, value);
        return [member, value.text];
      }
      const phrased = Array.isArray(value) && value.some((entry) => entry instanceof Phrase);
      return [member, phrased ? englishList(value) : value];
    }),
  );
  keepPhrases(data, phrases);
  return data;
}

/**
 * The text of a member of a view's data in the run's language, which a view that replaces one of
 * Loom's prints in place of the member. A string whose phrase it no longer reads, or that never had
 * one, is answered as it is, and so is each such entry of a list. The answer is not escaped: escape
 * it as you would the member.
 *
 * @example
 * ```ts
 * import { escapeControlCharacters, localizedText, override } from '@loomcli/core';
 * import { serviceStatus } from '@loomcli/plugins/service/views';
 *
 * export const statusNotes = override(serviceStatus, {
 *   render: (status, context) =>
 *     localizedText(status, 'notes', context)
 *       .map((note) => `${context.style.escape(escapeControlCharacters(note))}\n`)
 *       .join(''),
 * });
 * ```
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/localization.md#translated-text-in-a-views-data
 * @public
 */
function localizedText<
  Member extends string,
  Data extends Readonly<Partial<Record<Member, string | readonly string[] | undefined>>>,
>(data: Data, member: Member & keyof Data, context: ViewContext): LocalizedText<Data[Member]>;
function localizedText(
  data: Readonly<Record<string, string | readonly string[] | undefined>>,
  member: string,
  context: ViewContext,
): string | readonly string[] | undefined {
  const value = data[member];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value === 'string') {
    const phrase = keptPhrase(data, member, value);
    return phrase === undefined ? value : context.localize(phrase);
  }
  const phrases = listPhrases.get(value) ?? [];
  return value.map((entry) => {
    const phrase = phrases.find((candidate) => candidate.text === entry);
    return phrase === undefined ? entry : context.localize(phrase);
  });
}

export type { EnglishText, LocalizedText };
export { keepPhrases, keptPhrase, localizedText, phrasedData };
