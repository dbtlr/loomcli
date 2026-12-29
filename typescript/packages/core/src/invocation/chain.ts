import { attachedOption } from '../commands/attach-hooks.js';
import type { BuiltGraph } from '../commands/build.js';
import type { BuiltCommand, DispatchInput } from '../commands/types.js';
import {
  invokeViewCorrection,
  mediaTypeCorrection,
  nextMisuse,
  viewSelection,
  viewSelectionCorrection,
} from '../diagnostics/rules.js';
import { InternalError } from '../failures/errors.js';
import type { InvokedBy, LoomError } from '../failures/errors.js';
import type { ExitCode } from '../failures/exit-codes.js';
import { routedSubject } from '../failures/wording.js';
import type { Host } from '../host/types.js';
import type { InputPlaces, DeclaredValues } from '../inputs/declarations.js';
import { emptyValues, isSupplied } from '../inputs/options.js';
import type { OptionValues } from '../inputs/options.js';
import { nodeAt } from '../inspection/inspect.js';
import type { CommandGraph, CommandNode, OptionNode } from '../inspection/inspect.js';
import type { Log, LogBinder } from '../output/log.js';
import type {
  DeclaredResult,
  OpenResult,
  Out,
  ResultBinding,
  ResultTransform,
} from '../output/types.js';
import { loadDefault, pluginSentence, pluginSpellings } from '../plugins/plugin.js';
import type {
  BuiltPlugin,
  PluginOptions,
  PluginOptionSpellings,
  PluginOptionValues,
} from '../plugins/plugin.js';
import type { OpenerScope, RunValues } from '../plugins/providers.js';
import type { LaneHandlers, OnResume, OnShutdown, OnSuspend } from '../signals/signal-lane.js';
import type { ContextualStyle } from '../style/style.js';
import { Handed } from '../support/handed.js';
import { handled } from '../support/thenable.js';
import { isUnknown } from './parse.js';
import type { Routed, UnknownRouting } from './parse.js';
import type { Prepared } from './prepare.js';
import { prepareDispatch, routingReader } from './prepare.js';
import type { ActionChannel, Request, UnknownCommand } from './types.js';

/**
 * What the rest of one chain did: the action ran, a later middleware took over by returning without
 * calling its own `next()`, or the run was cancelled before the action ran.
 *
 * @public
 * @sealed
 */
type ChainOutcome = 'cancelled' | 'dispatched' | 'taken-over';

/**
 * What one middleware receives. `graph` is the frozen graph `inspect()` returns, built once for the
 * run, and `command` is the routed node inside it. `options` holds the validated value of every
 * global option, the application's and every plugin's, keyed by declared name: the plugin's own
 * options are typed from its declaration and every other key reads `unknown`, because a plugin
 * compiles without the Application that installs it. It is `null` when a global option has a
 * structural fault or was rejected, so a middleware never reads a global value no validator
 * accepted, and a fault on a local option alone leaves it set. `ownOptions` holds the validated
 * value of each option the middleware's own plugin declared, its global options and each local
 * option its hook declared on the routed Command, whatever fault core holds for another input: an
 * option a validator rejected, one whose occurrence faulted, and one no validation reached are
 * absent. Under any held fault core still validates the plugin's own options whose tokens parsed,
 * for this record alone. `spellings` holds the spelling that
 * supplied each of the plugin's own options as a token, which a filled or defaulted option never
 * has. `request` is the routed Command's invocation, parsed and validated ahead of the chain, and
 * `null` while core holds a fault and on a group. `view` names the view the result renders
 * through: it reads as the declaration's default, or the view an invocation by name started from,
 * until a middleware assigns one, and as `null` on a Command that declares none. The last
 * assignment before the dispatch boundary wins, and one made after it changes nothing. `mediaType`
 * is the run's media type: the selected view's on a Command that declares a result, and the last
 * one a middleware assigned on a Command that declares none, which a takeover reads to choose its
 * encoding and a failure encoder answers. `transform` is the run's result transform, which reshapes
 * a value result once, and each row of a rows result as it arrives, before the selected view renders
 * it; the last assignment before the dispatch boundary wins, and none leaves the result as it is.
 * `unknownCommand` is the unknown command core holds, the word and every word after it, on a run
 * whose routing met a word that names no child, where only the `'always'` middleware run, and
 * `null` otherwise. `invokedBy` says whether the run read argv or an invocation by name. `exitCode`
 * is the code the run ends with when its action never dispatched and no failure is left: a
 * takeover's, by returning without calling `next()` or by catching the fault the boundary raised.
 *
 * @public
 * @sealed
 */
