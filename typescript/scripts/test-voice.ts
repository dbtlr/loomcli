/*
 * The reader every package's voice test shares. It reads a package's message
 * modules, the files named `messages.ts` under its `src`, and its wording modules, the files named
 * `wording.ts`, with a small scanner of its own, and scans the package's other source files for the
 * gathering and outside-text checks. For a package that joins localization, the
 * reader also checks the shape and registry entries of message modules and uses Rolldown's syntax
 * parser to find value imports outside phrase makers. It builds no type-checked program.
 */
import { readdir, readFile } from 'node:fs/promises';
import { posix } from 'node:path';

import { parseSync, Visitor } from 'rolldown/utils';

/**
 * One of the checks a voice test holds over a package's sources: the four every package's test
 * holds, and the three a package that joins localization adds for export shape, imports, and
 * registry membership.
 *
 * @example
 * ```ts
 * const check: VoiceCheck = 'escaping';
 * ```
 */
type VoiceCheck =
  | 'banned-words'
  | 'escaping'
  | 'export-shape'
  | 'gathering'
  | 'message-import'
  | 'outside-text'
  | 'registry';

/**
 * One known exception: the reason it holds, and how many sites in the file have its source text.
 *
 * @example
 * ```ts
 * const pin: VoicePin = { reason: 'A declared name holds no control character.', sites: 2 };
 * ```
 */
interface VoicePin {
  readonly reason: string;
  readonly sites: number;
}

/**
 * A package's known exceptions: for each check, the files under the package's `src` that hold one,
 * by path under `src`, and in each file the source text of each excepted site with its pin.
 *
 * @example
 * ```ts
 * const exceptions: VoiceExceptions = {
 *   escaping: {
 *     'inputs/messages.ts': {
 *       '${issueSentence}': { reason: "A validator's sentence, repeated by design.", sites: 1 },
 *     },
 *   },
 * };
 * ```
 */
type VoiceExceptions = Readonly<
  Partial<Record<VoiceCheck, Readonly<Record<string, Readonly<Record<string, VoicePin>>>>>>
>;

/**
 * One site a check reports: the check, the file by path under `src`, and the site's source text.
 * The text is the literal for the banned words and gathering, the whole `${...}` for escaping, or
 * `<declaration>: <helper>` for a helper used outside a template, and
 * the member read, such as `error.message`, for outside text. A message import uses the whole
 * import or re-export statement, or the dynamic import expression.
 *
 * @example
 * ```ts
 * const site: VoiceSite = { check: 'escaping', file: 'inputs/messages.ts', text: '${name}' };
 * ```
 */
interface VoiceSite {
  readonly check: VoiceCheck;
  readonly file: string;
  readonly text: string;
}

/**
 * The routes beyond failure constructors and out calls by which one package's sentences reach an
 * operator, which the gathering check also reads: calls of the named functions, or of a named
 * member on a named receiver, such as `run.line`; assignments to the named variables or members;
 * object members by the named keys; the named error classes, such as JavaScript's own `Error`,
 * counted as failure constructors; the `return` statements inside the arguments of a call of the
 * named functions, such as the `loom` bin's `report`, which prints what its work returns, and a
 * concise arrow body that is itself one of those arguments; and each `return` statement and concise
 * arrow body inside the body of a function declared with a name in `functions`, whose returned text
 * such a call prints.
 *
 * @example
 * ```ts
 * const sinks: VoiceSinks = { assignments: ['issue'], calls: ['rpcError', 'run.line'] };
 * ```
 */
interface VoiceSinks {
  readonly assignments?: readonly string[];
  readonly calls?: readonly string[];
  readonly classes?: readonly string[];
  readonly functions?: readonly string[];
  readonly properties?: readonly string[];
  readonly returns?: readonly string[];
}

/**
 * The declarations of one package's message modules whose text is plain: a view or core's failure
 * text escapes it whole afterwards, or it never enters marked text, as a JSON note or an MCP reply
 * does not. A value in one passes the control-character escape alone, because style delimiters are
 * escaped once, later or never. In every other declaration a value passes the full escape. A file
 * maps to the names of its plain declarations, each with the reason it is plain, or to one reason
 * that covers the whole file.
 *
 * @example
 * ```ts
 * const plain: PlainText = {
 *   'format/messages.ts': "An InputError's sentence, which core escapes whole.",
 *   'skills/messages.ts': { directoryMissing: "An InputError's sentence, which core escapes whole." },
 * };
 * ```
 */
type PlainText = Readonly<Record<string, string | Readonly<Record<string, string>>>>;

/**
 * What the checks read beside the sources: the banned words, and the package's own sinks.
 *
 * @example
 * ```ts
 * const options: VoiceOptions = { banned: ['presentation'] };
 * ```
 */
interface VoiceOptions {
  readonly banned: readonly string[];
  /** The plain-text declarations of the message modules. With none, every sentence is marked text. */
  readonly plain?: PlainText;
  readonly sinks?: VoiceSinks;
  /**
   * The path under `src` of the file that declares the package's member of `MessagePackages`, for
   * a package that joins localization. With it, every export of a message module must be a string
   * constant or a function that returns `string`, with no overload, and the registry must name
   * every message module under its concept module's key. Only `phrases.ts` files import values
   * from message modules.
   */
  readonly registry?: string;
}

/** One token of TypeScript source, comments dropped. A template holds its parts. */
type Token =
  | { readonly kind: 'identifier' | 'number' | 'punctuator' | 'pattern'; readonly text: string }
  | { readonly kind: 'string'; readonly text: string; readonly value: string }
  | {
      readonly kind: 'template';
      readonly text: string;
      readonly quasis: readonly string[];
      readonly expressions: readonly Interpolation[];
    };

/** One `${...}` of a template: its source text and its tokens. */
interface Interpolation {
  readonly text: string;
  readonly tokens: readonly Token[];
}

/** Whether `/` outside a literal may open a pattern, or must open a comment. */
type ScanMode = 'message-module' | 'source';

/** The punctuators the scanner reads, longest first so each matches whole. */
const punctuators = [
  '>>>=',
  '...',
  '===',
  '!==',
  '**=',
  '<<=',
  '>>=',
  '>>>',
  '&&=',
  '||=',
  '??=',
  '=>',
  '==',
  '!=',
  '<=',
  '>=',
  '&&',
  '||',
  '??',
  '?.',
  '++',
  '--',
  '+=',
  '-=',
  '*=',
  '%=',
  '&=',
  '|=',
  '^=',
  '**',
  '<<',
  '>>',
];

/** The keywords after which a `/` opens a pattern rather than a division. */
const patternKeywords = new Set([
  'await',
  'case',
  'delete',
  'do',
  'else',
  'in',
  'instanceof',
  'new',
  'of',
  'return',
  'throw',
  'typeof',
  'void',
  'yield',
]);

/**
 * The helpers that escape control characters alone. Rule 5 accepts one around any value in plain
 * text, and in marked text only inside a style's `escape(...)`.
 */
const escapingHelpers = new Set(['escapeControlCharacters', 'quoted']);

/** The members rule 6 bars a source file from reading unless a pin covers the read. */
const outsideMembers = new Set(['cause', 'message', 'stack']);

/** The out calls the gathering check reads. */
const outCalls = new Set(['debug', 'error', 'fatal', 'info', 'print', 'success', 'trace', 'warn']);

