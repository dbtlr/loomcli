---
description: "The middleware chain: what a middleware sees, how it continues or ends a run, and its order."
binds: mixed
---

# Middleware

An invocation runs one chain. After routing has selected a Command, and after core has parsed that Command's words, run the input-source stage, and validated the invocation, holding any fault it found, core runs the middleware of each installed plugin whose activation matched, in installation order. The selected Command's action terminates the chain. A middleware surrounds the whole request: it reads the request before the action runs, it can set the view the result renders through, and its code after `await next()` runs after the action. A middleware receives:

```ts sketch
interface MiddlewareContext<Options extends PluginOptions = PluginOptions> {
  readonly options: (PluginOptionValues<Options> & Readonly<Record<string, unknown>>) | null;
  readonly ownOptions: Partial<PluginOptionValues<Options>> & Readonly<Record<string, unknown>>;
  readonly spellings: PluginOptionSpellings<Options>;
  readonly graph: CommandGraph;
  readonly command: CommandNode;
  readonly request: Request | null;
  readonly unknownCommand: UnknownCommand | null;
  routingOption<K extends string>(name: K): Promise<K extends keyof Options ? PluginOptionValues<Options>[K] | undefined : unknown>;
  ownOption(name: string, command?: CommandNode): OptionNode | null;
  readonly invokedBy: 'argv' | 'name';
  get view(): string | null;
  set view(name: string);
  get mediaType(): string | undefined;
  set mediaType(type: string);
  get transform(): ResultTransform | undefined;
  set transform(transform: ResultTransform);
  get exitCode(): ExitCode | undefined;
  set exitCode(code: ExitCode); // read only when the action never dispatched
  readonly host: Host;
  readonly out: Out;
  readonly signal: AbortSignal;
  readonly onShutdown: OnShutdown; // see onShutdown
  readonly onSuspend: OnSuspend; // see Suspend and resume
  readonly onResume: OnResume; // see Suspend and resume
  readonly log: Log; // see Logging
  readonly next: () => Promise<ChainOutcome>;
}
interface Request {
  readonly stdin?: Content | undefined;
  readonly args: Readonly<Record<string, unknown>>;
  readonly options: Readonly<Record<string, unknown>>;
  readonly passthrough: readonly string[];
}
interface UnknownCommand {
  readonly word: string; // the word no child holds, as typed
  readonly rest: readonly string[]; // every word after it, unchanged, in order
}
type PluginOptionSpellings<Options extends PluginOptions> = {
  readonly [Name in keyof Options & string]?: string;
};
type ResultTransform = (value: unknown) => unknown;
type ChainOutcome = 'dispatched' | 'taken-over' | 'cancelled';
type Middleware<P extends Plugin | ((...args: never[]) => Plugin)> = (
  context: MiddlewareContext<OptionsOf<P>>,
) => Promise<void> | void;
```

