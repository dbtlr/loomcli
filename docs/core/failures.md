---
description: The failure classes, declared exit codes, failure codes, the failure form, translators, the ordinary failure path every failure takes, and the voice of a failure message, with where Loom's own messages live and what its voice test holds.
binds: mixed
---

# Failures

This page states the failure classes core reports, their exit codes and failure codes, translators, the ordinary failure path every failure takes, and the voice of a failure message. An author uses it to raise a failure an operator can act on.

## Failure classes

Every failure `run()` reports is an instance of a public class. Each class carries the facts its sentence interpolates, so a view reads them instead of parsing prose. `message` is the sentence without its category prefix, except a `DeclarationError`'s, which holds its whole [Developer Diagnostic](declaration-faults.md#developer-diagnostics) while `sentence` holds the sentence. The exit code is a static field the class declares, so a subclass inherits it and a view reads it on the instance, as [Declared exit codes](#declared-exit-codes) describes. The failure code is a static field too, which a machine reader branches on, as [Failure codes](#failure-codes) describes.

```ts sketch
abstract class LoomError extends Error {
  static readonly code: string; // 'failure'; see Failure codes
  static readonly exitCode: FailureExitCode; // 1
  readonly exitCode: FailureExitCode;
  constructor(message: string, options?: ErrorOptions); // ErrorOptions is the platform's { cause }
}
abstract class UsageError extends LoomError {
  static override readonly code: string; // 'usage'
  static override readonly exitCode: FailureExitCode; // 2: the invocation is wrong
}

type InputProblem =
  | {
      reason: 'exclusive' | 'oneRequired' | 'requiredTogether' | 'requires';
      inputs: readonly InputIdentity[];
      spellings: readonly string[];
      supplied: readonly string[];
    }
  | { input: InputIdentity; spelling: string; reason: 'missing' }
  | {
      input: InputIdentity;
      spelling: string;
      reason: 'invalid';
      issues: readonly StandardSchemaV1.Issue[];
    };

function reportedSpelling(option: OptionNode): string; // '--file', '--no-quiet', or '-F'
```

