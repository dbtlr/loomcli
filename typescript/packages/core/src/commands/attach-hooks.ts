import type { Finding, DiagnosticRule } from '../diagnostics/diagnostic-text.js';
import { declarerNote, siteFinding } from '../diagnostics/facts.js';
import type { InputSite } from '../diagnostics/facts.js';
import { DeclarationError, asSentence, reasonOf } from '../failures/errors.js';
import { commandSentence, commandSubject, quoted } from '../failures/wording.js';
import type { ArgumentInput, InputDeclaration, OptionInput } from '../inputs/declarations.js';
import {
  authoredNameOf,
  configUnread,
  declaredNameOf,
  editedOption,
  isRemoved,
  markApplied,
} from '../inputs/declarations.js';
import type { EditTable } from '../inputs/option-edits.js';
import type { OptionGroup } from '../inputs/option-groups.js';
import { declareGroup, membersOf, reduceGroups } from '../inputs/option-groups.js';
import { checkOptionName, spellingMark, compileOptions } from '../inputs/options.js';
import type { SpellingOrigin, OptionSpelling, CompileScope } from '../inputs/options.js';
import { ownInputs, ownOption } from '../inputs/own-names.js';
import type { OwnInput } from '../inputs/own-names.js';
import { nameSharedAcrossKinds, optionDeclaredTwice, spellingTaken } from '../inputs/rules.js';
import type { ArgumentConfig, OptionConfig } from '../inputs/types.js';
import type { ResultNode } from '../inspection/inspect.js';
import { resultNode } from '../inspection/inspect.js';
import type { ResultView } from '../output/types.js';
import type {
  ExtensionStore,
  AdmittedDescriptor,
  ExtensionSubject,
  ExtensionValue,
} from '../plugins/extension.js';
import { publishStore, validateLayer, extendStore } from '../plugins/extension.js';
import type { BuiltPlugin } from '../plugins/plugin.js';
import { brokenAttachHook, foreignValue, foreignValueCorrection } from '../plugins/rules.js';
import type {
  AttachedCommand,
  attachedCommand,
  attachedNames,
  NameCarrier,
} from '../plugins/types.js';
import { viewsCall } from './declaration.js';
import type { BuiltGlobals, TableEntry } from './globals.js';
import { checkArgumentName, inputSite, inputFinding, localScope } from './inputs.js';
import { setFacts } from './option-sets.js';
import type { OptionSet } from './option-sets.js';
import { buildResult } from './results.js';
import { argumentDeclaredTwice } from './rules.js';
import type { ResultCall, Declared, CommandState } from './state.js';
/** One call a hook made, in the order it made it, which the declaration reads back afterwards. */
type AttachCall =
  | (OwnInput & { kind: 'input' })
  | { call: ResultCall; kind: 'views' }
  | { group: OptionGroup; kind: 'optionGroup' };

/** The erased declaration one hook reads, with the calls it and every hook before it has made. */
interface AttachState {
  calls: readonly AttachCall[];
  declared: Declared;
  /** Every extension value validated so far: the author's layers, then each hook's `extend()`. */
  extensions: ExtensionStore;
  /**
   * The descriptors this value's extensions registered, over the build's registry. Build commits
   * the registry of the value the last hook returned, so a descriptor a hook added only to a value
   * it discarded, or in a call that threw, never reaches the build.
   */
  registry: ReadonlyMap<string, AdmittedDescriptor>;
  hasAction: boolean;
  /** The plugin that contributed the Command, or one above it, and nothing for an application's. */
  contributor: string | undefined;
  /** The application's edits of the plugin's options, by declared name. */
  edits: EditTable;
  /** The declared names of the options removed from the sets the running hook attached. */
  dropped: ReadonlySet<string>;
  identity: string;
  /** The global options of the running hook's plugin, the removed ones included. */
  globals: readonly OptionInput[];
  path: readonly string[];
  /** The Command a diagnostic about one of its extension values names. */
  subject: ExtensionSubject;
}

