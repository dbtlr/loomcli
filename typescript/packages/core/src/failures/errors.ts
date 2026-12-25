import type { StandardSchemaV1 } from '@standard-schema/spec';

import { diagnosticText, isDiagnosticRule } from '../diagnostics/diagnostic-text.js';
import type { DiagnosticParts, DiagnosticRule, Finding } from '../diagnostics/diagnostic-text.js';
import { isFailureCode } from '../diagnostics/identity.js';
import {
  failureCode,
  foreignThrow,
  foreignThrowCorrection,
  resultContract,
} from '../diagnostics/rules.js';
import type { InputIdentity } from '../inputs/types.js';
import { englishLines, failureText, keepLines, linesOf } from '../localization/lines.js';
import { english } from '../localization/phrase.js';
import type { Localize, Phrase } from '../localization/phrase.js';
import { escapeControlCharacters } from '../support/controls.js';
import type { FailureExitCode } from './exit-codes.js';
import { failurePhrase } from './phrases.js';
import { quoted, routedSentence } from './wording.js';

/** The sentence one results-lane fault reports, which names the Command that holds it. */
function resultMessage(kind: ResultFault, command: readonly string[]): string {
  return kind === 'missing'
    ? `${routedSentence(command)} declares a result and its action returned without emitting one. Call out.results() once.`
    : `${routedSentence(command)} emitted its result twice. Call out.results() once.`;
}

/** A sentence's subject placed after its start, its first letter lowercased: `Plugin` reads `plugin`. */
export function midSentence(text: string): string {
  return `${text.slice(0, 1).toLowerCase()}${text.slice(1)}`;
}

/**
 * The one message a distributed build shows an operator for a defect or a declaration fault: the
 * application name and a fixed phrase, with no reason, class name, code, or path.
 */
export function genericDefectText(application: string, localize: Localize = english): string {
  return `${application}: ${localize(failurePhrase('genericDefect'))}\n`;
}

/**
 * Whether one failure is only the author's to fix: a declaration fault or a defect. A development
 * build shows the author its Developer Diagnostic; a distributed one shows the generic message.
 */
export function isAuthorFault(failure: LoomError): failure is DeclarationError | InternalError {
  return failure instanceof DeclarationError || failure instanceof InternalError;
}

/**
 * One failure's sentence as core's default text renders it, without the application-name prefix or
 * the trailing newline: the generic defect message for a fault only the author can fix, because its
 * detail is the author's, and the failure's lines otherwise. A failure view reads it as
 * `context.message`.
 */
export function defaultSentence(failure: LoomError, localize: Localize = english): string {
  return isAuthorFault(failure)
    ? localize(failurePhrase('genericDefect'))
    : failureText(failure, localize);
}

/**
 * Core's own text for one failure, with the trailing newline every view's text carries. The
 * application name opens every line of a usage failure's message, one line for each problem it
 * reports, so the operator reads who is speaking on each, and it opens a working directory
 * failure's line the same way. A declaration fault and a defect read the generic defect message,
 * because only the author can act on their detail, and a development build shows that detail
 * ahead of every view. Every other class writes its message alone, even
 * one that declares a usage error's exit code. It is the default view of every failure class, which
 * renders the failure's lines through the run's `localize`, and in English the text the plain
 * fallback path writes, which runs no application code; nothing downstream composes its newline.
 */
export function defaultText(
  failure: LoomError,
  application: string,
  localize: Localize = english,
): string {
  if (failure instanceof UsageError || failure instanceof WorkingDirectoryError) {
    return failureText(failure, localize)
      .split('\n')
      .map((line) => `${application}: ${line}\n`)
      .join('');
  }
  if (isAuthorFault(failure)) {
    return genericDefectText(application, localize);
  }
  return `${failureText(failure, localize)}\n`;
}

/**
 * The sentence for a class whose declared failure code is outside the grammar. The class is named
 * by its constructor, because the subclass has not yet set the instance's `name`.
 */
function invalidCodeSentence(className: string, declared: unknown): string {
  const clause =
    typeof declared === 'string'
      ? `declares failure code ${quoted(declared)}.`
      : 'declares a failure code that is not a string.';
  return `Failure class ${quoted(className)} ${clause}`;
}

/**
 * Whether one value is a failure class: `LoomError` or a class that extends it. A failure's own
 * prototype names its class, which a projection and `run()` read the statics of.
 */
function isFailureClass(value: unknown): value is typeof LoomError {
  return (
    typeof value === 'function' && (value === LoomError || value.prototype instanceof LoomError)
  );
}

/**
 * The class one failure was built from, read through its prototype, or `LoomError` for a value
 * whose prototype names no failure class.
 */