/** The methods of `log` that take a message template as their first argument. */
const logLevels = new Set(['debug', 'error', 'fatal', 'info', 'trace', 'warn']);

/** JavaScript's own error classes, which are no failure constructor unless a package names one. */
const platformErrors = new Set([
  'AggregateError',
  'Error',
  'EvalError',
  'RangeError',
  'ReferenceError',
  'SyntaxError',
  'TypeError',
  'URIError',
]);

const identifierStart = /[\p{ID_Start}$_#]/u;
const identifierPart = /[\p{ID_Continue}$‌‍]/u;
const digit = /[0-9]/u;
const numberPart = /[\w.]/u;

/** Reads one file's tokens, keeping the offset of a `/` a message module may not hold. */
class Scanner {
  position = 0;
  readonly source: string;
  readonly mode: ScanMode;
  readonly file: string;

  constructor(source: string, mode: ScanMode, file: string) {
    this.source = source;
    this.mode = mode;
    this.file = file;
  }

  /** The tokens up to the end of the source, or up to the `}` that closes an interpolation. */
  tokens(interpolation: boolean): Token[] {
    const found: Token[] = [];
    let depth = 0;
    const { source } = this;
    while (this.position < source.length) {
      const character = source[this.position] ?? '';
      const next = source[this.position + 1] ?? '';
      if (/\s/u.test(character)) {
        this.position += 1;
      } else if (character === '/' && next === '/') {
        const end = source.indexOf('\n', this.position);
        this.position = end === -1 ? source.length : end;
      } else if (character === '/' && next === '*') {
        const end = source.indexOf('*/', this.position + 2);
        this.position = end === -1 ? source.length : end + 2;
      } else if (interpolation && character === '}' && depth === 0) {
        this.position += 1;
        return found;
      } else if (character === "'" || character === '"') {
        found.push(this.string(character));
      } else if (character === '`') {
        found.push(this.template());
      } else if (character === '/') {
        found.push(this.slash(found.at(-1)));
      } else if (identifierStart.test(character)) {
        found.push({ kind: 'identifier', text: this.run(identifierPart, 1) });
      } else if (digit.test(character) || (character === '.' && digit.test(next))) {
        found.push({ kind: 'number', text: this.run(numberPart, 1) });
      } else {
        const text = punctuators.find((candidate) => source.startsWith(candidate, this.position));
        const token: Token = { kind: 'punctuator', text: text ?? character };
        depth += token.text === '{' || token.text === '}' ? depthChange(token) : 0;
        this.position += token.text.length;
        found.push(token);
      }
    }
    if (interpolation) {
      throw new Error(`${this.file}: an interpolation is not closed.`);
    }
    return found;
  }

  /** The characters from the current one while each matches, after `skip` characters taken whole. */
  run(pattern: RegExp, skip: number): string {
    const start = this.position;
    this.position += skip;
    while (this.position < this.source.length && pattern.test(this.source[this.position] ?? '')) {
      this.position += 1;
    }
    return this.source.slice(start, this.position);
  }

  string(quote: string): Token {
    const start = this.position;
    this.position += 1;
    while (this.position < this.source.length && this.source[this.position] !== quote) {
      this.position += this.source[this.position] === '\\' ? 2 : 1;
    }
    this.position += 1;
    const text = this.source.slice(start, this.position);
    return { kind: 'string', text, value: text.slice(1, -1) };
  }

  template(): Token {
    const start = this.position;
    const quasis: string[] = [];
    const expressions: Interpolation[] = [];
    let quasi = '';
    this.position += 1;
    while (this.position < this.source.length) {
      const character = this.source[this.position] ?? '';
      if (character === '\\') {
        quasi += this.source.slice(this.position, this.position + 2);
        this.position += 2;
      } else if (character === '`') {
        this.position += 1;
        break;
      } else if (character === '$' && this.source[this.position + 1] === '{') {
        quasis.push(quasi);
        quasi = '';
        const opened = this.position;
        this.position += 2;
        const tokens = this.tokens(true);
        expressions.push({ text: this.source.slice(opened, this.position), tokens });
      } else {
        quasi += character;
        this.position += 1;
      }
    }
    quasis.push(quasi);
    return { expressions, kind: 'template', quasis, text: this.source.slice(start, this.position) };
  }

  /**
   * A `/` that opens no comment. A message module holds none, so the scanner never has to tell a
   * pattern from a quotient there. Elsewhere the token before it decides, as a JavaScript parser's
   * own lookahead-free rule does: after a value it divides, and after an operator it opens a pattern.
   */
  slash(previous: Token | undefined): Token {
    if (this.mode === 'message-module') {
      throw new Error(
        `${this.file}: a message module holds no division and no pattern, at offset ${String(this.position)}.`,
      );
    }
    if (!opensPattern(previous)) {
      const text = this.source[this.position + 1] === '=' ? '/=' : '/';
      this.position += text.length;
      return { kind: 'punctuator', text };
    }
    const start = this.position;
    let inClass = false;
    this.position += 1;
    while (this.position < this.source.length) {
      const character = this.source[this.position];
      if (character === '\\') {
        this.position += 2;
      } else {
        this.position += 1;
        if (character === '[') {
          inClass = true;
        } else if (character === ']') {
          inClass = false;
        } else if (character === '/' && !inClass) {
          break;
        }
      }
    }
    this.run(/[a-z]/u, 0);
    return { kind: 'pattern', text: this.source.slice(start, this.position) };
  }
}

/** Whether a `/` after this token opens a pattern. */
function opensPattern(previous: Token | undefined): boolean {
  if (previous === undefined) {
    return true;
  }
  if (previous.kind === 'punctuator') {
    // A closing bracket ends a value, and so does a postfix `++` or `--`, so a `/` after one divides.
    return ![')', ']', '}', '++', '--'].includes(previous.text);
  }
  return previous.kind === 'identifier' && patternKeywords.has(previous.text);
}

/** Whether one token is the punctuator `text`. */
function is(token: Token | undefined, text: string): boolean {
  return token?.kind === 'punctuator' && token.text === text;
}

/** Whether one token is the identifier `text`. */
function named(token: Token | undefined, text?: string): boolean {
  return token?.kind === 'identifier' && (text === undefined || token.text === text);
}

/** How one punctuator changes the bracket depth. */
function depthChange(token: Token): number {
  if (token.kind !== 'punctuator') {
    return 0;
  }
  if (['(', '[', '{'].includes(token.text)) {
    return 1;
  }
  return [')', ']', '}'].includes(token.text) ? -1 : 0;
}

/** The index of the bracket that closes the one at `open`, or the last index when none does. */
function closing(tokens: readonly Token[], open: number): number {
  let depth = 0;
  for (let index = open; index < tokens.length; index += 1) {
    const token = tokens[index];
    depth += token === undefined ? 0 : depthChange(token);
    if (depth === 0) {
      return index;
    }
  }
  return tokens.length - 1;
}

/** The tokens split at each comma outside brackets. */
function splitTopLevel(tokens: readonly Token[], separators: readonly string[]): Token[][] {
  const parts: Token[][] = [[]];
  let depth = 0;
  for (const token of tokens) {
    if (depth === 0 && token.kind === 'punctuator' && separators.includes(token.text)) {
      parts.push([]);
    } else {
      depth += depthChange(token);
      parts.at(-1)?.push(token);
    }
  }
  return parts.filter((part) => part.length > 0);
}

/** Whether the tokens are exactly the type `number`. */
function isNumberType(tokens: readonly Token[]): boolean {
  return tokens.length === 1 && named(tokens[0], 'number');
}

/** The members an inline object type declares as `number`. */
function numberMembers(tokens: readonly Token[]): Set<string> {
  const numbers = new Set<string>();
  for (const member of splitTopLevel(tokens, [';', ','])) {
    const parts = named(member[0], 'readonly') ? member.slice(1) : member;
    const colon = parts.findIndex((token) => is(token, ':'));
    const [name] = parts;
    if (name?.kind === 'identifier' && colon !== -1 && isNumberType(parts.slice(colon + 1))) {
      numbers.add(name.text);
    }
  }
  return numbers;
}

/**
 * The parameters of one parameter list that are numbers: one declared `name: number`, and one
 * destructured from an object whose inline type declares its member as `number`.
 */
function numberParameters(tokens: readonly Token[]): Set<string> {
  const numbers = new Set<string>();
  for (const parameter of splitTopLevel(tokens, [','])) {
    const [first, second] = parameter;
    if (first?.kind === 'identifier') {
      const colon = is(second, '?') ? 2 : 1;
      if (is(parameter[colon], ':') && isNumberType(parameter.slice(colon + 1))) {
        numbers.add(first.text);
      }
    } else if (is(first, '{')) {
      const end = closing(parameter, 0);
      const typed = parameter.slice(end + 1);
      const members =
        is(typed[0], ':') && is(typed[1], '{') ? numberMembers(typed.slice(2, -1)) : [];
      for (const element of splitTopLevel(parameter.slice(1, end), [','])) {
        const local = is(element[1], ':') ? element[2] : element[0];
        const [key] = element;
        if (key?.kind === 'identifier' && local?.kind === 'identifier') {
          if ([...members].includes(key.text)) {
            numbers.add(local.text);
          }
        }
      }
    }
  }
  return numbers;
}

/** One module-level declaration of a message module, by the range of tokens it spans. */
interface Declaration {
  readonly name: string;
  readonly start: number;
  readonly end: number;
  readonly callable: boolean;
  readonly alias: string | undefined;
  readonly numbers: ReadonlySet<string>;
}

/** The keywords that open a module-level declaration. */
const declarationKeywords = new Set([
  'class',
  'const',
  'function',
  'import',
  'interface',
  'let',
  'type',
  'var',
]);

/** The start of every module-level declaration, by token index. */
function declarationStarts(tokens: readonly Token[]): number[] {
  const starts: number[] = [];
  let depth = 0;
  tokens.forEach((token, index) => {
    const previous = tokens[index - 1];
    if (
      depth === 0 &&
      token.kind === 'identifier' &&
      declarationKeywords.has(token.text) &&
      !is(previous, '.') &&
      !is(previous, '?.') &&
      named(tokens[index + 1])
    ) {
      starts.push(index);
    }
    depth += depthChange(token);
  });
  return starts;
}

/** What one declaration binds: a function with its number parameters, an alias, or a value. */
function declarationOf(tokens: readonly Token[], start: number, end: number): Declaration {
  const keyword = tokens[start];
  const name = tokens[start + 1]?.text ?? '';
  const base = { alias: undefined, callable: false, end, name, numbers: new Set<string>(), start };
  const parameters = (open: number): Declaration => ({
    ...base,
    callable: true,
    numbers: numberParameters(tokens.slice(open + 1, closing(tokens, open))),
  });
  if (named(keyword, 'function')) {
    const open = tokens.findIndex((token, index) => index > start && is(token, '('));
    return parameters(open);
  }
  if (!named(keyword, 'const') && !named(keyword, 'let') && !named(keyword, 'var')) {
    return base;
  }
  let value = start + 2;
  while (value < end && !is(tokens[value], '=')) {
    value += 1;
  }
  value += named(tokens[value + 1], 'async') ? 2 : 1;
  const first = tokens[value];
  if (named(first, 'function')) {
    return parameters(value + 1);
  }
  if (is(first, '(')) {
    const close = closing(tokens, value);
    const arrow = tokens.slice(close + 1, end).findIndex((token) => is(token, '=>'));
    return arrow === -1 ? base : parameters(value);
  }
  if (named(first) && is(tokens[value + 1], '=>')) {
    return { ...base, callable: true };
  }
  const alias = named(first) && value + 1 >= end - (is(tokens[end - 1], ';') ? 1 : 0);
  return alias ? { ...base, alias: first?.text } : base;
}

/** One name a message module imports from another: what the other exports, and its local name. */
interface MessageImport {
  readonly imported: string;
  readonly local: string;
  readonly path: string;
}

/** The names a message module imports from another message module of its package. */
function messageImports(tokens: readonly Token[]): MessageImport[] {
  const imports: MessageImport[] = [];
  tokens.forEach((token, index) => {
    if (!named(token, 'import')) {
      return;
    }
    const open = tokens.findIndex((candidate, at) => at > index && is(candidate, '{'));
    const from = tokens.findIndex((candidate, at) => at > index && named(candidate, 'from'));
    const path = tokens[from + 1];
    if (
      open === -1 ||
      from < open ||
      path?.kind !== 'string' ||
      !(path.value.endsWith('messages.js') || path.value.endsWith('wording.js'))
    ) {
      return;
    }
    for (const specifier of splitTopLevel(tokens.slice(open + 1, closing(tokens, open)), [','])) {
      const [imported] = specifier;
      const local = specifier.at(-1);
      if (local?.kind === 'identifier' && imported !== undefined && !named(imported, 'type')) {
        imports.push({ imported: imported.text, local: local.text, path: path.value });
      }
    }
  });
  return imports;
}

/** What rule 5 reads about one message module: its callables and its declarations' ranges. */
interface ModuleScope {
  readonly callables: ReadonlySet<string>;
  readonly declarations: readonly Declaration[];
}

/** The modifiers that open a declaration before its keyword. */
const modifiers = new Set(['async', 'declare', 'default', 'export']);

/** Where one declaration's range ends: before the next one's keyword and its modifiers. */
function rangeEnd(tokens: readonly Token[], next: number): number {
  let end = next;
  while (end > 0 && named(tokens[end - 1]) && modifiers.has(tokens[end - 1]?.text ?? '')) {
    end -= 1;
  }
  return end;
}

function moduleScope(tokens: readonly Token[]): ModuleScope {
  const starts = declarationStarts(tokens);
  const declarations = starts.map((start, index) =>
    declarationOf(tokens, start, rangeEnd(tokens, starts[index + 1] ?? tokens.length)),
  );
  const callables = new Set([
    ...messageImports(tokens).map(({ local }) => local),
    ...declarations.filter((declaration) => declaration.callable).map(({ name }) => name),
  ]);
  for (const declaration of declarations) {
    const { alias } = declaration;
    if (alias !== undefined && (callables.has(alias) || escapingHelpers.has(alias))) {
      callables.add(declaration.name);
    }
  }
  return { callables, declarations };
}

/** The tokens without the parentheses that wrap all of them. */
function unwrapped(tokens: readonly Token[]): readonly Token[] {
  let inner = tokens;
  while (is(inner[0], '(') && closing(inner, 0) === inner.length - 1) {
    inner = inner.slice(1, -1);
  }
  return inner;
}

/** The two branches of a conditional expression, or `undefined` when the tokens hold none. */
function branches(tokens: readonly Token[]): [Token[], Token[]] | undefined {
  let depth = 0;
  let question = -1;
  let nested = 0;
  for (const [index, token] of tokens.entries()) {
    if (depth === 0 && is(token, '?')) {
      if (question === -1) {
        question = index;
      } else {
        nested += 1;
      }
    } else if (depth === 0 && question !== -1 && is(token, ':')) {
      if (nested === 0) {
        return [tokens.slice(question + 1, index), tokens.slice(index + 1)];
      }
      nested -= 1;
    }
    depth += depthChange(token);
  }
  return undefined;
}

/** Whether the tokens are one call of `callee` whose parentheses close at the last token. */
function callOf(tokens: readonly Token[], callee: number): boolean {
  return is(tokens[callee + 1], '(') && closing(tokens, callee + 1) === tokens.length - 1;
}

/** Whether one receiver is a style: a name `style`, or one that ends in `Style`. */
function isStyle(token: Token | undefined): boolean {
  return token?.kind === 'identifier' && (token.text === 'style' || token.text.endsWith('Style'));
}

/**
 * Whether the receiver that ends at `end` is a `log`: the name `log` itself, which a member such as
 * `context.log` also ends in, or a `.with(...)` call on one, which can chain.
 */
function isLogReceiver(tokens: readonly Token[], end: number): boolean {
  const token = tokens[end];
  if (named(token, 'log')) {
    return true;
  }
  if (!is(token, ')')) {
    return false;
  }
  let depth = 0;
  for (let index = end; index >= 0; index -= 1) {
    const candidate = tokens[index];
    depth -= candidate === undefined ? 0 : depthChange(candidate);
    if (depth === 0) {
      return (
        named(tokens[index - 1], 'with') &&
        (is(tokens[index - 2], '.') || is(tokens[index - 2], '?.')) &&
        isLogReceiver(tokens, index - 3)
      );
    }
  }
  return false;
}

/** Whether an interpolation repeats a value only as rule 5 allows. */
function escapes(
  expression: readonly Token[],
  scope: ModuleScope,
  numbers: ReadonlySet<string>,
): boolean {
  const tokens = unwrapped(expression);
  const split = branches(tokens);
  if (split) {
    return split.every((branch) => escapes(branch, scope, numbers));
  }
  const [first] = tokens;
  if (tokens.length === 1) {
    return (
      first?.kind === 'string' ||
      first?.kind === 'template' ||
      (first?.kind === 'identifier' && numbers.has(first.text))
    );
  }
  if (first?.kind !== 'identifier') {
    return false;
  }
  if (callOf(tokens, 0)) {
    if (first.text === 'String') {
      const argument = tokens.slice(2, -1);
      return argument.length === 1 && named(argument[0]) && numbers.has(argument[0]?.text ?? '');
    }
    return escapingHelpers.has(first.text) || scope.callables.has(first.text);
  }
  const helper = tokens[4];
  return (
    isStyle(first) &&
    is(tokens[1], '.') &&
    named(tokens[2], 'escape') &&
    callOf(tokens, 2) &&
    helper?.kind === 'identifier' &&
    escapingHelpers.has(helper.text) &&
    callOf(tokens.slice(0, -1), 4)
  );
}

/**
 * Every template among the tokens, nested ones included, in source order, except a template inside
 * an escaping helper's arguments, which the helper escapes whole.
 */
function* templates(tokens: readonly Token[]): Generator<Token & { kind: 'template' }> {
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (
      token?.kind === 'identifier' &&
      escapingHelpers.has(token.text) &&
      is(tokens[index + 1], '(')
    ) {
      index = closing(tokens, index + 1);
    } else if (token?.kind === 'template') {
      yield token;
      for (const expression of token.expressions) {
        yield* templates(expression.tokens);
      }
    }
  }
}