/** What the hooks of one Command have produced so far, which the next hook reads. */
type AttachProgress = Pick<AttachState, 'calls' | 'declared' | 'extensions' | 'registry'> & {
  /** The declared names of the options removed from the sets each plugin attached, by identity. */
  dropped: ReadonlyMap<string, ReadonlySet<string>>;
};

/** The values one build made, so a value a hook returns is one of them and never a forged shape. */
const attachments = new WeakMap<object, AttachState>();

/**
 * The declared names of one kind, in declaration order, as a hook reads them. The list is frozen,
 * because the surface publishes it read-only and a hook reshapes a Command through its calls alone.
 */
function declaredNames(declared: Declared, kind: 'argument' | 'option'): readonly string[] {
  return Object.freeze(
    declared.inputs.filter((input) => input.kind === kind).map((input) => input.name),
  );
}

/**
 * One Command unlocked for a hook. Every call returns a new value and leaves its receiver
 * unchanged, and records what it added twice over: on the erased declaration the next value reads
 * its facts from, and on the call list the declaration reads back once every hook has returned.
 * The result is resolved for each value, so a `views()` call reports its own fault where it is made
 * and a later call reads the record that call left behind.
 */
class AttachedCommandValue implements AttachedCommand {
  declare readonly [attachedCommand]: true;
  /** Type-only: it holds no runtime value. */
  declare readonly [attachedNames]: NameCarrier<string>;

  readonly #state: AttachState;
  readonly #result: ResultNode | null;

  constructor(state: AttachState) {
    this.#state = state;
    this.#result = resultNode(buildResult(state.declared.results));
    attachments.set(this, state);
    Object.freeze(this);
  }

  get name(): string | null {
    return this.#state.declared.name;
  }

  get path(): readonly string[] {
    return this.#state.path;
  }

  get otherPlugin(): string | null {
    const { contributor, identity } = this.#state;
    return contributor === undefined || contributor === identity ? null : contributor;
  }

  get hasAction(): boolean {
    return this.#state.hasAction;
  }

