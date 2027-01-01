import type { StandardSchemaV1 } from '@standard-schema/spec';

import type { RegisteredGlobals, RegistrationVisible } from '../application/environment.js';
import { attach, childNode } from '../commands/attach.js';
import type { Command } from '../commands/command.js';
import { commandCode } from '../commands/declaration.js';
import { boundOptions, pluginSites } from '../commands/globals.js';
import type { InputRecords } from '../commands/globals.js';
import { commandNode } from '../commands/nodes.js';
import { setFacts } from '../commands/option-sets.js';
import type { OptionSet } from '../commands/option-sets.js';
import type { AttachedChild, KeptNameRule, StatedName } from '../commands/types.js';
import { elided, quoteString, spelled } from '../diagnostics/diagnostic-text.js';
import type { Finding } from '../diagnostics/diagnostic-text.js';
import { partFinding, pluginOptionSite, slotSite } from '../diagnostics/facts.js';
import type { FactSite } from '../diagnostics/facts.js';
import { pluginLoaderFailed } from '../diagnostics/rules.js';
import { readEncodings } from '../failures/encoders.js';
import type { FailureEncoder, FailureEncoding } from '../failures/encoders.js';
import { DeclarationError, InternalError, midSentence, reasonOf } from '../failures/errors.js';
import { readTranslations } from '../failures/translators.js';
import type { Translation, TranslationContributor } from '../failures/translators.js';
import { quoted } from '../failures/wording.js';
import type { Host } from '../host/types.js';
import { claimVariables } from '../inputs/bindings.js';
import { declaredNameOf, editedOption, partRemoved } from '../inputs/declarations.js';
import type { InputDeclaration, OptionInput, RemovedOption } from '../inputs/declarations.js';
import { alreadyRemoved, editFinding, readEdits, unmatchedEdit } from '../inputs/option-edits.js';
import type { EditTable, OptionEdit, OptionEdits } from '../inputs/option-edits.js';
import { compileOptions } from '../inputs/options.js';
import type { OptionValues } from '../inputs/options.js';
import { optionDeclaredTwice } from '../inputs/rules.js';
import type { GlobalOptionConfig, OptionConfig, OptionValue } from '../inputs/types.js';
import type { CommandGraph, CommandNode, OptionNode } from '../inspection/inspect.js';
import type { MiddlewareContext } from '../invocation/chain.js';
import { readPhrasebooks } from '../localization/phrasebook.js';
import type { InstalledPhrasebooks, Phrasebook } from '../localization/phrasebook.js';
import { coreViews } from '../output/lanes.js';
import type { LiveRegionsHook } from '../output/live-regions.js';
import type { Log, LogHook } from '../output/log.js';
import type { Out } from '../output/types.js';
import { buildViews, viewIdentities } from '../output/view.js';
import type { ViewContribution, ViewSubject } from '../output/view.js';
import type { ContextualStyle, ThemeConstraint, ThemeMapping } from '../style/style.js';
import { buildTheme } from '../style/theme.js';
import type { BuiltTheme } from '../style/theme.js';
import { buildExtensions, extendRecord, noExtensions, registerDescriptor } from './extension.js';
import type { AdmittedDescriptor, AnyExtension, DescriptorRegistry } from './extension.js';
import type { FailureHook } from './hints.js';
import type { EnvironmentHook } from './prepare-environment.js';
import {
  failureEncoderTaken,
  foreignValue,
  foreignValueCorrection,
  pluginInstalledTwice,
  slotTaken,
} from './rules.js';
import type { AttachedCommand, GraphBuiltHook, NamesOf, UnknownOptionHook } from './types.js';

/**
 * The declaration record a plugin contributes its global options under, keyed by option name. Each
 * entry takes the configuration `globalOption()` takes, so the config type publishes no presence
 * rule.
 *
 * @public
 */
type PluginOptions = Readonly<Record<string, GlobalOptionConfig>>;

/**
 * The values one plugin's options take, read through the same `OptionValue` an action's options
 * are, so a validated option reads as its validator's output.
 *
 * @public
 * @sealed
 */
type PluginOptionValues<Options extends PluginOptions> = {
  readonly [Name in keyof Options & string]: OptionValue<Options[Name]>;
};

/** Phantom key. It carries the values one plugin declares and holds no runtime value. */
declare const ownOptionValues: unique symbol;

/**
 * The global options a plugin's provider reads, as its annotation states them. An opener reads them
 * as `PluginOptionValues<Options>`, by the names the plugin declares, and a Command that opts in
 * requires an Application that installs a plugin with those options, whatever it renamed or removed,
 * or one whose own global options have the same names and types.
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/providers.md#a-plugins-provider
 * @public
 * @sealed
 */
type OwnOptionValues<Options extends PluginOptions> =
  | StatedOptionValues<Options>
  | (PluginOptionValues<Options> & { readonly [ownOptionValues]?: undefined });

/** What an installed plugin answers a provider that reads its options, whatever its edits are. */
interface StatedOptionValues<Options extends PluginOptions> {
  /** Type-only: the plugin's option values, by declared name. It holds no runtime value. */
  readonly [ownOptionValues]: PluginOptionValues<Options>;
}

/** The globals an opener or an action reads: a plugin's own options by the names it declares. */
type OpenedGlobals<Globals> = [Globals] extends [never]
  ? Globals
  : Globals extends { readonly [ownOptionValues]: infer Values }
    ? Omit<Globals, typeof ownOptionValues> & Values
    : Globals;

/** Whether a provider's globals state a plugin's own options. */
type ReadsOwnOptions<Globals> = [Globals] extends [never]
  ? false
  : typeof ownOptionValues extends keyof Globals
    ? true
    : false;

/**
 * The spelling that supplied each of one plugin's own options given as a token, such as `-h`,
 * `--help`, or `--no-total`. An option filled by an input source, defaulted, or not supplied has
 * no entry.
 *
 * @public
 */
type PluginOptionSpellings<Options extends PluginOptions> = Readonly<
  Partial<Record<keyof Options & string, string>>
>;

/** Phantom key. It carries a plugin's declared options in a read position and holds no value. */
declare const pluginOptions: unique symbol;
declare const pluginTheme: unique symbol;
/** Phantom key. It carries the public names of a plugin's global options. */
declare const pluginNames: unique symbol;