function failureClassOf(failure: LoomError): typeof LoomError {
  const prototype: unknown = Reflect.getPrototypeOf(failure);
  const constructor: unknown =
    typeof prototype === 'object' && prototype !== null
      ? Reflect.get(prototype, 'constructor')
      : undefined;
  return isFailureClass(constructor) ? constructor : LoomError;
}

/**
 * The code a failure exits with: its class's static, which a class that declares none inherits
 * from the nearest ancestor that does.
 */
export function exitCodeOf(failure: LoomError): FailureExitCode {
  return failureClassOf(failure).exitCode;
}

/** The failure code a failure reports, read from its class as its exit code is. */
export function failureCodeOf(failure: LoomError): string {
  return failureClassOf(failure).code;
}

/**
 * Every failure `run()` reports is an instance of a public class. Each class carries the facts its
 * sentence interpolates, so a view reads them instead of parsing prose. The exit code is a static
 * field the class declares, read from the nearest ancestor that declares one, so one class exits
 * with one code and a projection reads it without an instance. The instance reports the same value
 * through a read-only accessor. The failure code is a static read the same way, a kebab-case word a
 * machine reader branches on, and it stays on the class: an instance carries no `code` of core's.
 * `message` never carries a category prefix; the default views add it.
 *
 * @example
 * ```ts
 * import { Application, EX_UNAVAILABLE, LoomError } from '@loomcli/core';
 *
 * class RegistryDownError extends LoomError {
 *   static override readonly code: string = 'registry-down';
 *   static override readonly exitCode = EX_UNAVAILABLE;
 * }
 *
 * // `run()` reports the failure with exit code 69 and the failure code `registry-down`.
 * export const app = new Application('jsonkit').action(() => {
 *   throw new RegistryDownError('The registry is down. Try again later.');
 * });
 * ```
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/failures.md
 *
 * @public
 */
export abstract class LoomError extends Error {
  /**
   * The failure code of this class, a kebab-case word a machine reader branches on. A subclass
   * declares its own, and one that declares none reads the nearest ancestor's.
   */
  static readonly code: string = 'failure';
  /**
   * The exit code of this class. A subclass declares its own, and one that declares none exits with
   * the nearest ancestor's.
   */
  static readonly exitCode: FailureExitCode = 1;

  /**
   * Reads the constructed class's failure code, and a code outside its grammar throws a
   * `DeclarationError` in place of the failure, because core never replaces a code. `message` is
   * one line, a string or a phrase, or a list of lines, and the failure's `message` is their
   * English text joined by line breaks. `options` is the platform's own, so a failure that replaces
   * another error keeps it as `cause` only when its author passes one.
   */
  constructor(message: string | Phrase | readonly (string | Phrase)[], options?: ErrorOptions) {
    const lines = linesOf(message);
    const declared: unknown = new.target.code;
    if (!isFailureCode(declared)) {
      throw new DeclarationError(failureCode, {
        correction:
          'Declare a kebab-case code of lowercase letters and digits, such as "registry-down".',
        sentence: invalidCodeSentence(new.target.name, declared),
      });
    }
    super(englishLines(lines), options);
    keepLines(this, lines);
    this.name = 'LoomError';
  }

  /**
   * The code this failure exits with. An accessor without a setter, so TypeScript rejects a
   * subclass that declares it as a property and an assignment to it.
   */
  get exitCode(): FailureExitCode {
    return exitCodeOf(this);
  }
}

/**
 * Exit 2: the invocation, not the application, is wrong.
 *
 * @example
 * ```ts
 * import { Application, UsageError } from '@loomcli/core';
 *
 * class QuotaUsageError extends UsageError {
 *   static override readonly code: string = 'bad-quota';
 * }
 *
 * // The failure exits 2, the code every `UsageError` inherits, and core's default text opens its
 * // line with the application name.
 * export const app = new Application('jsonkit').action(() => {
 *   throw new QuotaUsageError('The quota must be a positive number. Supply a larger quota.');
 * });
 * ```
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/failures.md
 *
 * @public
 */
export abstract class UsageError extends LoomError {
  /** The failure code of a usage failure, `usage`. */
  static override readonly code: string = 'usage';
  /** The exit code of a usage failure, 2. */
  static override readonly exitCode: FailureExitCode = 2;

  constructor(message: string | Phrase | readonly (string | Phrase)[], options?: ErrorOptions) {
    super(message, options);
    this.name = 'UsageError';
  }
}

/**
 * One validation problem: an omitted input, a rejected value, or a broken option group.
 *
 * @public
 */
export type InputProblem =
  | {
      inputs: readonly InputIdentity[];
      spellings: readonly string[];
      supplied: readonly string[];
      reason: 'exclusive' | 'oneRequired' | 'requiredTogether' | 'requires';
    }
  | { input: InputIdentity; spelling: string; reason: 'missing' }
  | {
      input: InputIdentity;
      spelling: string;
      reason: 'invalid';
      issues: readonly StandardSchemaV1.Issue[];
    };