  get arguments(): readonly string[] {
    return declaredNames(this.#state.declared, 'argument');
  }

  get options(): readonly string[] {
    return declaredNames(this.#state.declared, 'option');
  }

  get result(): ResultNode | null {
    return this.#result;
  }

  /** Published on first read and shared by every value whose store is unchanged. */
  get extensions(): Readonly<Record<string, unknown>> {
    return publishStore(this.#state.extensions);
  }

  argument(name: string, config: ArgumentConfig): AttachedCommandValue {
    const { declared, path } = this.#state;
    const input: ArgumentInput = { config: { ...config }, kind: 'argument', name };
    checkArgumentName(
      { name: declared.name, path, subject: commandSubject(declared.name) },
      [],
      input,
    );
    return this.#declare(input, name);
  }

  option(name: string, config: OptionConfig): AttachedCommandValue {
    const input = this.#named({ config, kind: 'option', name }, name);
    return this.#declare(input, name);
  }

  /** The value stays as it was when a call faults, so a set attaches whole or not at all. */
  attachOptions(set: OptionSet): AttachedCommandValue {
    const { declared, dropped, path } = this.#state;
    const held = setFacts(set);
    if (held === undefined) {
      throw new DeclarationError(foreignValue, {
        correction: foreignValueCorrection,
        findings: [{ arguments: [set], call: 'attachOptions', mark: '0', path }],
        sentence: `${commandSentence(declared.name)} receives an option set another installed copy of @loomcli/core built.`,
      });
    }
    // The set lists its names in the order of its options, so each option takes the name beside it.
    const names = [...held.names];
    let attached: AttachedCommandValue = new AttachedCommandValue({
      ...this.#state,
      dropped: new Set([...dropped, ...held.removed.keys()]),
    });
    const moved = new Map<string, string>();
    for (const [index, entry] of held.entries.entries()) {
      const [own = entry.name] = names[index] ?? [];
      const input = attached.#named(entry, own);
      markApplied(input, 'attachOptions');
      attached.#checkApart(input, [...moved.values()]);
      moved.set(entry.name, input.name);
      attached = attached.#declare(input, own, entry.name);
    }
    for (const group of held.groups) {
      attached = attached.#declareGroup(
        group.kind,
        membersOf(group).map((name) => moved.get(name) ?? name),
        true,
      );
    }
    return attached;
  }

  /** Two options of one set keep names of their own, which only an application's edits can break. */
  #checkApart(input: InputDeclaration, earlier: readonly string[]): void {
    const { declared, identity, path } = this.#state;
    // An edit that removes two options of one key is judged once every hook has run.
    if (!isRemoved(input) && earlier.includes(input.name)) {
      throw new DeclarationError(optionDeclaredTwice, {
        correction: ownRemedy,
        findings: [inputFinding(path, input, declarerNote(identity))],
        sentence: `Plugin ${quoted(identity)} attaches two options named ${quoted(input.name)} to ${commandSubject(declared.name)}.`,
      });
    }
  }

  exclusive(...names: [string, string, ...string[]]): AttachedCommandValue {
    return this.#group('exclusive', names);
  }

  oneRequired(...names: [string, string, ...string[]]): AttachedCommandValue {
    return this.#group('oneRequired', names);
  }

  requiredTogether(...names: [string, string, ...string[]]): AttachedCommandValue {
    return this.#group('requiredTogether', names);
  }

  requires(option: string, ...needed: [string, ...string[]]): AttachedCommandValue {
    return this.#group('requires', [option, ...needed]);
  }

  /** A hook names its own options as it declared them, and any other local option publicly. */
  #group(kind: OptionGroup['kind'], names: readonly string[]): AttachedCommandValue {
    const { calls, contributor, declared, globals, identity } = this.#state;
    const inputs = [...declared.inputs, ...declared.removed];
    const own = ownInputs(
      inputs,
      calls.filter((call) => call.kind === 'input'),
      contributor === identity ? { globals, identity } : undefined,
    );
    const owners = new Map(own.map((entry) => [entry.input, entry]));
    const reading = { owners, reader: { identity, names: 'declared' } } as const;
    return this.#declareGroup(
      kind,
      names.map((name) => ownOption(inputs, name, reading)?.name ?? name),
    );
  }

  /** A group holds the options the application removed until every hook has run, and then reduces. */
  #declareGroup(
    kind: OptionGroup['kind'],
    names: readonly string[],
    fromSet = false,
  ): AttachedCommandValue {
    const { declared } = this.#state;
    const group = declareGroup({
      fromSet,
      groups: declared.optionGroups,
      inputs: [...declared.inputs, ...declared.removed],
      kind,
      name: declared.name,
      names,
    });
    return this.#derive(
      { group, kind: 'optionGroup' },
      { ...declared, optionGroups: [...declared.optionGroups, group] },
    );
  }

  views<const Replacements extends Readonly<Record<string, ResultView>>>(
    replacements: Replacements,
    options?: { default?: keyof Replacements & string; piped?: string },
  ): AttachedCommandValue {
    const call = viewsCall(replacements, options);
    const { declared } = this.#state;
    return this.#derive(
      { call, kind: 'views' },
      { ...declared, results: [...declared.results, call] },
    );
  }

  /**
   * The values are validated here, at the call, so the next read of `extensions` holds them and
   * build never validates them again. A rejected value throws from the call and adds nothing.
   */
  extend(...values: readonly ExtensionValue<'command'>[]): AttachedCommandValue {
    const state = this.#state;
    const registry = new Map(state.registry);
    const layer = validateLayer({
      declared: values,
      descriptors: registry,
      site: { at: '', declaration: { arguments: values, call: 'extend', path: state.path } },
      subject: state.subject,
    });
    return new AttachedCommandValue({
      ...state,
      extensions: extendStore(state.extensions, layer),
      registry,
    });
  }

  /**
   * One option as it stands on the Command: with the application's edits of the option the hook
   * declares as `own`, or else as it came. The name is judged before the config is read.
   */
  #named(raw: OptionInput, own: string): OptionInput {
    const { declared, edits, path } = this.#state;
    checkOptionName(raw.name, () => configUnread(inputSite(declared.name, path, raw)));
    const { layers } = raw;
    return editedOption(
      {
        config: { ...raw.config },
        declared: own,
        kind: 'option',
        name: raw.name,
        ...(layers === undefined ? {} : { layers }),
      },
      edits,
    );
  }

  /**
   * One input the running hook declared as `own`, which the Command's own names now hold. `authored`
   * is the name the hook's call or its set gave the input.
   */
  #declare(input: InputDeclaration, own: string, authored: string = own): AttachedCommandValue {
    const state = this.#state;
    const { declared, identity } = state;
    return new AttachedCommandValue({
      ...state,
      calls: [...state.calls, { authored, declared: own, identity, input, kind: 'input' }],
      declared: isRemoved(input)
        ? { ...declared, removed: [...declared.removed, input] }
        : { ...declared, inputs: [...declared.inputs, input] },
    });
  }

  #derive(call: AttachCall, declared: Declared): AttachedCommandValue {
    const state = this.#state;
    return new AttachedCommandValue({ ...state, calls: [...state.calls, call], declared });
  }
}