interface MiddlewareContext<Options extends PluginOptions = PluginOptions> {
  /**
   * The validated value of every global option, keyed by declared name, or `null` while a global
   * option holds a fault.
   */
  readonly options: (PluginOptionValues<Options> & Readonly<Record<string, unknown>>) | null;
  /**
   * The validated value of each option the middleware's own plugin declared, whatever fault core
   * holds for another input.
   */
  readonly ownOptions: Partial<PluginOptionValues<Options>> & Readonly<Record<string, unknown>>;
  /**
   * The spelling that supplied each of the plugin's own options as a token; a filled or defaulted
   * option has none.
   */
  readonly spellings: PluginOptionSpellings<Options>;
  /** The frozen graph `inspect()` returns, built once for the run. */
  readonly graph: CommandGraph;
  /** The routed node inside `graph`. */
  readonly command: CommandNode;
  /**
   * The routed Command's parsed and validated invocation, or `null` while core holds a fault and on
   * a group.
   */
  readonly request: Request | null;
  /**
   * The unknown command core holds, the word no child holds and every word after it, or `null` on
   * a run whose routing reached a Command.
   */
  readonly unknownCommand: UnknownCommand | null;
  /**
   * On an unknown command in argv, validate a supplied global or this plugin's attached option
   * on first read. Absent, faulted and rejected options give undefined. Reads share the outcome.
   */
  routingOption<Name extends string>(
    name: Name,
  ): Promise<MiddlewareContext<Options>['ownOptions'][Name] | undefined>;
  /**
   * The graph's node for one of the plugin's own options, by the name the plugin declares it under:
   * a global option of its own, or an option it attached to `command`. It is `null` where the plugin
   * has no such option, and present whether or not the run supplied it. An application can rename an
   * attached option, so a plugin names its option in a sentence through this node.
   *
   * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/plugin-contract.md#renaming-an-attached-option
   */
  ownOption(name: string): OptionNode | null;
  /** How the run received its inputs: `'argv'` for `run()`, `'name'` for an invocation by name. */
  readonly invokedBy: InvokedBy;
  /** The name of the view the result renders through, or `null` on a Command that declares none. */
  get view(): string | null;
  set view(name: string);
  /**
   * The run's media type: on a Command that declares a result, the media type the selected view
   * declares, or `undefined` when it declares none; on one that declares none, the last media type
   * a middleware assigned before the dispatch boundary, or `undefined`. An assignment on a Command
   * that declares a result is rejected at the boundary, because there the selected view states it.
   */
  get mediaType(): string | undefined;
  set mediaType(type: string);
  /**
   * The run's result transform: the function the result passes through before the selected view
   * renders it, once for a value and once for each row as it arrives, or `undefined` until a
   * middleware assigns one. The last assignment before the dispatch boundary wins.
   */
  get transform(): ResultTransform | undefined;
  set transform(transform: ResultTransform);
  /**
   * The code the run ends with when its action never dispatched, no failure is left, and the run
   * was not cancelled, or `undefined` until a middleware assigns one, when such a run exits 0. The
   * last assignment wins, and a run whose action dispatched ignores it.
   */
  get exitCode(): ExitCode | undefined;
  set exitCode(code: ExitCode);
  /** The run's host facts. */
  readonly host: Host;
  /** The channel the middleware writes the run's output through. */
  readonly out: Out;
  /** Records a log event under the plugin's identity. */
  readonly log: Log;
  /**
   * The run's cancellation signal, which a caller, a shutdown, an action, or a closed pipe aborts.
   */
  readonly signal: AbortSignal;
  /**
   * Registers a synchronous handler that runs once, at the end of a shutdown or of the process, and
   * is removed when the run ends while no shutdown is under way. Answers the call that removes it.
   */
  readonly onShutdown: OnShutdown;
  /** Registers a synchronous handler that runs when Ctrl-Z suspends the process, until the run ends. */
  readonly onSuspend: OnSuspend;
  /** Registers a synchronous handler that runs when the process resumes, until the run ends. */
  readonly onResume: OnResume;
  /** Runs the rest of the chain, and resolves what the rest of it did. */
  readonly next: () => Promise<ChainOutcome>;
}