/** Every string and template literal among the tokens, nested ones included. */
function* literals(tokens: readonly Token[]): Generator<Token> {
  for (const token of tokens) {
    if (token.kind === 'string') {
      yield token;
    } else if (token.kind === 'template') {
      yield token;
      for (const expression of token.expressions) {
        yield* literals(expression.tokens);
      }
    }
  }
}

/** The literal text of one literal: a string's value, or a template's text between interpolations. */
function literalText(token: Token): string {
  if (token.kind === 'string') {
    return token.value;
  }
  return token.kind === 'template' ? token.quasis.join('') : '';
}

function escapeForPattern(text: string): string {
  return text.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);
}

/** The banned-words sites of one message module: each literal that holds a banned word. */
function bannedSites(tokens: readonly Token[], banned: readonly string[]): string[] {
  const patterns = banned.map(
    (word) => new RegExp(`(?<![\\p{L}\\p{N}_])${escapeForPattern(word)}`, 'iu'),
  );
  return [...literals(tokens)]
    .filter((token) => patterns.some((pattern) => pattern.test(literalText(token))))
    .map((token) => token.text);
}

/** The escaping sites of one message module: each interpolation rule 5 does not allow. */
function escapingSites(tokens: readonly Token[]): string[] {
  const scope = moduleScope(tokens);
  const sites: string[] = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (
      token?.kind === 'identifier' &&
      escapingHelpers.has(token.text) &&
      is(tokens[index + 1], '(')
    ) {
      // A template among an escaping helper's arguments is escaped whole, as `templates` reads it.
      index = closing(tokens, index + 1);
    } else if (token?.kind === 'template') {
      const holder = scope.declarations.find(({ end, start }) => index >= start && index < end);
      const numbers = holder?.numbers ?? new Set<string>();
      for (const template of templates([token])) {
        for (const expression of template.expressions) {
          if (!escapes(expression.tokens, scope, numbers)) {
            sites.push(expression.text);
          }
        }
      }
    }
  }
  return sites;
}