/** A plugin's `onCommandAttach` hook, or the default placement of its `localOptions`. */
type AttachHook = NonNullable<BuiltPlugin['onCommandAttach']>;

/** The finding for the hook one plugin declared, as `plugin(identity, { onCommandAttach })`. */
function hookFinding(identity: string, hook: AttachHook): Finding {
  return {
    arguments: [identity, { onCommandAttach: hook }],
    call: 'plugin',
    mark: '1.onCommandAttach',
  };
}

/** One hook's own call, whose failure is the plugin's, and whose own report is its own. */
function callHook(
  value: AttachedCommand<never>,
  hook: AttachHook,
  named: { identity: string; subject: string },
): AttachedCommand {
  try {
    return hook(value);
  } catch (error) {
    // A hook that reports a declaration fault of its own reports as itself.
    if (error instanceof DeclarationError) {
      throw error;
    }
    throw new DeclarationError(
      brokenAttachHook,
      {
        correction:
          'Return the value the hook received or a value derived from it, and throw only a DeclarationError from the hook.',
        findings: [hookFinding(named.identity, hook)],
        sentence: `Plugin ${quoted(named.identity)} failed in onCommandAttach for ${named.subject}: ${asSentence(reasonOf(error))}`,
      },
      { cause: error },
    );
  }
}

/**
 * One plugin's hook over one Command, which answers with the declaration the hook returned. A
 * returned value core never built has no declaration to read, which the hook's type already
 * rejects, so it meets the same `TypeError` a missing property would.
 */
function attachOnce(
  value: AttachedCommand<never>,
  hook: AttachHook,
  named: { identity: string; subject: string },
): AttachState {
  const state = attachments.get(callHook(value, hook, named));
  if (state === undefined) {
    throw new TypeError('onCommandAttach returned a value that is not an attached Command.');
  }
  return state;
}

/**
 * Every installed plugin's hook over one Command, in installation order, each receiving what the
 * previous returned. The calls they made travel back to the declaration the remaining rules read.
 */
