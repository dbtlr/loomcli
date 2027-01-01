import type { RegisteredPaths } from '../application/environment.js';
import type { LoomError } from '../failures/errors.js';
import type { ExitCode, FailureExitCode } from '../failures/exit-codes.js';
import type { FailureForm } from '../failures/form.js';
import type { Host } from '../host/types.js';
import type { Content } from '../inputs/content.js';
import type { SuppliedInputs } from '../inputs/types.js';
import type { CommandGraph, CommandNode, OptionNode } from '../inspection/inspect.js';
import type { Log } from '../output/log.js';
import type { OpenResult, Out, ProgressEvent } from '../output/types.js';
import type { ReadOptions } from '../plugins/plugin.js';
import type { OnResume, OnShutdown, OnSuspend } from '../signals/signal-lane.js';
import type { ContextualStyle } from '../style/style.js';
import type { Invoke } from './paths.js';

type ActionArgument<Declaration> =
  ActionHandler<Declaration> extends (context: infer Context) => unknown ? Context : never;

/**
 * The context fragment a stdin declaration contributes to its action.
 *
 * @public
 * @sealed
 */
interface StdinContext {
  /** The stdin of the Command, present when it declares stdin. */
  readonly stdin?: Content | undefined;
}

/**
 * The unknown command a run holds: the word no child holds, as the operator typed it, and every
 * word after it, unchanged and in order. In an invocation by name, the path element no child holds and
 * the path elements after it.
 *
 * @public
 * @sealed
 */
export interface UnknownCommand {
  /** The word no child holds, as typed. */
  readonly word: string;
  /** Every word after it, unchanged, in order. */
  readonly rest: readonly string[];
}

/**
 * The routed Command's invocation after parsing and validation, which every middleware reads. The
 * values are what the action receives, the output of each declaration's schema, for that Command's
 * own arguments and local options; global option values are not here. The records are
 * untyped and frozen, because a middleware runs ahead of every action and the graph carries no
 * type for a value.
 *
 * @public
 */
export interface Request {
  /** The Command's stdin as a `Content`, present when the Command declares stdin. */
  readonly stdin?: Content | undefined;
  /** The validated value of each of the routed Command's arguments, by name. */
  readonly args: Readonly<Record<string, unknown>>;
  /** The validated value of each of the routed Command's local options, by name. */
  readonly options: Readonly<Record<string, unknown>>;
  /** The words after the `--` separator, which the Command does not parse. */
  readonly passthrough: readonly string[];
}

/** The channel one action receives, with the emission the results lane holds it to. */
export interface ActionChannel {
  out: Out<OpenResult>;
  /** Whether the action emitted its result, which the missing rule reads after it returned. */
  emitted: () => boolean;
  /**
   * Stops every sequence this channel still has pending. The action's own failure stays primary,
   * so a sequence it never awaited is stopped rather than drained.
   */
  stop: () => void;
  /** Closes every region the action opened that is still open, because the action returned. */
  complete: () => void;
  /** Closes every region the action opened that is still open, because the action threw. */
  fail: () => void;
}

/**
 * The values an invocation by name supplies, mirroring the action context: `args` keyed by argument
 * name, `options` by the public name of a local or global option, and the passthrough tail. Each
 * value lowers to the tokens argv would give: a string or a number is one token, a Boolean a
 * spelling or its absence, a number on a counted option that many occurrences, and an array one
 * occurrence per element. On an arity option a tuple is one occurrence of its words, and a list of
 * tuples one occurrence per tuple.
 *
 * @public
 */
export interface InvocationValues {
  /** The value of each argument, by argument name. */
  readonly args?: Readonly<
    Record<string, string | number | boolean | readonly (string | number)[] | undefined>
  >;
  /**
   * The value of each local or global option, by public name. An arity option takes a tuple, and
   * a multiple arity option a list of tuples.
   */
  readonly options?: Readonly<
    Record<
      string,
      | string
      | number
      | boolean
      | readonly (string | number)[]
      | readonly (readonly (string | number)[])[]
      | undefined
    >
  >;
  /**
   * The words a command line would give after the `--` separator. They reach a Command that
   * declares the passthrough mode as its `passthrough`, and are refused, when not empty, on a
   * Command without it.
   */
  readonly passthrough?: readonly string[];
}

