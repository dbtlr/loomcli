import type { OptionSet } from '../commands/option-sets.js';
import type { LoomError } from '../failures/errors.js';
import type { ArgumentConfig, OptionConfig, Unmarked } from '../inputs/types.js';
import type { CommandGraph, ResultNode } from '../inspection/inspect.js';
import type { ResultView } from '../output/types.js';
import type { ExtensionValue } from './extension.js';

/**
 * The names a hook's calls attached, as optional keys, so the values two calls return stay
 * assignable to each other whatever each attached. Every record has the empty key, which no option
 * can have, because TypeScript relates no two records of optional keys that share none. A value
 * holds the record as a parameter, so a hook whose branches attach different options returns a
 * union that keeps every branch's names.
 */
type NameHints<Names extends string> = Readonly<Partial<Record<Names | '', true>>>;

/** Phantom key. It brands the surface a lifecycle hook receives, so a forged value is not one. */
export declare const attachedCommand: unique symbol;

/** Phantom key. It carries the declared names a hook's calls attached and holds no value. */
export declare const attachedNames: unique symbol;

/** The marker an attached Command carries its hook's names in. */
export type NameCarrier<Names extends string> = (names: NameHints<Names>) => void;

/** The declared names the value a hook returned carries, or nothing where none is known. */
export type NamesOf<Returned> = Returned extends {
  readonly [attachedNames]: (names: infer Hints) => void;
}
  ? Exclude<Extract<keyof Hints, string>, ''>
  : never;

/**
 * One Command as `onCommandAttach` receives it: the facts `inspect()` publishes, with their types
 * erased, and the authoring calls a hook may make. Each call returns a new value whose facts hold
 * what the call added, so a hook reads its own earlier calls back. The calls a hook cannot make are
 * absent, because each of them changes what the action was compiled against or the graph's shape.
 * `Added` holds the declared name of each option the calls attached so far. Editors complete them
 * as keys of the plugin's `withOptions()`, and values with different names stay assignable to each
 * other.
 *
 * @public
 * @sealed
 */
export interface AttachedCommand<Added extends string = string> {
  /** Brand that marks a value as the surface core handed the hook, so a forged value is not one. */
  readonly [attachedCommand]: true;
  /** Type-only: the declared names of the options attached so far. It holds no runtime value. */
  readonly [attachedNames]: NameCarrier<Added>;
  /** The Command's own name, and `null` for the root. */
  readonly name: string | null;
  /** The Command's route from the root, which is empty for the root. */
  readonly path: readonly string[];
  /**
   * The identity of the plugin whose `commands` list contributed this Command, or a Command above
   * it, and `null` for a Command of the application or of the hook's own plugin.
   */
  readonly otherPlugin: string | null;
  /** Whether the Command has an action registered. */
  readonly hasAction: boolean;
  /** The declared argument names, in declaration order. */
  readonly arguments: readonly string[];
  /**
   * The local options' public names, in declaration order, the hook's own options included, without
   * an option the application removed. An
   * application can rename the hook's option, so a hook attaches it without looking for its
   * declared name here.
   */
  readonly options: readonly string[];
  /**
   * The result the Command declares as `inspect()` publishes it, or `null` where it declares none.
   */
  readonly result: ResultNode | null;
  /**
   * The extension record `inspect()` would publish for this Command at this hook: the author's
   * layers, then every value an earlier hook or this hook's earlier `extend()` calls added.
   */
  readonly extensions: Readonly<Record<string, unknown>>;
  /** Declares one more argument and returns a new value that lists it. */
  argument(name: string, config: ArgumentConfig): AttachedCommand<Added>;
  /**
   * Declares one more local option and returns a new value that lists it. `name` is the option's
   * declared name, which the plugin reads it by whatever name the application gives it.
   */
  option<const Name extends string>(
    name: Name,
    config: OptionConfig & Unmarked,
  ): AttachedCommand<Added | Name>;
  /**
   * Declares each option of a set as a local option, in the set's order, then each of the set's
   * option groups, and returns a new value that lists them.
   *
   * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/lifecycle-hooks.md#attaching-an-option-set
   */
  attachOptions<
    Configs extends Readonly<Record<string, OptionConfig>>,
    Names extends Readonly<Record<string, string | false>>,
  >(
    set: OptionSet<Configs, Names>,
  ): AttachedCommand<Added | Extract<keyof Names, string>>;
  /** Declares that at most one of the named local options may be supplied. */
  exclusive(...names: [string, string, ...string[]]): AttachedCommand<Added>;
  /** Declares that at least one of the named local options must be supplied. */
  oneRequired(...names: [string, string, ...string[]]): AttachedCommand<Added>;
  /** Declares that the named local options are supplied together or not at all. */
  requiredTogether(...names: [string, string, ...string[]]): AttachedCommand<Added>;
  /** Declares that supplying the first named local option requires each further one. */
  requires(option: string, ...needed: [string, ...string[]]): AttachedCommand<Added>;
  /**
   * Reshapes the views of the Command's result: a view under a name the result already holds
   * replaces it in place, and a new name is appended. It returns a new value whose `result` lists
   * them, `options.default` names the default view, and `options.piped` names the view core renders
   * off a terminal.
   */
  views<const Replacements extends Readonly<Record<string, ResultView>>>(
    replacements: Replacements,
    options?: { default?: keyof Replacements & string; piped?: string },
  ): AttachedCommand<Added>;
  /**
   * Adds command-targeted extension values and returns a new value whose `extensions` carry them.
   */
  extend(...values: readonly ExtensionValue<'command'>[]): AttachedCommand<Added>;
}

/**
 * The lifecycle hook core calls once per Command at graph build, in installation order, each
 * receiving what the previous plugin's hook returned.
 *
 * @public
 */
export type CommandAttachHook = (command: AttachedCommand) => AttachedCommand;

/**
 * The lifecycle hook core calls once per graph build, after every `onCommandAttach` hook, with the
 * frozen graph. It judges the graph and never contributes: it returns nothing, and it rejects the
 * graph by throwing a `DeclarationError`.
 *
 * @public
 */
export type GraphBuiltHook = (graph: CommandGraph) => undefined;

/**
 * One otherwise unrecognized long spelling in the routed Command's argv.
 *
 * @public
 * @sealed
 */
export interface UnknownOption {
  /** The canonical path of the Command whose table was read. */
  readonly path: readonly string[];
  /** The spelling including the leading double hyphen, without any attached value. */
  readonly spelling: string;
  /** Whether the word includes an equals sign, even with an empty value. */
  readonly attached: boolean;
  /** The attached text or eligible next word, absent if neither can supply a value. */
  readonly value: string | undefined;
}

/**
 * A claim on one unknown spelling. Core checks its value before reading any replacement.
 *
 * @public
 */
export interface OptionClaim {
  /** A string occurrence requires a value. A flag leaves the next word alone. */
  takesValue: boolean;
  /** Complete option words to parse in place, with values attached. Omit to handle directly. */
  remap?: readonly string[];
}

/**
 * Return a claim or failure, or decline with `undefined` to try the next plugin.
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/lifecycle-hooks.md#handling-an-unknown-long-option
 * @public
 */
export type UnknownOptionHook = (option: UnknownOption) => OptionClaim | LoomError | undefined;
