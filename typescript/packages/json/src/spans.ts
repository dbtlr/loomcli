/**
 * Where the children of one container sit in a JSON text, so a caller changes one item and keeps
 * every other byte. The text is one a strict scan accepted; the read judges nothing again.
 */
import { tokenAt } from './scan.js';
import type { Token } from './scan.js';

/** One item of an array: its UTF-16 offsets, the end exclusive, and where its value starts. */
interface Item {
  readonly start: number;
  readonly value: number;
  readonly end: number;
}

/** One member of an object: its decoded name, from its name's quote to its value's end. */
interface Member extends Item {
  readonly name: string;
}

/** Where a container sits: its opening bracket, and right after its closing one. */
interface Bounds {
  readonly start: number;
  readonly end: number;
}

/** A container's children in the text's order. */
type Children = Bounds &
  (
    | { readonly kind: 'array'; readonly children: readonly Item[] }
    | { readonly kind: 'object'; readonly children: readonly Member[] }
  );

const openers = new Set(['[', '{']);
const closers = new Set([']', '}']);

/** The tokens that are not space, from an offset on, in the text's order. */
function* tokensFrom(text: string, start: number): Generator<Token> {
  let index = start;
  let token = tokenAt(text, index, 'strict');
  while (token !== undefined) {
    if (token.kind !== 'space') {
      yield token;
    }
    index += token.text.length;
    token = tokenAt(text, index, 'strict');
  }
}

const noneOpen = 0;

const endOf = (token: Token): number => token.start + token.text.length;

/** The rest of a value whose first token was read: the offset where it ends. */
function valueEnd(first: Token, tokens: Iterator<Token>): number {
  let depth = Number(openers.has(first.text));
  let end = endOf(first);
  while (depth > noneOpen) {
    const token = advance(tokens);
    depth += Number(openers.has(token.text)) - Number(closers.has(token.text));
    end = endOf(token);
  }
  return end;
}

/** The next token, which a text the scan accepted always holds inside a container. */
function advance(tokens: Iterator<Token>): Token {
  const step = tokens.next();
  if (step.done === true) {
    throw new TypeError('The children are read from a text the strict scan accepted.');
  }
  return step.value;
}

/** The child tokens of a container up to its close, each first token handed to `read`. */
function childrenOf<Child>(tokens: Iterator<Token>, read: (first: Token) => Child) {
  const children: Child[] = [];
  let token = advance(tokens);
  while (!closers.has(token.text)) {
    if (token.text !== ',') {
      children.push(read(token));
    }
    token = advance(tokens);
  }
  return { children, end: endOf(token) };
}

/**
 * The children of the container that opens at `start`, past any space there, or `undefined` when another value does. The
 * text is one `scanJson(text, 'strict')` accepted.
 */
function childrenAt(text: string, start: number): Children | undefined {
  const tokens = tokensFrom(text, start);
  const { start: opened, text: open } = advance(tokens);
  if (open === '[') {
    const read = (first: Token): Item => ({
      end: valueEnd(first, tokens),
      start: first.start,
      value: first.start,
    });
    return { ...childrenOf(tokens, read), kind: 'array', start: opened };
  }
  if (open === '{') {
    const read = (name: Token): Member => {
      advance(tokens);
      const value = advance(tokens);
      return {
        end: valueEnd(value, tokens),
        name: String(JSON.parse(name.text)),
        start: name.start,
        value: value.start,
      };
    };
    return { ...childrenOf(tokens, read), kind: 'object', start: opened };
  }
  return undefined;
}

export { childrenAt };
export type { Children, Item, Member };