/**
 * One assignment of the view a result renders through, who made it, as a fault's sentence opens,
 * and the fix that fault states: the plugin whose middleware assigned it, or `invoke()` for the
 * starting selection.
 */
interface ViewAssignment {
  correction: string;
  subject: string;
  name: string;
}

/**
 * The run's selection when it failed, which a failure view, an `onFailure` hook, and a failure
 * encoder read: the view the result would render through, and the run's media type. `view` is
 * `undefined` where no view would render: on a Command with no result, and for a name the result
 * does not hold. `mediaType` is that view's, and on a Command with no result the one a middleware
 * assigned.
 */
interface FailureSelection {
  readonly view: string | undefined;
  readonly mediaType: string | undefined;
}

/** The selection of a run that reached no Command's result. */
const noSelection: FailureSelection = Object.freeze({ mediaType: undefined, view: undefined });

/** One assignment of the run's media type and the plugin whose middleware made it. */
interface MediaTypeAssignment {
  identity: string;
  type: string;
}

/** The view an invocation by name starts from, kept as the caller passed it. */
interface StartingView {
  name: string;
}

/**
 * The view one run selects, which is one value whichever middleware wrote it. The assignment is
 * kept as it arrived, because only the routed Command's result decides whether it renders, and the
 * check belongs at the dispatch boundary, where the fault it raises ranks behind a held fault. An
 * invocation by name starts from the view its caller selected, which reads as an assignment made
 * before any middleware's, so a later one wins.
 */
class ViewSelection {
  #assigned: ViewAssignment | undefined;
  #mediaType: MediaTypeAssignment | undefined;
  #transform: ResultTransform | undefined;
  #reached = false;
  readonly #result: DeclaredResult | undefined;
  readonly #terminal: boolean;

  constructor(
    result: DeclaredResult | undefined,
    start: StartingView | undefined,
    terminal: boolean,
  ) {
    this.#result = result;
    this.#terminal = terminal;
    this.#assigned = start && {
      correction: invokeViewCorrection,
      name: start.name,
      subject: 'invoke()',
    };
  }

  /**
   * What `view` reads: the assigned name, or the declaration's default on a terminal and its piped
   * view otherwise until one is assigned, and `null` on a Command that declares no result,
   * whatever was assigned there.
   */
  read(): string | null {
    if (!this.#result) {
      return null;
    }
    return this.#assigned?.name ?? this.#unselected(this.#result);
  }

  /** The view that renders when nothing selected one: only stdout's terminal fact decides. */
  #unselected(result: DeclaredResult): string {
    return this.#terminal ? result.default : result.piped;
  }

  /**
   * What `mediaType` reads: the media type of the view `view` reads on a Command that declares a
   * result, whatever was assigned, and the last assignment on one that declares none.
   */
  readMediaType(): string | undefined {
    const result = this.#result;
    if (!result) {
      return this.#mediaType?.type;
    }
    const name = this.read() ?? this.#unselected(result);
    return result.mediaTypes.get(name) ?? undefined;
  }

  /**
   * The selection a failure reads: the last assignment, else the starting view, else the declared
   * default, whether or not stdout is a terminal, read the same before and after dispatch. A name the boundary
   * would reject selects nothing. On a Command with no result it is the assigned media type alone.
   */
  atFailure(): FailureSelection {
    const result = this.#result;
    if (!result) {
      const type = this.#mediaType?.type;
      return type === undefined ? noSelection : Object.freeze({ mediaType: type, view: undefined });
    }
    const name = this.#assigned === undefined ? result.default : this.#assigned.name;
    if (!result.views.has(name)) {
      return noSelection;
    }
    return Object.freeze({ mediaType: result.mediaTypes.get(name) ?? undefined, view: name });
  }

  /** The last assignment before the boundary wins; one made after it changes nothing. */
  assign(identity: string, name: string): void {
    if (!this.#reached) {
      this.#assigned = {
        correction: viewSelectionCorrection,
        name,
        subject: pluginSentence(identity),
      };
    }
  }

  /** The last media type assigned before the boundary wins; one assigned after it changes nothing. */
  assignMediaType(identity: string, type: string): void {
    if (!this.#reached) {
      this.#mediaType = { identity, type };
    }
  }

  /** What `transform` reads: the last result transform assigned, or `undefined` for none. */
  readTransform(): ResultTransform | undefined {
    return this.#transform;
  }

  /** The last result transform assigned before the boundary wins; a later one changes nothing. */
  assignTransform(transform: ResultTransform): void {
    if (!this.#reached) {
      this.#transform = transform;
    }
  }

  /** The chain reached the dispatch boundary, so this run's view is fixed whatever follows. */
  reach(): void {
    this.#reached = true;
  }

  /**
   * The name the boundary dispatches through: the selected view, checked here, or on a Command
   * that declares a result, the default on a terminal and the piped view otherwise. It is `null`
   * on a Command that declares none.
   */
  resolve(path: readonly string[]): string | null {
    const name = this.#resolveView(path);
    const stated = this.#mediaType;
    if (this.#result && stated !== undefined) {
      throw selectionFault(
        `${pluginSentence(stated.identity)} assigned media type "${stated.type}" on ${routedSubject(path)}, which declares a result.`,
        mediaTypeCorrection,
      );
    }
    return name;
  }

  /** The assigned view, checked against the routed Command's result, or `null` for none. */
  #resolveView(path: readonly string[]): string | null {
    const assigned = this.#assigned;
    if (assigned === undefined) {
      return this.#result ? this.#unselected(this.#result) : null;
    }
    const { correction, name, subject } = assigned;
    if (!this.#result) {
      throw selectionFault(
        `${subject} selected view "${name}" on ${routedSubject(path)}, which declares no result.`,
        correction,
      );
    }
    if (!this.#result.views.has(name)) {
      throw selectionFault(
        `${subject} selected view "${name}", which ${routedSubject(path)} does not name.`,
        correction,
      );
    }
    return name;
  }
}

