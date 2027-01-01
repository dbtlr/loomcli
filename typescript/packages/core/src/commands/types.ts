import type { Finding } from '../diagnostics/diagnostic-text.js';
import type { Host } from '../host/types.js';
import type { Content } from '../inputs/content.js';
import type { InputDeclaration, RemovedOption } from '../inputs/declarations.js';
import type { ValidatedInputs } from '../inputs/ledger.js';
import type { EditTable } from '../inputs/option-edits.js';
import type { OptionGroup } from '../inputs/option-groups.js';
import type { SpellingTable } from '../inputs/options.js';
import type { OwnInput } from '../inputs/own-names.js';
import type { StdinConfig } from '../inputs/types.js';
import type { CommandNode, CommandGraph } from '../inspection/inspect.js';
import type { ActionContext } from '../invocation/types.js';
import type { Log } from '../output/log.js';
import type { Out, OpenResult, DeclaredResult } from '../output/types.js';
import type { DescriptorRegistry, ExtensionRecords } from '../plugins/extension.js';
import type { BuiltPlugin } from '../plugins/plugin.js';
import type { BuiltValues, AnyProvider } from '../plugins/providers.js';
import type { ContextualStyle } from '../style/style.js';
import type { BuiltGlobals } from './globals.js';
import type { Declared } from './state.js';
/** The named key states the rule, so a rejected declaration name reads as its own diagnostic. */
interface LiteralNameFault {
  /** The text of the diagnostic a rejected declaration name shows. */
  'Declaration names must be one literal string': never;
}

/** What an edit that may be a removal or may not is refused with. */
interface UnsettledRemoval {
  /** The text of the diagnostic an edit that may remove its option shows. */
  'An edit states false or the changes it makes, not one of the two': never;
}

/** The name one edit that is no removal leaves an option. */
type StatedOrKept<Edit, Kept> = 'name' extends keyof Edit
  ? Extract<Edit['name'], string> | (MayStateNone<Edit> extends true ? Kept : never)
  : Kept;

/** The rule for the name of an edit that is no removal. */
type EditedNameRule<Edit> = 'name' extends keyof Edit
  ? [Extract<Edit['name'], string>] extends [never]
    ? unknown
    : {
        readonly name?: MayStateNone<Edit> extends true
          ? LiteralNameFault
          : NameConstraint<Extract<Edit['name'], string>>;
      }
  : unknown;

/**
 * What an edit's stated name must be: one literal string, as an option's own name is. An edit whose
 * type states no name, or states `undefined` alone, keeps the option's name. An edit typed as one
 * that may or may not remove the option leaves no type to read, so it is no edit.
 */
type NameRule<Edit> = [Edit] extends [false]
  ? unknown
  : [false] extends [Edit]
    ? UnsettledRemoval
    : EditedNameRule<Edit>;

/** A local option name cannot repeat a key the globals already own; the key names the fault. */
export type GlobalNameConstraint<Name extends string, Globals> = Name extends keyof Globals
  ? { 'This option name is already declared as a global option': Name }
  : unknown;

/** A required record key excludes open strings; distribution rejects each union member. */
export type NameConstraint<Name extends string, Whole extends string = Name> =
  {} extends Record<Name, unknown>
    ? LiteralNameFault
    : Name extends Whole
      ? [Whole] extends [Name]
        ? unknown
        : LiteralNameFault
      : LiteralNameFault;

/**
 * The public name one edit leaves an option: the name it states, `Kept` where it states none, or
 * `false` where it removes the option, which no later edit changes. An edit typed as one that may or
 * may not state a name gives both, which the name rule rejects.
 */
export type StatedName<Edit, Kept> = [Edit] extends [false]
  ? false
  : Kept extends false
    ? false
    : StatedOrKept<Edit, Kept>;

/** Whether an edit's type allows it to leave its `name` out or `undefined`. */
export type MayStateNone<Edit> = 'name' extends keyof Edit
  ? {} extends Pick<Edit, 'name'>
    ? true
    : undefined extends Edit['name']
      ? true
      : false
  : true;

/** The name rule for an edit of an option whose public name is `Name`, or `false` once removed. */
export type KeptNameRule<Name, Edit> = [Name] extends [false] ? unknown : NameRule<Edit>;

/** One positional slot: the declaration it fills and whether it takes the remaining tokens. */
export interface ArgumentSlot {
  input: InputDeclaration;
  required: boolean;
  variadic: boolean;
}

/**
 * What one dispatch hands its action. `graph` and `command` are the run's inspected graph and the
 * routed node inside it, the values its middleware read. Each builds on its first read, so a run
 * whose action reads neither, whose chain is empty, and which asks no configuration source renders
 * no graph at dispatch. A build may have rendered it before dispatch: a development build renders
 * it to ask every converter, and a plugin's `onGraphBuilt` hook reads it, so either build calls
 * each converter whatever the dispatch reads.
 */
export interface DispatchInput {
  cancel: () => void;
  onShutdown: ActionContext<unknown>['onShutdown'];
  onSuspend: ActionContext<unknown>['onSuspend'];
  onResume: ActionContext<unknown>['onResume'];
  interactive: boolean;
  supplied: ActionContext<unknown>['supplied'];
  stdin: Content | undefined;
  command: () => CommandNode;
  graph: () => CommandGraph;
  /** The node of an option the action reads, by the name it reads the option by. */
  ownOption: ActionContext<unknown>['ownOption'];
  style: ContextualStyle;
  host: Host;
  /** Runs another Command of this run's graph by name, which the action receives as `invoke`. */
  invoke: ActionContext<unknown>['invoke'];
  /** The action's `log`, bound to no plugin. */
  log: Log;
  /** The action's channel, whose `results` accepts whatever the routed declaration named. */
  out: Out<OpenResult>;
  passthrough: string[];
  /** The values core built for the routed Command's opt-ins, under each provider's name. */
  provided: BuiltValues;
  signal: AbortSignal;
  values: ValidatedInputs;
}