/**
 * Individual problems in authoring order, followed by broken groups in declaration order.
 *
 * @example
 * ```ts
 * import { Application, InputError } from '@loomcli/core';
 *
 * const app = new Application('textstat')
 *   .argument('files', { required: true, variadic: true })
 *   .action(({ args, out }) => out.print(args.files.join('\n')));
 *
 * // The invocation omits the required argument, so the run fails with one problem.
 * const outcome = await app.invoke([], {});
 * if (outcome.status === 'failed' && outcome.failure instanceof InputError) {
 *   for (const problem of outcome.failure.problems) {
 *     console.log(problem.reason);
 *   }
 * }
 * ```
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/failures.md
 *
 * @public
 * @sealed
 */
export class InputError extends UsageError {
  /** The failure code of an input failure, `invalid-input`. */
  static override readonly code: string = 'invalid-input';

  /**
   * Every problem the failure reports: individual problems in authoring order, then broken groups
   * in declaration order.
   */
  readonly problems: readonly InputProblem[];

  constructor(
    message: string | Phrase | readonly (string | Phrase)[],
    problems: readonly InputProblem[],
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'InputError';
    this.problems = problems;
  }
}

/**
 * A word that routing took for a Command name that no Command answers to.
 *
 * @example
 * ```ts
 * import { UnknownCommandError } from '@loomcli/core';
 *
 * const failure = new UnknownCommandError('nope', ['get', 'keys']);
 *
 * console.log(failure.token); // nope
 * console.log(failure.candidates); // ['get', 'keys']
 * console.log(failure.exitCode); // 2
 * ```
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/failures.md
 *
 * @public
 * @sealed
 */
export class UnknownCommandError extends UsageError {
  /** The failure code of an unknown command, `unknown-command`. */
  static override readonly code: string = 'unknown-command';

  /** The word the operator typed, or the path element a caller wrote in an invocation by name. */
  readonly token: string;
  /**
   * The names the message offers in its place. It is empty when the Command offers none: every
   * child is hidden or deprecated, or, in an invocation by name, the Command has no children.
   */
  readonly candidates: readonly string[];

  constructor(token: string, candidates: readonly string[]) {
    super(failurePhrase('unknownCommand', token, candidates));
    this.candidates = candidates;
    this.name = 'UnknownCommandError';
    this.token = token;
  }
}

/**
 * A group answers no invocation of its own, so the routed path names no callable Command. When the
 * word that routed into the group could also have been its parent's argument, the message ends with
 * the `--` that passes it as one, and `argument` holds the word.
 *
 * @example
 * ```ts
 * import { NonCallableCommandError } from '@loomcli/core';
 *
 * const failure = new NonCallableCommandError(['remote'], ['add', 'remove'], 'remote');
 *
 * console.log(failure.command); // ['remote']
 * console.log(failure.candidates); // ['add', 'remove']
 * console.log(failure.argument); // 'remote'
 * console.log(failure.exitCode); // 2
 * ```
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/failures.md
 *
 * @public
 * @sealed
 */
export class NonCallableCommandError extends UsageError {
  /** The failure code of a group routed without a subcommand, `missing-subcommand`. */
  static override readonly code: string = 'missing-subcommand';

  /** The routed path from the root, which is empty for the root. */
  readonly command: readonly string[];
  /** The subcommand names the message offers. It is empty when every child is hidden or deprecated. */
  readonly candidates: readonly string[];

  /**
   * The word the operator typed to route into the group, alias or canonical name, when the parent
   * declares arguments and no passthrough mode so the word could have been an argument. It is
   * `undefined` on every other run, an invocation by name included.
   */
  readonly argument: string | undefined;

  constructor(command: readonly string[], candidates: readonly string[], argument?: string) {
    super(failurePhrase('missingSubcommand', command, candidates, argument));
    this.argument = argument;
    this.candidates = candidates;
    this.command = command;
    this.name = 'NonCallableCommandError';
  }
}

/**
 * How a run received its inputs: as argv words, or by name through `invoke()`. A sentence about an
 * input a caller named reads the name the caller wrote, because no spelling was typed.
 *
 * @public
 */
export type InvokedBy = 'argv' | 'name';

/**
 * The invocation supplied more arguments than the routed Command declares.
 *
 * @example
 * ```ts
 * import { UnexpectedArgumentError } from '@loomcli/core';
 *
 * const failure = new UnexpectedArgumentError(['get'], 1, ['extra.json']);
 *
 * console.log(failure.accepted); // 1
 * console.log(failure.extra); // ['extra.json']
 * console.log(failure.exitCode); // 2
 * ```
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/failures.md
 *
 * @public
 * @sealed
 */
export class UnexpectedArgumentError extends UsageError {
  /** The failure code of an unexpected argument, `unexpected-argument`. */
  static override readonly code: string = 'unexpected-argument';