/**
 * The default export a loader must resolve to. A loaded module is data core never declared, so the
 * check is the one runtime fact that decides it: the export is callable. Core calls it with the
 * context it owns and ignores whatever it returns.
 */
function isMiddlewareExport(value: unknown): value is (context: MiddlewareContext) => unknown {
  return typeof value === 'function';
}

/** One activated plugin in the chain, with the spellings of its own options its middleware reads. */
interface ChainEntry {
  identity: string;
  /** The plugin's own global options, which its middleware reads under `ownOptions`. */
  inputs: BuiltPlugin['inputs'];
  load: () => unknown;
  spellings: Readonly<Record<string, string>>;
}

/**
 * Whether one plugin's declared activation matched. A listed option activates when argv or an input
 * source supplied it, whatever value it holds, and a declared default never does.
 */
function activates(installed: BuiltPlugin, values: OptionValues): boolean {
  const { middleware } = installed;
  if (!middleware) {
    return false;
  }
  return (
    middleware.activate === 'always' || middleware.activate.some((name) => isSupplied(values, name))
  );
}

/**
 * The chain for one invocation: each installed plugin whose activation matched, in installation
 * order. Activation is read after the input-source stage and before any plugin code loads, so a
 * plugin whose option no tier supplied is not in the chain and its loader is never called.
 */
function activatedEntries(plugins: readonly BuiltPlugin[], values: OptionValues): ChainEntry[] {
  return plugins
    .filter((installed) => activates(installed, values))
    .map((installed) => ({
      identity: installed.identity,
      inputs: installed.inputs,
      // Activation proved the middleware exists, so the empty loader is never the one core calls.
      load: installed.middleware?.load ?? (() => undefined),
      spellings: pluginSpellings(installed.inputs, values),
    }));
}

/** What one entry's `next()` has done so far, which decides whether the call is still live. */
interface EntryState {
  calls: number;
  downstream?: Handed<ChainOutcome>;
  outcome?: ChainOutcome;
  returned: boolean;
}

/**
 * Everything one invocation needs after its graph is built and its defaults and implied values are
 * validated.
 */