/**
 * How one invocation by name runs: the starting view selection, the handler that maps a failure
 * into the outcome, a signal that cancels the call, the observer of its progress events, the options
 * it leaves out, and who can supply a missing one.
 *
 * @public
 */
export interface InvokeOptions<Mapped = LoomError> {
  /** The IANA time zone for this call and its nested calls, resolved to the runtime's spelling. */
  readonly timeZone?: string;
  /** The starting view selection, as a middleware's `view` assignment. */
  readonly view?: string;
  /** Maps a failure into the value the failed outcome carries; the failure itself when omitted. */
  readonly failure?: (
    failure: Readonly<LoomError>,
    context: {
      readonly application: string;
      readonly path: readonly string[];
      readonly exitCode: FailureExitCode;
      /** The failure's form, the same object the failed outcome carries. */
      readonly form: FailureForm;
    },
  ) => Mapped;
  /** Composed with the parent run's signal when an action calls `invoke`. */
  readonly signal?: AbortSignal;
  /**
   * Receives each progress event of the call's run, in order, inside the report or the region close
   * that built it. A throw stops it, and `invoke` rejects with that throw once the run settles.
   */
  readonly onProgress?: (event: ProgressEvent) => void;
  /**
   * Options the call leaves out of its run, by public name: no tier supplies one, so a key of
   * `options` that names one is an unknown option and the input-source stage reads nothing for it.
   * A name the routed Command's table does not hold is an unknown option too.
   */
  readonly exclude?: readonly string[];
  /**
   * Who can supply each option it names when a value is missing, by public name: `true` the call's
   * caller and `false` the host, in place of what the option's CLI input says. It changes the
   * sentences about a missing option or a broken option group alone: every option still accepts a
   * value by name. A name that is no option of the run changes nothing, and it lasts for this one
   * call, not for a call its action makes.
   */
  readonly callerInput?: Readonly<Record<string, boolean>>;
}

/**
 * What one invocation by name resolved: a run that ended with no failure, with the code `run()`
 * would resolve, one that would resolve a failure code, with what the run wrote, or a cancelled
 * one, whose captured text is discarded.
 *
 * @public
 * @sealed
 */
export type InvocationOutcome<Mapped = LoomError> =
  | {
      readonly status: 'completed';
      /**
       * The code `run()` would resolve when a middleware's takeover stated one other than 0. It is
       * absent for a run that would resolve 0, so an absent code reads as 0.
       */
      readonly exitCode?: ExitCode;
      readonly output: string;
      readonly messages: string;
    }
  | {
      readonly status: 'failed';
      readonly failure: Mapped;
      /** The form of the failure the handler received. */
      readonly form: FailureForm;
      readonly exitCode: FailureExitCode;
      readonly output: string;
      readonly messages: string;
    }
  | { readonly status: 'cancelled'; readonly exitCode: 129 | 130 | 131 | 141 | 143 };

/**
 * An action's `invoke`, over the Command paths the Application registers. It names them only in its
 * base type, which TypeScript resolves when a call reads it, so a context an action reads without
 * calling `invoke` never resolves the registered Application's type.
 */
// An interface defers its base type; a type alias would resolve the registration with the context.
// oxlint-disable-next-line typescript/no-empty-interface
export interface ActionInvoke extends Invoke<RegisteredPaths> {}

/**
 * What an action receives. `graph` is the frozen graph `inspect()` returns for this run, and
 * `command` is the routed node inside it: the same two values the run's middleware receive.
 * `invoke` runs another Command of that graph by name.
 *
 * @public
 * @sealed
 */