  /** The routed path from the root, which is empty for the root. */
  readonly command: readonly string[];
  /** The number of arguments the routed Command accepts. */
  readonly accepted: number;
  /**
   * The values the Command has no argument for. An invocation by name holds the unknown `args` key
   * alone.
   */
  readonly extra: readonly string[];

  constructor(command: readonly string[], accepted: number, extra: readonly string[]) {
    super(failurePhrase('unexpectedArguments', command, accepted));
    this.accepted = accepted;
    this.command = command;
    this.extra = extra;
    this.name = 'UnexpectedArgumentError';
  }
}

/**
 * An option word that the Command routing reached does not declare, when no visible Command below
 * it does either, and the nearest Command above it that declares it, if any, has no Command to
 * name.
 *
 * @example
 * ```ts
 * import { UnknownOptionError } from '@loomcli/core';
 *
 * const failure = new UnknownOptionError('--verbos');
 *
 * console.log(failure.spelling); // --verbos
 * console.log(failure.exitCode); // 2
 * ```
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/failures.md
 *
 * @public
 * @sealed
 */
export class UnknownOptionError extends UsageError {
  /** The failure code of an unknown option, `unknown-option`. */
  static override readonly code: string = 'unknown-option';

  /** The spelling the operator typed, or the key a caller wrote in an invocation by name. */
  readonly spelling: string;

  constructor(spelling: string) {
    super(failurePhrase('unknownOption', spelling));
    this.name = 'UnknownOptionError';
    this.spelling = spelling;
  }
}

/**
 * The unknown option of an invocation by name: `spelling` holds the key the caller wrote, and the
 * sentence asks for a declared name, because the caller typed no spelling.
 */
export function unknownOptionName(name: string): UnknownOptionError {
  return restated(new UnknownOptionError(name), failurePhrase('unknownOptionName', name));
}

/**
 * One failure core raised, its sentence replaced by another: its lines and its `message` together,
 * so it keeps a phrase for the sentence it states. Core never assigns a failure's `message` alone.
 */
function restated<Failure extends LoomError>(failure: Failure, line: Phrase): Failure {
  keepLines(failure, [line]);
  failure.message = line.text;
  return failure;
}

/**
 * An `args` key the routed Command does not declare, in an invocation by name: `extra` holds the
 * key alone, `accepted` the number of arguments the Command declares, and the sentence names the key.
 */
export function undeclaredArgument(
  command: readonly string[],
  accepted: number,
  name: string,
): UnexpectedArgumentError {
  return restated(
    new UnexpectedArgumentError(command, accepted, [name]),
    failurePhrase('undeclaredArgument', command, name),
  );
}

/**
 * A named tail, in an invocation by name, on a Command that declares no passthrough mode: `extra`
 * holds the words and `accepted` the number of arguments the Command declares.
 */
export function declaredNoPassthrough(
  command: readonly string[],
  accepted: number,
  words: readonly string[],
): UnexpectedArgumentError {
  return restated(
    new UnexpectedArgumentError(command, accepted, words),
    failurePhrase('declaredNoPassthrough', command),
  );
}

/**
 * An unknown option word on a Command whose bare words fill arguments: the sentence offers the
 * delimiter as the way to pass the word as an argument.
 */
export function unknownOptionBeforeArguments(spelling: string): UnknownOptionError {
  return restated(
    new UnknownOptionError(spelling),
    failurePhrase('unknownOptionBeforeArguments', spelling),
  );
}

/**
 * Where a missing value should have been: the words ran out, or the next word was an option word or
 * the bare `--`, which is never a separate value, so the sentence names the attached form too.
 */
type MissingValueForm = 'attached' | 'separate';

/**
 * How short an arity option's occurrence fell: its count, how many words it took, and the spelling
 * of the option word that ended it, absent where the end of the line or a bare `--` did.
 *
 * @public
 */
export interface MissingArity {
  /** The declared count of words the occurrence takes. */
  readonly arity: number;
  /** How many words the occurrence took before it ended. */
  readonly received: number;
  /**
   * The spelling of the option word that ended the occurrence: the part of a long word before its
   * first `=`, or the first letter of a short group, so an attached value never prints.
   */
  readonly refused?: string | undefined;
}

/** The sentence of a missing value: one word, or an arity option's count. */
function missingValueMessage(
  spelling: string,
  form: MissingValueForm,
  shortfall: MissingArity | undefined,
): Phrase {
  if (shortfall !== undefined) {
    return shortfall.refused === undefined
      ? failurePhrase('missingArityValues', spelling, shortfall.arity, shortfall.received)
      : failurePhrase('missingArityRefused', spelling, shortfall.arity, shortfall.refused);
  }
  return form === 'attached'
    ? failurePhrase('missingAttachedValue', spelling)
    : failurePhrase('missingValue', spelling);
}