interface Invocation {
  cancel: () => void;
  /**
   * The `onShutdown`, `onSuspend`, and `onResume` of one context of the run, bound to the plugin
   * core is calling, or to none.
   */
  laneHandlers: (plugin: string | null) => LaneHandlers;
  style: ContextualStyle;
  /** The action's own channel, built from the routed Command's declaration when it dispatches. */
  channel: (binding: ResultBinding) => ActionChannel;
  graph: BuiltGraph;
  host: Host;
  /**
   * The graph `inspect()` returns, built at most once for the run. A configuration source reads
   * its requests from it, the chain reads it after the source, and an `onFailure` hook reads it too.
   */
  inspected: () => CommandGraph;
  /**
   * Offers one throw from the application's work to the translators, and answers with the failure
   * that replaces it, or `undefined` when none does. The chain offers a throw where it leaves the
   * chain, and a configuration source's throw is offered where the resolver's call settles.
   */
  offer: (thrown: unknown) => LoomError | undefined;
  /**
   * The invocation's own channel. A middleware and a configuration source read it as the neutral
   * `Out`, and the action receives the channel the results lane builds for the Command that was
   * routed.
   */
  out: Out<OpenResult>;
  /** Where every input of the graph was declared, which a broken validator's finding rebuilds. */
  places: InputPlaces;
  plugins: readonly BuiltPlugin[];
  /** Every declared default and implied value, validated before any token was read. */
  declaredValues: DeclaredValues;
  /**
   * The path routing walked, published as each name routes, which output names in its own line
   * and a failure view reads. An unknown Command leaves the partial path published.
   */
  route: (path: readonly string[]) => void;
  signal: AbortSignal;
  /** How the run received its inputs, which names every input a problem reports. */
  invokedBy: InvokedBy;
  /**
   * Reads the run's inputs against the built graph: argv words through the parser, or an
   * invocation by name's values through lowering, which produces the result the parser would.
   */
  read: (graph: BuiltGraph, walked: (path: readonly string[]) => void) => Routed;
  /** The view an invocation by name starts from, or none. */
  start: StartingView | undefined;
  /**
   * Publishes the run's selection once the chain is about to run, which every failure reported
   * after it reads. A failure raised before it reads none.
   */
  select: (read: () => FailureSelection) => void;
  /** Runs another Command of this run's graph by name, which the action receives. */
  invoke: DispatchInput['invoke'];
  /** Gives a context of the run its `log`, bound to the plugin core is calling, or to none. */
  logFor: LogBinder;
  /**
   * Rejects with a failure core holds, which the run reports after the chain settles when no code
   * observes the rejection, as it reports an unobserved output call: a `next()` misuse, or an
   * opener's rejection after its run was cancelled.
   */
  handFailure: (fault: unknown) => Promise<never>;
  /**
   * The provided values of this run, whose openers read the scope given: this run's ephemeral
   * values, and the persistent values of its outermost run.
   */
  providers: (scope: OpenerScope) => RunValues;
}

/** The state one chain shares: what it reached and how it continues. */
interface Chain {
  cancelled: () => boolean;
  handFailure: Invocation['handFailure'];
  context: (entry: ChainEntry, next: () => Promise<ChainOutcome>) => MiddlewareContext;
  invoked: () => boolean;
  step: (index: number) => Promise<ChainOutcome>;
}

/**
 * The outcome one entry reports to its caller. `'cancelled'` wins over `'taken-over'`, so a later
 * middleware that returned because it saw the abort reports as cancelled, the order the exit codes
 * follow. An action that already ran still reports as dispatched.
 */
function reported(chain: Chain, outcome: ChainOutcome): ChainOutcome {
  return outcome === 'taken-over' && chain.cancelled() ? 'cancelled' : outcome;
}

/** One entry's turn in the chain, and the shared state that turn writes to. */
interface EntryTurn {
  chain: Chain;
  entry: ChainEntry;
  index: number;
  state: EntryState;
}

/** The defect a view selection the routed Command cannot render reports. */
function selectionFault(sentence: string, correction: string): InternalError {
  return new InternalError(viewSelection, { cause: undefined, correction, sentence });
}

/**
 * A `next()` call that is no longer live: it dispatches nothing and rejects, an ordinary rejection
 * the middleware handles or lets propagate as it does any other. A call no code observes has no
 * catcher, so the run reports its fault after the chain settles.
 */
function misuse(turn: EntryTurn): Promise<ChainOutcome> {
  const fault = new InternalError(nextMisuse, {
    cause: undefined,
    correction: 'Call next() once, and await it before the middleware returns.',
    sentence: `${pluginSentence(turn.entry.identity)} called next() ${turn.state.returned ? 'after its middleware returned' : 'twice'}.`,
  });
  return turn.chain.handFailure(fault);
}

/**
 * The `next` one middleware receives. It is live until that middleware's own result settles, so a
 * second call, or a call after the middleware returned, rejects and continues nothing.
 */