export function runAttachHooks(
  start: Pick<AttachState, 'declared' | 'extensions' | 'registry'> & { layer: ExtensionSubject },
  facts: Pick<AttachState, 'contributor' | 'hasAction' | 'path'>,
  plugins: readonly BuiltPlugin[],
): AttachProgress {
  const { declared, extensions, layer, registry } = start;
  const subject = commandSubject(declared.name);
  let progress: AttachProgress = {
    calls: [],
    declared,
    dropped: new Map(),
    extensions,
    registry,
  };
  for (const installed of plugins) {
    const hook = installed.onCommandAttach;
    if (hook) {
      const { edits, identity } = installed;
      const value = new AttachedCommandValue({
        ...progress,
        ...facts,
        dropped: new Set(),
        edits,
        globals: [...installed.inputs, ...installed.removed],
        identity,
        subject: layer,
      });
      const state = attachOnce(value, hook, { identity, subject });
      progress = {
        calls: state.calls,
        declared: state.declared,
        dropped: new Map([...progress.dropped, [identity, state.dropped]]),
        extensions: state.extensions,
        registry: state.registry,
      };
    }
  }
  return progress;
}

/**
 * One input a hook declared. An argument joins the values an action reads here, and an option joins
 * them where the build names each option for its reader. The declaration's types hold neither, and it skips the order checks an authoring call makes, because a hook's calls
 * are exempt from the closures `action()` applies.
 */
function declareHookInput<Args, Options, Globals>(
  state: CommandState<Args, Options, Globals>,
  input: InputDeclaration,
): CommandState<Args, Options, Globals> {
  const previous = state.bind;
  return {
    ...state,
    bind: (values) => {
      const bound = previous(values);
      return input.kind === 'argument'
        ? { ...bound, args: { ...bound.args, ...values.argument(input) } }
        : bound;
    },
    ...(isRemoved(input)
      ? { removed: [...state.removed, input] }
      : { inputs: [...state.inputs, input] }),
  };
}

/**
 * The declaration the hooks left behind, which every remaining build rule reads. Its groups reduce
 * here, over every option a hook declared and the application removed.
 */
export function applyAttachCalls<Args, Options, Globals>(
  state: CommandState<Args, Options, Globals>,
  calls: readonly AttachCall[],
): CommandState<Args, Options, Globals> {
  let next = state;
  for (const call of calls) {
    if (call.kind === 'input') {
      next = declareHookInput(next, call.input);
    } else if (call.kind === 'optionGroup') {
      next = { ...next, optionGroups: [...next.optionGroups, call.group] };
    } else {
      next = { ...next, results: [...next.results, call.call] };
    }
  }
  return {
    ...next,
    optionGroups: reduceGroups(next.optionGroups, next.removed, commandSubject(next.name)),
  };
}

/** One attached input as a sentence names it, with the name an edit gave it when one did. */
function namedAttached({ declared, input }: OwnInput): string {
  const own = `${input.kind} ${quoted(declared)}`;
  return declared === input.name ? own : `${own}, renamed ${quoted(input.name)},`;
}

/** The finding for one attached input, whose note names its plugin. */
function attachedFinding(entry: OwnInput, path: readonly string[]): Finding {
  return inputFinding(path, entry.input, declarerNote(entry.identity));
}

/** The names one Command already holds, by the scope that holds each of them. */
interface HeldNames {
  arguments: ReadonlyMap<string, InputDeclaration>;
  globals: BuiltGlobals;
  hookArguments: Map<string, OwnInput>;
  hooks: Map<string, OwnInput>;
  locals: ReadonlyMap<string, InputDeclaration>;
  /** The plugin that contributed the Command, or nothing for an application's own. */
  contributor: string | undefined;
  /** The Command the names sit on, which a finding for one of its own inputs opens with. */
  path: readonly string[];
}

/** Which declaration holds a name an attached input wants. */
type Holder = 'argument' | 'global' | 'local' | 'plugin';

/**
 * What one collision reports: the clause that names what holds the name, the kind of input and the
 * scope that hold it, and the finding for the declaration that already holds the name.
 */
interface Collision {
  clause: string;
  /** The plugin that contributed the declaration that holds the name, when one did. */
  identity?: string | undefined;
  kind: InputDeclaration['kind'];
  holder: Holder;
  held: Finding;
}