/** The plain-text names of one message module: every name when one reason covers the file. */
function isPlain(plain: PlainText, file: string, name: string): boolean {
  const listed = plain[file];
  return typeof listed === 'string' || (listed !== undefined && Object.hasOwn(listed, name));
}

/**
 * The names in one message module that escape control characters alone: the helpers, an alias of
 * one, a plain-text declaration of the module, and one it imports from another message module.
 */
function controlOnlyNames(
  tokens: readonly Token[],
  file: string,
  plain: PlainText,
): ReadonlySet<string> {
  const names = new Set(escapingHelpers);
  for (const { imported, local, path } of messageImports(tokens)) {
    if (isPlain(plain, posix.join(posix.dirname(file), path.replace(/\.js$/u, '.ts')), imported)) {
      names.add(local);
    }
  }
  for (const { alias, callable, name } of moduleScope(tokens).declarations) {
    if ((callable && isPlain(plain, file, name)) || (alias !== undefined && names.has(alias))) {
      names.add(name);
    }
  }
  return names;
}

/** Whether the token at `index` is the first argument of a style's `escape(...)`. */
function isStyleEscaped(tokens: readonly Token[], index: number): boolean {
  return (
    is(tokens[index - 1], '(') &&
    named(tokens[index - 2], 'escape') &&
    is(tokens[index - 3], '.') &&
    isStyle(tokens[index - 4])
  );
}

