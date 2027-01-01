import { called, elided, spelled } from '../diagnostics/diagnostic-text.js';
import type { Finding } from '../diagnostics/diagnostic-text.js';
import { callSite } from '../diagnostics/facts.js';
import type { InputSite } from '../diagnostics/facts.js';
import { quoted } from '../failures/wording.js';
import type { Host } from '../host/types.js';
import type { Phrase } from '../localization/phrase.js';
import type { ExtensionLayer } from '../plugins/extension.js';
import type { ValidationLedger } from './ledger.js';
import { editedConfig } from './option-edits.js';
import type { EditSource, EditTable, StatedEdit } from './option-edits.js';
import type { OptionGroup } from './option-groups.js';
import type { OptionValues, SpellingTable } from './options.js';
import type { Owners } from './own-names.js';
import type { ArgumentConfig, InputIdentity, OptionConfig, StdinConfig } from './types.js';
import { inputSubject } from './wording.js';

/**
 * One declared input, typed by its literal name and its own config. The value type is derived from
 * the config, never claimed apart from it, so a declaration cannot be written under a value type
 * that its config does not produce. Untyped readers use the defaults.
 */
export interface ArgumentInput<
  Name extends string = string,
  Config extends ArgumentConfig = ArgumentConfig,
> {
  readonly kind: 'argument';
  readonly name: Name;
  readonly config: Config;
}
export interface OptionInput<
  Name extends string = string,
  Config extends OptionConfig = OptionConfig,
> {
  readonly kind: 'option';
  /** The option's public name, which an edit may have given it. */
  readonly name: Name;
  readonly config: Config;
  /** The name a plugin or a set declared the option under, where an edit gave it another. */
  readonly declared?: string;
  /**
   * The name the action of a plugin's Command was compiled against, where the application's edit
   * gave the option another.
   */
  readonly authored?: string;
  /** The spellings the plugin's code gave the option and the application's edit took away. */
  readonly taken?: TakenSpellings;
  /** The extension values edits added over the config's own, one validated layer for each edit. */
  readonly layers?: readonly ExtensionLayer[];
  /**
   * The edit that removed the option, where one did. Only the code of the plugin that declared the
   * option still knows it, as an option no invocation supplies.
   */
  readonly removed?: EditSource;
}

/** What one edit took from an option: its letter, and each name or alias it left out. */
interface TakenSpellings {
  readonly short: string | undefined;
  readonly names: readonly string[];
}

export type InputDeclaration<Name extends string = string> =
  | ArgumentInput<Name>
  | OptionInput<Name>;

/**
 * The declared values validated before any token is parsed: each default, and each implied value a
 * bare spelling supplies. Values stay `unknown` here.
 */
export interface DeclaredValues {
  readonly defaults: ReadonlyMap<InputDeclaration, unknown>;
  readonly implied: ReadonlyMap<InputDeclaration, unknown>;
}

/** The declarations one pass reads, by the scope that holds them: the graph's, then a Command's. */
export interface ScopedInputs {
  globals: readonly InputDeclaration[];
  locals: readonly InputDeclaration[];
}

/** One declaration under its scope, which the context reports as part of its identity. */
export interface ScopedInput {
  global: boolean;
  input: InputDeclaration;
}

/**
 * What the input-source stage leaves for validation's messages, by option name: the label of each
 * value it filled, and the variable of each Boolean or counted option whose value is outside its
 * grammar. `unanswered` holds each option a configuration source would have filled had one of its own
 * options not been rejected; such an option reports no missing value and no absence rule judges it,
 * because the operator's configuration may hold it.
 */
export interface Provenance {
  /**
   * The options the configuration source filled, by option name, with the directory of the file
   * each answer came from, and whether the answer is strict. A rejected one is dropped unless it is
   * strict, and its validator reads that directory as `host.cwd`.
   */
  fills?: ReadonlyMap<string, { directory: string | undefined; strict: boolean }>;
  labels: ReadonlyMap<string, string>;
  rejected: ReadonlyMap<string, string>;
  unanswered?: ReadonlySet<InputDeclaration>;
  /**
   * The names of the options the stage withdrew as the losing members of an exclusive option group.
   * Each reads as unfilled; `oneRequired` counts it, and a `requiredTogether` group that holds it is
   * not checked.
   */
  withdrawn?: ReadonlySet<string>;
}