/**
 * The reason rule one name collision breaks.
 * Two options or two arguments break the rule the application's own collision of the pair breaks.
 * An argument and an option under one name break name-shared-across-kinds, which only a hook reaches.
 */
function nameCollisionRule(
  declared: InputDeclaration['kind'],
  held: InputDeclaration['kind'],
): DiagnosticRule {
  if (declared !== held) {
    return nameSharedAcrossKinds;
  }
  return declared === 'option' ? optionDeclaredTwice : argumentDeclaredTwice;
}

/** The collision with an input another plugin attached. */
function hookClause(earlier: OwnInput, path: readonly string[]): Collision {
  const { identity, input } = earlier;
  return {
    clause: `an ${input.kind} plugin ${quoted(identity)} attached`,
    held: attachedFinding(earlier, path),
    holder: 'plugin',
    identity,
    kind: input.kind,
  };
}

/** What the author does about the declaration that holds the name, by the scope that holds it. */
const heldRemedies: Readonly<Record<Holder, string>> = {
  argument: "rename the Command's argument",
  global: 'rename the global option',
  local: "rename the Command's option",
  plugin: 'install one of the two plugins',
};

/** The fix for two options of one plugin that its edits leave under one name. */
const ownRemedy = 'Give each option a name of its own with withOptions().';

/**
 * The fix one collision earns. Two options offer the edit that renames the plugin's own option
 * first. The rest follows the declaration that holds the name: the author renames their own, and
 * cannot rename another plugin's, so there the two plugins install one of them.
 */
function collisionCorrection({ identity, input }: OwnInput, held: Collision): string {
  const { kind } = input;
  const remedy = heldRemedies[held.holder];
  if (kind === 'option' && held.kind === 'option' && held.identity === identity) {
    return ownRemedy;
  }
  if (kind === 'option' && held.kind === 'option') {
    return held.holder === 'plugin'
      ? `Rename the option with withOptions(), or ${remedy}.`
      : `Rename the option with withOptions(), ${remedy}, or omit the plugin.`;
  }
  return held.holder === 'plugin'
    ? 'Install one of them.'
    : `${remedy.charAt(0).toUpperCase()}${remedy.slice(1)} or omit the plugin.`;
}

/** A second option of one plugin's under a declared name it already uses, or nothing. */
function repeatedDeclaration(
  entry: OwnInput,
  held: Pick<HeldNames, 'contributor' | 'globals' | 'locals' | 'path'> & {
    earlier: readonly OwnInput[];
  },
): { clause: string; finding: Finding } | undefined {
  const { authored, declared, identity, input } = entry;
  if (input.kind !== 'option') {
    return undefined;
  }
  const twin = held.earlier.find(
    (other) =>
      other.identity === identity && other.declared === declared && other.input.kind === 'option',
  );
  if (twin !== undefined) {
    return { clause: 'another option it attached', finding: attachedFinding(twin, held.path) };
  }
  const own = [...held.globals.names.values()].find(
    (global) =>
      global.owner.kind === 'plugin' &&
      global.owner.identity === identity &&
      declaredNameOf(global.input) === declared,
  );
  if (own !== undefined) {
    return {
      clause: 'a global option of its own',
      finding: siteFinding(own.site, own.site.named, 'its global option'),
    };
  }
  const local =
    held.contributor === identity
      ? [...held.locals.values()].find(
          (option) =>
            authoredNameOf(option) === authored ||
            (option.kind === 'option' &&
              option.name === input.name &&
              declaredNameOf(option) === declared),
        )
      : undefined;
  return (
    local && {
      clause: 'an option the Command declares',
      finding: inputFinding(held.path, local, "the Command's option"),
    }
  );
}

/** The collision with one option the globals table holds, a global or a plugin's own option. */
function tableCollision(entry: TableEntry): Collision {
  const { owner, site } = entry;
  if (owner.kind === 'plugin') {
    const clause = `an option of plugin ${quoted(owner.identity)}`;
    return {
      clause,
      held: siteFinding(site, site.named, clause),
      holder: 'plugin',
      identity: owner.identity,
      kind: 'option',
    };
  }
  return {
    clause: 'a global option',
    held: siteFinding(site, site.named, 'the global option'),
    holder: 'global',
    kind: 'option',
  };
}