function nextOf(turn: EntryTurn): () => Promise<ChainOutcome> {
  const { chain, state } = turn;
  return () => {
    if (state.returned || state.calls > 0) {
      return misuse(turn);
    }
    state.calls += 1;
    const pending = Handed.of(
      chain.step(turn.index + 1).then((outcome) => {
        state.outcome = outcome;
        return outcome;
      }),
    );
    // Core awaits the downstream promise itself.
    // A middleware that never awaits `next()` still holds the chain open.
    state.downstream = pending;
    return pending;
  };
}

/** The middleware's own result as a value, so the decision below reads one shape. */
async function call(
  middleware: (context: MiddlewareContext) => unknown,
  context: MiddlewareContext,
): Promise<{ value: unknown } | undefined> {
  try {
    await middleware(context);
    return undefined;
  } catch (error) {
    return { value: error };
  }
}

/**
 * What one entry reports to its caller once its own result has settled. The middleware's own
 * outcome is final: a throw, before `next()` settled or while unwinding after it, is the entry's
 * failure, and a middleware that caught the rejection of `next()` and returned reports what the
 * chain reached. A `next()` the middleware never observed has no catcher, so its rejection is the
 * entry's own.
 */
async function settle(
  turn: EntryTurn,
  thrown: { value: unknown } | undefined,
): Promise<ChainOutcome> {
  const { chain, state } = turn;
  const { downstream } = state;
  // A downstream promise is awaited for its completion alone, because the entry's outcome is decided here.
  if (thrown) {
    await (downstream && handled(downstream));
    throw thrown.value;
  }
  if (downstream === undefined) {
    return reported(chain, 'taken-over');
  }
  if (!downstream.observed) {
    return reported(chain, await downstream);
  }
  await handled(downstream);
  return reported(chain, state.outcome ?? (chain.invoked() ? 'dispatched' : 'taken-over'));
}

/** A plugin's module is loaded when the chain reaches it, never before. */
function loadMiddleware(entry: ChainEntry) {
  return loadDefault(entry.identity, entry.load, {
    guard: isMiddlewareExport,
    noun: 'middleware',
  });
}

/** One entry's turn: its module loads here, when the chain reaches it and never before. */
async function runEntry(entry: ChainEntry, index: number, chain: Chain): Promise<ChainOutcome> {
  const middleware = await loadMiddleware(entry);
  if (chain.cancelled()) {
    /**
     * A module import cannot be aborted, so a loader already in flight settles and core starts
     * nothing with it: the middleware it resolved to is skipped.
     */
    return 'cancelled';
  }
  const state: EntryState = { calls: 0, returned: false };
  const turn: EntryTurn = { chain, entry, index, state };
  const thrown = await call(middleware, chain.context(entry, nextOf(turn)));
  state.returned = true;
  return settle(turn, thrown);
}

/**
 * The whole chain, which settles with the outcome of its outermost middleware, or of the action
 * when no middleware wraps it.
 */