/**
 * Each use of a control-only name among the tokens that no style's `escape(...)` holds: the whole
 * `${...}` for one in a template, and `owner: name` for one elsewhere, such as in a `map` callback.
 */
function controlOnlyUses(
  tokens: readonly Token[],
  names: ReadonlySet<string>,
  owner: string,
): string[] {
  const uses: string[] = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token?.kind === 'template') {
      for (const { text, tokens: inner } of token.expressions) {
        const found = controlOnlyUses(inner, names, '');
        uses.push(...found.map((use) => (use.startsWith('$') ? use : text)));
      }
    } else if (
      token?.kind === 'identifier' &&
      names.has(token.text) &&
      !is(tokens[index - 1], '.') &&
      !isStyleEscaped(tokens, index)
    ) {
      uses.push(`${owner}: ${token.text}`);
      // The helper escapes its arguments whole, so a use among them is the same site.
      index = is(tokens[index + 1], '(') ? closing(tokens, index + 1) : index;
    }
  }
  return uses;
}

/**
 * The marked-text sites of one message module: each value a declaration that is not plain text
 * passes through the control-character escape alone, and each name the plain text lists that
 * declares no such sentence.
 */
function markedTextSites(tokens: readonly Token[], file: string, plain: PlainText): string[] {
  const names = controlOnlyNames(tokens, file, plain);
  const used = new Set<string>();
  const sites: string[] = [];
  for (const { alias, end, name, start } of moduleScope(tokens).declarations) {
    // The last declaration's range runs on to the module's `export { ... }` list.
    const range = tokens.slice(start + 2, end);
    const exported = range.findIndex(
      (token, at) => named(token, 'export') && is(range[at + 1], '{'),
    );
    const body = exported === -1 ? range : range.slice(0, exported);
    // An alias escapes nothing itself; each use of it is the site.
    const uses = alias === undefined ? controlOnlyUses(body, names, name) : [];
    if (isPlain(plain, file, name)) {
      used.add(uses.length > 0 ? name : '');
    } else {
      sites.push(...uses);
    }
  }
  const listed = plain[file];
  const stale = typeof listed === 'object' ? Object.keys(listed) : [];
  return [
    ...sites,
    ...stale.filter((name) => !used.has(name)).map((name) => `${name} (plain text for no value)`),
  ];
}

/** The out calls of one source file that pass a value through the control-character escape alone. */
function laneSites(tokens: readonly Token[]): string[] {
  return tokens.flatMap((token, index) => {
    const isLane =
      token.kind === 'identifier' &&
      outCalls.has(token.text) &&
      is(tokens[index - 1], '.') &&
      is(tokens[index + 1], '(') &&
      !isStyle(tokens[index - 2]) &&
      !isLogReceiver(tokens, index - 2);
    return isLane
      ? controlOnlyUses(
          tokens.slice(index + 2, closing(tokens, index + 1)),
          escapingHelpers,
          `.${token.text}(...)`,
        )
      : [];
  });
}

/**
 * The outside-text sites among the tokens: each read of a member rule 6 bars, by a dot, an optional
 * chain, or a bracket with a string literal. A plain assignment to such a member, such as
 * `this.cause = cause`, writes it and reads nothing, so it is no site.
 */
function outsideSites(tokens: readonly Token[]): string[] {
  const sites: string[] = [];
  tokens.forEach((token, index) => {
    const previous = tokens[index - 1];
    const receiver = previous?.kind === 'identifier' ? previous.text : '';
    const member = tokens[index + 1];
    if (
      (is(token, '.') || is(token, '?.')) &&
      named(member) &&
      outsideMembers.has(member?.text ?? '') &&
      !is(tokens[index + 2], '=')
    ) {
      sites.push(`${receiver}${token.text}${member?.text ?? ''}`);
    }
    const closer = tokens[index + 2];
    // A bracket after a value or an optional chain reads a member; elsewhere it opens an array.
    const afterValue = !opensPattern(previous) || is(previous, '?.');
    if (
      is(token, '[') &&
      afterValue &&
      member?.kind === 'string' &&
      outsideMembers.has(member.value) &&
      is(closer, ']') &&
      !is(tokens[index + 3], '=')
    ) {
      sites.push(`${receiver}${token.text}${member.text}]`);
    }
    if (token.kind === 'template') {
      for (const expression of token.expressions) {
        sites.push(...outsideSites(expression.tokens));
      }
    }
  });
  return sites;
}

/** The literal sentences among one sink's tokens, outside any bracket: a literal whose text holds a space. */
function sentences(tokens: readonly Token[]): string[] {
  const found: string[] = [];
  let depth = 0;
  for (const token of tokens) {
    if (depth === 0 && (token.kind === 'string' || token.kind === 'template')) {
      const inner =
        token.kind === 'template'
          ? token.expressions.flatMap((expression) => sentences(expression.tokens))
          : [];
      if (literalText(token).includes(' ') || inner.length > 0) {
        found.push(token.text);
      }
    }
    depth += depthChange(token);
  }
  return found;
}

/**
 * The literal sentences a run of tokens returns: a `return` value or a concise arrow body. In a
 * call's arguments, `own` counts a concise arrow only outside any bracket, so it is the argument
 * itself and not an arrow nested in it. In a named function's body, `every` counts each concise
 * arrow, because an arrow nested in brackets there, such as a `map` callback, builds returned text.
 */
function returnedSentences(tokens: readonly Token[], arrows: 'every' | 'own'): string[] {
  let depth = 0;
  return tokens.flatMap((token, at) => {
    const counts = arrows === 'every' || depth === 0;
    depth += depthChange(token);
    if (named(token, 'return') || (counts && is(token, '=>') && !is(tokens[at + 1], '{'))) {
      return sentences(valueAfter(tokens, at + 1));
    }
    return [];
  });
}

/** Whether a `{` after a function's parameters opens its body, not an object type of its return type. */
function opensBody(tokens: readonly Token[], at: number): boolean {
  const before = tokens[at - 1];
  return (
    is(tokens[at], '{') &&
    !(before?.kind === 'punctuator' && [':', '<', '|', '&', ',', '('].includes(before.text))
  );
}

/**
 * The tokens of the body of the function a name at `index` declares, either `function name(...) {}`
 * or `name = (...) => ...`, or none when the name declares neither.
 */
function bodyDeclaredAt(tokens: readonly Token[], index: number): readonly Token[] {
  const next = tokens[index + 1];
  if (named(tokens[index - 1], 'function') && is(next, '(')) {
    const open = tokens.findIndex(
      (candidate, at) =>
        at > closing(tokens, index + 1) && is(candidate, '{') && opensBody(tokens, at),
    );
    return open === -1 ? [] : tokens.slice(open + 1, closing(tokens, open));
  }
  if (is(next, '=')) {
    const arrow = tokens.findIndex(
      (candidate, at) => at > index && (is(candidate, '=>') || is(candidate, ';')),
    );
    if (arrow === -1 || !is(tokens[arrow], '=>')) {
      return [];
    }
    return is(tokens[arrow + 1], '{')
      ? tokens.slice(arrow + 2, closing(tokens, arrow + 1))
      : tokens.slice(arrow, arrow + 1 + valueAfter(tokens, arrow + 1).length);
  }
  return [];
}