/** The raw tokens one invocation collected, keyed by declaration and by option name. */
export interface SuppliedValues {
  args: ReadonlyMap<InputDeclaration, string | string[]>;
  options: OptionValues;
}

/** The name an option was declared under, whatever edits have named it since. */
export function declaredNameOf({ declared, name }: OptionInput): string {
  return declared ?? name;
}

/** The name an option's own call or set gave it, before an application's edit of its plugin. */
export function authoredNameOf(input: InputDeclaration): string {
  return input.kind === 'option' ? (input.authored ?? input.name) : input.name;
}

/** An option an edit removed, which only the code of the plugin that declared it still knows. */
export type RemovedOption = OptionInput & { readonly removed: EditSource };

/** Whether an edit removed the option. */
export function isRemoved(input: InputDeclaration): input is RemovedOption {
  return input.kind === 'option' && input.removed !== undefined;
}

/** The name an input goes by where people read it: its public name, or a removed option's declared one. */
export function shownNameOf(
  input: Pick<OptionInput, 'declared' | 'name' | 'removed'> | ArgumentInput,
): string {
  return 'removed' in input && input.removed !== undefined
    ? (input.declared ?? input.name)
    : input.name;
}

/**
 * One input as a sentence names it: by its public name, or, where an application's edit renamed a
 * plugin's option, by its declared name and then the public one.
 */
export function namedInput(
  input: Pick<OptionInput, 'authored' | 'declared' | 'name' | 'removed'>,
): string {
  return input.authored === undefined || input.removed !== undefined
    ? quoted(shownNameOf(input))
    : `${quoted(input.declared ?? input.authored)}, renamed ${quoted(input.name)}`;
}

/** Everything one invocation validates: its declarations, its tokens, and where they were read. */
export interface Invocation {
  /** What an invocation by name states of who can supply each option, by public name. */
  callerInput: CallerInput;
  excluded: ReadonlySet<string>;
  configured: ReadonlySet<string>;
  optionGroups: readonly OptionGroup[];
  interactive: boolean;
  stdin?: (StdinConfig & { readonly position: number }) | undefined;
  command: readonly string[];
  /** Every declared default and implied value, validated before any token was read. */
  declaredValues: DeclaredValues;
  host: Host;
  inputs: ScopedInputs;
  /**
   * Present for an invocation by name, which types no spelling, so every problem names an option by
   * its declared name. `unlowered` holds each input whose value no token spells, with the issue
   * that says what the input takes; each reports as a rejected value in authoring order.
   */
  named?: { unlowered: ReadonlyMap<InputDeclaration, Phrase> } | undefined;
  passthrough: readonly string[];
  /**
   * The declarations this pass validates, when it validates only some of `inputs`, such as a
   * configuration source's own options ahead of its call. Every declaration of `inputs` still
   * appears in the validation context's `supplied` record.
   */
  only?: ReadonlySet<InputDeclaration>;
  /** Where each declaration was declared, which a broken validator's finding rebuilds. */
  places: InputPlaces;
  /** Who contributed each input, whose validator reads its plugin's names. */
  owners: Owners;
  /**
   * The routed Command's own declarations, whether or not this pass reads them, whose plugins'
   * names no other owner's value takes in a validator's `supplied` record.
   */
  routed: readonly InputDeclaration[];
  /**
   * What the run's earlier passes settled, such as the one over a configuration source's own
   * options, which this pass reads and adds to. This pass reads each value an earlier pass accepted
   * and each problem it reported, in this pass's own order, and calls no validator a second time.
   */
  ledger: ValidationLedger;
  /** The run's cancellation signal, which stops this phase between two validator calls. */
  signal: AbortSignal;
  sources: Provenance;
  supplied: SuppliedValues;
  /** The routed Command's spelling table, which names each option the way a problem reports it. */
  table: SpellingTable;
}