/**
 * One plugin's declarations as `plugin()` receives them, with the generic parts erased: the
 * middleware activation and the loaders read as plain names and functions, the theme as any
 * mapping, and the Commands as any Command values.
 */
interface DeclaredPlugin {
  theme?: ThemeMapping | undefined;
  options?: PluginOptions | undefined;
  middleware?: { activate: 'always' | readonly string[]; load: () => unknown } | undefined;
  localOptions?: OptionSet | undefined;
  onCommandAttach?: AttachHook | undefined;
  onGraphBuilt?: GraphBuiltHook | undefined;
  onUnknownOption?: UnknownOptionHook | undefined;
  onFailure?: FailureHook | undefined;
  onLog?: LogHook | undefined;
  onLiveRegions?: LiveRegionsHook | undefined;
  onEnvironment?: EnvironmentHook | undefined;
  extensions?: readonly AnyExtension[] | undefined;
  views?: readonly ViewContribution[] | undefined;
  translators?: readonly Translation[] | undefined;
  failureEncoders?: readonly FailureEncoding[] | undefined;
  phrasebooks?: Readonly<Record<string, readonly Phrasebook[]>> | undefined;
  source?:
    | { binding: AnyExtension; load: () => unknown; schema?: StandardSchemaV1 | undefined }
    | undefined;
  commands?: readonly unknown[] | undefined;
}

/** Authored values register here, so the public type publishes no state to reach or replace. */
const nodes = new WeakMap<object, BuiltPlugin>();

/**
 * The runtime value `plugin()` returns. `Options` appears in a read position alone, which makes it
 * covariant: a `plugins` list holds plugins with different options the way `views` holds
 * overrides for different keys, and `Middleware` and `load` accept a narrower plugin.
 */
class PluginDeclaration<
  Options extends PluginOptions,
  Theme extends ThemeMapping,
  Attached extends string = string,
  Names = {},