/**
 * An option that takes a value was supplied without one, or an arity option's occurrence ended
 * before it took its count of words. An arity option's sentence names the count, and the option
 * word that ended the occurrence when one did.
 *
 * @example
 * ```ts
 * import { MissingValueError } from '@loomcli/core';
 *
 * const failure = new MissingValueError('--file');
 *
 * console.log(failure.spelling); // --file
 * console.log(failure.arity); // null
 * console.log(failure.exitCode); // 2
 *
 * const shortfall = new MissingValueError('--point', 'separate', { arity: 2, received: 1 });
 *
 * console.log(shortfall.arity); // 2
 * ```
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/failures.md
 *
 * @public
 * @sealed
 */
export class MissingValueError extends UsageError {
  /** The failure code of a missing value, `missing-value`. */
  static override readonly code: string = 'missing-value';

  /** The spelling the operator typed. */
  readonly spelling: string;
  /** The declared count of words the option takes, or `null` for an option without an arity. */
  readonly arity: number | null;

  constructor(spelling: string, form: MissingValueForm = 'separate', shortfall?: MissingArity) {
    super(missingValueMessage(spelling, form, shortfall));
    this.name = 'MissingValueError';
    this.spelling = spelling;
    // The contract reads an option without an arity as null, as the inspected graph does.
    // oxlint-disable-next-line unicorn/no-null
    this.arity = shortfall?.arity ?? null;
  }
}

/**
 * A spelling took a value the declaration cannot accept in its own word: a Boolean or counted
 * spelling takes no value, and an arity option takes its values as separate words, never one
 * attached after `=` or to a short letter. A counted option's sentence tells the operator to repeat
 * the spelling instead, an arity option's to supply each word apart, and `kind` chooses the sentence
 * alone.
 *
 * @example
 * ```ts
 * import { UnexpectedValueError } from '@loomcli/core';
 *
 * const failure = new UnexpectedValueError('--force', 'yes');
 *
 * console.log(failure.spelling); // --force
 * console.log(failure.value); // yes
 * console.log(failure.exitCode); // 2
 * ```
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/failures.md
 *
 * @public
 * @sealed
 */
export class UnexpectedValueError extends UsageError {
  /** The failure code of an unexpected value, `unexpected-value`. */
  static override readonly code: string = 'unexpected-value';

  /** The spelling the operator typed. */
  readonly spelling: string;
  /** The value the token attached to the spelling. */
  readonly value: string;

  constructor(spelling: string, value: string, kind: 'arity' | 'boolean' | 'count' = 'boolean') {
    super(unexpectedValueMessage(spelling, kind));
    this.name = 'UnexpectedValueError';
    this.spelling = spelling;
    this.value = value;
  }
}

/** The sentence of a value attached to a spelling that takes none in its own word. */
function unexpectedValueMessage(spelling: string, kind: 'arity' | 'boolean' | 'count'): Phrase {
  switch (kind) {
    case 'arity': {
      return failurePhrase('separateValues', spelling);
    }
    case 'count': {
      return failurePhrase('countedValue', spelling);
    }
    case 'boolean': {
      return failurePhrase('booleanValue', spelling);
    }
    default: {
      const exhaustive: never = kind;
      return exhaustive;
    }
  }
}

/**
 * An option that can be supplied only once was supplied again.
 *
 * @example
 * ```ts
 * import { RepeatedOptionError } from '@loomcli/core';
 *
 * const failure = new RepeatedOptionError('--file');
 *
 * console.log(failure.spelling); // --file
 * console.log(failure.exitCode); // 2
 * ```
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/failures.md
 *
 * @public
 * @sealed
 */
export class RepeatedOptionError extends UsageError {
  /** The failure code of a repeated option, `repeated-option`. */
  static override readonly code: string = 'repeated-option';

  /** The spelling the operator typed. */
  readonly spelling: string;

  constructor(spelling: string) {
    super(failurePhrase('repeatedOption', spelling));
    this.name = 'RepeatedOptionError';
    this.spelling = spelling;
  }
}

/**
 * An option word that belongs to other Commands than the one routing reached. `commands` holds the
 * path from the root of each Command the sentence names, in authoring order. The sentence takes one
 * of two forms:
 *
 * - The option belongs to a visible Command below the routed one, such as a Command's own option
 *   typed before its name, or to the routed Command, which declares a parent's own option with
 *   another value class.
 * - The routed Command does not take an option a Command above it declares, typed before or after
 *   the routed Command's name. `command` holds the routed path, and `commands` those that take the
 *   option, from the declaring Command and the Commands below it.
 *
 * @example
 * ```ts
 * import { MisplacedOptionError } from '@loomcli/core';
 *
 * const failure = new MisplacedOptionError('--force', [['cache', 'clear']]);
 *
 * console.log(failure.spelling); // --force
 * console.log(failure.commands); // [['cache', 'clear']]
 * console.log(failure.exitCode); // 2
 *
 * const notTaken = new MisplacedOptionError('--vault', [['vault', 'status']], ['vault', 'list']);
 *
 * console.log(notTaken.command); // ['vault', 'list']
 * ```
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/failures.md
 *
 * @public
 * @sealed
 */