async function runChain(
  invocation: Invocation,
  routed: { path: readonly string[]; unknown: UnknownCommand | null },
  prepared: Prepared,
): Promise<ExitCode | undefined> {
  const entries = activatedEntries(invocation.plugins, prepared.globals);
  const run: { invoked: boolean; stated: ExitCode | undefined } = {
    invoked: false,
    stated: undefined,
  };
  const selection = new ViewSelection(
    prepared.result,
    invocation.start,
    invocation.host.terminal.stdout.isTTY,
  );
  invocation.select(() => selection.atFailure());
  /**
   * The dispatch boundary: the point the chain reaches when its last middleware continues. Core
   * raises the held fault here, so it ranks ahead of a bad view assignment, or else reads the
   * selected view and dispatches the action.
   */
  const terminal = async (): Promise<ChainOutcome> => {
    selection.reach();
    if (prepared.kind === 'held') {
      throw prepared.fault;
    }
    const view = selection.resolve(routed.path);
    return prepared.dispatch(view, selection.readTransform(), () => {
      run.invoked = true;
    });
  };
  const cancelled = () => invocation.signal.aborted;
  if (entries.length === 0) {
    if (!cancelled()) {
      await terminal();
    }
    return undefined;
  }
  // The graph a middleware reads is the one `inspect()` returns, built once for the run.
  const graph = invocation.inspected();
  const command = nodeAt(graph, routed.path);
  const chain: Chain = {
    cancelled,
    context: (entry, next) => ({
      command,
      get exitCode(): ExitCode | undefined {
        return run.stated;
      },
      set exitCode(code: ExitCode) {
        run.stated = code;
      },
      graph,
      host: invocation.host,
      invokedBy: invocation.invokedBy,
      log: invocation.logFor(entry.identity),
      get mediaType(): string | undefined {
        return selection.readMediaType();
      },
      set mediaType(type: string) {
        selection.assignMediaType(entry.identity, type);
      },
      next,
      ...invocation.laneHandlers(entry.identity),
      options: prepared.options,
      out: invocation.out,
      ownOption: (name) => ownNode(entry, name, { command, graph, invocation, path: routed.path }),
      ownOptions: prepared.own(entry.identity, entry.inputs),
      request: prepared.request,
      routingOption: (name) =>
        prepared.routingOption?.(entry.identity, name) ?? Promise.resolve(undefined),
      signal: invocation.signal,
      spellings: entry.spellings,
      get transform(): ResultTransform | undefined {
        return selection.readTransform();
      },
      set transform(transform: ResultTransform) {
        selection.assignTransform(transform);
      },
      unknownCommand: routed.unknown,
      get view(): string | null {
        return selection.read();
      },
      set view(name: string) {
        selection.assign(entry.identity, name);
      },
    }),
    handFailure: invocation.handFailure,
    invoked: () => run.invoked,
    step: (index) => {
      if (cancelled()) {
        /**
         * Core starts nothing new after cancellation: a middleware the chain has not reached and
         * an action not yet dispatched are skipped, and the entries already running unwind.
         */
        return Promise.resolve<ChainOutcome>('cancelled');
      }
      const entry = entries[index];
      return entry ? runEntry(entry, index, chain) : terminal();
    },
  };
  await chain.step(0);
  // A stated code ends only a run whose action never dispatched.
  return run.invoked ? undefined : run.stated;
}

/** The graph's node for one of a plugin's own options, by the name the plugin declares it under. */
function ownNode(
  { identity, inputs }: ChainEntry,
  name: string,
  run: {
    command: CommandNode;
    graph: CommandGraph;
    invocation: Invocation;
    path: readonly string[];
  },
): OptionNode | null {
  if (inputs.some((input) => input.name === name)) {
    return run.graph.globals.find((option) => option.name === name) ?? null;
  }
  let built: BuiltCommand | undefined = run.invocation.graph.root;
  for (const child of run.path) {
    built = built?.children.get(child);
  }
  const attached = built && attachedOption(built, identity, name);
  return run.command.options.find((option) => option.name === attached?.name) ?? null;
}

/** The empty frozen record a middleware reads for its options when no option was read. */
const noValues: Readonly<Record<string, unknown>> = Object.freeze({});

/** Only always-active middleware runs. Reads of supplied options never activate a plugin. */
function heldUnknown(routed: UnknownRouting, invocation: Invocation): Prepared {
  return {
    ...(routed.supplied && {
      routingOption: routingReader(invocation.graph, invocation, routed.supplied),
    }),
    fault: routed.fault,
    globals: emptyValues(),
    kind: 'held',
    options: null,
    own: () => noValues,
    request: null,
    result: undefined,
  };
}

/**
 * Runs one invocation: routing on the global options and a parent's own options, the routed
 * Command's words read against its table, the dispatch this invocation prepares, and the
 * middleware chain it then runs. Parsing and validation run ahead of the chain so that a
 * middleware reads the request, and every fault they find is held until the dispatch boundary. An
 * unknown Command is held too, and only the `'always'` middleware run. A middleware returning
 * without calling `next()` has taken over, so the held fault is
 * never raised and nothing later in the chain runs. Answers the code a middleware stated for a run
 * whose action never dispatched, or `undefined`.
 */
async function runInvocation(invocation: Invocation): Promise<ExitCode | undefined> {
  const routed = invocation.read(invocation.graph, invocation.route);
  const unknown = isUnknown(routed);
  const prepared = unknown
    ? heldUnknown(routed, invocation)
    : await prepareDispatch(invocation.graph, routed, invocation);
  try {
    return await runChain(
      invocation,
      { path: routed.path, unknown: unknown ? routed.unknown : null },
      prepared,
    );
  } catch (error) {
    // A throw leaves the chain here, so a middleware that awaited next() saw it raw.
    throw invocation.offer(error) ?? error;
  }
}

export type { ChainOutcome, FailureSelection, Invocation, MiddlewareContext, StartingView };
export { noSelection, runInvocation };