/** Every declaration in validation order: the globals first, then the reading Command's own. */
export function scoped(inputs: ScopedInputs): ScopedInput[] {
  return [
    ...inputs.globals.map((input) => ({ global: true, input })),
    ...inputs.locals.map((input) => ({ global: false, input })),
  ];
}

export function identityOf({ global, input }: ScopedInput): InputIdentity {
  return { global, kind: input.kind, name: shownNameOf(input) };
}

/**
 * A declaration error names the declaration, because the author reads the declaration to fix it.
 * An argument declares and reads under one name, so the two namings differ for options alone.
 */
export function declarationSubject(input: InputDeclaration): string {
  return inputSubject({ kind: input.kind, spelling: shownNameOf(input) });
}

/** Where the call that declared one input sits: the call's name and the Command it is on. */
export type InputPlace = Pick<Finding, 'call' | 'path'>;

/**
 * Where one Command's own input was declared: its `argument()` or `option()` call on the Command at
 * `path`. A global option's site is the built table's, under `BuiltGlobals.sites`.
 */
export function inputPlace(input: InputDeclaration, path: readonly string[]): InputPlace {
  return { call: input.kind, path };
}

/** The call that applied a set: an author's `options(set)` or a hook's `attachOptions(set)`. */
type ApplyingCall = 'attachOptions' | 'options';

/**
 * The options a call that applies a set declared, with that call. The author wrote it and no
 * `option()` call, so every finding about one of them rebuilds the call that applied it.
 */
const appliedOptions = new WeakMap<InputDeclaration, ApplyingCall>();

/** Records that a call that applies a set declared this option, before any rule judges it. */
export function markApplied(input: OptionInput, call: ApplyingCall): void {
  appliedOptions.set(input, call);
}

/** Every name an option's long spellings come from: its own and its aliases'. */
function longNames({ config, name }: Pick<OptionInput, 'config' | 'name'>): readonly string[] {
  return config.shortOnly
    ? []
    : [name, ...(config.aliases ?? []), ...(config.visibleAliases ?? [])];
}

/** The option's original spellings when a remap cannot use any of them. */
function originalSpellings(input: OptionInput): TakenSpellings {
  return { names: longNames(input), short: input.config.short };
}

/** A directly declared option without CLI input might never have been edited. */
export function unavailableSpellings(input: OptionInput): TakenSpellings | undefined {
  return input.taken ?? (input.config.cli === false ? originalSpellings(input) : undefined);
}

/** Whether any command-line word can supply the option: not one without CLI input or a removed one. */
export function acceptsWords(input: OptionInput): boolean {
  return input.config.cli !== false && !isRemoved(input);
}

/** Who can supply each option an invocation by name states, by public name: `true` its caller, `false` the host. */
export type CallerInput = ReadonlyMap<string, boolean>;

/**
 * Whether the caller of this run can supply the option, which its missing-value sentence reads: what
 * the call states, or else whether the option has CLI input.
 */
export function callerSupplies(
  option: { readonly name: string; readonly cli: boolean | undefined },
  callerInput: CallerInput,
): boolean {
  return callerInput.get(option.name) ?? option.cli !== false;
}

/** Whether only the host can supply the input in this run. A caller supplies every argument. */
export function hostSupplies(input: InputDeclaration, callerInput: CallerInput): boolean {
  return (
    input.kind === 'option' &&
    !callerSupplies({ cli: input.config.cli, name: input.name }, callerInput)
  );
}

/** The spellings an option had and an edit left it without. */
function takenSpellings(
  input: OptionInput,
  left: Pick<OptionInput, 'config' | 'name'>,
): TakenSpellings {
  if (left.config.cli === false) {
    return originalSpellings(input);
  }
  const kept = new Set(longNames(left));
  const { short } = input.config;
  return {
    names: longNames(input).filter((name) => !kept.has(name)),
    short: short === left.config.short ? undefined : short,
  };
}

/**
 * The option a removal leaves for its own plugin's code. The public name it takes holds spaces, so
 * it is no name a declaration may have: whatever a run keys by public name holds nothing for the
 * option and never another owner's value, and a group can still name the option until it reduces.
 */