export class MisplacedOptionError extends UsageError {
  /** The failure code of a misplaced option, `misplaced-option`. */
  static override readonly code: string = 'misplaced-option';

  /**
   * The spelling the operator typed, without an attached value, and one letter of a short group as
   * `-p`.
   */
  readonly spelling: string;
  /**
   * The path from the root of each Command the sentence names, in authoring order. An empty path is
   * the root.
   */
  readonly commands: readonly (readonly string[])[];
  /**
   * The path of the routed Command when it does not take an option a Command above it declares, and
   * `undefined` when the option belongs to the Commands named.
   */
  readonly command: readonly string[] | undefined;

  constructor(
    spelling: string,
    commands: readonly (readonly string[])[],
    command?: readonly string[],
  ) {
    super(
      command === undefined
        ? failurePhrase('misplacedOption', spelling, commands)
        : failurePhrase('optionNotTaken', command, spelling, commands),
    );
    this.command = command;
    this.commands = commands;
    this.name = 'MisplacedOptionError';
    this.spelling = spelling;
  }
}

/** The platform's error options one value carries, read without trusting its shape. */
function errorOptions(value: unknown): ErrorOptions | undefined {
  return typeof value === 'object' && value !== null && 'cause' in value
    ? { cause: value.cause }
    : undefined;
}

/** A correction as a caller supplied it: one sentence, a copied list of them, or none. */
function readCorrection(value: unknown): string | readonly string[] | undefined {
  if (typeof value === 'string') {
    return value;
  }
  return Array.isArray(value)
    ? Object.freeze(value.filter((fix): fix is string => typeof fix === 'string'))
    : undefined;
}

/** The findings a caller supplied, copied into a frozen list, or none for a value that holds none. */
function readFindings(value: unknown): readonly Finding[] {
  return Object.freeze(Array.isArray(value) ? value.filter(isFinding) : []);
}

/** Whether one value is a finding a diagnostic can print: an object naming its call and arguments. */
function isFinding(value: unknown): value is Finding {
  return (
    typeof value === 'object' &&
    value !== null &&
    'call' in value &&
    typeof value.call === 'string' &&
    'arguments' in value &&
    Array.isArray(value.arguments)
  );
}

/**
 * The parts one fault carries, read from what its constructor received. A rule is a descriptor
 * `diagnosticRule()` built; any other first argument is the sentence of a fault with no rule. A
 * JavaScript caller reaches the constructor with any values, so each part is read by its shape.
 */
interface FaultParts {
  rule: DiagnosticRule | undefined;
  sentence: string;
  findings: readonly Finding[];
  correction: string | readonly string[] | undefined;
  options: ErrorOptions | undefined;
}

function faultParts(first: unknown, second: unknown, third: unknown): FaultParts {
  if (!isDiagnosticRule(first)) {
    return {
      correction: undefined,
      findings: Object.freeze([]),
      options: errorOptions(second),
      rule: undefined,
      sentence: String(first),
    };
  }
  const parts: Partial<Record<keyof DiagnosticParts, unknown>> =
    typeof second === 'object' && second !== null ? { ...second } : {};
  return {
    correction: readCorrection(parts.correction),
    findings: readFindings(parts.findings),
    options: errorOptions(third),
    rule: first,
    sentence: String(parts.sentence),
  };
}

/**
 * Exit 1: the declaration is wrong, so the author reads its Developer Diagnostic. A rule and the
 * fault's own parts build it, or a sentence alone does for a fault with no rule. `message` holds
 * the whole diagnostic as plain text at 80 columns, so a fault thrown at an authoring call prints
 * it through the runtime's own uncaught-error output, and `sentence` holds the sentence alone.
 *
 * @example
 * ```ts
 * import { DeclarationError, diagnosticRule } from '@loomcli/core';
 *
 * const retryLimit = diagnosticRule('@acme/retry/retry-limit', {
 *   headline: 'Retry limit out of range',
 *   explanation: 'The plugin accepts from 0 through 10 retries.',
 * });
 *
 * export function retry(limit: number): number {
 *   if (!Number.isInteger(limit) || limit < 0 || limit > 10) {
 *     throw new DeclarationError(retryLimit, {
 *       sentence: `retry() received ${String(limit)} retries.`,
 *       findings: [{ call: 'retry', arguments: [limit], mark: '0', note: 'from 0 through 10' }],
 *       correction: 'Pass a whole number from 0 through 10.',
 *     });
 *   }
 *   return limit;
 * }
 * ```
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/declaration-faults.md
 *
 * @public
 * @sealed
 */