- `options` holds the validated value of every global option, the application's and every plugin's. The plugin's own options read under their declared names, and every other under its public name. When an application [renamed](plugin-contract.md#editing-a-plugins-options) the plugin's `verbose` and gave the name to an option of its own, `options.verbose` is still the plugin's. The plugin's own options are typed from its declaration, and every other key reads `unknown`, because a plugin compiles without the Application that installs it. It is `null` when a global option has a structural fault or a validation problem, whichever fault is held, so a middleware never reads a global value no validator accepted; a fault on a local option alone leaves it set, so a wrapping plugin keeps its own settings on a run that fails. It is also `null` when a configuration source fails or a validator throws, because core then holds no validated value to give. Each value is a copy frozen to every depth, as the request's values are, so a middleware copies a value before changing it. `Middleware` accepts the plugin type or its factory's type, with or without parameters, and the exported `OptionsOf` extracts the declared options from either, so `Middleware<typeof help>` reads them from the factory's annotated return type.
- `ownOptions` holds the validated value of each option the plugin itself declared that validated in this run, keyed by declared name: each key of its `options`, typed from the declaration, and each local option it contributed to the routed Command, through its [`onCommandAttach`](lifecycle-hooks.md) hook, its `localOptions`, or the Command's own declaration when the Command is the plugin's, typed `unknown`, because no local option reaches these types. It holds them whether or not core holds a fault for another input, so a plugin reads its own setting on a run that fails, as the [formatter](../plugins/format.md) reads `--format` under a held fault. An option whose validator rejected it or threw, or whose validation never ran, is absent. For a structural, input-source or validation fault, core still validates each of the plugin's own options whose tokens parsed and that no pass reached, so `textstat --format json --bogus one.txt` under an unknown option and `textstat --format json -c missing.json one.txt` under a configuration file that cannot be read both read `json` under `format`. An option the invocation omitted, or with an occurrence that faulted, such as `--format` with no value, is not validated by that pass, and it is absent even when an earlier occurrence of a [last-wins option](options.md#last-occurrence-wins) was well formed. On a group, which always holds the missing subcommand, that pass validates the options the plugin attached to the group, as the formatter's hidden `--format` on a group reads `json` under `notes --version --format json`; an author's own option on a group is never validated, because it reaches no action, under [Nested Commands and groups](commands.md#nested-commands-and-groups). That validation serves `ownOptions` alone: the held fault stays the one raised, whatever the validator answers. A validator runs at most once per run, so that pass keeps every value an earlier pass validated before a validator threw and never calls a validator a second time: when another input's validator throws after `--format json` validated, the formatter reads `json` and the failure is written as the JSON line, and the `--format` validator was called once. An option the invocation omitted that has no default reads `undefined`, as an action reads it, and an option the application [removed](plugin-contract.md#a-removed-option) reads as one the invocation omitted. Each value is a copy frozen to every depth, as under `options`, and the record is frozen. Another plugin's options and the application's never appear in it. An [unknown command](#options-on-an-unknown-command) skips this pass and leaves `ownOptions` empty.
- `ownOption(name, command?)` returns the `OptionNode` that `graph` holds for one of the plugin's own options, by declared name, under [A plugin's own names](plugin-contract.md#a-plugins-own-names): a global option, or a local option the plugin contributed to `command`, by default the Command `graph` routed to or the last one an unknown command reached. It returns `null` when the plugin has no such option there or the application [removed it](plugin-contract.md#a-removed-option). A plugin names its own option in a sentence through it. An `InputError` a plugin raises about its option names it by `node.name` in the problem's `input.name` on both kinds of run, as core's own problems do.
- `spellings` holds, for each of the plugin's own options that the invocation supplied as a token, the spelling that supplied it: `--help`, `-h`, or `--no-total`, the spelling alone without a value attached with `=`, `-t` for a letter inside a short group such as `-tV`, and `-n` for a value letter whose value is attached, as in `-n5`. An option without CLI input has no entry, even on a named call. An option filled by the [input sources](input-sources.md), or left to its default, has no entry, and neither does an option of the plugin the invocation did not supply, nor an occurrence that faulted. An option other than a multiple string option, a counted option, or a [last-wins option](options.md#last-occurrence-wins) is supplied at most once, because a repeat is the repeated-option usage error of [Global consumption and routing](commands.md#global-consumption-and-routing), so it has one spelling, its first well-formed occurrence's; a multiple string option, a counted option, and a last-wins option record the spelling of their last occurrence, which for a last-wins option is the one that supplied its value. A bare spelling of a string option with an [implied value](options.md#implied-values) records that spelling, as `--backup` or `-b`. The record is frozen, and the exported `PluginOptionSpellings` types it from the declaration. A plugin reads the spellings of its own declared options alone, whatever its activation, although `options` holds every global option's value, so the action, the request, and the graph still cannot tell which tier supplied a value. The [help plugin](../plugins/help.md#help-variants) uses this distinction to choose a page for `-h` or `--help`.
- `graph` is the frozen graph `inspect()` returns, and `command` is the routed node inside it, so `jsonkit get --help` renders help for `get`, `jsonkit --help` for the root, and `store cache --help` for the `cache` group. On an unknown command, `command` is the last Command the partial path reached, the root for `jsonkit nope`. A group's missing subcommand is held behind any structural fault and raised at the dispatch boundary, so a middleware can take over a group invocation, and with no takeover `store cache` reports the missing subcommand and `store cache --verbose` the unknown option.
- `request` is the routed Command's invocation after parsing and validation, the exported `Request`: the argument values under `args`, the local option values under `options`, each as the validator output an action receives, and the `passthrough` words, which are `[]` on a Command that does not declare the [passthrough mode](options.md#passthrough). It is `null` while core holds a fault and on a group, so a middleware never reads a half-parsed invocation. The records are untyped: a middleware runs ahead of every action and the graph carries no type for a value, so it checks what it reads. Every array and plain object is copied and frozen to any depth, so a middleware reads a separate snapshot of those action inputs; a value that is neither, a class instance or a `Date` a validator produced, is shared by reference because core cannot copy it meaningfully. The request provides no supported path to replace validated action inputs. A validator's output determines the value the action receives. A typed value an action reads beyond its inputs, such as a database pool or data derived from validated global options, comes from a [provider](providers.md) its Command opts in to, never from a middleware. Global option values are not here; a middleware reads them under `options`.
- `unknownCommand` holds the unmatched `word` and every word after it in `rest`, unchanged and in order, including options and a bare `--`. The record and array are frozen. On an invocation by name these are path elements, with no named values. Otherwise, when routing succeeds, `unknownCommand` is `null`. Only always-active middleware runs on an unknown command. A middleware can take over without calling `next()`, as [external commands](../plugins/external-commands.md) does. Otherwise the boundary raises the unknown command ahead of any other input fault. See [Options on an unknown command](#options-on-an-unknown-command).
- `invokedBy` is `'argv'` for a `run()` and `'name'` for a run an [`invoke()`](invocation.md#invocation-by-name) started, a nested one included: the fact a [failure view](failure-views.md#failure-view-context), a configuration source, a provider opener, and an `onFailure` hook read. A middleware that acts only for an operator at a command line reads it, as the external-commands plugin does.
- `view` names the view the result renders through, on a Command that declares a [result](results.md). Until a middleware assigns one, it reads as the view an [invocation by name](invocation.md#invocation-by-name) started with, else the declaration's default when stdout is a terminal and its [piped view](results.md#the-piped-view) otherwise, and as `null` on a Command that declares none; it accepts a string alone. It is one value per run: the last assignment before the dispatch boundary wins, whichever middleware made it and whether or not that middleware had already called `next()`, and an assignment after the boundary changes nothing. A name the record does not hold, or an assignment on a Command with no result, is rejected at the boundary under [`@loomcli/core/view-selection`](diagnostics.md#loomclicoreview-selection), because a plugin that selects a view has the name checked first, as the [formatter](../plugins/format.md) does through its option's validator. Core spells no view name of its own.
- `mediaType` is the run's [media type](results.md#media-types): the one place a middleware states, and a takeover reads, the media type the run's output is asked in. When routing succeeds and the Command declares a result, it reads the media type the selected view declares, the entry `command.result.mediaTypes` holds for the name `view` reads at that moment, and `undefined` when that view declares none or the record holds no such name, so it follows every assignment to `view` and reads the piped view's media type off a terminal when nothing selected another. A failed run's selection skips the piped view, under [Failure view context](failure-views.md#failure-view-context). On a Command that declares no result, a group included, it reads `undefined` until a middleware assigns one. It accepts a string alone, and core stores the string and never checks it. It is one value per run: the last assignment before the dispatch boundary wins, and an assignment after the boundary changes nothing. An assignment on a successfully routed Command that declares a result is rejected at the boundary under [`@loomcli/core/view-selection`](diagnostics.md#loomclicoreview-selection), with the sentence `Plugin "<identity>" assigned media type "<type>" on Command "<path>", which declares a result.`, `the root Command` in place of `Command "<path>"` at the root, and the correction `Assign mediaType only on a Command that declares no result; select a view by name on one that does.`, because there the selected view states the media type and selection stays by name; it ranks after a held fault and after a bad `view` assignment, and a takeover or a cancellation leaves it unobserved. Nothing renders through an assigned media type: a takeover reads it to choose its encoding, as the [extended version](../plugins/version.md#the-json-form) does, and a failed run's [failure view context](failure-views.md#failure-view-context) reads the same value, so a [failure encoder](failure-views.md#failure-encoders) answers it. The formatter assigns one on a group from its hidden `--format`.
- `transform` is the run's [result transform](../glossary.md#output), the exported `ResultTransform`: a function the result passes through before the selected view renders it. It reads `undefined` until a middleware assigns one, and it accepts a function alone. It is one value per run: the last assignment before the dispatch boundary wins, whichever middleware made it and whether or not that middleware had already called `next()`, and an assignment after the boundary changes nothing. Under `result<Value>` core calls it once with the value the action emits and renders the selected view over its answer. Under `rows<Row>` a row view transforms and renders each row as it arrives, so a transform over an unbounded source streams. Under a whole view, core collects the rows first and transforms each row when the collected rows render, rather than as each is collected, under [Emitting a result](results.md#emitting-a-result). With no transform assigned the result reaches the view as the action emitted it, so every byte is unchanged. A throw in it takes the [ordinary failure path](failures.md#the-ordinary-failure-path) with its own class and exit code, as a view's throw does: `out.results` rejects with it, and under rows the rows already written stay, under [A sequence that stops early](results.md#a-sequence-that-stops-early). Core checks nothing about its answer, which the selected view receives in place of the declared type, so the middleware that assigns one answers for the shape, and the view stays a pure function of its data. On a Command that declares no result, where no result renders, it changes nothing. The [formatter](../plugins/format.md#selecting-fields)'s `--fields` assigns one.
- `exitCode` is the code a takeover ends the run with, typed [`ExitCode`](signals.md), every whole number from 0 through 255. It reads `undefined` until a middleware assigns one, and the last assignment before the chain settles wins. Core reads it only when the run ends with no failure left, the run not cancelled, and the action never dispatched, the two cases `next()` reports as `'taken-over'`: a middleware that returned without calling `next()`, and one that caught the failure its `next()` rejected with, the fault the boundary raised included, and returned. The run then exits with it, or with 0 when none was assigned. A run whose action dispatched ignores it, so the action's outcome decides the code, and a failure, an output failure, and a cancellation keep their codes under [Signals, cancellation, and shutdown](signals.md). The type bounds the code and core checks nothing at run time, as for a failure class's [declared exit code](failures.md#declared-exit-codes), so a takeover that ran a [child program](host.md#child-programs) narrows the child's `number` to `ExitCode` itself, and prints nothing of its own. An invocation by name reports a code other than 0 as the `completed` outcome's `exitCode`.
- `next()` continues the invocation: every later middleware, then the dispatch boundary. The dispatch boundary is the point the chain reaches when its last middleware continues: there core raises a held fault, or else reads `view`, builds the [providers](providers.md) the routed Command opted in to, and dispatches the action, so a held fault ranks ahead of a bad assignment and neither builds a provider. A held fault is raised there and not before, so a wrapper installed ahead of help still reaches help's takeover; the innermost `next()` rejects with it, the rejection propagates outward through every awaiting `next()`, and the fault keeps its exit code and rank, so a wrapping plugin sees a validator issue the way it sees an action failure. Otherwise it resolves when the rest of the chain has settled, with `'dispatched'` when the action ran, `'taken-over'` when a later middleware returned without calling its own `next()`, and `'cancelled'` when the run was cancelled before the action ran, so a wrapping plugin knows what it wrapped. `'cancelled'` wins over `'taken-over'`, so a later middleware that returns because it saw the abort reports as cancelled, the order the exit codes follow. It rejects with the failure the rest of the chain raised. A middleware that catches the rejection and returns decides the outcome: the run ends with what that middleware produces. A later middleware that catches the failure the rest of the chain raised and returns reports to its callers as `'taken-over'` when the action never ran and `'dispatched'` when it did.
- `next` is live until the middleware's own result settles. Calling it twice, or calling it after the middleware has returned, rejects the call, and nothing is parsed or dispatched.
- A middleware that returns without calling `next()` has taken over the invocation. A held fault is never raised, nothing later in the chain runs, and the exit code is the one assigned to `exitCode`, or 0, unless the middleware throws, its output fails, or the run was cancelled, under the precedence in [Signals, cancellation, and shutdown](signals.md). So `jsonkit get --help` renders while `get` is missing its required `path`, and `jsonkit select --bogus --help` renders too, as they did when the chain ran ahead of parsing. Because the chain runs in installation order, `jsonkit --help --version` prints help when help is installed first.
- Core calls a plugin's `load` at the moment the chain reaches that plugin, not before. A takeover earlier in the chain therefore never loads a later plugin, and `jsonkit --help --version` never imports the version middleware module.
- Work after `await next()` returns, or in a `finally` around it, is the plugin's cleanup, and it runs in reverse installation order because the awaited calls unwind. A middleware reads the outcome directly: the value `next()` resolved, the failure it rejected with, or `signal.aborted` with a reason naming the signal. The order holds for a middleware that awaits `next()`. A middleware that calls `next()` without awaiting it still holds the chain open, because core awaits the middleware's own result and the downstream promise both, but its own cleanup then runs whenever it returns, ahead of the chain it started. A `next()` the middleware never observes, by awaiting it or attaching a handler, has no catcher, so its rejection is that middleware's outcome.
- Work after `await next()` and a `finally` block run when the chain unwinds. Under a [shutdown](signals.md#the-shutdown) the chain unwinds within the budget, so a `finally` runs if the unwind finishes inside it, and work still running when the budget runs out is cut off. A middleware that changes terminal or process state, such as raw mode, the cursor, or a child program, restores it through [`onShutdown`](signals.md#onshutdown), a synchronous handler that runs at the shutdown's end even when the budget runs out, and removes the handler when its run ends while no shutdown is under way.
- `out` follows the output contract an action has, with the default destinations on every Command and `results` typed with a `never` argument, since a result is the action's promise under [Results](results.md). Output a middleware issues counts toward completion the same way, and a middleware whose promise never settles holds the run open exactly as an action would.

```ts
// src/middleware.ts, loaded only when the help option is supplied
import type { Middleware } from '@loomcli/core';

import type { help } from '@loomcli/plugins/help';
import { helpPage } from '@loomcli/plugins/help/views';

const middleware: Middleware<typeof help> = ({ command, graph, out, ownOption, spellings }) => {
  const compact = spellings.help !== undefined && spellings.help === ownOption('help')?.short;
  return out.render({ command, graph, variant: compact ? 'compact' : 'extended' }, helpPage);
};

export default middleware;
```

```ts
// src/timing.ts
import type { Middleware } from '@loomcli/core';
import { stopClock } from './clock.js';
import type { timer } from './timer.js';

// The wrapper always cleans up, and the option selects the unit for dispatched runs.
const timing: Middleware<typeof timer> = async ({ next, out, ownOptions }) => {
  const started = performance.now();
  try {
    const outcome = await next();
    if (outcome === 'dispatched') {
      const elapsed = performance.now() - started;
      await out.info(ownOptions.seconds ? `${(elapsed / 1000).toFixed(3)} s` : `${Math.round(elapsed)} ms`);
    }
  } finally {
    stopClock();
  }
};

export default timing;

// src/timer.ts
import { plugin } from '@loomcli/core';
import type { Plugin } from '@loomcli/core';

const options = { seconds: { description: 'Report elapsed time in seconds.', type: 'boolean' } } as const;

export function timer(): Plugin<typeof options> {
  return plugin('@acme/timer', {
    middleware: { activate: 'always', load: () => import('./timing.js') },
    options,
  });
}

// src/clock.ts
// Stub for releasing resources held by the application's clock.
export function stopClock() {}
```

## Options on an unknown command

On an unknown command, `request`, `view` and `options` are `null`, and `ownOptions` and `spellings` are empty. Regardless of what the last Command declares, `mediaType` and `transform` start as `undefined`. The last assignment before the dispatch boundary wins. A bad assignment ranks behind the held error. A middleware can read an explicitly supplied option by declared name with `await context.routingOption(name)` (Rust `context.routing_option::<T>(name)`). In TypeScript the plugin’s own declared globals retain their inferred types. Other names return `unknown`. Any application or plugin global is visible. A local option is visible only to the plugin that contributed it to the last Command reached, including the root.

A plugin's own option comes first. When the plugin contributes an option of that declared name anywhere in the graph, the name always means that option, so it reads as absent on a Command that lacks it. An application's global `format` therefore never answers a formatter whose own `format` the application [renamed](plugin-contract.md#editing-a-plugins-options). Any other name is a global option's public name.

Core reads the original argv against the installed spellings, including aliases and short groups. Options before the unmatched word bind to the last Command reached. Options after it use that Command's table until the first bare `--`. Neither read removes words from the tail. An unrelated word never ends the search, starts routing again or invokes an unknown-option hook.

The first read validates that option alone with interaction off. Repeated reads, including concurrent reads by different middleware, share the result within this invocation. Unread options run no invocation validator. Core runs no input sources and supplies no omitted defaults. A missing, inaccessible, structurally faulted or rejected option, including one whose validator throws, reads as absent. So do all reads outside an unknown command on argv. An invalid value never displaces the held error. Declared defaults and implied values still validate before routing.

## When author code fails

A middleware that throws or rejects takes the [ordinary failure path](failures.md#the-ordinary-failure-path), and a middleware's catch is final. A `FatalError` or other failure a middleware throws before its `next()` has settled, or without calling it, resolves through that path with its class's exit code, a [declared code](failures.md#declared-exit-codes) included. The outcome depends on the moment:

- **Before dispatch.** If a middleware fails before the chain reaches dispatch, its failure determines the outcome and the held input fault stays unraised.
- **At dispatch.** If dispatch raises the held fault, the rejection propagates through every awaiting `next()`, and a middleware that catches it decides the outcome.
- **After `next()` has settled.** A throw during unwinding is that middleware's own failure, as a throwing `finally` is in JavaScript, and the chain's outcome is what it settles with.
- **A misused `next()`.** The rejection of a second call, or of a call after the middleware returned, is an ordinary failure, so a middleware that lets it propagate fails the run and one that catches it decides the outcome. A misuse call no code awaits or attaches to has no catcher, so core reports its [`@loomcli/core/next-misuse`](diagnostics.md#loomclicorenext-misuse) defect after the chain settles and returns 1, as it reports an output call no code observed under the ordinary failure path, whether the call came while the middleware ran or later, from a timer, while the run was still open.
- **A bad view selection.** The assignment fails at the dispatch boundary as an internal error, exit 1, naming the plugin, under [`@loomcli/core/view-selection`](diagnostics.md#loomclicoreview-selection).