/** The tokens of an assigned or member value: up to the comma, semicolon, or bracket that ends it. */
function valueAfter(tokens: readonly Token[], start: number): readonly Token[] {
  let depth = 0;
  for (let index = start; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token === undefined) {
      break;
    }
    if (depth === 0 && (is(token, ',') || is(token, ';'))) {
      return tokens.slice(start, index);
    }
    depth += depthChange(token);
    if (depth < 0) {
      return tokens.slice(start, index);
    }
  }
  return tokens.slice(start);
}

/** The token ranges of every class that extends a class whose name ends in `Error`. */
function failureClassBodies(tokens: readonly Token[]): [number, number][] {
  const bodies: [number, number][] = [];
  tokens.forEach((token, index) => {
    if (!named(token, 'class') || is(tokens[index - 1], '.')) {
      return;
    }
    const open = tokens.findIndex((candidate, at) => at > index && is(candidate, '{'));
    const heading = tokens.slice(index, open);
    const base = heading[heading.findIndex((candidate) => named(candidate, 'extends')) + 1];
    if (
      open !== -1 &&
      named(heading.at(1)) &&
      base?.kind === 'identifier' &&
      base.text.endsWith('Error') &&
      heading.some((candidate) => named(candidate, 'extends'))
    ) {
      bodies.push([open, closing(tokens, open)]);
    }
  });
  return bodies;
}

/** The literal sentence a same-file `const` named `name` holds, which a log call can pass by name. */
function constSentences(tokens: readonly Token[], name: string): string[] {
  const at = tokens.findIndex(
    (token, index) =>
      named(token, name) && named(tokens[index - 1], 'const') && is(tokens[index + 1], '='),
  );
  return at === -1 ? [] : sentences(valueAfter(tokens, at + 2));
}

/** The gathering sites of one source file that is not a message module. */
function gatheringSites(tokens: readonly Token[], sinks: VoiceSinks): string[] {
  const classes = new Set<string>(sinks.classes);
  const calls = new Set<string>(sinks.calls);
  const assignments = new Set(['message', ...(sinks.assignments ?? [])]);
  const properties = new Set<string>(sinks.properties);
  const returns = new Set<string>(sinks.returns);
  const functions = new Set<string>(sinks.functions);
  const bodies = failureClassBodies(tokens);
  const sites: string[] = [];
  const argumentsAt = (open: number) => sentences(tokens.slice(open + 1, closing(tokens, open)));
  const returnedAt = (open: number) =>
    returnedSentences(tokens.slice(open + 1, closing(tokens, open)), 'own');
  tokens.forEach((token, index) => {
    const previous = tokens[index - 1];
    const next = tokens[index + 1];
    const member = is(previous, '.') || is(previous, '?.');
    if (named(token, 'new') && named(next) && is(tokens[index + 2], '(')) {
      const name = next?.text ?? '';
      if (classes.has(name) || (name.endsWith('Error') && !platformErrors.has(name))) {
        sites.push(...argumentsAt(index + 2));
      }
    } else if (named(token, 'super') && is(next, '(')) {
      if (bodies.some(([start, end]) => index > start && index < end)) {
        sites.push(...argumentsAt(index + 1));
      }
    } else if (token.kind === 'identifier' && is(next, '(') && !named(previous, 'function')) {
      const receiver = tokens[index - 2];
      const logCall = member && logLevels.has(token.text) && isLogReceiver(tokens, index - 2);
      const outCall =
        member &&
        outCalls.has(token.text) &&
        !isStyle(receiver) &&
        !isLogReceiver(tokens, index - 2);
      if (logCall) {
        // A log site is a log level method's message template, which -v shows the operator.
        // A literal sentence there belongs in a message module.
        const first = splitTopLevel(tokens.slice(index + 2, closing(tokens, index + 1)), [','])[0];
        // A bare identifier bound in this file to a literal sentence is the same site.
        const [only] = first ?? [];
        const bare =
          first?.length === 1 && only?.kind === 'identifier'
            ? constSentences(tokens, only.text)
            : [];
        sites.push(...sentences(first ?? []), ...bare);
      }
      const memberCall =
        member && receiver?.kind === 'identifier' && calls.has(`${receiver.text}.${token.text}`);
      if (outCall || memberCall || (!member && calls.has(token.text))) {
        sites.push(...argumentsAt(index + 1));
      }
      if (!member && returns.has(token.text)) {
        sites.push(...returnedAt(index + 1));
      }
    } else if (token.kind === 'identifier' && is(next, '=')) {
      const assigned = token.text === 'message' ? member : true;
      if (assigned && assignments.has(token.text)) {
        sites.push(...sentences(valueAfter(tokens, index + 2)));
      }
    } else if (
      token.kind === 'identifier' &&
      is(next, ':') &&
      properties.has(token.text) &&
      (is(previous, '{') || is(previous, ','))
    ) {
      sites.push(...sentences(valueAfter(tokens, index + 2)));
    }
    if (token.kind === 'identifier' && functions.has(token.text)) {
      sites.push(...returnedSentences(bodyDeclaredAt(tokens, index), 'every'));
    }
    if (token.kind === 'template') {
      for (const expression of token.expressions) {
        sites.push(...gatheringSites(expression.tokens, sinks));
      }
    }
  });
  return sites;
}

/** Whether one path under `src` names a message module, whose exports are sentences. */
function isSentenceModule(path: string): boolean {
  return path === 'messages.ts' || path.endsWith('/messages.ts');
}

/**
 * Whether one path under `src` names a module the voice checks read as a message module: a message
 * module, or a wording module, which holds phrasing the sentences compose.
 */
function isMessageModule(path: string): boolean {
  return isSentenceModule(path) || path === 'wording.ts' || path.endsWith('/wording.ts');
}

/** The value imports and re-exports of a message module in one source file. */
function messageImportSites(file: string, source: string): string[] {
  const sites: string[] = [];
  const add = (node: { start: number; end: number }, path: string | undefined) => {
    if (path !== undefined && posix.basename(path) === 'messages.js') {
      sites.push(source.slice(node.start, node.end));
    }
  };
  const visitor = new Visitor({
    ExportAllDeclaration(node) {
      if (node.exportKind !== 'type') {
        add(node, node.source.value);
      }
    },
    ExportNamedDeclaration(node) {
      if (
        node.exportKind !== 'type' &&
        (node.specifiers.length === 0 ||
          node.specifiers.some((specifier) => specifier.exportKind !== 'type'))
      ) {
        add(node, node.source?.value);
      }
    },
    ImportDeclaration(node) {
      if (
        node.importKind !== 'type' &&
        (node.specifiers.length === 0 ||
          node.specifiers.some(
            (specifier) => specifier.type !== 'ImportSpecifier' || specifier.importKind !== 'type',
          ))
      ) {
        add(node, node.source.value);
      }
    },
    ImportExpression(node) {
      const path = node.source;
      if (path.type === 'Literal' && typeof path.value === 'string') {
        add(node, path.value);
      } else if (path.type === 'TemplateLiteral' && path.expressions.length === 0) {
        add(node, path.quasis[0]?.value.cooked ?? undefined);
      }
    },
  });
  visitor.visit(parseSync(file, source).program);
  return sites;
}