| Class                     | Base         | Exit code | Facts                             |
| ------------------------- | ------------ | --------- | -------------------------------------- |
| `InputError`              | `UsageError` | 2    | `problems`, empty for an invalid invocation option |
| `UnknownCommandError`     | `UsageError` | 2    | `token`, `candidates`                  |
| `NonCallableCommandError` | `UsageError` | 2    | `command`, `candidates`, `argument`    |
| `UnexpectedArgumentError` | `UsageError` | 2    | `command`, `accepted`, `extra`         |
| `UnknownOptionError`      | `UsageError` | 2    | `spelling`                             |
| `MissingValueError`       | `UsageError` | 2    | `spelling`, `arity`                    |
| `UnexpectedValueError`    | `UsageError` | 2    | `spelling`, `value`                    |
| `RepeatedOptionError`     | `UsageError` | 2    | `spelling`                             |
| `MisplacedOptionError`    | `UsageError` | 2    | `spelling`, `commands`                 |
| `DeclarationError`        | `LoomError`  | 1    | `rule`, `sentence`, `findings`, `correction`; see [Developer Diagnostics](declaration-faults.md#developer-diagnostics) |
| `FatalError`              | `LoomError`  | 1    | the message `out.fatal()` received     |
| `TerminalUnavailableError` | `FatalError` | 1  | `command`; see [A Command that needs a terminal](commands.md#a-command-that-needs-a-terminal) |
| `WorkingDirectoryError`   | `LoomError`  | 1    | `cause`, the value capture threw; see [An unreadable working directory](host.md#an-unreadable-working-directory) |
| `InternalError`           | `LoomError`  | 1    | `cause`, the thrown value core wrapped, and `rule`, `sentence`, `correction` |
| `ResultError`             | `InternalError` | 1 | `path`, `kind`, and an `undefined` `cause`; see [Results](results.md) |

Core's default views open each failure with a prefix: the application name and a colon for every `UsageError`, as in `jsonkit: Unknown command "nope". Use one of: get, keys.`, so the operator reads who is speaking under rule 2 of the [failure message voice](#failure-message-voice). The name opens every line of a `UsageError`'s message, so an `InputError` that reports two problems opens both of its lines with it, as in `jsonkit: Option "--limit": Use decimal digits.` above `jsonkit: Argument "path" requires a value. Supply a value for "path".`, and the hint lines an `onFailure` hook adds below them carry no prefix. The failure's `message` holds the lines without the name, so an override reads the failure sentence without that prefix. `FatalError` takes no prefix, and `WorkingDirectoryError` takes the application name, as a usage error's line does. `DeclarationError`, `InternalError`, and `ResultError` take none either, because an operator never reads their sentence: in a distributed build their default text is the generic defect message, `jsonkit: Something went wrong.`, and in a development build core renders their [Developer Diagnostic](declaration-faults.md#developer-diagnostics) without consulting a view, under [Development builds](release-facts.md#development-builds).

`InputError` also reports an invalid invocation option, such as `invoke`'s `timeZone`, that names no declared input. Its `problems` list is empty and its `message` is its own sentence under [Invocation by name](invocation.md#invocation-by-name). An invalid `timeZone` fails during host capture, like a working-directory or release-fact failure, before the Application's failure views and `onFailure` hooks are installed. The caller's `failure` handler and the outcome receive the `InputError` with exit 2; its report uses core's default view with no hints.

`InputError.problems` includes broken [option groups](options.md#declared-option-groups) after the individual problems. A group problem has no singular `input` or `spelling`; readers narrow `reason` before reading those fields. A [one-way requirement](options.md#a-one-way-requirement)'s problem reads `'requires'`, and its `inputs` and `spellings` list the option that has the requirement first, then each option it needs. The individual problems carry the validation phase in authoring order: each required input the invocation omitted, and each value a validator rejected with the issues that validator returned. `spelling` is the token an operator would type: `--file` for an option, `--no-quiet` for a negative-only Boolean option, `-F` for a `shortOnly` option, and the declared name for an argument. In an [invocation by name](invocation.md#invocation-by-name) it is the declared name for an option too, the key the caller wrote. An omitted required argument is a `missing` problem like an omitted required option, so omission has one class whichever kind of input it names. An `invalid` problem always carries at least one issue: a validator that rejected a value and returned none reports `The validator rejected this value without an explanation. Supply a different value.`, the sentence core's own text uses. Error precedence is unchanged, because routing and token errors still precede validation. An action may also throw an `InputError` for a rule over a whole list of values under [ADR-0036](../decisions/0036-each-value-passes-the-same-validator.md); it carries the problems the action names, and it reports with exit code 2 after the middleware chain rather than before it.

`issuePath(issue)` returns the dotted path an issue names inside a value, such as `1` for the second value of a multiple option, or `undefined` when the issue names the value itself, so a view positions an issue the way core's default text does.

`reportedSpelling(option)` returns the `spelling` a problem names an [`OptionNode`](graph-inspection.md) by: its long form, else the negative form a negative-only Boolean option publishes, and otherwise its short form, which a `shortOnly` option alone publishes, so a negative `shortOnly` option reports `-k`, not `--no-keep`. An alias is never the reported spelling. Core's validation reads the same rule, so a plugin that builds an `InputProblem` for an option, such as a [configuration source](input-sources.md), names it as core does. An [invocation by name](invocation.md#invocation-by-name) types no spelling, so there every problem core reports, a parser fault's included, names the option by its declared name, and `reportedSpelling` itself is unchanged.

`candidates` on `UnknownCommandError` and `NonCallableCommandError` holds the canonical child names in authoring order. An alias never appears in it, a [visible alias](commands.md#visible-aliases) included, and neither does a hidden or a deprecated Command, the rule [ADR-0043](../decisions/0043-shell-completion-follows-cobras-protocol-and-never-evaluates-typed-text.md) applies to completion; a deprecated Command typed in full still routes, and its migration message lives on the help page. With candidates, the sentence ends `Use one of: get, keys.` With none, it ends `Supply the name of a declared command.` for `UnknownCommandError` and `Supply the name of a declared subcommand.` for `NonCallableCommandError`, so the sentence keeps its fix under the [failure message voice](#failure-message-voice).

For declared inputs, an `InputError`'s `message` follows `problems` order, with one line per issue of an `invalid` problem and one line per `missing` or group problem. An issue sentence containing newlines spans those additional lines. For an invalid invocation option with no problem, the message instead names the option and the accepted form, without repeating its received value.

An `InputError` and its problems carry no received value. An `onFailure` hook can read the raw value of an invalid problem through [`context.received(problem)`](lifecycle-hooks.md#failure-hints). Keeping that reader on the context prevents failure views, encoders, and an author's catch from reading a potentially secret value from the failure. Core's text never repeats the received value.

`NonCallableCommandError.argument` is a `string | undefined`. When routing reaches a group through one word from a parent that declares at least one argument and does not declare the [passthrough mode](options.md#passthrough), that word could also have been the parent's argument. On an argv run the sentence then ends with `To pass "completion" as an argument, write -- before it.`, naming the word the operator typed, alias or canonical name, and `argument` holds that word. It is `undefined` on every other run, an [invocation by name](invocation.md#invocation-by-name) included, because a call by name routes by path and has no word to escape. The constructor takes it as an optional third parameter, `argument?: string`, so `new NonCallableCommandError(path, candidates)` still compiles. No other failure gains the sentence: the unknown-command error and a structural fault raised below such a child, as in `textstat completion notes.txt` or `textstat completion --lines`, read as before. So `textstat completion` reads `Command "completion" requires a subcommand. Use one of: bash, zsh, fish, nu, powershell, install, update, uninstall. To pass "completion" as an argument, write -- before it.` The class, code, exit code, and rank are unchanged, under [ADR-0160](../decisions/0160-a-command-with-an-action-may-declare-arguments-and-hold-children-and-an-exact-child-name-routes-first.md).

`MisplacedOptionError.spelling` is the spelling as supplied, a letter of a short group as `-p`, and `commands` holds the path from the root of each visible Command below the one routing reached that declares that spelling, in authoring order, such as `[['get']]` or `[['cache', 'clear']]`, or the routed Command's own path alone when it declares a parent's own option with another value class, as [Global consumption and routing](commands.md#global-consumption-and-routing) describes. With one Command the sentence reads `Option "-p" belongs to command "get". Supply it after "get".`, the path joined by single spaces, and with several `Option "-p" belongs to commands get, keys. Supply it after the command name.` It names only Commands a listing shows and repeats the spelling alone, so it repeats no value under the [failure message voice](#failure-message-voice). A short group raises no class of its own: an undeclared letter is an `UnknownOptionError`, `=` after a Boolean or counted letter, or anything attached to an arity letter, an `UnexpectedValueError`, and a repeated letter of an option that is neither multiple, counted, nor [last-wins](options.md#last-occurrence-wins) a `RepeatedOptionError`.

Under argv, `UnknownOptionError`'s sentence reads `Unknown option "-r". Supply a declared option; prefix a hyphenated path with "./".` On a routed Command that declares at least one argument and does not declare the [passthrough mode](options.md#passthrough), it reads `Unknown option "-draft.txt". Supply a declared option, or pass it as an argument after "--".` instead, because there a word after the first bare `--` fills an argument whatever it starts with.

In an invocation by name, `UnknownOptionError` names the key the caller wrote and its sentence reads `Unknown option "verbos". Supply the name of a declared option.`, and a key of `args` the routed Command does not declare is an `UnexpectedArgumentError` whose `extra` holds that name, with the sentence `Command "get" declares no argument "pth". Supply the name of a declared argument.` A non-empty `passthrough` on a Command without the passthrough mode is an `UnexpectedArgumentError` whose `extra` holds those words, with the sentence `Command "get" declares no passthrough. Remove passthrough from the values.`

`UnexpectedValueError` reports a value attached to a spelling that takes none in its own word. For a Boolean option its sentence reads `Boolean option "-t" does not accept a value. Supply the flag alone.`, for a [counted option](options.md#counted-options) `Counted option "-v" does not accept a value. Repeat "-v" to raise its count.`, and for an [arity option](options.md#option-value-arity), whose constructor `kind` is `'arity'`, `Option "--point" takes its values as separate words. Supply each one after "--point" as its own word.`, each naming the spelling typed and repeating no value.

`MissingValueError` reports an option that takes a value supplied without one. Its `arity` is the declared count of words of an [arity option](options.md#option-value-arity), and `null` for an option without one. Its constructor takes an optional third parameter, `{ arity, received, refused? }`, where `received` counts the words the occurrence took and `refused` is the spelling of the option word that ended it: the part of a long word before its first `=`, or the first letter of a short group, so an attached value never prints. Without `refused` the sentence reads `Option "--point" requires 2 values and received 1. Supply 2 values after "--point".`, and with it `Option "--rename" requires 2 values, and "--old" reads as an option. Supply 2 values after "--rename"; a value that reads as an option cannot be one of them.`

`InternalError` wraps an unexpected exception or a non-error throw that no [translator](#translators) answered. Its message is the thrown error's message, or `An unknown error occurred.` for a thrown value that is not an Error; its `cause` is the thrown value itself. A validator that throws stays a `DeclarationError`, because only a returned issue states a validation verdict. An `InternalError` is a defect under rule 7 of the [failure message voice](#failure-message-voice), which shows the operator one generic message with no reason, and so is a `DeclarationError` that `run()` reports.

`LoomError` and the failure classes an author constructs, `FatalError`, `InputError`, and `DeclarationError`, accept the platform's `ErrorOptions` as their last constructor parameter, and `InternalError` keeps `cause` as its second, so a failure keeps the error it replaces as `cause`, as a translator does with `new InvalidJsonError({ cause: error })`. Core reads `cause` for nothing but a defect's findings and sets it on no failure it did not construct.

`FatalError` is the class `out.fatal()` throws. An application can subclass it and override the view for the subclass, which is how one fatal type implies one diagnostic, and the subclass can declare its own exit code.

## Declared exit codes

```ts sketch
type FailureExitCode = 1 | 2 | 3 /* … every whole number through */ | 125; // 1 through 125
type ExitCode = 0 | 1 | 2 /* … every whole number through */ | 255; // 0 through 255

abstract class LoomError extends Error {
  static readonly exitCode: FailureExitCode; // 1
  get exitCode(): FailureExitCode; // the class's code
  constructor(message: string, options?: ErrorOptions);
}

// The sysexits.h names, each with its literal number type.
const EX_USAGE: 64; // the command was used incorrectly
const EX_DATAERR: 65; // the input data was incorrect
const EX_NOINPUT: 66; // an input file did not exist or could not be read
const EX_NOUSER: 67; // an addressee is unknown
const EX_NOHOST: 68; // a host name is unknown
const EX_UNAVAILABLE: 69; // a service is unavailable
const EX_SOFTWARE: 70; // an internal software error
const EX_OSERR: 71; // an operating system error
const EX_OSFILE: 72; // a system file is missing or malformed
const EX_CANTCREAT: 73; // an output file cannot be created
const EX_IOERR: 74; // an input or output error
const EX_TEMPFAIL: 75; // a temporary failure; a retry may succeed
const EX_PROTOCOL: 76; // a remote system broke the protocol
const EX_NOPERM: 77; // permission is insufficient
const EX_CONFIG: 78; // the configuration is wrong
```

```ts
import { Application, EX_UNAVAILABLE, FatalError, override } from '@loomcli/core';

export class RegistryUnavailableError extends FatalError {
  static override readonly exitCode = EX_UNAVAILABLE;
  readonly status: number;

  constructor(status: number) {
    super(`The registry answered ${String(status)}.`);
    this.name = 'RegistryUnavailableError';
    this.status = status;
  }
}

// A failed health check prints `deploy: the registry is unavailable (503); retry later.` and exits 69.
const app = new Application('deploy', {
  views: [
    override(RegistryUnavailableError, {
      render: (failure) => `deploy: the registry is unavailable (${String(failure.status)}); retry later.\n`,
    }),
  ],
}).action(async ({ signal }) => {
  const response = await fetch('https://registry.example/health', { signal });
  if (!response.ok) {
    throw new RegistryUnavailableError(response.status);
  }
});
```

A failure class states its exit code once, on the class, so a script branches on the code the way a view branches on the class. [ADR-0045](../decisions/0045-a-failure-class-declares-its-exit-code.md) records the decision, and [ADR-0095](../decisions/0095-the-type-bounds-a-declared-exit-code.md) carries it forward with the type alone bounding the code.

- **The declaration.** A class declares its code as `static override readonly exitCode`. Core reads the code from the thrown failure's class, walking to the nearest ancestor that declares one, so a subclass that declares none exits with its parent's code and every class reaches `LoomError`'s 1. `failure.exitCode` reports the same value, so a view reads it on the instance, and a projection reads `Class.exitCode` without constructing a failure. Nothing sets a code per throw, so one class never exits with two codes.
- **Read from the class.** Core reads the code from the failure's class and captures nothing. A static the author's code rewrites, a static getter, and an instance field that shadows the accessor are the author's code, and core adds no rule for them, under [ADR-0095](../decisions/0095-the-type-bounds-a-declared-exit-code.md).
- **Read-only on the instance.** The instance's `exitCode` is an accessor without a setter, so TypeScript rejects a subclass that declares it as a property, `'exitCode' is defined as an accessor in class 'FatalError', but is overridden here in 'ShadowError' as an instance property.` (TS2610), and an assignment to it as a read-only property (TS2540).
- **The range.** A class declares 1, 2, or a code from 3 through 125, the members of the exported `FailureExitCode`. 1 and 2 keep core's meanings, an application failure and invalid input. 0 and every code from 126 up are reserved: 0 is success, 126 and 127 belong to the shell, and 128 plus a signal number reports a signal, which covers 129, 130, 131, 141, and 143.
- **Type checks.** `LoomError` types its static as `FailureExitCode`, so TypeScript rejects a literal outside the range and a plain `number` on the class line as a static side that incorrectly extends its base. A `readonly` static with a literal initializer takes that literal as its type, so a class whose own subclasses declare other codes annotates its declaration, `static override readonly exitCode: FailureExitCode = EX_DATAERR;`.
- **No run-time check.** `LoomError`'s constructor reads no exit code to judge it. A class that declares a reserved code through JavaScript or `any` exits with that code, because a value that bypasses the types gets no rule. Core never clamps or replaces a code.
- **The sysexits names.** `@loomcli/core` exports the fifteen constants above as flat names with literal types, the values of `sysexits.h`. `EX_OK` is not exported, because no failure declares 0. `EX_USAGE` serves an author's own usage failure: core raises invalid input as 2 and never 64, and no application setting changes that.
- **Core's classes.** `LoomError` declares 1 and `UsageError` declares 2, and every other core class inherits its code, so the table in [Failure classes](#failure-classes) holds. `LoomError`'s constructor takes the message and the platform's optional `ErrorOptions`, and no code.
- **Wherever it is raised.** The declared code holds for a failure an action throws, a failure a [middleware](middleware.md) throws before its `next()` has settled, and a failure a [configuration source](input-sources.md) throws or rejects with, and it holds for a failure a [translator](#translators) returns for a foreign throw from any of the three. A class that declares 2 without extending `UsageError` exits 2 but takes no application-name prefix, which core's default text adds for a `UsageError` alone, and no `UsageError` override reaches it.
- **What outranks it.** The ordering in [Signals, cancellation, and shutdown](signals.md) is unchanged: a cancelled run resolves its signal's code whatever failure its action raised, and a broken failure view or destination forces 1. A working view cannot change the code.

## Failure codes

```ts sketch
abstract class LoomError extends Error {
  static readonly code: string; // 'failure'; a kebab-case code
  static readonly exitCode: FailureExitCode; // 1
  get exitCode(): FailureExitCode;
  constructor(message: string, options?: ErrorOptions);
}
class FatalError extends LoomError {
  static override readonly code: string; // 'fatal'; each core class annotates its code as string
}
function isFailureCode(value: unknown): value is string;
```

```ts
import { EX_DATAERR, FatalError } from '@loomcli/core';

// `jsonkit get missing -f doc.json` exits 65, and a machine reader branches on `path-not-found`.
export class PathNotFoundError extends FatalError {
  static override readonly code = 'path-not-found';
  static override readonly exitCode = EX_DATAERR;
  readonly path: string;

  constructor(path: string) {
    super(`Path not found: "${path}". Run jsonkit keys to list the keys at the root.`);
    this.name = 'PathNotFoundError';
    this.path = path;
  }
}
```

A failure class states a failure code once, on the class, so a script or an agent tells one failure from another where many share an exit code. The code is read the way [Declared exit codes](#declared-exit-codes) reads the exit code. [ADR-0064](../decisions/0064-a-failure-class-declares-a-failure-code-and-a-plugin-encodes-the-failure-form-by-media-type.md) records the decision.

| Class                     | Failure code                   |
| ------------------------- | ------------------------------ |
| `LoomError`               | `failure`                      |
| `UsageError`              | `usage`                        |
| `InputError`              | `invalid-input`                |
| `UnknownCommandError`     | `unknown-command`              |
| `NonCallableCommandError` | `missing-subcommand`           |
| `UnexpectedArgumentError` | `unexpected-argument`          |
| `UnknownOptionError`      | `unknown-option`               |
| `MissingValueError`       | `missing-value`                |
| `UnexpectedValueError`    | `unexpected-value`             |
| `RepeatedOptionError`     | `repeated-option`              |
| `MisplacedOptionError`    | `misplaced-option`             |
| `FatalError`              | `fatal`                        |
| `TerminalUnavailableError` | `terminal-unavailable`       |
| `WorkingDirectoryError`   | `working-directory-unreadable` |
| `DeclarationError`        | `internal`                     |
| `InternalError`           | `internal`                     |
| `ResultError`             | `internal`, inherited          |

- **The declaration.** A class declares its code as `static override readonly code`. Core reads the code from the thrown failure's class, walking to the nearest ancestor that declares one, so an author class that declares none reads its parent's: a bare `FatalError` subclass reads `fatal`, and a class that extends jsonkit's `PathNotFoundError` without a code reads `path-not-found`. A projection reads `Class.code` without constructing a failure.
- **The grammar.** A code is one or more words of lowercase ASCII letters and digits joined by single hyphens, the grammar of the rule name that ends a [rule identity](declaration-faults.md#developer-diagnostics), such as `path-not-found` or `http-503`. It has no package part: a code names one failure of the application that raises it. `isFailureCode(value)`, exported from `@loomcli/core`, answers whether a value is a string in this grammar, the check `LoomError`'s constructor runs, so a projection that lists classes no run has constructed, as the [manifest](../plugins/manifest.md#manifest-failures) does, checks a code against core's grammar instead of a copy.
- **Read from the class.** Core reads the code from the failure's class as it reads the exit code, and captures nothing, under [ADR-0095](../decisions/0095-the-type-bounds-a-declared-exit-code.md).
- **On the class alone.** A failure instance carries no `code` member of core's. The [failure form](#the-failure-form) reports the class's code, and an author's own instance field named `code`, such as one copied from a Node system error, keeps its own meaning.
- **Type checks.** `LoomError` types its static as `string`, and every core class annotates its own as `string`, so a subclass declares any literal. A `readonly` static with a literal initializer takes that literal as its type, so an author class whose own subclasses declare other codes annotates its declaration, `static override readonly code: string = 'registry';`. A static that is not a string is a compile error, as a static side that incorrectly extends its base (TS2417). The types do not check the grammar.
- **An invalid code.** `LoomError`'s constructor reads the class's code and, when it is not a string in the grammar, throws a `DeclarationError` under `@loomcli/core/failure-code` in place of the failure: `Failure class "RegistryDownError" declares failure code "Registry_Down".`, with the correction `Declare a kebab-case code of lowercase letters and digits, such as "registry-down".` and an explanation that says a machine reader branches on the code, so it follows one grammar. A value that is not a string reads `declares a failure code that is not a string.` in place of `declares failure code "Registry_Down".` The class is named by `new.target.name`, escaped, and the fault carries no finding, because a class declaration is no call. A failure constructed inside a run reports the fault with code 1, by build as [Development builds](release-facts.md#development-builds) states, and one constructed outside a run throws at that line.
- **Author faults read `internal`.** `DeclarationError`, `InternalError`, and `ResultError` read `internal`, and the failure form reads `internal` for every failure that is an instance of `DeclarationError` or `InternalError`, in both builds, so no rule identity and no class reaches a machine reader. A defect a [translator](#translators) never answered and a build fault both read `internal`.
- **Its readers.** The [failure form](#the-failure-form) carries the code to [`invoke`](invocation.md#invocation-by-name)'s outcome, to a [failure encoder](failure-views.md#failure-encoders), and to the [MCP](../plugins/mcp.md) plugin's failed calls, and the [manifest](../plugins/manifest.md#manifest-failures) lists each declared failure by its class's code.

## The failure form

```ts sketch
interface FailureForm {
  readonly code: string; // the class's failure code; 'internal' for a defect or a declaration fault
  readonly exitCode: FailureExitCode; // the failure's declared exit code
  readonly message: string; // the sentence as plain text, without the application-name prefix
  readonly hints: readonly string[]; // the onFailure lines as plain text, in the order the failure view receives them
}
```

```ts
import { Application } from '@loomcli/core';
import { oneOf } from '@loomcli/validators';

const textstat = new Application('textstat')
  .argument('files', { required: true, variadic: true })
  .option('metric', { type: 'string', validate: oneOf(['bytes', 'words', 'lines']) })
  .action(({ args, out }) => out.print(args.files.join('\n')));

// `textstat --metric nope one.txt`, run by name: the form is the same data a failure encoder writes.
const outcome = await textstat.invoke([], { args: { files: ['one.txt'] }, options: { metric: 'nope' } });
if (outcome.status === 'failed') {
  // {"code":"invalid-input","exitCode":2,"message":"Option \"metric\": Expected one of: bytes, words, lines.","hints":[]}
  process.stdout.write(`${JSON.stringify(outcome.form)}\n`);
}
```

The failure form is one failure as plain data, so a reader that cannot parse prose reads what went wrong. Core builds it, and the readers that need a failure as data share it: [`invoke`](invocation.md#invocation-by-name)'s outcome and its caller's handler, a [failure encoder](failure-views.md#failure-encoders) under `run()`, and the [MCP](../plugins/mcp.md) plugin. [ADR-0064](../decisions/0064-a-failure-class-declares-a-failure-code-and-a-plugin-encodes-the-failure-form-by-media-type.md) records the decision.

- **When.** Core builds the failure event's form after the [translators](#translators), before the `onFailure` [hooks](lifecycle-hooks.md#failure-hints), so it reads the translated failure's class and carries no hints. Core logs that event before running the hooks, then builds the report's form with the hooks' hints. It is a frozen plain object whose keys are, in order, `code`, `exitCode`, `message`, and `hints`.
- **`code`.** The class's [failure code](#failure-codes), or `internal` for a defect or a declaration fault.
- **`exitCode`.** The failure's declared exit code, the value `failure.exitCode` reads. The code the run resolves can differ: a broken failure view, `onFailure` or `onLog` hook, or failure encoder forces 1, and a cancelled run keeps its signal's code. `invoke`'s outcome reports that code beside the form.
- **`message`.** English in every locale, under [What stays English](localization.md#what-stays-english). For an operator failure, the failure's `message`: the sentence without the application-name prefix, so a usage error that reports two problems holds both lines, separated by one line break, with no trailing newline. Core resolves its markup as plain text, as [`invoke`](invocation.md#invocation-by-name) resolves its captured text, with no color, modifier, or hyperlink. For a defect or a declaration fault, the message follows the build: `Something went wrong.` in a [distributed build](release-facts.md#development-builds), and the fault's `sentence` in a development build. A form never carries a cause, a stack, a finding, or a rule identity.
- **`hints`.** The hints the [failure view context](failure-views.md#failure-view-context) receives, each resolved as plain text, in the same order. It is `[]` in the failure event's form, when no hook contributed and for a failure no hook runs for, such as a build fault.
- **Nothing else.** The form carries no exit name, because the [manifest](../plugins/manifest.md)'s `exitCodes` table explains each number, and no fact of the class, such as `InputError.problems`. A later field can add class facts without changing the four.
- **Not on the views.** A failure view and an `onFailure` hook receive the failure and their contexts, never the form.
- **Names.** `FailureForm` is exported from `@loomcli/core`.

## Translators

```ts sketch
type ErrorClass<Thrown extends object> = abstract new (...args: never[]) => Thrown;
type Translator<Thrown extends object> = (error: Thrown) => LoomError | undefined;
function translate<Thrown extends object>(key: ErrorClass<Thrown>, translator: Translator<Thrown>): Translation; // Translation is opaque and branded

interface ApplicationOptions {
  translators?: readonly Translation[];
  // ...
}
interface PluginDefinition<Options extends PluginOptions, Theme extends ThemeMapping = ThemeMapping> {
  translators?: readonly Translation[];
  // ...
}
```

```ts
import { Application, EX_DATAERR, FatalError, translate } from '@loomcli/core';

// JSON.parse throws a SyntaxError for a malformed document, and the reader no longer catches it:
// `jsonkit -f broken.json` exits 65 and writes the class's sentence.
export class InvalidJsonError extends FatalError {
  static override readonly exitCode = EX_DATAERR;

  constructor(options?: ErrorOptions) {
    super('The document is not valid JSON. Correct its syntax, or supply another document.', options);
    this.name = 'InvalidJsonError';
  }
}

export const jsonkit = new Application('jsonkit', {
  translators: [translate(SyntaxError, (error) => new InvalidJsonError({ cause: error }))],
})
  .option('file', { type: 'content', required: true, short: 'f' })
  .action(async ({ options, out }) => {
    const document: unknown = JSON.parse(await options.file.text());
    await out.print(JSON.stringify(document));
  });
```

A translator turns a foreign throw, an error a library or the platform raised, into one of the author's failure classes, so the failure exits with the class's code and renders through its view, and no action repeats the catch. [ADR-0049](../decisions/0049-a-translator-turns-a-foreign-throw-into-a-failure-class.md) records the decision.

- **The translation.** `translate(key, translator)` pairs an error class with a function and returns a `Translation`. The function receives the thrown instance, typed from the class with no narrowing, and returns a failure or `undefined`. `undefined` passes the throw on. An error that shares its class with others, such as Node's system errors, which are `Error` instances told apart by `code`, is keyed on that class and checked inside the function.
- **Who registers them.** An application lists its translations under `translators`, and a plugin under its own `translators`, so a plugin that wraps a client ships the translations for that client's errors.
- **Resolution.** The walk [Views](views.md) defines: the application's list first, then each installed plugin's in installation order. At each contributor the thrown value's prototype chain is walked in full, most derived first, before the next contributor is consulted, and a translation matches when its key's `prototype` is the link being walked. Within one contributor, translations for one class run in list order, and one class may hold several. The first translator that returns a failure wins, so an application's translation keyed on `Error` answers before a plugin's keyed on `SyntaxError`.
- **What reaches a translator.** A throw from an action, from a [middleware](middleware.md), or from an [input source](input-sources.md) resolver, the configuration source included. The action's work includes the row source it passes to `out.results` or to `out.render` with a row view, and the write it awaits, so a source's throw and a destination's write failure, such as `ENOSPC`, that the action lets propagate reach the translators too. A write to a stdout whose reader closed the pipe rejects with the run signal's reason, a cancellation echo, so it never reaches them. A `LoomError` is never offered, and neither is a value with no prototype chain a class can match, such as a thrown string or an object with a `null` prototype; those report as today. A chain that a construction built to break the code makes unreadable gets no rule, under [ADR-0093](../decisions/0093-a-value-that-bypasses-the-types-gets-no-rule.md). A cancellation echo, the signal's reason or an `AbortError` in a cancelled run, is never offered and keeps its signal's code under [Signals, cancellation, and shutdown](signals.md). A throw from Loom's own contracts is never offered: a translator, an `onFailure` hook, a validator, a plugin loader, a `next()` misuse, and the result contract each report a defect in the code that broke the contract. A view's failure that the action or a middleware lets propagate is that code's throw and is offered like it, under [ADR-0097](../decisions/0097-one-ordinary-failure-path-where-an-authors-catch-is-final.md).
- **Where it happens.** Core offers a throw once, at the point it would otherwise wrap it as an `InternalError`: where it leaves the middleware chain, for an action's or a middleware's throw, and where the resolver's call settles, for a source's throw, ahead of the plugin-fault wrap [Input sources](input-sources.md) applies. A row source that throws after the action settled, because the action never awaited its call, is offered once where core reports it as a deferred fault under [Results](results.md); the translated failure, or a throwing translator's defect, takes that internal error's place and its report, and it turns a would-be 0 into its own code, while a failure the run already reported as primary keeps its code. The rows the source yielded before the throw stay written, no `tail` is written, and the incomplete-result line precedes the translated failure's report, as it precedes any fault's. A middleware that awaits `next()` therefore sees the action's own throw, as it does without translators, and one that rethrows it passes the same value on. A middleware's own throw during unwinding, after its `next()` has settled, is that middleware's throw and is offered like any other, under [ADR-0097](../decisions/0097-one-ordinary-failure-path-where-an-authors-catch-is-final.md). A translated failure or a throwing translator's defect from a source is held like the source's own failure and raised at the dispatch boundary, so a takeover such as `--help` reports neither.
- **The translated failure.** It reports as the failure the action raised would: it exits with its class's code under [Declared exit codes](#declared-exit-codes), each `onFailure` hook receives it, and its view renders it. Cancellation still outranks it. It prints the same text in a development build and a distributed one, because it is an operator failure.
- **The cause.** A failure carries the foreign throw only when the translator passes it, `{ cause: error }`. Core never sets `cause` on the failure a translator returns.
- **A translator that throws.** Its throw is a foreign throw from the author's code: core consults no later translator and reports an `InternalError` under `@loomcli/core/foreign-throw` through the ordinary failure path, with the translator's throw as its `cause`, so the [Developer Diagnostic](declaration-faults.md#developer-diagnostics) shows the translator's own line and its throw. The throw is never offered to a translator, so no translator answers its own failure. A distributed build prints the generic defect message and exits 1. A translator's answer that is not a failure or `undefined`, such as a string or a promise, gets no rule, because its type rejects it, under [ADR-0093](../decisions/0093-a-value-that-bypasses-the-types-gets-no-rule.md).
- **Synchronous.** A translator runs synchronously and receives the thrown value alone.
- **Names and faults.** `translate`, `Translation`, `Translator`, and `ErrorClass` are exported. A translation another installed copy of core built is a `DeclarationError` from the call that holds the list, `plugin()` for a plugin's list and the Application constructor for the application's. The types give `translate()` a class key and a translator function. A key that is a failure class is the author's to avoid: core never offers a failure to a translator, so such a translation never runs.

## The ordinary failure path

A failure takes one path. An action's or a middleware's throw leaves the chain, a foreign throw is offered to the [translators](#translators), each `onFailure` [hook](lifecycle-hooks.md#failure-hints) adds hint lines, the [failure view](failure-views.md) or a [failure encoder](failure-views.md#failure-encoders) writes the report, and `run()` resolves the failure's exit code. While the terminal is lent to a child program, the report waits until every lend has settled, under [Lending the terminal](output.md#lending-the-terminal), so it stays the last thing on stderr. The class of the thrown failure decides its exit code under [Declared exit codes](#declared-exit-codes) and its failure code under [Failure codes](#failure-codes).

An author's catch is final under [ADR-0097](../decisions/0097-one-ordinary-failure-path-where-an-authors-catch-is-final.md). When author or plugin code catches a failure and continues, the run's outcome is what that code produces, and core adds no rule in either direction: it neither records a caught failure to decide the exit code later nor turns a failure that code lets propagate into a success. A failure no code caught still fails the run.

View and destination failures that no [translator](#translators) answers are internal errors and return code 1, and a translated one returns its failure's code, except in a cancelled run as [Signals, cancellation, and shutdown](signals.md) defines it, where the code stays the signal's and the fault is reported as text; every rule below reads with that carve-out and one more: a failure the chain or the action raised stays primary over a view failure no code awaited and keeps its own code, so an action that throws an `InputError` after an unawaited broken `out.render` returns 2 and the view failure reports after it. The rules speak of the chain, because a middleware calls `out.render` and the semantic methods under the same output contract an action has, and the help page is rendered by one.

These rules cover the failures of Loom's output and reporting.

- **An output view throws.** The `out.render` call rejects with the view's error, and nothing is written for that call under a whole view; a row view's pieces before the fault stand, under [Results](results.md). Later output still writes. A rejection the action or a middleware lets propagate is that code's failure: a foreign throw is offered to the [translators](#translators) like any other, so a view that calls a library whose error the application translates reports the translated failure, and one no translator answers is a foreign throw under `@loomcli/core/foreign-throw`; a thrown failure class keeps its own code. A call no code awaited has no catcher, so after the chain has settled core reports the view's throw through the ordinary failure path the same way, translators included, after any failure the chain raised, and a run that would have returned 0 returns the failure's code. A rejection the code caught is final.
- **A lane view, or a view a semantic call passed, throws.** The semantic call rejects with the view's error, and nothing is written for that call. The rest of the previous rule applies.
- **The reader of stdout closes the pipe.** A write to the run's stdout fails with `EPIPE`, which Node and Bun both report, or with `ENOTCONN`, which Bun reports for a macOS socket stdout. It is the end of the run, not a defect: core aborts the run signal with the closed-pipe reason under [Signals, cancellation, and shutdown](signals.md), the call and every later stdout write reject with that reason, which is silent, and core writes no failure report and no incomplete-result line for it, logs no failure event, and returns 141. Stderr's closed reader, and every write captured by an [invocation by name](invocation.md#invocation-by-name), take the row below.
- **A destination write fails.** The call rejects, later writes to that destination reject, core reports the broken destination by build through one plain stderr fallback, the generic defect message in a distributed build, at most once per run, and the Developer Diagnostic of `@loomcli/core/broken-destination`, whose sentence is `Could not write invocation output.`, in a development build, and returns 1, unless the action awaits the call, lets its rejection propagate, and a [translator](#translators) answers it: the translated failure then reports in place of the fallback report and returns its own code.
- **A failure view throws.** Core writes the default text of the original failure through the plain fallback path on stderr, bypassing every override whichever contributor made it, then reports the broken view by build: the generic defect message in a distributed build, at most once per run, and the Developer Diagnostic of `@loomcli/core/broken-failure-view`, whose sentence is `Rendering the failure failed: <reason>`, in a development build. It returns 1. The original failure stays primary.
- **A failure encoder throws or returns a non-string.** Core writes the default text of the original failure through the plain fallback path on stderr, then reports the broken encoder by build: the generic defect message in a distributed build, at most once per run, and the Developer Diagnostic of `@loomcli/core/broken-failure-encoder` in a development build, under [Failure encoders](failure-views.md#failure-encoders). It returns 1. The original failure stays primary.
- **An `onFailure` hook throws.** Core calls no later hook and writes the failure's default text with no plugin's hints through the plain fallback path, then reports the throw as a foreign throw by build, and returns 1. The original failure stays primary. [Failure hints](lifecycle-hooks.md#failure-hints) states the report.
- **An `onLog` hook throws.** Core keeps calling the hook for every later event of the run. It reports the hook's first throw once, after the outcome and every other report through the ordinary failure path, with only an `onLiveRegions` hook's first throw and a broken destination's report after it, as a foreign throw by build, and returns 1, or the signal's code in a cancelled run, under [Observing log events](lifecycle-hooks.md#observing-log-events). A value the hook returns gets no rule.
- **The fallback write fails.** Reporting stops. `run()` still resolves 1.

Successful completion requires output completion. A view failure during the chain or the action makes the invocation unsuccessful when the action or the middleware lets the rejection propagate or never awaits the call. When that code catches the rejection, the run's outcome is what the code produces, under [ADR-0097](../decisions/0097-one-ordinary-failure-path-where-an-authors-catch-is-final.md). A value a view returns in place of a string gets no rule, under [ADR-0093](../decisions/0093-a-value-that-bypasses-the-types-gets-no-rule.md): core writes what `String()` reads from it. The fallback path calls no override and no lane; it calls core's default text function. The reason a thrown value gives is its message when it is an Error, and `An unknown error occurred.` when it is not. The plain fallback path writes the reason on one line, with each control character and line separator escaped by [`escapeControlCharacters`](styles.md#strings-and-composition).

## Failure message voice

A failure message tells its reader what went wrong and what to do instead. This section states the rule every message Loom ships follows. [ADR-0047](../decisions/0047-an-operator-message-says-what-went-wrong-and-what-to-do-instead.md) records the decision. [Failure views](failure-views.md#failure-views) describe how core renders a failure, and [Issue codes](../libs/validators.md#issue-codes) describe how an author rewords a catalog sentence.

```text
Before: textstat: Option "--config": File "settings.json" is not valid JSON.
After:  textstat: Option "--config": File "settings.json" is not valid JSON at line 3, column 7. Correct its syntax, or supply another file.
```

The rules below bind every operator message Loom ships: core, `@loomcli/plugins`, `@loomcli/validators`, `@loomcli/prompts`, and the `loom` bin. Loom cannot check a message an application writes. Loom's own sentences live in [message modules](#where-looms-messages-live), and a [voice test](#what-the-voice-test-holds) holds them to the rules a test can judge.

1. **Know who reads the message.**
   - **Operator message.** Any message that runs after the application is built and shipped: a usage error, a rejected value, a warning, a fatal error an action raises, and a defect. Its reader ran the application and cannot change its code.
   - **Author message.** A message that runs while the author develops the application: a declaration fault at a call, an attach, or graph build under [Declaration faults](declaration-faults.md), and any other code or build fault. An author message never prints on a shipped application. It follows rule 2 addressed to the author, and each rule's diagnostic under [Declaration faults](declaration-faults.md) already does.

2. **Say what went wrong and what to do instead.** Every operator message has two required parts:
   - **What went wrong**, naming the specific thing: the input, the file, the position, or the path.
   - **What to do instead**: an action, or what is accepted.

   For a rejected value, the catalog's `Expected ...` sentence is the second part, because core prefixes the input's name under [Issues and validator failures](validation.md#issues-and-validator-failures): `Option "--workers": Expected a whole number from 1 through 64.`

   | Before                                   | After                                                                              | What changed                          |
   | ---------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------- |
   | `app: Argument "path": Expected a path.` | `app: Argument "path": Expected a nonempty path with no NUL character.` | The accepted form is specific. |
   | `Unknown command "nope".`                | `Unknown command "nope". Supply the name of a declared command.`                   | The sentence gains its fix.           |

3. **Leave plugin pointers to hint lines.** A pointer that depends on which plugins are installed, such as `Run with --help.`, an `--explain` option, or a suggested spelling, never appears in core's sentence, because core cannot know the plugin is installed. It arrives as a hint line from a plugin's `onFailure` hook under [Failure hints](lifecycle-hooks.md#failure-hints), or, for a suggestion, in the sentence a plugin's own failure view writes, as the [suggestions](../plugins/suggestions.md) plugin does.

4. **Repeat a value only when it is known not to be secret.**
   - **Core and the catalog** never repeat an input's value, because they cannot know the value is not a secret. They describe what is accepted instead. Core already drops an unknown option's inline value after `=`, so the message for `--tokn=abc123` names `--tokn` alone. A Command word and an option spelling are structure, not an input's value, so core repeats them. On a Command with children that declares no argument, under [Application declarations](application.md), a word in the position after it is a command word, never an input's value, and core may repeat it. On a Command with children that declares arguments, a word in that position is an input's value unless it names a child, so core repeats it only when it named a child, as the missing-subcommand sentence does.
   - **A plugin** may repeat a value of an input it owns when it knows the value is not a secret: the configuration plugin repeats the `--config` file path.

5. **Escape everything repeated.** Escaping for quoted diagnostic text covers control characters and line separators, and also these format characters:
   - the bidirectional embedding, override, and isolate controls U+202A through U+202E and U+2066 through U+2069;
   - the marks U+200E, U+200F, and U+061C.

   [`escapeControlCharacters`](styles.md#strings-and-composition) escapes all of them, and so does every place a Loom failure message quotes raw text. Results output is untouched, because right-to-left text uses these marks legitimately. Other format characters stay as they are: a zero-width joiner inside an emoji and a soft hyphen are ordinary text.

6. **Quote no text Loom did not write.** An operator message Loom ships never includes text Loom did not write: a thrown cause, an engine or Node.js reason, or a stack. Such text is a leak. It can hold a path or a value the operator never supplied, it changes between runtimes and versions, and it gives the operator no step to take. The rule binds core, `@loomcli/plugins`, `@loomcli/validators`, `@loomcli/prompts`, and the `loom` bin, and not applications. The `loom` bin is a toolchain that runs other programs and the author's code, so it may relay what they said, such as git's report, Bun's build output, or the error the author's application module threw, and its voice test pins each site with its reason, as [What the voice test holds](#what-the-voice-test-holds) lists. Its own sentences never quote a Node.js or engine reason: a sentence about a file it cannot write, remove, or read, a program it cannot start, or a request that gets no response names the cause in Loom's words, with a step, as in `Cannot write .changes/README.md, because .changes is a file. Remove or rename it, then run loom init again.`, and one table words each cause the same at every site. A system error no code caught reaches the bin's failure line with its facts, and the line names its path, what the call was doing to it, and the cause, as in `Cannot open /work/notes/notes.md, because it does not exist. Check the path and each folder on the way to it, then run the command again.`, or, when the error carries no path, a general sentence that names the code. Any other throw that reaches the line prints its own message, which for a defect of the bin's own inputs, such as a runtime's internal `ERR_*` error, is a runtime's text. [ADR-0164](../decisions/0164-looms-operator-messages-live-in-message-modules-and-a-voice-test-per-package-reads-them.md) lists those sentences and those defects.

7. **A defect shows one generic message.** A defect is a failure only the author can fix: an unexpected exception no [translator](#translators) answered, a broken view, `onFailure` or `onLog` hook, or translator, a broken result contract, or an author fault rule 8 classifies as one. It is the application's equivalent of an HTTP 500. A log record that a logging plugin the author installed writes to the console is not an operator message, and may carry the defect's detail. In a distributed build the operator sees one generic message with no reason, no class name, and no code detail:

   ```text
   jsonkit: Something went wrong.
   ```

   The wording follows the status phrase web frameworks show for a 500, such as `Internal Server Error` and Rails' `We're sorry, but something went wrong.`, and claims nothing on the author's behalf: not that the fault is a bug, not where to report it, and not the version. The run exits 1, or keeps its cancellation code when the run was cancelled, as [Signals, cancellation, and shutdown](signals.md) ranks it.
   - **The exception to rule 2.** The generic message is the one operator message with no next step, because a defect has none Loom can name honestly.
   - **Replacing it.** `override(InternalError, view)` replaces the message for defects, and `override(DeclarationError, view)` replaces it for declaration faults.
   - **The failure form.** In a distributed build, a defect's [failure form](#the-failure-form) carries the same generic message, `Something went wrong.`, and the code `internal`, so a JSON line or an invocation by name names no rule and no class either.
   - **The author's detail.** The author sees what broke and how to fix it in a [Developer Diagnostic](declaration-faults.md#developer-diagnostics), which a [development build](release-facts.md#development-builds) renders in place of the generic message. The run's [release facts](release-facts.md), which the build bakes in, decide which build a run is.
   - **Encode faults.** The formatter's and the manifest's encode faults are defects under this rule: their sentences are the author's detail, and the operator of a [distributed build](release-facts.md#development-builds) sees the generic message.

8. **Classify an author fault that reaches a shipped application.** Some author faults can still reach an operator: a machine-dependent default its validator rejects at `run()`, an out-of-range exit code on a failure class constructed only on a failure path, two copies of one package, a validator that throws or returns a malformed result, and a plugin loader or `next()` fault.
   - A fault the operator can fix becomes an operator message under rules 2 through 6.
   - A fault only the author can fix is a defect under rule 7, and its message never advises the operator to change the application.
   - A validator that rejects with no issues is a fault the operator can fix, by supplying a different value, so it stays an operator message: `The validator rejected this value without an explanation. Supply a different value.`

   Moving a check earlier, so the fault cannot reach a shipped application, is separate work under [ADR-0093](../decisions/0093-a-value-that-bypasses-the-types-gets-no-rule.md).

### Banned words

An operator message Loom ships uses the [glossary](../glossary.md)'s terms. It never contains a word the first column lists, at the start of any word and in any case, so `presentation` also bars `Presentations` and `presentational`. Write the second column's word instead. The voice test reads this table.

| Do not write | Write |
| --- | --- |
| `presentation` | view, formatter, or request, whichever is meant |

### Where Loom's messages live

Every implementation keeps its operator sentences in dedicated message modules checked by a per-package voice test, under [ADR-0164](../decisions/0164-looms-operator-messages-live-in-message-modules-and-a-voice-test-per-package-reads-them.md). The details below describe the TypeScript implementation's `messages.ts` modules and `tests/message-voice.test.ts` checks; for Rust's `messages.rs` modules and `#[loomcli_core::messages]` attribute, see [rust/AGENTS.md](../../rust/AGENTS.md#conventions) and [Rust port ADR-0007](../../rust/docs/decisions/0007-a-message-module-becomes-phrases-through-an-attribute-and-a-phrasebook-implements-its-trait.md).

Each sentence Loom says to an operator lives in the internal `messages.ts` beside the code that raises or writes it, under [ADR-0164](../decisions/0164-looms-operator-messages-live-in-message-modules-and-a-voice-test-per-package-reads-them.md): `typescript/packages/core/src/failures/messages.ts` holds the failure classes' sentences, `typescript/packages/core/src/inputs/messages.ts` the validation phase's, and `typescript/packages/plugins/src/config/messages.ts` the configuration plugin's. A package whose `src` has no folders keeps one at `src/messages.ts`. The `loom` bin keeps each command's sentences, with those of the helpers that do its work, in `src/commands/<command>/messages.ts`, so they load only on a route that reaches that work, and another command whose route calls such a helper, as `loom pr check` calls the fragment reader, loads that module too. A launch loads every command declaration and no command's work, so the issues the declarations' validators report, the sentences of the helpers a declaration imports, and the package-directory helper's one sentence live in `src/helpers/messages.ts`, the one message module every launch loads. The bin's launch test fails when a launch that routes to no command's work loads a command's message module. A launch does load about 9 KB more of the bundle than before the message modules, since each sentence is a function beside the caller that now calls it, and the measured launch time shows no difference beyond the machine's noise; [ADR-0164](../decisions/0164-looms-operator-messages-live-in-message-modules-and-a-voice-test-per-package-reads-them.md) records the numbers. Each sentence is a named export, a function of the values it repeats or a constant when it takes none, and it returns the sentence as a string; the code that raises the failure or writes the line calls it.

- **What lives there.** A failure's sentence, a hint line a plugin adds under a failure, a line written at `-v` or `-vv`, a log call's message template, which `-v` and `-vv` show the operator under [ADR-0174](../decisions/0174-v-shows-the-log-through-message-templates-and-out-keeps-what-the-operator-is-told.md), and a notice, a warning, or a confirmation a plugin or the `loom` bin prints. A failure's sentence includes each issue Loom's own code reports, a question's line under an answer it rejects, and the error text an MCP server returns, and core's line of a result sequence that stopped early moves with them.
- **Exports are sentences.** A message module exports sentences and nothing else, because each export is a [phrasebook](localization.md#phrasebooks) entry: every exported function declares the return type `string`, every exported constant is a string or template literal, and the voice test fails on an export of any other shape and on an overloaded export, whose phrasebook entry would follow its last signature alone. A log template is a constant, and the code that logs it builds its fields. Phrasing that another module's sentence or a Developer Diagnostic composes, such as core's `quoted`, its Command subjects and sentence openings, and an input's subject, lives in the concept module's internal `wording.ts`, a wording module, which the voice test reads as it reads a message module and no phrasebook covers. A defect's sentence, such as a result-contract defect's, addresses the author and stays beside the code that raises it.
- **What stays.** Core renders no fixed label. The other packages' fixed labels, help headings, the `repeatable` fact, the key hints under a question, and table and record labels, stay with the view that prints them until their package joins [localization](localization.md#which-sentences-localize), which moves them into its message modules. A Developer Diagnostic, which addresses the author, does not move: its rule's headline and explanation stay in the rules registry, and its sentence and correction where the code that raises it writes them. The log record keeps a log template as written.
- **The validators catalog.** `@loomcli/validators`'s public issue codes stay in `codes.ts`, and each code's `message` calls a sentence of the package's internal `messages.ts`.
- **Localization.** A message module is plain English functions, and no entry point exports one. Its export names and parameter types are public through its package's member of `MessagePackages`, which `phrasebook()` checks an author's phrasebook against. Code raises and writes a sentence through a [phrase](localization.md#phrases), so core renders it in the run's language where it renders text for a person, and the failure form and every machine-read surface stay English, under [Localization](localization.md).

### What the voice test holds

Each package whose sentences reach an operator has one voice test, `tests/message-voice.test.ts`: `@loomcli/core`, `@loomcli/plugins`, `@loomcli/validators`, `@loomcli/prompts`, `@loomcli/loom`, and `@loom/mcp`. It is a test of Loom's own repository, not a lint rule for authors, and it reads only its package's message modules, plus one plain text scan of the package's other source files for gathering and rule 6. It holds four checks:

1. **Banned words.** No literal in a message module contains a word the [banned-word table](#banned-words) lists.
2. **Rule 5.** Every `${...}` in a message module is a call to an escaping helper, `quoted(...)` or `escapeControlCharacters(...)`, alone or inside a style's `escape(...)`, a call to another message function, or a parameter typed as a number, bare or inside `String(...)`. A conditional's two branches are read by the same rule, and a literal repeats no value. An issue's sentence, which core repeats as its validator wrote it, is pinned.
3. **Rule 6.** No source file reads a member named `message`, `stack`, or `cause`, by a dot, an optional chain, or a bracket with a string literal, unless a pin covers the read. The check reads message modules and the package's other files alike, so it reaches the code that calls a message function as well as the function. In a message module no read is right: a message function takes the facts its sentence names. Outside one, the code reads a fact in place of an error's text, such as a system error's `code`, or the read is pinned with the reason it is right, such as a failure's own message that core prints, a validator's issue sentence, a Developer Diagnostic's text, a log event's field, or a cause read to carry it on or to test what it is, because the rule concerns what a sentence says, not what a failure carries. The scan reads no types, so a read of another value's member by one of those names, such as a question's own `message` setting, is pinned with that reason too. An assignment to such a member reads nothing and is no site, and a read the three forms do not cover, such as `const { message } = error`, is judged in review. The `loom` bin relays what another program or the author's code said in two ways, and its voice test pins each site, the interpolation and the caller's read, with the reason it holds:
   - **Another program's output, whole.** Nine sentences repeat text whole as `output`, unescaped and with its lines, most of it another program's: `gitFailed` repeats git's stderr, `bunCouldNotRead` Bun's report of reading the author's application module, which carries the error the module threw, `bunBuildFailed` Bun's build output, `skillsFolderJudged` the plugin pack's judging of a skills folder, `skillMissing` the bin's sentence about the file, which may repeat git's report, `skillInvalidYaml` the YAML parser's report, `skillVersionUnset` the bin's own sentence about the frontmatter, `lockfilePreparationFailed` pnpm's output, and `refusedRequest` the body of a GitHub or registry response.
   - **The author's module error.** `unloadedApplication`, the warning of `loom init`, repeats, escaped, the first line of the sentence the read of the author's application module failed with: Bun's report, which carries the error the module threw, a declaration fault's Developer Diagnostic, or one of the bin's own sentences. A system error that reaches it passes the general reason with its code.

   The bin's own sentences quote no Node.js reason. `cannotWrite` and `cannotRemove`, which `loom init` prints, and `sharedFileUnreadable`, which the shared-version reader prints, take the system error's code from the code that caught it and name the cause in Loom's words with a step, through one table, `systemCause`, so one cause reads the same at every site, and a code they do not name gives the general sentence, which names the bare code in parentheses: `Cannot write src/main.ts (EIO). Check that you can write to it and its directory, then run loom init again.` So do init's read of a managed file that exists, the fragment reader's read of a fragment, the read of `--plan`, the write of `--output`, a git or Bun that cannot start, and a request that gets no response or whose answer breaks off. Two sites keep words of their own where the table's would mislead: the shared-version reader reads a listed entry whose path passes through a file as one that does not exist, and `loom release plan` says of an `--output` whose folder is missing that its folder does not exist. `report()` prints the failure a command's work throws:
   - **The bin's own failure** prints its sentence.
   - **A system error**, a throw that carries a string `code` and `syscall` other than a runtime's internal `ERR_*` code, is worded from those facts: with a `path`, `Cannot open /work/notes/notes.md, because it does not exist. Check the path and each folder on the way to it, then run the command again.`, the path escaped and the cause from the table, and without one, `The command failed on a system error (EISDIR). Check the files it reads and writes, then run it again.`
   - **Any other throw** prints its `message`. That is a runtime's or engine's text, and only a defect of the bin's own inputs reaches it: a runtime error with an internal `ERR_*` code, a Bun metafile or the bin's application reader's result file that does not parse as JSON, or a GitHub answer whose upload address does not parse as a URL.

   Its read of a failure's `message` is pinned with that reason.
4. **Gathering.** Outside a message module, no failure constructor, no out call (`print`, `info`, `success`, `warn`, `error`, `debug`, `trace`, or `fatal`), and no log call's message template, the first argument of a level method on `log` or on a `log.with(...)` chain, is handed a literal sentence, a string or template literal whose text holds a space. A failure constructor is a `new` expression of a class whose name ends in `Error`, other than JavaScript's own, a failure class's `super(...)` call, and an assignment to a `message`. A package whose sentences take a route of its own, such as an MCP server's error text, a question's issue line, a wrapper that builds a failure around a sentence, or the `loom` bin's `report(...)`, which prints what a command's work returns, names that route in its voice test. Gathering reads only the routes a package's voice test names, so a sentence built in a helper those routes do not name is judged in review.

A known exception is pinned in that package's voice test, per check and per file, by its source text and the count of sites that have it, with the reason it holds. A site no pin covers, a pin whose count differs from the sites found, and a pin that matches no site each fail the test. Voice rules 2, 3, and 4 (a fix, a plugin's pointer, a secret) need judgment, so review judges them. A change that adds a sentence writes it into the message module beside its code.