function removedOption(input: OptionInput, { call, owner }: StatedEdit): RemovedOption {
  const declared = declaredNameOf(input);
  return {
    ...input,
    authored: authoredNameOf(input),
    declared,
    name: `${owner} option ${declared}`,
    removed: { call, owner },
    taken: originalSpellings(input),
  };
}

/** The call that applied an option stays on record for the option an edit makes of it. */
function appliedAs(input: OptionInput, edited: OptionInput): OptionInput {
  const applying = appliedOptions.get(input);
  if (applying !== undefined) {
    appliedOptions.set(edited, applying);
  }
  return edited;
}

/**
 * One option as the edits of its declared name leave it, or the option itself when no edit changes
 * it. A removed option is answered too, and each caller keeps it out of the options it offers. A new name keeps the name the option was declared under, the name its action reads, and the
 * call that declared it. Whatever spelling the edit takes away stays on record, because the plugin's
 * remap words still use it.
 */
export function editedOption(input: OptionInput, edits: EditTable): OptionInput {
  const declared = declaredNameOf(input);
  const stated = edits.get(declared);
  if (stated === undefined) {
    return input;
  }
  if (stated.removed) {
    return appliedAs(input, removedOption(input, stated));
  }
  const config = editedConfig(input.config, stated, declared);
  const { name = input.name } = stated.edit;
  if (name === input.name && config === input.config && stated.layers.length === 0) {
    return input;
  }
  return appliedAs(input, {
    ...input,
    config,
    ...(name === input.name ? {} : { authored: authoredNameOf(input), declared, name }),
    layers: [...(input.layers ?? []), ...stated.layers],
    taken: takenSpellings(input, { config, name }),
  });
}

/** The options of one list that edits kept, and those they removed. */
export interface EditedOptions {
  readonly kept: readonly OptionInput[];
  readonly removed: readonly RemovedOption[];
}

/**
 * Parts the options an edit removed from the ones it kept. An option set and
 * a plugin's global options part through it. A Command's state and an attached Command test
 * `isRemoved` as they place each input, so whatever reads the kept ones never sees a removed one.
 */
export function partRemoved(inputs: readonly OptionInput[]): EditedOptions {
  return {
    kept: inputs.filter((input) => !isRemoved(input)),
    removed: inputs.filter((input) => isRemoved(input)),
  };
}

/**
 * The site of the call that declared one input at `place`, rebuilt as `call(name, config)`. Every
 * finding for an input's own call starts from it, so each marks the call the same way. `subject`
 * is the sentence's name for the input. An option a set applied is rebuilt as the call that
 * applied it, `options(optionSet({ name: config }))` with that entry alone, whose entry stands for
 * the name.
 */
export function declaringSite(
  input: InputDeclaration,
  place: InputPlace,
  subject: string = declarationSubject(input),
): InputSite {
  const applying = appliedOptions.get(input);
  if (applying !== undefined) {
    const at = `0.0.${authoredNameOf(input)}`;
    // `Object.fromEntries` defines the key as an own property whatever its name.
    const entry = Object.fromEntries([[authoredNameOf(input), input.config]]);
    const declaration = { arguments: [called('optionSet', [entry])], call: applying };
    return {
      at,
      declaration: place.path === undefined ? declaration : { ...declaration, path: place.path },
      named: at,
      subject,
    };
  }
  return callSite(subject, { arguments: [authoredNameOf(input), input.config], ...place });
}

/**
 * One input's site with its config printed elided, for a fault judged before the config is read,
 * such as an invalid name, so the fault reads none of the config.
 */
export function configUnread(site: InputSite): InputSite {
  const [name, config] = site.declaration.arguments;
  const shown = config === undefined ? [name] : [name, spelled(elided)];
  return { ...site, declaration: { ...site.declaration, arguments: shown } };
}

/**
 * The site of the call that declared each input, which a fault about its default or its validator
 * rebuilds: `globalOption()` or a plugin's `options` record for a global option, and the input's
 * own call on its Command for every other input.
 */
export type InputPlaces = ReadonlyMap<InputDeclaration, InputSite>;