/**
 * What one name a hook-declared input of either kind collides with, in the order the scopes are
 * reported: an earlier hook's option, an earlier hook's argument, a local option, a global or
 * plugin-owned option, or an argument the Command declares.
 */
function attachedCollision(input: InputDeclaration, held: HeldNames): Collision | undefined {
  const { name } = input;
  const { path } = held;
  const hook = held.hooks.get(name) ?? held.hookArguments.get(name);
  if (hook !== undefined) {
    return hookClause(hook, path);
  }
  const local = held.locals.get(name);
  if (local !== undefined) {
    const { contributor } = held;
    return {
      clause:
        contributor === undefined
          ? 'a local option'
          : `a local option of plugin ${quoted(contributor)}`,
      held: inputFinding(path, local, 'the local option'),
      holder: contributor === undefined ? 'local' : 'plugin',
      identity: contributor,
      kind: 'option',
    };
  }
  const entry = held.globals.names.get(name);
  if (entry) {
    return tableCollision(entry);
  }
  const argument = held.arguments.get(name);
  return argument === undefined
    ? undefined
    : {
        clause: 'an argument',
        held: inputFinding(path, argument, 'the argument'),
        holder: 'argument',
        kind: 'argument',
      };
}

/**
 * One spelling a table already claims: the form its option is named by, which is its long form
 * where it declares one and the colliding spelling itself where it declares none, and the finding
 * for the declaration that claims it.
 */
interface ClaimedSpelling {
  form: string;
  /** Built only when a collision reports it, because nothing else reads it. */
  finding: () => Finding | undefined;
}

/** Where the option one table names declared one of its spellings, by its name and the origin. */
type SpellingPlace = (name: string, origin: SpellingOrigin) => Finding | undefined;

/** The spellings one compiled table holds, each with its form and the place that declared it. */
function readSpellings(
  table: ReadonlyMap<string, OptionSpelling>,
  claimed: Map<string, ClaimedSpelling>,
  placeOf: SpellingPlace,
) {
  const longs = new Map<string, string>();
  for (const [spelling, option] of table) {
    if (option.role === 'long') {
      longs.set(option.name, spelling);
    }
  }
  for (const [spelling, option] of table) {
    if (!claimed.has(spelling)) {
      const form = longs.get(option.name) ?? spelling;
      claimed.set(spelling, { finding: () => placeOf(option.name, option), form });
    }
  }
}

/** The place one input's spelling sits: the key of its call that yields the spelling. */
function spellingPlace(site: InputSite, origin: SpellingOrigin, note: string): Finding {
  return siteFinding(site, spellingMark(site, origin), note);
}

/** One hook-declared option's spellings, against every spelling the table already claims. */
function checkAttachedSpelling(
  declared: OwnInput & { readonly input: OptionInput },
  named: { claimed: Map<string, ClaimedSpelling>; scope: CompileScope<OptionInput> },
): void {
  const { claimed, scope } = named;
  const { input } = declared;
  const { subject } = scope;
  const site = scope.siteOf(input);
  const table = compileOptions([input], scope);
  for (const [spelling, option] of table) {
    const used = claimed.get(spelling);
    if (used !== undefined) {
      throw new DeclarationError(spellingTaken, {
        correction:
          "Change the option's spelling with withOptions(), change the other option's, or omit the plugin.",
        findings: [
          spellingPlace(site, option, declarerNote(declared.identity)),
          ...[used.finding()].filter((finding) => finding !== undefined),
        ],
        sentence: `Plugin ${quoted(declared.identity)} declares ${namedAttached(declared)} with spelling ${quoted(spelling)} on ${subject}, which ${quoted(used.form)} already uses.`,
      });
    }
  }
  readSpellings(table, claimed, (_name, origin) =>
    spellingPlace(site, origin, declarerNote(declared.identity)),
  );
}