/**
 * One child a bare token reaches, under its canonical name or one of its aliases.
 * `name` repeats the key `children` holds, because `BuiltCommand.name` is `string | null` for the
 * root and the routed path a child extends holds strings alone.
 */
export interface RoutedChild {
  command: BuiltCommand;
  name: string;
}

/**
 * A group registers no action, so its `dispatch` is `undefined` and selection rejects it.
 * `children` is keyed by canonical name, so every candidate list and every walk of the graph reads
 * it, and `routes` adds the aliases, so routing alone resolves them.
 */
export interface BuiltCommand {
  /** Options without CLI input bound to the installed configuration source. */
  configured: ReadonlySet<string>;
  passthrough: { description: string | undefined } | undefined;
  optionGroups: readonly OptionGroup[];
  stdin: (StdinConfig & { readonly position: number }) | undefined;
  /** Every alias, visible ones included, in the order the Command's calls declared them. */
  aliases: readonly string[];
  /** The visible aliases, in the order `aliases` holds them. */
  visibleAliases: readonly string[];
  arguments: readonly ArgumentSlot[];
  /**
   * The options an edit removed from a plugin's Command or from what a plugin attached. The run
   * validates their omission for the plugin's own code, and nothing else reads them.
   */
  removed: readonly RemovedOption[];
  /** The inputs a plugin attached, which the Command's own declaration does not hold. */
  attached: ReadonlySet<InputDeclaration>;
  children: ReadonlyMap<string, BuiltCommand>;
  /** The plugin that contributed the Command, or one above it, and nothing for an application's. */
  contributor: string | undefined;
  deprecated: string | undefined;
  description: string | undefined;
  dispatch: ((input: DispatchInput) => unknown) | undefined;
  extensions: Readonly<Record<string, unknown>>;
  hidden: boolean;
  inputs: readonly InputDeclaration[];
  name: string | null;
  /** Whether the action needs a terminal, which a `needsTerminal()` call declared. */
  needsTerminal: boolean;
  /** The providers the action reads, which core builds at the dispatch boundary. */
  uses: readonly AnyProvider[];
  /**
   * The call that attached this Command, opening with the whole path to its parent, or nothing for
   * the root, which no call attaches.
   */
  placement: Finding | undefined;
  /**
   * The one table the parser reads this Command's words against, built after every lifecycle hook
   * ran: its own options, hook-declared ones included, and every global option. Each entry names
   * one declaration, and a group's table holds its own options too, which routing reads there.
   */
  table: SpellingTable;
  /** The result the Command declares, or nothing where it declares none. */
  /** The built declaration is the shape the write site reads, so the channel carries it. */
  result: DeclaredResult | undefined;
  routes: ReadonlyMap<string, RoutedChild>;
}

/**
 * The private handle one graph node is reached through, without its inferred declaration types:
 * what attach and the Application's walk read, and the build that compiles the node.
 */
export interface CommandNodeHandle {
  readonly declared: Declared;
  readonly hasAction: boolean;
  readonly name: string;
  /** Stands for the Command value, whichever edits an application made of its options. */
  readonly origin: object;
  build(context: BuildContext): BuiltCommand;
  /** The same Command with its options, at every depth, as the edits leave them. */
  edited(edits: EditTable): CommandNodeHandle;
}

/**
 * One attached child, under the canonical name its parent's namespace holds it by, with the call
 * that attached it, which a diagnostic about the child as a whole marks.
 */
export interface AttachedChild {
  /** The plugin whose `commands` list contributed the child, or nothing for the application's. */
  readonly contributor?: string | undefined;
  readonly name: string;
  readonly node: CommandNodeHandle;
  readonly placement: Finding;
}

/**
 * One graph build's shared state. `globals` compiles once and every Command reads it. The build is
 * a depth-first walk in attachment order.
 */
export interface BuildContext {
  /** The declared name of every option each plugin has contributed so far, by its identity. */
  contributed: ReadonlyMap<string, Set<string>>;
  /**
   * The declared names of the options removed from the sets each plugin applied or attached so far,
   * by its identity, which are no options of the plugin.
   */
  dropped: ReadonlyMap<string, Set<string>>;
  /** The plugin that contributed the Command being built, or nothing for an application's own. */
  contributor: string | undefined;
  /** The plugin whose `commands` list contributed each of the root's Commands, by its name. */
  listedBy: ReadonlyMap<string, string>;
  descriptors: DescriptorRegistry;
  extensions: ExtensionRecords;
  globals: BuiltGlobals;
  /** The plugin that contributed each input built so far, with its own names for the input. */
  owners: Map<InputDeclaration, OwnInput>;
  /** The route from the root to the Command being built, which a lifecycle hook reads. */
  path: readonly string[];
  /** The call that attached the Command being built, or nothing for the root. */
  placement: Finding | undefined;
  /** The installed plugins in installation order, whose hooks run over every Command. */
  plugins: readonly BuiltPlugin[];
}