/** Every name one module exports as a value, with the local name that declares it. */
function exportedValues(tokens: readonly Token[]): { local: string; exported: string }[] {
  const names: { local: string; exported: string }[] = [];
  let depth = 0;
  tokens.forEach((token, index) => {
    const next = tokens[index + 1];
    if (depth === 0 && named(token, 'export')) {
      if (is(next, '{')) {
        const close = closing(tokens, index + 1);
        for (const specifier of splitTopLevel(tokens.slice(index + 2, close), [','])) {
          const [local, second] = specifier;
          // An inline type specifier, as in `export { type Member }`, exports a type.
          const inlineType =
            named(local, 'type') && second?.kind === 'identifier' && !named(second, 'as');
          const exported = specifier.at(-1);
          if (!inlineType && local?.kind === 'identifier' && exported?.kind === 'identifier') {
            names.push({ exported: exported.text, local: local.text });
          }
        }
      } else if (named(next, 'function') || named(next, 'const')) {
        const name = tokens[index + 2]?.text ?? '';
        names.push({ exported: name, local: name });
      }
    }
    depth += depthChange(token);
  });
  return names;
}

/** Whether a parameter list's close is followed by the return type `string` and then `follows`. */
function returnsString(tokens: readonly Token[], close: number, follows: string): boolean {
  return (
    is(tokens[close + 1], ':') &&
    named(tokens[close + 2], 'string') &&
    is(tokens[close + 3], follows)
  );
}

/**
 * Whether one declaration has the shape of a sentence: a function that declares the return type
 * `string`, or a constant whose value is one string or template literal, or an arrow function that
 * declares the return type `string`.
 */
function sentenceShape(tokens: readonly Token[], start: number): boolean {
  const keyword = tokens[start];
  if (named(keyword, 'function')) {
    const open = tokens.findIndex((token, at) => at > start && is(token, '('));
    return open !== -1 && returnsString(tokens, closing(tokens, open), '{');
  }
  if (!named(keyword, 'const')) {
    return false;
  }
  let at = start + 2;
  if (is(tokens[at], ':')) {
    if (!named(tokens[at + 1], 'string')) {
      return false;
    }
    at += 2;
  }
  if (!is(tokens[at], '=')) {
    return false;
  }
  const value = valueAfter(tokens, at + 1);
  const [first] = value;
  if (value.length === 1) {
    return first?.kind === 'string' || first?.kind === 'template';
  }
  return is(first, '(') && returnsString(value, closing(value, 0), '=>');
}

/**
 * The top-level exports a message module may not hold at all: any `export` not followed by `{`,
 * `function`, `const`, `type`, or `interface`, read as its exported name with the form after it, as
 * in `Reader (class)`, `* (export *)`, or `default (export default)`, and a specifier exported as
 * `default` in an `export { }` list.
 */
function unsentenceExports(tokens: readonly Token[]): string[] {
  const allowed = new Set(['const', 'function', 'interface', 'type']);
  const sites: string[] = [];
  let depth = 0;
  tokens.forEach((token, index) => {
    const next = tokens[index + 1];
    if (depth === 0 && named(token, 'export') && is(next, '{')) {
      // A specifier exported as `default` is the default export in another spelling.
      const close = closing(tokens, index + 1);
      for (const specifier of splitTopLevel(tokens.slice(index + 2, close), [','])) {
        if (specifier.length > 1 && named(specifier.at(-1), 'default')) {
          sites.push('default (export { as default })');
        }
      }
    } else if (depth === 0 && named(token, 'export') && next !== undefined) {
      if (is(next, '*')) {
        sites.push('* (export *)');
      } else if (named(next, 'default')) {
        sites.push('default (export default)');
      } else if (next.kind === 'identifier' && !allowed.has(next.text)) {
        // A modifier such as `async` or `declare` comes before the keyword that names the form.
        const modified = ['async', 'abstract', 'declare'].includes(next.text);
        const form = modified ? (tokens[index + 2]?.text ?? next.text) : next.text;
        const name = tokens[index + (modified ? 3 : 2)]?.text ?? '';
        sites.push(`${name} (${modified ? `${next.text} ${form}` : form})`);
      }
    }
    depth += depthChange(token);
  });
  return sites;
}

/**
 * The export-shape sites of one message module: each export that is not one declaration of a
 * sentence's shape, read by its exported name, with `(overloaded)` after a function declared more
 * than once and `(not declared here)` after a name the module does not declare.
 */
function exportShapeSites(tokens: readonly Token[]): string[] {
  const starts = declarationStarts(tokens);
  const sites: string[] = unsentenceExports(tokens);
  for (const { exported, local } of exportedValues(tokens)) {
    const declared = starts.filter((start) => tokens[start + 1]?.text === local);
    const [only] = declared;
    if (only === undefined) {
      sites.push(`${exported} (not declared here)`);
    } else if (declared.length > 1) {
      sites.push(`${exported} (overloaded)`);
    } else if (!sentenceShape(tokens, only)) {
      sites.push(exported);
    }
  }
  return sites;
}

/** The key a message module takes in its package's registry: its folder's name, or `common`. */
function moduleKey(path: string): string {
  const folder = posix.dirname(path);
  return folder === '.' ? 'common' : posix.basename(folder);
}

/**
 * The modules one registry names outside its comments, each with its key: a member typed
 * `typeof import('<path>')`, or `typeof <name>` over a namespace import of `<path>`, the path
 * relative to the registry's file.
 */
function registryEntries(text: string, registry: string): { key: string; module: string }[] {
  // A comment, such as a doc comment's example, names no module of the registry.
  const source = text.replaceAll(/\/\*[\s\S]*?\*\//gu, '').replaceAll(/\/\/.*$/gmu, '');
  const resolved = (path: string) =>
    posix.normalize(posix.join(posix.dirname(registry), path)).replace(/\.js$/u, '.ts');
  const namespaces = new Map(
    [
      ...source.matchAll(/import\s+type\s+\*\s+as\s+(?<name>[\w$]+)\s+from\s+'(?<path>[^']+)'/gu),
    ].map((match) => [match.groups?.name ?? '', match.groups?.path ?? '']),
  );
  return [
    ...source.matchAll(
      /(?<key>[\w$]+|'[^']+')\s*:\s*typeof\s+(?:import\('(?<path>[^']+)'\)|(?<name>[\w$]+))/gu,
    ),
  ].flatMap((match) => {
    const path = match.groups?.path ?? namespaces.get(match.groups?.name ?? '');
    const key = (match.groups?.key ?? '').replaceAll("'", '');
    return path === undefined ? [] : [{ key, module: resolved(path) }];
  });
}

/**
 * The registry sites of one package: each message module its registry names under no key or under
 * a key other than its concept module's, and each key that names no message module.
 */
function registrySites(files: ReadonlyMap<string, string>, registry: string): string[] {
  const source = files.get(registry);
  if (source === undefined) {
    return [`${registry} (missing)`];
  }
  const declared = registryEntries(source, registry);
  const sites: string[] = [];
  const modules = [...files.keys()].filter((path) => isSentenceModule(path)).toSorted();
  for (const module of modules) {
    const entry = declared.find((candidate) => candidate.module === module);
    if (entry === undefined) {
      sites.push(`${module} (not registered)`);
    } else if (entry.key !== moduleKey(module)) {
      sites.push(`${module} (under ${entry.key}, not ${moduleKey(module)})`);
    }
  }
  for (const { key, module } of declared) {
    if (!modules.includes(module)) {
      sites.push(`${key} (names no message module)`);
    }
  }
  return sites;
}