> {
  /**
   * Phantom key: it carries the public name of each global option, so a plugin with one renamed
   * never passes for one that keeps the declared name.
   */
  declare readonly [pluginNames]: string extends keyof Options
    ? {}
    : {
        readonly [Declared in keyof Options & string]: Declared extends keyof Names
          ? Names[Declared]
          : Declared;
      };
  /** Phantom key: it carries the plugin's theme type and holds no runtime value. */
  declare readonly [pluginTheme]: Theme;
  /**
   * Phantom key: it carries the plugin's declared options in a read position and holds no runtime
   * value.
   */
  declare readonly [pluginOptions]: () => Options;

  readonly #node: BuiltPlugin;

  constructor(node: BuiltPlugin) {
    this.#node = node;
    nodes.set(this, node);
    Object.freeze(this);
  }

  /**
   * Returns this plugin with edits to the names, CLI exposure, short spellings, aliases or extension
   * values of the options it contributes: its global options, the options it attaches to Commands,
   * and the options its own Commands declare. Each key is the name the plugin declares the option
   * under, which the plugin's own code keeps reading it by. An edit holds wherever the plugin
   * contributes the option, and a replaced name keeps no spelling. Every edit of one call applies at
   * once, the last value stated for each property wins, and extension values add a layer. An edit of
   * `false` removes the option for good: the plugin's own code reads it as omitted, and its name and
   * spellings are free for another option. The receiver stays as it was.
   *
   * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/plugin-contract.md#editing-a-plugins-options
   */
  withOptions<const Edits extends PluginOptionEdits<Options, Attached, Names>>(
    edits: CheckedEdits<Options, Attached, Names, Edits>,
  ): Plugin<Options, Theme, Attached, RenamedGlobals<Options, Names, Edits>> {
    return new PluginDeclaration(editPlugin(this.#node, edits));
  }
}

/**
 * Edits keyed by the declared names of the options a plugin contributes. A global option an earlier
 * edit removed takes `false` alone.
 */
type PluginOptionEdits<Options extends PluginOptions, Attached extends string, Names> = {
  readonly [Declared in (keyof Options & string) | Attached]?: Declared extends keyof Names
    ? [Names[Declared]] extends [false]
      ? false
      : OptionEdit | false
    : OptionEdit | false;
};

/**
 * One call's edits as `withOptions()` accepts them. It rejects a key the plugin is known not to
 * contribute, and a global option's new name that is not one literal string, as `globalOption()`
 * does, because an action reads the name as a key.
 */
type CheckedEdits<Options extends PluginOptions, Attached extends string, Names, Edits> = Edits &
  Readonly<Record<Exclude<keyof Edits, keyof Options | Attached>, never>> &
  (string extends keyof Options
    ? unknown
    : {
        readonly [Declared in keyof Edits & keyof Options]: KeptNameRule<
          PriorName<Names, Declared>,
          Edits[Declared]
        >;
      });

/**
 * The public name of each of a plugin's global options an edit renamed, by declared name, or `false`
 * for one an edit removed.
 */
type RenamedGlobals<Options extends PluginOptions, Names, Edits> = string extends keyof Options
  ? {}
  : {
      readonly [
        Declared in keyof Options & (keyof Edits | keyof Names)
      ]: Declared extends keyof Edits
        ? StatedName<Edits[Declared], PriorName<Names, Declared>>
        : PriorName<Names, Declared>;
    };

/** The public name the earlier calls left one global option, which is its declared name without one. */
type PriorName<Names, Declared> = Declared extends keyof Names ? Names[Declared] : Declared;

/** The public name of one of a plugin's global options, or `never` for one an edit removed. */
type PublicNameOf<Contributor, Declared extends string> = Contributor extends {
  readonly [pluginNames]: Readonly<Record<Declared, infer Name extends string | false>>;
}
  ? Extract<Name, string>
  : Declared;

/** Phantom key that marks a type `plugin()` did not infer. */
declare const noInference: unique symbol;

/** What `plugin()` takes a hook to return until it infers one, which any hook's value fits. */
type NoHook = AttachedCommand & { readonly [noInference]?: never };

/** What `plugin()` takes its identity's type to be until it infers one, which any string fits. */
type NoIdentity = string & { readonly [noInference]?: never };

/**
 * The names a plugin's `withOptions()` takes beside its global options. Without a hook and Commands,
 * the names of its `localOptions` are all there are, and each key is checked. Otherwise those names
 * and the ones its hook's returned value carries are offered beside any other key, because a hook
 * that builds its value up in one variable returns the names of the first assignment alone, and a
 * list of Commands names no option. A `plugin()` call that states a type argument infers nothing,
 * so `Identity` keeps its default and it accepts any key too. The build reports an edit that matches
 * nothing.
 */
type AttachedNames<
  Identity,
  Local extends string,
  Returned,
  Listed,
> = typeof noInference extends keyof Identity
  ? OpenNames<Local>
  : typeof noInference extends keyof Returned
    ? unknown extends Listed
      ? Local
      : OpenNames<Local>
    : OpenNames<Local | HookNames<Returned>>;

/** Names an editor offers beside any other key. */
type OpenNames<Known extends string> = Known | (string & {});

/** The names a hook's returned value carries, and none for a hook that was not inferred. */
type HookNames<Returned> = typeof noInference extends keyof Returned ? never : NamesOf<Returned>;

/**
 * One plugin, as the opaque value `plugin()` returns. The declarations behind it stay private to
 * this package, so no consumer can read or replace them. `Attached` names the options the plugin
 * attaches to Commands and the options its own Commands declare, by declared name, which
 * `withOptions()` takes as keys beside the global options. A plugin that states none accepts any
 * key, and the build reports one that matches nothing. `Names` maps a global option's declared name
 * to its public name, where an edit renamed it, and to `false`, where an edit removed it.
 *
 * @public
 * @sealed
 */
type Plugin<
  Options extends PluginOptions = PluginOptions,
  Theme extends ThemeMapping = {},
  Attached extends string = string,
  Names = {},
> = Pick<
  PluginDeclaration<Options, Theme, Attached, Names>,
  typeof pluginNames | typeof pluginOptions | typeof pluginTheme | 'withOptions'
>;

/**
 * The declared options of a plugin, or of the factory that returns one.
 *
 * @public
 */
type OptionsOf<Contributor> = Contributor extends {
  readonly [pluginOptions]: () => infer Options extends PluginOptions;
}
  ? Options
  : Contributor extends (...args: never[]) => {
        readonly [pluginOptions]: () => infer Options extends PluginOptions;
      }
    ? Options
    : PluginOptions;

/**
 * The option values an installed plugin tuple contributes to every action's options, each plugin's
 * under the public names its edits gave them. The Application computes it once from the constructor's
 * `plugins`. A plugin typed as the wide `Plugin` states no option names, and a list widened to
 * `Plugin[]` states no plugins, so neither names an option.
 */
type InstalledOptionValues<Plugins extends readonly Plugin[]> = Plugins extends readonly [
  infer First extends Plugin,
  ...infer Rest extends readonly Plugin[],
]
  ? (string extends keyof OptionsOf<First> ? {} : InstalledValues<First, OptionsOf<First>>) &
      InstalledOptionValues<Rest>
  : {};

/** The option values one plugin contributes, by public name. */
type InstalledValues<Contributor, Options extends PluginOptions> = [keyof Options] extends [never]
  ? {}
  : {
      readonly [Name in keyof Options & string as PublicNameOf<Contributor, Name>]: OptionValue<
        Options[Name]
      >;
    };

/**
 * What an installed plugin tuple answers a provider that states a plugin's own options, whatever
 * its edits renamed or removed. An Application checks it where a Command attaches, and no action reads it.
 */
type InstalledOwnOptions<Plugins extends readonly Plugin[]> = Plugins extends readonly [
  infer First extends Plugin,
  ...infer Rest extends readonly Plugin[],
]
  ? (string extends keyof OptionsOf<First> ? {} : StatedOptionValues<OptionsOf<First>>) &
      InstalledOwnOptions<Rest>
  : {};

/**
 * The options an action reads: its Command's globals and its local options. The plugin's own options
 * a provider states read by the names the plugin declares, except where the Command declares an
 * option of that name, which an application's edit released. A Command that holds its registered
 * Application's globals reads that Application's names alone. An author rarely writes this type: a
 * declaration file names it where a helper returns an action's context.
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/providers.md#opting-in
 * @public
 */
type ReadOptions<Globals, Options> = (Globals extends {
  readonly [ownOptionValues]: infer Values;
}
  ? Omit<Globals, typeof ownOptionValues> &
      ([RegistrationVisible, Globals] extends [true, RegisteredGlobals]
        ? unknown
        : Omit<Values, keyof Options>)
  : Globals) &
  Options;

/**
 * A middleware reads its own plugin's options and either takes over or continues the chain.
 *
 * @public
 */
type Middleware<Contributor extends Plugin | ((...args: never[]) => Plugin)> = (
  context: MiddlewareContext<OptionsOf<Contributor>>,
) => Promise<void> | void;

/**
 * What a configuration source receives: the host, its own plugin's option values, resolved from
 * argv, the environment, and their defaults, the `OptionNode` of every option core asks about, and
 * the ordinary channels a middleware and an action already read. Each request is a node inside
 * `graph`, the graph `inspect()` returns for the run. `out` is the channel a middleware receives,
 * and `style` the contextual style an action receives, so a source warns and escapes as they do.
 * `invokedBy` reads `'name'` in a run `invoke()` started, where a problem names an option by its
 * public name, as core's own problems do there.
 *
 * @public
 * @sealed
 */
interface SourceContext<Options extends PluginOptions = PluginOptions> {
  /** The run's host. */
  readonly host: Host;
  /**
   * The values of the plugin's own options, resolved from argv, the environment, and their
   * defaults, by declared name.
   */
  readonly options: PluginOptionValues<Options>;
  /**
   * The graph's node for one of the plugin's own options, by the name the plugin declares it under:
   * a global option, or a local option it contributed to `command`, which is the Command the run
   * reached unless the call names another. It is `null` where the plugin has no such option or
   * the application removed it. A
   * problem names its option through this node, because an application can rename it.
   *
   * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/plugin-contract.md#a-plugins-own-names
   */
  readonly ownOption: (name: string, command?: CommandNode) => OptionNode | null;
  /** The options core asks the source to fill, each a node inside `graph`. */
  readonly requests: readonly OptionNode[];
  /** The graph `inspect()` returns for the run. */
  readonly graph: CommandGraph;
  /** The channel a middleware receives, so a source warns as a middleware does. */
  readonly out: Out;
  /** The contextual style an action receives, so a source escapes text as an action does. */
  readonly style: ContextualStyle;
  /** How the run received its inputs. It reads `'name'` in a run `invoke()` started. */
  readonly invokedBy: 'argv' | 'name';
  /** Records a log event under the plugin's identity, as a middleware's `log` does. */
  readonly log: Log;
}

/**
 * One answer: a value of the option's raw type, a string, a Boolean, a whole number of 0 or more
 * for a counted option, or a list of strings for a multiple option, and the one-line label core
 * prints in a diagnostic about the value.
 *
 * @public
 */
interface SourceAnswer {
  /**
   * The value for the option, of the kind the option's type takes: an arity option's tuple of its
   * count of strings, or a multiple arity option's list of such tuples.
   */
  readonly value: string | boolean | number | readonly string[] | readonly (readonly string[])[];
  /**
   * The one-line label core prints in a diagnostic about the value, such as where it was read from.
   */
  readonly label: string;
  /**
   * The absolute path of the directory of the file the value came from. The option's validator
   * reads it as `host.cwd`, so a relative path in the file resolves against the file.
   */
  readonly directory?: string;
  /**
   * Whether a value the option's validator rejects, or a content path core cannot read, fails the
   * run with code 2 instead of falling back, as an environment value does. Off by default.
   */
  readonly strict?: boolean;
}

/**
 * A configuration source answers the requested options by public name, `request.name`. A requested option with
 * no key in the record has no answer and falls through to its default.
 *
 * @public
 */
type SourceResolver<Contributor extends Plugin | ((...args: never[]) => Plugin)> = (
  context: SourceContext<OptionsOf<Contributor>>,
) => Promise<Readonly<Record<string, SourceAnswer>>>;

/**
 * Everything a plugin declares. `plugin()` checks every rule the definition carries on its own, and
 * creating and installing the value runs none of its code: `onCommandAttach` runs at graph build,
 * `onGraphBuilt` runs once the graph is built and frozen, `onUnknownOption` runs during local
 * parsing of an unmatched long spelling, `onFailure` runs when a run from `run()`
 * or `invoke()` renders a failure, `onLog` runs when a run logs an event, `onLiveRegions` runs when
 * a run's first live region draws a frame and when the last frame leaves the stack,
 * `onEnvironment` prepares additions before input validation, the middleware runs inside an
 * invocation, the configuration source runs in the input-source stage when an unfilled option
 * carries its binding, and a translator runs when a foreign throw its key matches leaves the
 * application's work.
 *
 * @public
 */
interface PluginDefinition<
  Options extends PluginOptions = PluginOptions,
  Theme extends ThemeMapping = ThemeMapping,
  Names extends Readonly<Record<string, string | false>> = Readonly<Record<string, string | false>>,
  Returned extends AttachedCommand = AttachedCommand,
> {
  /**
   * The theme the plugin contributes, which claims the theme slot. Only one installed plugin may
   * claim it.
   */
  theme?: Theme & ThemeConstraint<Theme>;
  /** The global options the plugin contributes, keyed by declared name. */
  options?: Options;
  /**
   * The plugin's one middleware. `activate` says when it runs, always or when any listed own option
   * is present, and `load` imports its module, which core calls only when the activation matched
   * and the chain reaches it.
   */
  middleware?: {
    activate: 'always' | readonly (keyof Options & string)[];
    load: () => Promise<{ default: Middleware<Plugin<Options>> }>;
  };
  /**
   * The local options the plugin puts on Commands, as one option set. Without an `onCommandAttach`
   * hook, core attaches the set to every Command that registers an action and that the application
   * or this plugin contributed. With one, the hook alone decides, through `attachOptions()`.
   */
  localOptions?: OptionSet<Readonly<Record<string, OptionConfig>>, Names>;
  /**
   * Called once per Command at graph build, in installation order, with the value the previous
   * plugin returned.
   */
  onCommandAttach?: (command: AttachedCommand<never>) => Returned;
  /**
   * Called once per graph build, after every `onCommandAttach` hook, with the frozen graph. It
   * rejects the graph by throwing a `DeclarationError`.
   */
  onGraphBuilt?: GraphBuiltHook;
  /** Handles an unknown long option after routing. The first plugin to claim it wins. */
  onUnknownOption?: UnknownOptionHook;
  /**
   * Called when a run, from `run()` or `invoke()`, renders a failure after graph build, and returns
   * hints to print under it.
   */
  onFailure?: FailureHook;
  /** Called with each event a run logs, to observe it. */
  onLog?: LogHook;
  /**
   * Called with `'drawn'` when a run's first live region draws a frame, and with `'closed'` when
   * the last frame leaves the stack, in stderr's write order, to observe them.
   */
  onLiveRegions?: LiveRegionsHook;
  /** Called before input validation to add environment variables the environment lacks. */
  onEnvironment?: EnvironmentHook;
  /** The extensions the plugin defines, which declarations carry values of. */
  extensions?: readonly AnyExtension[];
  /** The views the plugin declares and the view overrides it makes. */
  views?: readonly ViewContribution[];
  /** The translators that turn a foreign throw of the class each names into a failure. */
  translators?: readonly Translation[];
  /** The encoders a failed `run()` writes its failure through, one per media type. */
  failureEncoders?: readonly FailureEncoding[];
  /**
   * The phrasebooks the plugin installs, by language: each key a canonical language subtag, such
   * as `de`, and each list the phrasebooks for it, in the order a sentence is looked up.
   */
  phrasebooks?: Readonly<Record<string, readonly Phrasebook[]>>;
  /**
   * The plugin's configuration source. It fills the options that carry a value of `binding`, and
   * `load` imports the module that answers for them.
   */
  source?: {
    binding: AnyExtension & { readonly target: 'option' };
    load: () => Promise<{ default: SourceResolver<Plugin<Options>> }>;
    /**
     * The Standard Schema of the whole configuration the source reads. Core never validates with
     * it: graph build publishes its JSON Schema as the graph's `configuration` fact.
     */
    schema?: StandardSchemaV1;
  };
  /**
   * The Commands the plugin attaches to the root. Each may require this plugin's own options, which
   * a provider it opts in to reads, and no other global option.
   */
  commands?: readonly Command<
    unknown,
    unknown,
    NoInfer<PluginOptionValues<Options> & OwnOptionValues<Options>>
  >[];
}

/**
 * One plugin: an identity and the contributions it carries. Creating and installing the value runs
 * none of its code: `onCommandAttach` and `onGraphBuilt` run at graph build, `onUnknownOption` runs
 * during local parsing of an unmatched long spelling, `onFailure` runs when
 * a run from `run()` or `invoke()` renders a failure, `onLog` runs when a run logs an event,
 * `onLiveRegions` runs when a run's first live region draws a frame and when the last frame leaves
 * the stack, `onEnvironment` prepares additions before input validation, and the middleware runs
 * inside an invocation, so an installed plugin an invocation never reaches costs that invocation
 * its hooks alone. The definition is read once, after the identity, and every rule that one
 * definition carries on its own throws here, before the value exists.
 *
 * @example
 * ```ts
 * import { plugin } from '@loomcli/core';
 * import type { Plugin, PluginOptions } from '@loomcli/core';
 *
 * const options = {
 *   timing: { description: 'Print how long the run took.', type: 'boolean' },
 * } satisfies PluginOptions;
 *
 * export function timing(): Plugin<typeof options> {
 *   return plugin('@acme/timing', {
 *     middleware: { activate: ['timing'], load: () => import('./middleware.js') },
 *     options,
 *   });
 * }
 * ```
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/plugin-contract.md
 * @public
 */
function plugin<
  Options extends PluginOptions = {},
  const Theme extends ThemeMapping = {},
  Names extends Readonly<Record<string, string | false>> = {},
  Returned extends AttachedCommand = NoHook,
  Identity extends string = NoIdentity,
  Listed = unknown,
>(
  identity: Identity,
  definition: PluginDefinition<Options, Theme, Names, Returned> & { readonly commands?: Listed },
): Plugin<
  NoInfer<Options>,
  NoInfer<Theme>,
  NoInfer<AttachedNames<Identity, Extract<keyof Names, string>, Returned, Listed>>
> {
  return new PluginDeclaration(readPlugin(identity, definition));
}

/**
 * One plugin's value with one more call's edits, each property of which wins over the earlier calls'.
 * The call judges each name and alias alone, because options on separate Commands may share one and a
 * later call may change it.
 */
function editPlugin(node: BuiltPlugin, edits: OptionEdits): BuiltPlugin {
  const call = `plugin(${quoteString(node.identity)}, ${elided}).withOptions`;
  const owner = pluginSentence(node.identity);
  return { ...node, ...readEdits({ call, owner }, edits, node) };
}

/**
 * One plugin as an Application installs it: its global options and the options its Commands declare
 * as the edits leave them. An attached option takes its edit where it meets its Command.
 */
function editedPlugin(node: BuiltPlugin): BuiltPlugin {
  const { edits, identity } = node;
  checkCommandEdits(node);
  const renamed = new Map(node.inputs.map((input) => [input, editedOption(input, edits)]));
  const records: [InputDeclaration, Readonly<Record<string, unknown>>][] = [];
  for (const [input, edited] of renamed) {
    const layers = edits.get(declaredNameOf(input))?.layers ?? [];
    records.push([edited, extendRecord(node.records.get(input) ?? noExtensions, layers)]);
  }
  const { kept, removed } = partRemoved([...renamed.values()]);
  return {
    ...node,
    commands: node.commands.map((child) => ({
      ...child,
      contributor: identity,
      node: edits.size === 0 ? child.node : child.node.edited(edits),
    })),
    inputs: kept,
    records: new Map(records),
    removed,
  };
}

/** The declared names of the options a plugin's Commands hold, and of those their sets dropped. */
function commandNames(commands: readonly Pick<AttachedChild, 'node'>[]): {
  dropped: ReadonlySet<string>;
  held: ReadonlySet<string>;
} {
  const dropped = new Set<string>();
  const held = new Set<string>();
  const walk = (children: readonly Pick<AttachedChild, 'node'>[]) => {
    for (const { node } of children) {
      const { declared } = node;
      for (const input of declared.inputs.filter((entry) => entry.kind === 'option')) {
        held.add(declaredNameOf(input));
      }
      for (const name of declared.dropped) {
        dropped.add(name);
      }
      walk(declared.children);
    }
  };
  walk(commands);
  return { dropped, held };
}

/**
 * Refuses an edit of an option the plugin's author removed from a set one of its Commands applies.
 * An option the plugin contributes elsewhere under that name takes the edit instead. A hook may
 * still contribute one, so a plugin with a hook waits for the build, where `pluginEditFault` judges.
 */
function checkCommandEdits(node: BuiltPlugin): void {
  const { commands, edits, hooked, inputs, localNames } = node;
  if (edits.size === 0 || hooked) {
    return;
  }
  const { dropped, held } = commandNames(commands);
  const contributed = new Set([...localNames, ...inputs.map(declaredNameOf), ...held]);
  for (const [declared, stated] of edits) {
    if (!stated.removed && dropped.has(declared) && !contributed.has(declared)) {
      throw alreadyRemoved(stated, { [declared]: stated.edit }, declared);
    }
  }
}

/**
 * The fault for an edit whose key names no option the plugin contributes, or nothing. `contributed`
 * holds the declared names of its options over the whole graph, and `dropped` the names its author
 * removed from a set it applies or attaches, which a second removal alone may name.
 */
function pluginEditFault(
  { edits, identity }: BuiltPlugin,
  { contributed, dropped }: { contributed: ReadonlySet<string>; dropped: ReadonlySet<string> },
): DeclarationError | undefined {
  const unmatched = [...edits].find(
    ([declared, { removed }]) => !contributed.has(declared) && !(removed && dropped.has(declared)),
  );
  if (unmatched === undefined) {
    return undefined;
  }
  const [declared, stated] = unmatched;
  const { call, removed } = stated;
  const edit = removed ? false : stated.edit;
  if (dropped.has(declared)) {
    return alreadyRemoved(stated, { [declared]: edit }, declared);
  }
  return unmatchedEdit(editFinding(call, { [declared]: edit }, declared), {
    correction: 'Name an option the plugin contributes, or remove the edit.',
    sentence: `${pluginSentence(identity)} has an edit for option ${quoted(declared)}, which it adds nowhere in this application.`,
  });
}

/** How every plugin diagnostic names one plugin at the start of a sentence. */
function pluginSentence(identity: string): string {
  return `Plugin ${quoted(identity)}`;
}

/** Where one slot of a plugin's definition sits, rebuilt as `plugin(identity, { slot })`. */
function pluginSlot(identity: string, slot: string, value: unknown): FactSite {
  return slotSite(
    { call: 'plugin', named: identity, subject: pluginSentence(identity) },
    slot,
    value,
  );
}

/** The subject a plugin's `views` list reports under, and the call that declared it. */
function pluginViews(identity: string): ViewSubject {
  return {
    owner: { call: 'plugin', named: identity },
    sentence: pluginSentence(identity),
  };
}

/** The declarations behind one installed value, or `undefined` for a value this copy did not make. */
function nodeOf(value: object): BuiltPlugin | undefined {
  return nodes.get(value);
}

/** One `plugins` entry as a finding prints it: a plugin as its `plugin()` call, elided. */
function entryCode(value: object): unknown {
  const node = nodeOf(value);
  return node ? spelled(`plugin(${quoteString(node.identity)}, ${elided})`) : value;
}

/** What the installed list resolves to: the plugins in order, and every descriptor they define. */
interface InstalledPlugins {
  descriptors: DescriptorRegistry;
  plugins: readonly BuiltPlugin[];
}

/** The slots one plugin at most may claim. */
type Slot = 'source' | 'theme';

/** How a second claim on one slot reads: its clause, the note on the owner's entry, and the fix. */
const slotWords: Readonly<
  Record<Slot, { clause: (owner: string) => string; held: string; correction: string }>
> = {
  source: {
    clause: (owner) =>
      `declares a configuration source, which plugin ${quoted(owner)} already declares.`,
    correction: 'Install one source.',
    held: 'declares the configuration source',
  },
  theme: {
    clause: (owner) => `claims the theme slot, which plugin ${quoted(owner)} already holds.`,
    correction: 'Install one owner.',
    held: 'holds the theme slot',
  },
};

/** A second claim on one slot, which marks the owner's entry and the claimant's in `plugins`. */
function slotFault(
  site: FactSite,
  slot: Slot,
  claim: { installed: readonly BuiltPlugin[]; owner: number; claimant: number },
): DeclarationError {
  const { claimant, installed, owner } = claim;
  const words = slotWords[slot];
  return new DeclarationError(slotTaken, {
    correction: words.correction,
    findings: [
      partFinding(site, [owner], words.held),
      partFinding(site, [claimant], 'claims it again'),
    ],
    sentence: `${pluginSentence(installed[claimant]?.identity ?? '')} ${words.clause(installed[owner]?.identity ?? '')}`,
  });
}

/**
 * The installed list in composition order, with every rule that reads two plugins together: an
 * identity installed twice, a second claim on the theme slot or the configuration source, and two
 * distinct descriptors under one identity. Each plugin's own rules already ran at its `plugin()`
 * call. A plugin another installed copy of `@loomcli/core` built misses this copy's registry.
 */
function installPlugins(application: string, plugins: readonly Plugin[]): InstalledPlugins {
  const site = slotSite(
    { call: 'new Application', named: application, subject: 'The Application' },
    'plugins',
    Array.from(plugins, entryCode),
  );
  const installed = plugins.map((value, index) => {
    const node = nodeOf(value);
    if (!node) {
      throw new DeclarationError(foreignValue, {
        correction: foreignValueCorrection,
        findings: [partFinding(site, [index])],
        sentence: 'The Application holds a plugin another installed copy of @loomcli/core built.',
      });
    }
    return editedPlugin(node);
  });
  const positions = new Map<string, number>();
  const descriptors: DescriptorRegistry = new Map();
  // Each slot has one owner, so the first plugin to claim it names the second claimant's diagnostic.
  const owners = new Map<Slot, number>();
  // Each media type has one encoder, so the first plugin to register it names the second's diagnostic.
  const encoders = new Map<string, { identity: string; index: number }>();
  const claim = (slot: Slot, index: number) => {
    const owner = owners.get(slot);
    if (owner !== undefined) {
      throw slotFault(site, slot, { claimant: index, installed, owner });
    }
    owners.set(slot, index);
  };
  for (const [index, entry] of installed.entries()) {
    const { identity } = entry;
    const first = positions.get(identity);
    if (first !== undefined) {
      throw new DeclarationError(pluginInstalledTwice, {
        correction: 'Install each plugin once.',
        findings: [
          partFinding(site, [first], 'the first installation'),
          partFinding(site, [index], 'the second installation'),
        ],
        sentence: `The Application installs plugin ${quoted(identity)} twice.`,
      });
    }
    positions.set(identity, index);
    if (entry.theme !== undefined) {
      claim('theme', index);
    }
    for (const [key, descriptor] of entry.descriptors) {
      registerDescriptor(descriptors, descriptor, {
        identity: key,
        place: partFinding(site, [index]),
      });
    }
    if (entry.source) {
      claim('source', index);
    }
    for (const mediaType of entry.failureEncoders.keys()) {
      const registered = encoders.get(mediaType);
      if (registered !== undefined) {
        throw new DeclarationError(failureEncoderTaken, {
          correction: 'Install one of them.',
          findings: [
            partFinding(site, [registered.index], 'the first encoder'),
            partFinding(site, [index], 'the second encoder'),
          ],
          sentence: `${pluginSentence(identity)} registers a failure encoder for ${quoted(mediaType)}, which plugin ${quoted(registered.identity)} already registers.`,
        });
      }
      encoders.set(mediaType, { identity, index });
    }
  }
  return { descriptors, plugins: installed };
}

/**
 * One plugin's option declarations, in declaration order. They join the globals table, so the rules
 * that pair them with another scope's options belong to that table and not to this reading.
 */
function readOptions(
  identity: string,
  declared: PluginOptions | undefined,
  build: PluginRegisters,
): readonly OptionInput[] {
  const inputs: OptionInput[] = [];
  // A finding prints each option's config once it is read, and each later one elided.
  const shown: Record<string, unknown> = Object.fromEntries(
    Object.keys(declared ?? {}).map((name) => [name, spelled(elided)]),
  );
  for (const [name, entry] of Object.entries(declared ?? {})) {
    const sentence = `${pluginSentence(identity)} option ${quoted(name)}`;
    // A computed key defines its own property even for `__proto__`, where assignment would not.
    const siteOf = (value: unknown) =>
      pluginOptionSite({ identity, options: { ...shown, [name]: value } }, name, sentence);
    const config = { ...entry };
    // Defining the key keeps its place, and holds even for a key of `__proto__`.
    Object.defineProperty(shown, name, {
      configurable: true,
      enumerable: true,
      value: config,
      writable: true,
    });
    const site = siteOf(config);
    const input: OptionInput = { config, kind: 'option', name };
    build.records.set(
      input,
      buildExtensions({
        declared: config.extensions,
        descriptors: build.descriptors,
        site: { ...site, at: `${site.at}.extensions` },
        subject: {
          phrase: `on ${midSentence(sentence)}`,
          sentence,
        },
      }),
    );
    inputs.push(input);
  }
  // Two options of one plugin meet in the globals table every Command's table holds.
  // They therefore share its rules.
  const siteOf = pluginSites(identity, inputs);
  compileOptions(inputs, { siteOf, subject: `plugin ${quoted(identity)}` });
  claimVariables(
    boundOptions(inputs, (input) => ({
      phrase: `plugin ${quoted(identity)} option ${quoted(input.name)}`,
      site: siteOf(input),
    })),
  );
  return inputs;
}

/**
 * The default export one plugin loader resolves to, checked by the guard its caller supplies. A
 * loader that throws where it is called and one that rejects later are one failure, and a module
 * without the export names the kind of function it owed, such as `middleware` or `source`.
 */
async function loadDefault<Export>(
  identity: string,
  load: () => unknown,
  owed: { guard: (value: unknown) => value is Export; noun: string },
): Promise<Export> {
  let module: unknown = undefined;
  try {
    module = await load();
  } catch (error) {
    throw new InternalError(pluginLoaderFailed, {
      cause: error,
      correction: loaderCorrection,
      sentence: `Loading plugin ${quoted(identity)} failed: ${reasonOf(error)}`,
    });
  }
  const exported: unknown =
    module !== null && typeof module === 'object' && 'default' in module
      ? module.default
      : undefined;
  if (!owed.guard(exported)) {
    throw new InternalError(pluginLoaderFailed, {
      cause: undefined,
      correction: loaderCorrection,
      sentence: `Loading plugin ${quoted(identity)} failed: the module exports no default ${owed.noun} function.`,
    });
  }
  return exported;
}

/** The fix every plugin loader fault shares. */
const loaderCorrection =
  "Make load() resolve to a module whose default export is the plugin's function, such as () => import('./middleware.js').";

/** One plugin's declared middleware: what wakes it, and the loader that fetches its module. */
interface BuiltMiddleware {
  activate: 'always' | readonly string[];
  load: () => unknown;
}

/**
 * The Commands one plugin attaches to the root, each checked by the attach the root applies, as a
 * finished Command and against the plugin's own earlier Commands. The Application attaches them
 * again when it is constructed, against every other root child.
 */
function readCommands(identity: string, list: readonly unknown[]): readonly AttachedChild[] {
  const commands: AttachedChild[] = [];
  // Each entry prints as the Command it is, so a finding rebuilds the list the plugin declared.
  const entries = list.map((value) => {
    const node = commandNode(value);
    return node ? commandCode(node.name) : value;
  });
  for (const [index, value] of list.entries()) {
    const placement: Finding = {
      arguments: [identity, { commands: entries }],
      call: 'plugin',
      mark: `1.commands.${String(index)}`,
    };
    const parent = { children: commands, name: null, path: [] };
    commands.push(attach(parent, childNode(value), placement));
  }
  return commands;
}

/**
 * One plugin's configuration source: the identity of the binding that marks an option as
 * configuration-bound, the loader that fetches the resolver's module, and the schema of the
 * configuration it reads, which graph build publishes.
 */
interface BuiltSource {
  binding: string;
  load: () => unknown;
  schema: StandardSchemaV1 | undefined;
}

/**
 * The configuration source one plugin declares, or `undefined` for a plugin that declares none. The
 * binding is an option-target extension, so core knows which options to ask about without knowing
 * what the binding means. Core admits the binding's descriptor itself, so a binding the plugin does
 * not also list under `extensions` works the same.
 */
function readSource(identity: string, declaration: DeclaredPlugin, build: PluginRegisters) {
  const declared = declaration.source;
  if (declared === undefined) {
    return undefined;
  }
  const { binding, load, schema } = declared;
  const site = pluginSlot(identity, 'source', declared);
  registerDescriptor(build.descriptors, binding, {
    place: partFinding(site, ['binding']),
  });
  return { binding: binding.identity, load, schema };
}

/** What core calls once per Command to let one plugin contribute to it. */
type AttachHook = (command: AttachedCommand<never>) => AttachedCommand;

/** One plugin's declarations, read once at its `plugin()` call. */
interface BuiltPlugin {
  theme: BuiltTheme | undefined;
  /** What the application's edits state for the plugin's options, by declared name. */
  edits: EditTable;
  /** Whether the plugin declares an `onCommandAttach` hook of its own. */
  hooked: boolean;
  /** The declared names of the options in the plugin's `localOptions`. */
  localNames: ReadonlySet<string>;
  /** The declared names of the options the plugin's author removed from its `localOptions`. */
  localRemoved: ReadonlySet<string>;
  /**
   * The hook core calls once per Command at graph build: the declared one, else the default
   * placement of the plugin's `localOptions`, or nothing where it declares neither.
   */
  onCommandAttach: AttachHook | undefined;
  /** The hook core calls once per graph build with the frozen graph, or nothing. */
  onGraphBuilt: GraphBuiltHook | undefined;
  /** The hook that can claim an unknown long option on the command line. */
  onUnknownOption: UnknownOptionHook | undefined;
  /** The hook core calls for each failure `run()` renders after graph build, or nothing. */
  onFailure: FailureHook | undefined;
  /** The hook core calls for each log event of a run, or nothing. */
  onLog: LogHook | undefined;
  /** The hook core calls when a run's live regions first hold a frame and when none does, or nothing. */
  onLiveRegions: LiveRegionsHook | undefined;
  /** Prepares additions once per captured environment, before any declared value validates. */
  onEnvironment: EnvironmentHook | undefined;
  /** The plugin's own `views` list, which the Application reads again. */
  views: readonly ViewContribution[] | undefined;
  /** The translations the plugin registers, which resolve after the application's. */
  translators: TranslationContributor;
  /** The failure encoders the plugin registers, by media type. */
  failureEncoders: ReadonlyMap<string, FailureEncoder>;
  /** The phrasebooks the plugin installs, by language. */
  phrasebooks: InstalledPhrasebooks;
  identity: string;
  inputs: readonly OptionInput[];
  /** The global options the application's edits removed, which the plugin's own code still reads. */
  removed: readonly RemovedOption[];
  middleware: BuiltMiddleware | undefined;
  source: BuiltSource | undefined;
  /** The Commands the plugin attaches to the root, in list order. */
  commands: readonly AttachedChild[];
  /** Every descriptor the plugin defines or its options' values name, by identity. */
  descriptors: ReadonlyMap<string, AdmittedDescriptor>;
  /** The extension record each of the plugin's own options carries. */
  records: InputRecords;
}

/** The registers one `plugin()` call fills while it reads the definition's contributions. */
interface PluginRegisters {
  descriptors: DescriptorRegistry;
  records: Map<InputDeclaration, Readonly<Record<string, unknown>>>;
}

/** A plugin's own list names the extensions it defines, before any declaration carries one. */
function defineExtensions(
  identity: string,
  declaration: DeclaredPlugin,
  build: PluginRegisters,
): void {
  const { extensions = [] } = declaration;
  const site = pluginSlot(identity, 'extensions', extensions);
  for (const [index, descriptor] of extensions.entries()) {
    registerDescriptor(build.descriptors, descriptor, {
      place: partFinding(site, [index]),
    });
  }
}

/**
 * Every rule one definition carries on its own, in the order the definition's slots are read. The
 * plugin's own extensions register before any declaration carries a value, so a duplicated package
 * copy is reported from the list that defines it. The views list is read against core's view
 * identities, and the Application reads it again against every other contributor's.
 */
function readPlugin(identity: string, declaration: DeclaredPlugin): BuiltPlugin {
  const theme = declaration.theme === undefined ? undefined : buildTheme(declaration.theme);
  const build: PluginRegisters = { descriptors: new Map(), records: new Map() };
  defineExtensions(identity, declaration, build);
  const inputs = readOptions(identity, declaration.options, build);
  const source = readSource(identity, declaration, build);
  const commands = readCommands(identity, declaration.commands ?? []);
  buildViews(pluginViews(identity), declaration.views, viewIdentities(coreViews));
  const translators = readTranslations(
    pluginSlot(identity, 'translators', declaration.translators),
    declaration.translators,
  );
  const failureEncoders = readEncodings(
    pluginSlot(identity, 'failureEncoders', declaration.failureEncoders),
    declaration.failureEncoders,
  );
  const phrasebooks = readPhrasebooks(
    pluginSlot(identity, 'phrasebooks', declaration.phrasebooks),
    declaration.phrasebooks,
  );
  const local = readLocalOptions(identity, declaration, inputs);
  const { middleware } = declaration;
  return {
    commands,
    descriptors: build.descriptors,
    edits: new Map(),
    failureEncoders,
    hooked: declaration.onCommandAttach !== undefined,
    identity,
    inputs,
    localNames: local.names,
    localRemoved: local.removed,
    middleware: middleware && { activate: middleware.activate, load: middleware.load },
    onCommandAttach: declaration.onCommandAttach ?? local.place,
    onEnvironment: declaration.onEnvironment,
    onFailure: declaration.onFailure,
    onGraphBuilt: declaration.onGraphBuilt,
    onLiveRegions: declaration.onLiveRegions,
    onLog: declaration.onLog,
    onUnknownOption: declaration.onUnknownOption,
    phrasebooks,
    records: build.records,
    removed: [],
    source,
    theme,
    translators,
    views: declaration.views,
  };
}

/**
 * A plugin's `localOptions`: the names it declares, and the default placement, which a declared
 * `onCommandAttach` replaces. The set goes to every Command that registers an action, unless
 * another plugin contributed the Command.
 */
function readLocalOptions(
  identity: string,
  { localOptions }: DeclaredPlugin,
  globals: readonly OptionInput[],
): { names: ReadonlySet<string>; place: AttachHook | undefined; removed: ReadonlySet<string> } {
  if (localOptions === undefined) {
    return { names: new Set(), place: undefined, removed: new Set() };
  }
  const site = pluginSlot(identity, 'localOptions', spelled(`optionSet({ ${elided} })`));
  const held = setFacts(localOptions);
  if (held === undefined) {
    throw new DeclarationError(foreignValue, {
      correction: foreignValueCorrection,
      findings: [partFinding(site, [])],
      sentence: `${pluginSentence(identity)} holds an option set another installed copy of @loomcli/core built.`,
    });
  }
  const names = new Set(held.names.keys());
  const shared = globals.find(({ name }) => names.has(name));
  if (shared !== undefined) {
    throw new DeclarationError(optionDeclaredTwice, {
      correction: 'Declare one of the two options under another name in the plugin.',
      findings: [partFinding(site, [])],
      sentence: `${pluginSentence(identity)} declares option ${quoted(shared.name)} both as a global option and in its localOptions.`,
    });
  }
  return {
    names,
    place: (command) =>
      command.hasAction && command.otherPlugin === null
        ? command.attachOptions(localOptions)
        : command,
    removed: new Set(held.removed.keys()),
  };
}

/** One plugin's own spellings for one run, by declared name, frozen, so no plugin writes what another reads. */
function pluginSpellings(
  inputs: readonly OptionInput[],
  values: OptionValues,
): Readonly<Record<string, string>> {
  // Entries become own keys even for a name such as `__proto__`, which assignment would not.
  const supplied = inputs.flatMap((input): [string, string][] => {
    const spelling = values.spellings.get(input.name);
    return spelling === undefined ? [] : [[declaredNameOf(input), spelling]];
  });
  return Object.freeze(Object.fromEntries(supplied));
}

type ThemeOf<Contributor> = [Contributor] extends [never]
  ? {}
  : Contributor extends Plugin<PluginOptions, infer Theme>
    ? Theme
    : {};

export type {
  ReadOptions,
  InstalledOwnOptions,
  OpenedGlobals,
  StatedOptionValues,
  OwnOptionValues,
  PublicNameOf,
  ReadsOwnOptions,
  ThemeOf,
  BuiltPlugin,
  BuiltSource,
  InstalledOptionValues,
  SourceAnswer,
  SourceContext,
  SourceResolver,
  Middleware,
  OptionsOf,
  Plugin,
  PluginDeclaration,
  PluginDefinition,
  PluginOptions,
  PluginOptionSpellings,
  PluginOptionValues,
};
export {
  installPlugins,
  loadDefault,
  plugin,
  pluginSentence,
  pluginSpellings,
  pluginViews,
  pluginEditFault,
};