/** The declarations of one kind, keyed by name, the first of each name winning. */
function byName(inputs: readonly InputDeclaration[]): Map<string, InputDeclaration> {
  const named = new Map<string, InputDeclaration>();
  for (const input of inputs) {
    if (!named.has(input.name)) {
      named.set(input.name, input);
    }
  }
  return named;
}

/** Where the globals table's options declared their spellings, a global or a plugin's option. */
function tableSpellings(globals: BuiltGlobals): SpellingPlace {
  return (name, origin) => {
    const entry = globals.names.get(name);
    if (!entry) {
      return undefined;
    }
    const { owner, site } = entry;
    const note =
      owner.kind === 'plugin'
        ? `an option of plugin ${quoted(owner.identity)}`
        : `the global option ${quoted(name)}`;
    return spellingPlace(site, origin, note);
  };
}

/**
 * Every input a hook declared, against the names and spellings the Command, the globals table, and
 * an earlier hook already hold. It runs before the Command's own inputs compile, so a hook-declared
 * input reports as the plugin's fault and never as the author's. A collision carries a finding for
 * the hook's input and one for the declaration that already holds the name or spelling.
 */
export function checkAttachedInputs(
  declared: Declared,
  attached: readonly OwnInput[],
  place: { contributor: string | undefined; globals: BuiltGlobals; path: readonly string[] },
): void {
  // With no hook-declared input there is nothing to judge, and the claims below are never read.
  if (attached.length === 0) {
    return;
  }
  const { contributor, globals, path } = place;
  const scope = localScope(declared.name, path, contributor);
  const { subject } = scope;
  const hooked = new Set(attached.map((entry) => entry.input));
  const authored = declared.inputs.filter((input) => !hooked.has(input));
  const options = authored.filter((input) => input.kind === 'option');
  const locals = byName(options);
  const held: HeldNames = {
    arguments: byName(authored.filter((input) => input.kind === 'argument')),
    contributor,
    globals,
    hookArguments: new Map(),
    hooks: new Map(),
    locals,
    path,
  };
  const claimed = new Map<string, ClaimedSpelling>();
  readSpellings(globals.options, claimed, tableSpellings(globals));
  readSpellings(compileOptions(options, scope), claimed, (name, origin) => {
    const local = locals.get(name);
    return local === undefined || local.kind !== 'option'
      ? undefined
      : spellingPlace(scope.siteOf(local), origin, `the local option ${quoted(name)}`);
  });
  for (const [index, entry] of attached.entries()) {
    const { declared: own, identity, input } = entry;
    // A plugin's own repeated name comes first, because no rename resolves it.
    const repeated = repeatedDeclaration(entry, {
      contributor,
      earlier: attached.slice(0, index),
      globals,
      locals,
      path,
    });
    if (repeated) {
      throw new DeclarationError(optionDeclaredTwice, {
        correction: 'Declare one of the two options under another name in the plugin.',
        findings: [attachedFinding(entry, path), repeated.finding],
        sentence: `Plugin ${quoted(identity)} attaches option ${quoted(own)} to ${subject} and uses that name for ${repeated.clause}.`,
      });
    }
    const collision = attachedCollision(input, held);
    if (collision) {
      throw new DeclarationError(nameCollisionRule(input.kind, collision.kind), {
        correction: collisionCorrection(entry, collision),
        findings: [attachedFinding(entry, path), collision.held],
        sentence: `Plugin ${quoted(identity)} declares ${namedAttached(entry)} on ${subject}, which is already declared as ${collision.clause}.`,
      });
    }
    if (input.kind === 'option') {
      checkAttachedSpelling({ ...entry, input }, { claimed, scope });
      held.hooks.set(input.name, entry);
    } else {
      held.hookArguments.set(input.name, entry);
    }
  }
}