export interface ActionContext<Args, Options = {}, Result = unknown, Provided = {}> {
  /**
   * Whether the run may ask the operator a question. Core decides once per run.
   *
   * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/interaction.md
   */
  readonly interactive: boolean;
  /** The raw values the operator supplied for each input, before validation. */
  readonly supplied: SuppliedInputs;
  /** Cancels the run as the action, which resolves exit code 130. */
  readonly cancel: () => void;
  /** The Command's stdin as a `Content`, present when the Command declares stdin. */
  readonly stdin?: Content | undefined;
  /** Styles text for the run's rendering policy and theme. */
  readonly style: ContextualStyle;
  /** The validated value of each of the Command's arguments, by name. */
  args: Args;
  /**
   * The validated value of each of the Command's local options and every global option, by name.
   */
  options: Options;
  /** The frozen graph `inspect()` returns for this run. */
  readonly graph: CommandGraph;
  /** The routed node inside `graph`. */
  readonly command: CommandNode;
  /**
   * The graph's node for an option by the name the action reads it by, a global option or an option
   * of `command`, which is the routed Command unless the call names another, and `null` where there
   * is none. A plugin Command's action finds its plugin's options alone, so a sentence names the
   * option as the application spells it.
   *
   * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/plugin-contract.md#a-plugins-own-names
   */
  readonly ownOption: (name: string, command?: CommandNode) => OptionNode | null;
  /** The channel the action emits its result and writes its output through. */
  out: Out<Result>;
  /** The run's host facts. */
  host: Host;
  /** Records a log event for every installed plugin's `onLog` hook, under no plugin. */
  readonly log: Log;
  /** The run's cancellation signal, which a caller, a shutdown, the action, or a closed pipe aborts. */
  signal: AbortSignal;
  /**
   * Registers a synchronous handler that runs once, at the end of a shutdown or of the process, and
   * is removed when the run ends while no shutdown is under way. Answers the call that removes it.
   */
  readonly onShutdown: OnShutdown;
  /** Registers a synchronous handler that runs when Ctrl-Z suspends the process, until the run ends. */
  readonly onSuspend: OnSuspend;
  /** Registers a synchronous handler that runs when the process resumes, until the run ends. */
  readonly onResume: OnResume;
  /** The value of each provider the Command's `uses` lists, under its provider's name. */
  readonly provided: Provided;
  /**
   * Runs another Command of the graph this run built, by name, and captures what it writes. Where
   * the Application registers its Command paths, a literal path it declares types its values.
   *
   * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/invocation.md#typed-paths
   */
  readonly invoke: ActionInvoke;
}

/**
 * The handler an `action()` call registers. It receives the action context, whose `stdin` follows
 * the Command's stdin declaration.
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/invocation.md
 * @public
 */
export type Action<
  Args,
  Options = {},
  Result = unknown,
  Stdin extends StdinContext = StdinContext,
  Provided = {},
> = (context: Omit<ActionContext<Args, Options, Result, Provided>, 'stdin'> & Stdin) => unknown;

/** Phantom key. It keeps the inferred declaration types exact and holds no runtime value. */
export declare const declaredTypes: unique symbol;

/**
 * Arguments and local options describe the action's own inputs. Globals are a requirement on the
 * Receiving Application: a library that needs none can attach wherever its local keys are disjoint.
 */
export interface DeclaredTypes<
  Args,
  Options,
  Globals,
  Result = unknown,
  Stdin extends StdinContext = StdinContext,
  Provided = {},
> {
  /** The context fragment the Command's stdin declaration contributes. */
  stdin: Stdin;
  /** The type of the Command's arguments. */
  args: Args;
  /** The global options the Command requires of its Application, as a contravariant requirement. */
  globals: (value: Globals) => void;
  /** The type of the Command's local options. */
  options: Options;
  /** The values the Command's opt-ins provide. A plain field keeps it covariant, as `result` is. */
  provided: Provided;
  /**
   * The result the Command declares, or `unknown` where it declares none. A plain field keeps it
   * covariant, so a child that carries one still satisfies a neutral `Command` annotation.
   */
  result: Result;
}

/**
 * The handler one declaration accepts. It reads the phantom types, not the `action()` call, so it
 * holds on a fresh declaration, on a partly declared one, and on one that registered its action.
 *
 * @public
 */
export type ActionHandler<Declaration> = Declaration extends {
  [declaredTypes]: DeclaredTypes<
    infer Args,
    infer Options,
    infer Globals,
    infer Result,
    infer Stdin,
    infer Provided
  >;
}
  ? Action<Args, ReadOptions<Globals, Options>, Result, Stdin, Provided>
  : never;

/**
 * The args object an extracted handler receives for this declaration.
 *
 * @public
 * @sealed
 */
export type ActionArgs<Declaration> =
  ActionArgument<Declaration> extends { args: infer Args } ? Args : never;

/**
 * The options object an extracted handler receives, global values included.
 *
 * @public
 * @sealed
 */
export type ActionOptions<Declaration> =
  ActionArgument<Declaration> extends { options: infer Options } ? Options : never;

export type { StdinContext };