export class DeclarationError extends LoomError {
  /**
   * The failure code of a declaration fault, `internal`, which no machine reader can tell from a
   * defect.
   */
  static override readonly code: string = 'internal';

  /** The rule the fault raises, or `undefined` for a fault built from a sentence alone. */
  readonly rule: DiagnosticRule | undefined;
  /** The sentence alone, where `message` holds the whole diagnostic. */
  readonly sentence: string;
  /** The declarations the diagnostic points at, frozen. It is empty when the fault has none. */
  readonly findings: readonly Finding[];
  /**
   * The correction the author gave, as one sentence or a list of them, or `undefined` when none was
   * given.
   */
  readonly correction: string | readonly string[] | undefined;

  constructor(rule: DiagnosticRule, parts: DiagnosticParts, options?: ErrorOptions);
  constructor(sentence: string, options?: ErrorOptions);
  constructor(
    first: DiagnosticRule | string,
    second?: DiagnosticParts | ErrorOptions,
    third?: ErrorOptions,
  ) {
    const parts = faultParts(first, second, third);
    super(
      diagnosticText({ ...parts, evidence: [], fallback: 'INVALID DECLARATION' }),
      parts.options,
    );
    this.name = 'DeclarationError';
    this.rule = parts.rule;
    this.sentence = parts.sentence;
    this.findings = parts.findings;
    this.correction = parts.correction;
  }
}

/**
 * Exit 1: the application ended the invocation itself. An application may subclass it, and the
 * subclass may declare its own exit code.
 *
 * @example
 * ```ts
 * import { Application, EX_DATAERR, FatalError } from '@loomcli/core';
 *
 * class PathNotFoundError extends FatalError {
 *   static override readonly code = 'path-not-found';
 *   static override readonly exitCode = EX_DATAERR;
 * }
 *
 * // `run()` writes the message as the failure's text and exits 65.
 * export const app = new Application('jsonkit').action(() => {
 *   throw new PathNotFoundError('Path not found: "name". Run jsonkit keys to list the keys at the root.');
 * });
 * ```
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/failures.md
 *
 * @public
 */
export class FatalError extends LoomError {
  /** The failure code of a fatal failure, `fatal`, which a subclass that declares none reads. */
  static override readonly code: string = 'fatal';

  constructor(message: string | Phrase | readonly (string | Phrase)[], options?: ErrorOptions) {
    super(message, options);
    this.name = 'FatalError';
  }
}

/**
 * Exit 1: the routed Command declares that it needs a terminal, and the run has none: stdin or
 * stderr is not a terminal, or the run is under CI. Core raises it before the action, and an
 * invocation by name, which has no terminal, always raises it for such a Command.
 *
 * @example
 * ```ts
 * import { Application, Command, TerminalUnavailableError } from '@loomcli/core';
 *
 * export const app = new Application('monitor').command(
 *   new Command('top').needsTerminal().action(() => undefined),
 * );
 *
 * const outcome = await app.invoke(['top'], {});
 * if (outcome.status === 'failed' && outcome.failure instanceof TerminalUnavailableError) {
 *   console.log(outcome.failure.command); // ['top']
 * }
 * ```
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/commands.md#a-command-that-needs-a-terminal
 *
 * @public
 * @sealed
 */
export class TerminalUnavailableError extends FatalError {
  /** The failure code of a Command that needs a terminal run without one, `terminal-unavailable`. */
  static override readonly code: string = 'terminal-unavailable';

  /** The routed path from the root, which is empty for the root. */
  readonly command: readonly string[];

  constructor(application: string, command: readonly string[]) {
    super(failurePhrase('terminalUnavailable', application, command));
    this.command = command;
    this.name = 'TerminalUnavailableError';
  }
}

/**
 * Exit 1: the process's working directory cannot be read, as when another process removed it.
 * Core raises it when it captures the host, before the graph builds, and its `cause` is the value
 * the capture threw. It is an operator failure, so both builds print the same line.
 *
 * @example
 * ```ts
 * import { WorkingDirectoryError } from '@loomcli/core';
 *
 * export function currentDirectory(): string {
 *   try {
 *     return process.cwd();
 *   } catch (error) {
 *     throw new WorkingDirectoryError({ cause: error });
 *   }
 * }
 * ```
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/failures.md
 *
 * @public
 * @sealed
 */
export class WorkingDirectoryError extends LoomError {
  /** The failure code of an unreadable working directory, `working-directory-unreadable`. */
  static override readonly code: string = 'working-directory-unreadable';

  constructor(options?: ErrorOptions) {
    super(failurePhrase('workingDirectoryUnreadable'), options);
    this.name = 'WorkingDirectoryError';
  }
}