/**
 * Every site the checks report over one package's sources, by path under its `src`. Banned words
 * reads its message modules, gathering reads every other file, and outside text reads both. Escaping
 * reads the message modules, and in every other file the values an out call escapes in place. A registry enables the localization checks. A message module that holds a `/` outside a
 * comment or a literal throws.
 *
 * @example
 * ```ts
 * const sites = voiceSites(new Map([['inputs/messages.ts', source]]), { banned: ['presentation'] });
 * ```
 */
function voiceSites(files: ReadonlyMap<string, string>, options: VoiceOptions): VoiceSite[] {
  const sites: VoiceSite[] = [];
  const add = (check: VoiceCheck, file: string, texts: readonly string[]) => {
    sites.push(...texts.map((text) => ({ check, file, text })));
  };
  for (const [file, source] of [...files].toSorted(([left], [right]) =>
    left.localeCompare(right),
  )) {
    if (isMessageModule(file)) {
      const tokens = new Scanner(source, 'message-module', file).tokens(false);
      add('banned-words', file, bannedSites(tokens, options.banned));
      add('escaping', file, escapingSites(tokens));
      add('escaping', file, markedTextSites(tokens, file, options.plain ?? {}));
      add('outside-text', file, outsideSites(tokens));
      if (options.registry !== undefined && isSentenceModule(file)) {
        add('export-shape', file, exportShapeSites(tokens));
      }
    } else {
      const tokens = new Scanner(source, 'source', file).tokens(false);
      add('escaping', file, laneSites(tokens));
      add('gathering', file, gatheringSites(tokens, options.sinks ?? {}));
      add('outside-text', file, outsideSites(tokens));
    }
    if (options.registry !== undefined && posix.basename(file) !== 'phrases.ts') {
      add('message-import', file, messageImportSites(file, source));
    }
  }
  if (options.registry !== undefined) {
    add('registry', options.registry, registrySites(files, options.registry));
  }
  return sites;
}

/**
 * One line for each site no pin covers, each pin whose count of sites differs from the sites found,
 * and each pin that covers no site, sorted. A voice test expects it to be empty.
 *
 * @example
 * ```ts
 * expect(unpinnedSites(voiceSites(files, options), exceptions)).toEqual([]);
 * ```
 */
function unpinnedSites(sites: readonly VoiceSite[], exceptions: VoiceExceptions): string[] {
  const counts = new Map<string, { site: VoiceSite; found: number }>();
  const key = (site: VoiceSite) => JSON.stringify([site.check, site.file, site.text]);
  for (const site of sites) {
    const entry = counts.get(key(site)) ?? { found: 0, site };
    counts.set(key(site), { ...entry, found: entry.found + 1 });
  }
  const lines: string[] = [];
  for (const [check, files] of Object.entries(exceptions)) {
    for (const [file, pins] of Object.entries(files ?? {})) {
      for (const [text, pin] of Object.entries(pins)) {
        const site: VoiceSite = { check: checkOf(check), file, text };
        const found = counts.get(key(site))?.found ?? 0;
        counts.delete(key(site));
        if (found !== pin.sites) {
          lines.push(
            `${check} ${file}: ${text} has ${plural(found)} and its pin names ${String(pin.sites)}.`,
          );
        }
      }
    }
  }
  for (const { found, site } of counts.values()) {
    lines.push(`${site.check} ${site.file}: ${site.text} has ${plural(found)} and no pin.`);
  }
  return lines.toSorted();
}

/** A count of sites, as a report line names it. */
function plural(count: number): string {
  return count === 1 ? '1 site' : `${String(count)} sites`;
}

const checks: readonly VoiceCheck[] = [
  'banned-words',
  'escaping',
  'export-shape',
  'gathering',
  'message-import',
  'outside-text',
  'registry',
];

/** The check one key of the exceptions names, read through the list of checks. */
function checkOf(name: string): VoiceCheck {
  const found = checks.find((check) => check === name);
  if (found === undefined) {
    throw new Error(`The exceptions name no check ${name}.`);
  }
  return found;
}

/**
 * The banned words a voice page lists: the first column of the table under its `Banned words`
 * heading, each word without its backticks.
 *
 * @example
 * ```ts
 * bannedWordsOf('### Banned words\n\n| Do not write | Write |\n| --- | --- |\n| `presentation` | view |');
 * // ['presentation']
 * ```
 */
function bannedWordsOf(markdown: string): string[] {
  const start = markdown.indexOf('\n### Banned words\n');
  if (start === -1) {
    throw new Error('The voice page has no Banned words section.');
  }
  const section = markdown.slice(start + 1).split(/\n#{1,6} /u)[0] ?? '';
  const rows = section
    .split('\n')
    .filter((line) => line.startsWith('|'))
    .map((line) =>
      line
        .slice(1, -1)
        .split('|')
        .map((cell) => cell.trim()),
    );
  const [header, , ...body] = rows;
  if (header?.[0] !== 'Do not write' || header[1] !== 'Write') {
    throw new Error('The Banned words table has no "Do not write" and "Write" columns.');
  }
  return body.map(([word]) => (word ?? '').replaceAll('`', ''));
}

/** The voice page, which holds the banned-word table. */
const voicePage = new URL('../../docs/core/failures.md', import.meta.url);

/**
 * The banned words of [Failure message voice](../../docs/core/failures.md#banned-words), read from the
 * page, so a test that calls it reads docs/ and carries the `docs` tag.
 *
 * @example
 * ```ts
 * const banned = await readBannedWords(); // ['presentation']
 * ```
 */
async function readBannedWords(): Promise<string[]> {
  return bannedWordsOf(await readFile(voicePage, 'utf8'));
}

/**
 * Every TypeScript source file under one package's `src`, by path under `src`.
 *
 * @example
 * ```ts
 * const files = await packageSources(new URL('../src/', import.meta.url));
 * ```
 */
async function packageSources(src: URL): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  const entries = await readdir(src, { recursive: true });
  for (const entry of entries.filter((path) => path.endsWith('.ts')).toSorted()) {
    files.set(entry.replaceAll('\\', '/'), await readFile(new URL(entry, src), 'utf8'));
  }
  return files;
}

/**
 * What one package's voice test asserts is empty: every unpinned site and stale pin of the checks
 * over the package's `src`, with the banned words read from the voice page. A package that joins
 * localization names its registry file, which adds the export-shape, message-import, and registry
 * checks. `plain` lists the sentences that are plain text; every other one is marked text.
 *
 * @example
 * ```ts
 * test('every operator sentence keeps the voice', async () => {
 *   expect(await voiceReport(new URL('../src/', import.meta.url), exceptions)).toEqual([]);
 * });
 * ```
 */
async function voiceReport(
  src: URL,
  exceptions: VoiceExceptions,
  sinks?: VoiceSinks,
  registry?: string,
  plain?: PlainText,
): Promise<string[]> {
  const options = {
    banned: await readBannedWords(),
    ...(plain ? { plain } : {}),
    ...(sinks ? { sinks } : {}),
    ...(registry === undefined ? {} : { registry }),
  };
  return unpinnedSites(voiceSites(await packageSources(src), options), exceptions);
}

export type {
  PlainText,
  VoiceCheck,
  VoiceExceptions,
  VoiceOptions,
  VoicePin,
  VoiceSinks,
  VoiceSite,
};
export { bannedWordsOf, packageSources, readBannedWords, unpinnedSites, voiceReport, voiceSites };