/**
 * Exit 1: a defect, such as an unexpected exception, a non-error throw, or a view that could not
 * answer. A rule and the defect's own parts build it, or a sentence and the thrown value do for a
 * defect with no rule. `message` stays the sentence, because only `run()` reports a defect, and a
 * development build renders its Developer Diagnostic from the parts.
 *
 * @example
 * ```ts
 * import { InternalError } from '@loomcli/core';
 *
 * declare const cause: unknown;
 *
 * // A defect with no rule: `run()` reports it, and a distributed build shows only the generic message.
 * export const defect = new InternalError('The cache holds an entry no writer produces.', cause);
 * ```
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/declaration-faults.md
 *
 * @public
 */
export class InternalError extends LoomError {
  /** The failure code of a defect, `internal`. */
  static override readonly code: string = 'internal';

  /**
   * The thrown value this defect wraps. It is the value passed as the second argument, or the
   * `cause` of the parts the rule form received.
   */
  readonly cause: unknown;
  /**
   * The rule the defect raises, or `undefined` for a defect built from a sentence and a thrown
   * value.
   */
  readonly rule: DiagnosticRule | undefined;
  /** The sentence that states the defect, which `message` repeats. */
  readonly sentence: string;
  /**
   * The correction the rule form received, as one sentence or a list of them, or `undefined` when
   * none was given.
   */
  readonly correction: string | readonly string[] | undefined;

  constructor(
    rule: DiagnosticRule,
    parts: Omit<DiagnosticParts, 'findings'> & { readonly cause: unknown },
  );
  constructor(message: string, cause: unknown);
  constructor(
    first: DiagnosticRule | string,
    // The rule form's parts or the sentence form's thrown value, read by shape below.
    second: unknown,
  ) {
    const parts = faultParts(first, second, undefined);
    super(parts.sentence);
    this.cause = parts.rule === undefined ? second : errorOptions(second)?.cause;
    this.name = 'InternalError';
    this.rule = parts.rule;
    this.sentence = parts.sentence;
    this.correction = parts.correction;
  }
}

/**
 * The two ways an action breaks the results lane, each named where core meets it.
 *
 * @public
 * @sealed
 */
export type ResultFault = 'missing' | 'repeated';

/**
 * Exit 1: the promise a declared result makes was not kept. It wraps no thrown value, so its
 * `cause` is `undefined`, and it extends `InternalError`, so an override of that class brands it
 * and its default text carries the same prefix, while an override keyed by this class reaches it
 * alone.
 *
 * @example
 * ```ts
 * import { ResultError } from '@loomcli/core';
 *
 * const failure = new ResultError('missing', ['report']);
 *
 * console.log(failure.kind); // missing
 * console.log(failure.path); // ['report']
 * console.log(failure.exitCode); // 1
 * ```
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/results.md
 *
 * @public
 * @sealed
 */
export class ResultError extends InternalError {
  /** The path from the root of the Command that declared the result. */
  readonly path: readonly string[];
  /**
   * Which way the action broke the results lane: it returned without emitting a result, or emitted
   * it twice.
   */
  readonly kind: ResultFault;
  /** Always `undefined`, because the failure wraps no thrown value. */
  declare readonly cause: undefined;

  constructor(kind: ResultFault, path: readonly string[]) {
    super(resultContract, { cause: undefined, sentence: resultMessage(kind, path) });
    this.kind = kind;
    this.name = 'ResultError';
    this.path = path;
  }
}

/**
 * One message someone else wrote, as a sentence of its own. A schema or a plugin writes its message
 * with or without a full stop, so a diagnostic supplies one only where the message carries none.
 */
export function asSentence(text: string): string {
  return text.endsWith('.') ? text : `${text}.`;
}

/**
 * What a diagnostic says about an unexpected value, whether or not it was an Error, with every
 * control character escaped. A `DeclarationError` answers its sentence, because its message holds
 * its whole diagnostic. Every sentence that quotes a thrown value reads it here, so a reason stays
 * on one line and no bidirectional control reaches a terminal, whichever rule's sentence carries
 * it, while the author's words around it keep their line breaks.
 */
export function reasonOf(thrown: unknown): string {
  if (!(thrown instanceof Error)) {
    return 'An unknown error occurred.';
  }
  return escapeControlCharacters(
    thrown instanceof DeclarationError ? thrown.sentence : thrown.message,
  );
}

/** Every thrown value reaches reporting as a failure class; anything else is internal. */
export function toFailure(thrown: unknown): LoomError {
  return thrown instanceof LoomError ? thrown : foreignFailure(thrown);
}

/**
 * The defect a foreign throw reports: its reason as the sentence, and the thrown value as the
 * cause a development build's diagnostic shows.
 */
export function foreignFailure(thrown: unknown): InternalError {
  return new InternalError(foreignThrow, {
    cause: thrown,
    correction: foreignThrowCorrection,
    sentence: reasonOf(thrown),
  });
}
