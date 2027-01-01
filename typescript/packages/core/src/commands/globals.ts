import { callSite, pluginOptionSite, siteFinding } from '../diagnostics/facts.js';
import type { InputSite } from '../diagnostics/facts.js';
import { DeclarationError } from '../failures/errors.js';
import { quoted } from '../failures/wording.js';
import { claimVariables, envNames } from '../inputs/bindings.js';
import type { BoundOption } from '../inputs/bindings.js';
import {
  authoredNameOf,
  configUnread,
  declaredNameOf,
  namedInput,
} from '../inputs/declarations.js';
import type { InputDeclaration, OptionInput, RemovedOption } from '../inputs/declarations.js';
import type { ValidatedInputs } from '../inputs/ledger.js';
import { checkOptionName, compileOptions, spellingMark, tableEntries } from '../inputs/options.js';
import type {
  CompileScope,
  OptionSpelling,
  SpellingOrigin,
  SpellingTable,
} from '../inputs/options.js';
import { optionDeclaredTwice, spellingTaken } from '../inputs/rules.js';
import type { OptionConfig } from '../inputs/types.js';
import { background } from '../marks/background-mark.js';
import { color } from '../marks/color.js';
import { interaction } from '../marks/interaction.js';
import { checkOneMark, isMarked } from '../marks/marks.js';
import type { Mark } from '../marks/marks.js';
import { plain } from '../marks/plain.js';
import { quiet, verbose } from '../marks/verbosity.js';
import {
  buildExtensions,
  extendRecord,
  noExtensions,
  registerDescriptor,
} from '../plugins/extension.js';
import type {
  AdmittedDescriptor,
  DescriptorRegistry,
  ExtensionSubject,
} from '../plugins/extension.js';
import type { BuiltPlugin } from '../plugins/plugin.js';
import { snapshot } from '../support/plain.js';

const globalSubject = 'the global options';

/**
 * Who declared one option that shares the globals table, or the Command that declares a local
 * option colliding with it. Every collision sentence is derived from a pair of these, so the
 * existing global-versus-local wording and the plugin wording read from one place.
 */
type OptionOwner =
  | { kind: 'application' }
  | { kind: 'local'; subject: string; contributor: string | undefined }
  | { kind: 'plugin'; identity: string; order: number };

/** One option the globals table holds: the scope that declared it, and where it was declared. */
interface TableEntry {
  input: OptionInput;
  owner: OptionOwner;
  site: InputSite;
}

/** One side of a spelling collision, which also says which of the option's forms the spelling is. */
interface SpellingSite extends TableEntry {
  origin: SpellingOrigin;
}

/** A collision sentence names a plugin first, then the application's globals, then a local. */
const ranks: Readonly<Record<OptionOwner['kind'], number>> = {
  application: 1,
  local: 2,
  plugin: 0,
};

function ordered<Side extends TableEntry>(first: Side, second: Side): [Side, Side] {
  const difference = ranks[first.owner.kind] - ranks[second.owner.kind];
  if (difference !== 0) {
    return difference < 0 ? [first, second] : [second, first];
  }
  if (first.owner.kind === 'plugin' && second.owner.kind === 'plugin') {
    return first.owner.order <= second.owner.order ? [first, second] : [second, first];
  }
  return [first, second];
}

/** The plugin that contributed one side's option, or nothing for the application's. */
function pluginOf(owner: OptionOwner): string | undefined {
  if (owner.kind === 'plugin') {
    return owner.identity;
  }
  return owner.kind === 'local' ? owner.contributor : undefined;
}

/**
 * The clauses one side adds to a sentence, joined: a comma follows a renamed option's public name
 * where the sentence goes on after it.
 */
function clauses(parts: readonly string[], renamed: boolean, last: boolean): string {
  return `${parts.join(renamed ? ', ' : ' ')}${renamed && parts.length === 1 && !last ? ',' : ''}`;
}

/**
 * How one side reads in a key collision. A plugin's option an edit renamed is named by its declared
 * name and then its public one. A repeated preposition is dropped after the first plugin.
 */
function declaredBy({ input, owner }: TableEntry, place: { by: boolean; last: boolean }): string {
  const identity = pluginOf(owner);
  if (identity === undefined) {
    return owner.kind === 'local' ? `as a local option on ${owner.subject}` : 'as a global option';
  }
  const plugin = `${place.by ? 'by ' : ''}plugin ${quoted(identity)}`;
  const renamed = input.authored !== undefined;
  if (owner.kind !== 'local') {
    return renamed
      ? clauses([`${plugin} as option ${namedInput(input)}`], true, place.last)
      : plugin;
  }
  return renamed
    ? clauses([`${plugin} as option ${namedInput(input)}`, `on ${owner.subject}`], true, place.last)
    : `${plugin} as a local option on ${owner.subject}`;
}

/** How one side reads in a spelling collision, where each side names its own option. */
function usedBy({ input, owner }: TableEntry, last: boolean): string {
  const identity = pluginOf(owner);
  const renamed = input.authored !== undefined;
  const named = namedInput(input);
  if (owner.kind === 'plugin') {
    return clauses([`plugin ${quoted(owner.identity)} option ${named}`], renamed, last);
  }
  if (owner.kind === 'application') {
    return `the global option ${named}`;
  }
  const place = `on ${owner.subject}`;
  return identity === undefined
    ? `the local option ${named} ${place}`
    : clauses([`plugin ${quoted(identity)} option ${named}`, place], renamed, last);
}

/** What the author can do about the option that is not the plugin's, by the scope that holds it. */
const otherRemedies: Readonly<Record<OptionOwner['kind'], string>> = {
  application: 'the global option',
  local: "the Command's option",
  plugin: '',
};

/**
 * The correction each pair earns. A plugin's option can be edited, which comes first, and the
 * author changes an option of their own or chooses between two plugins.
 */
function correction(sides: readonly TableEntry[], what: 'name' | 'spelling'): string {
  const plugins = sides.map(({ owner }) => pluginOf(owner)).filter((id) => id !== undefined);
  if (plugins.length === 0) {
    const local = sides.some(({ owner }) => owner.kind === 'local');
    return local && what === 'name' ? 'Rename the local option.' : 'Change one declaration.';
  }
  const edit = `${what === 'name' ? 'Rename the option' : "Change the option's spelling"} with withOptions()`;
  if (plugins.length > 1 && new Set(plugins).size > 1) {
    return `${edit}, or install one of the two plugins.`;
  }
  if (plugins.length > 1) {
    const declared = new Set(sides.map(({ input }) => declaredNameOf(input)));
    // One edit names every option of its plugin under one declared name, so no edit parts the two.
    return declared.size === 1
      ? 'Remove the edit, or declare one of the two options under another name in the plugin.'
      : `Give each option a ${what} of its own with withOptions().`;
  }
  const other = sides.find(({ owner }) => pluginOf(owner) === undefined);
  const remedy = otherRemedies[other?.owner.kind ?? 'application'];
  return `${edit}, ${what === 'name' ? 'rename' : 'change'} ${remedy}, or omit the plugin.`;
}

/**
 * One plugin's Command that would read two of the plugin's options under one name, whatever their
 * public names, because its action could not tell them apart.
 */
function ownNameTwice(local: TableEntry & { name: string }, held: TableEntry): DeclarationError {
  const { owner } = local;
  const plugin = quoted(pluginOf(owner));
  const subject = owner.kind === 'local' ? owner.subject : '';
  return new DeclarationError(optionDeclaredTwice, {
    correction: 'Declare one of the two options under another name in the plugin.',
    findings: [held, local].map(({ owner: scope, site }) =>
      siteFinding(site, site.named, sideNotes[scope.kind]),
    ),
    sentence: `Plugin ${plugin} declares option ${quoted(local.name)} on ${subject} and uses that name for a global option of its own.`,
  });
}

/** The note beside one side's finding, which says which scope declared it. */
const sideNotes: Readonly<Record<OptionOwner['kind'], string>> = {
  application: 'the global option',
  local: 'the local option',
  plugin: "the plugin's global option",
};

/** One key claimed twice, whichever two scopes claimed it. */
function keyCollision(first: TableEntry, second: TableEntry): DeclarationError {
  const pair = ordered(first, second);
  const [leading, trailing] = pair;
  const by = pluginOf(leading.owner) === undefined;
  return new DeclarationError(optionDeclaredTwice, {
    correction: correction(pair, 'name'),
    findings: pair.map(({ owner, site }) => siteFinding(site, site.named, sideNotes[owner.kind])),
    sentence: `Option ${quoted(leading.input.name)} is declared ${declaredBy(leading, { by: true, last: false })} and ${declaredBy(trailing, { by, last: true })}.`,
  });
}

/** One spelling claimed twice, whichever two scopes claimed it. */
function spellingCollision(
  spelling: string,
  first: SpellingSite,
  second: SpellingSite,
): DeclarationError {
  const pair = ordered(first, second);
  const [leading, trailing] = pair;
  return new DeclarationError(spellingTaken, {
    correction: correction(pair, 'spelling'),
    findings: pair.map(({ origin, owner, site }) =>
      siteFinding(site, spellingMark(site, origin), sideNotes[owner.kind]),
    ),
    sentence: `Option spelling ${quoted(spelling)} is used by ${usedBy(leading, false)} and ${usedBy(trailing, true)}.`,
  });
}

/**
 * The globals table, with every rule that pairs two of its options settled: one spelling map, the
 * scope that owns each key and where it was declared, and the variable each option binds. It holds
 * the application's global options and every installed plugin's options, because both are global
 * options that routing reads and every Command's table holds.
 */
interface GlobalTable {
  names: ReadonlyMap<string, TableEntry>;
  options: ReadonlyMap<string, OptionSpelling>;
  /**
   * The global options an edit removed from a plugin. They claim nothing, and only the plugin's own
   * names still meet them.
   */
  removed: readonly TableEntry[];
  /** The variable each option in the table binds, with the option that binds it. */
  variables: ReadonlyMap<string, BoundOption>;
}

/**
 * The compiled table one graph build shares. `inputs` holds every global option, the application's
 * in authoring order and then each installed plugin's in installation order, which is the order
 * the input-source stage fills them, validation checks them, and `inspect()` lists them. `sites`
 * holds the call that declared each of them, which a fault about one rebuilds. `table`
 * holds the global options alone as parser entries, which routing reads at a Command without its
 * own options to offer and every Command's table joins.
 */
interface BuiltGlobals extends GlobalTable {
  inputs: readonly OptionInput[];
  plugins: readonly BuiltPlugin[];
  sites: ReadonlyMap<InputDeclaration, InputSite>;
  table: SpellingTable;
}

/** The validated extension record of each declaration, keyed by the declaration itself. */
type InputRecords = ReadonlyMap<InputDeclaration, Readonly<Record<string, unknown>>>;

/**
 * The Application's private global declarations and the extension record each declaration's own
 * call validated. The global options' value types live on the Application's type, and the action
 * reads every global option's value through the built table's binder.
 */
interface GlobalsState {
  inputs: readonly OptionInput[];
  records: InputRecords;
}

function emptyGlobals(): GlobalsState {
  return { inputs: [], records: new Map() };
}

/** Where one global option was declared: its `globalOption()` call on the Application. */
function globalSite(input: OptionInput): InputSite {
  // A global option belongs to the application, not to one Command, so its facts read that way.
  return callSite(`Global option ${quoted(input.name)}`, {
    arguments: [input.name, input.config],
    call: 'globalOption',
    path: [],
  });
}

/**
 * Where each of one plugin's options was declared: its entry in the `options` record of the
 * plugin's `plugin()` call, which is rebuilt from every option the plugin holds.
 */
function pluginSites(
  identity: string,
  inputs: readonly OptionInput[],
): (input: OptionInput) => InputSite {
  const options = Object.fromEntries(inputs.map((input) => [declaredNameOf(input), input.config]));
  return (input) =>
    pluginOptionSite(
      { identity, options },
      declaredNameOf(input),
      `Plugin ${quoted(identity)} option ${namedInput(input)}`,
    );
}

/**
 * One global option's name and extension values, checked at its `globalOption()` call against the
 * Application's descriptors. The rules that pair it with another option belong to
 * the table, which the caller rebuilds with it.
 */
function declareGlobalOption<Name extends string, Config extends OptionConfig>(
  state: GlobalsState,
  declared: OptionInput<Name, Config>,
  descriptors: DescriptorRegistry,
): { readonly input: OptionInput<Name, Config>; readonly state: GlobalsState } {
  // The name is judged before the config, as every other declaration judges its own name first.
  checkOptionName(declared.name, () => configUnread(globalSite(declared)));
  const input = { ...declared, config: { ...declared.config } };
  const site = globalSite(input);
  const sentence = site.subject;
  const record = buildExtensions({
    declared: input.config.extensions,
    descriptors,
    site: { ...site, at: '1.extensions' },
    subject: { phrase: `on the global option ${quoted(input.name)}`, sentence },
  });
  // The caller validates the input this state stores, so both read one config.
  return {
    input,
    state: {
      inputs: [...state.inputs, input],
      records: new Map([...state.records, [input, record]]),
    },
  };
}

/**
 * The globals table: the application's global options in authoring order, then each installed
 * plugin's options in installation order. Every collision between the two scopes, by key or by
 * spelling, is reported here, so the parser meets a table with one owner per name. Both lists are
 * never changed, so each pair compiles once, however many declaration calls read its table.
 */
function globalTable(inputs: readonly OptionInput[], plugins: readonly BuiltPlugin[]): GlobalTable {
  let byPlugins = globalTables.get(inputs);
  if (byPlugins === undefined) {
    byPlugins = new WeakMap();
    globalTables.set(inputs, byPlugins);
  }
  const known = byPlugins.get(plugins);
  if (known !== undefined) {
    return known;
  }
  const table = compileGlobalTable(inputs, plugins);
  byPlugins.set(plugins, table);
  return table;
}

/** Each globals list's table, by the plugin list it compiled against. */
const globalTables = new WeakMap<
  readonly OptionInput[],
  WeakMap<readonly BuiltPlugin[], GlobalTable>
>();

/** The globals table `globalTable` answers, compiled. */
function compileGlobalTable(
  inputs: readonly OptionInput[],
  plugins: readonly BuiltPlugin[],
): GlobalTable {
  const names = new Map<string, TableEntry>();
  const removed: TableEntry[] = [];
  const application: OptionOwner = { kind: 'application' };
  for (const input of inputs) {
    names.set(input.name, { input, owner: application, site: globalSite(input) });
  }
  const options = compileOptions(inputs, { siteOf: globalSite, subject: globalSubject });
  plugins.forEach((installed, order) => {
    const owner = { identity: installed.identity, kind: 'plugin', order } as const;
    join(owner, installed.inputs, { names, options });
    const siteOf = pluginSites(installed.identity, installed.removed);
    removed.push(...installed.removed.map((input) => ({ input, owner, site: siteOf(input) })));
  });
  const all = [...inputs, ...plugins.flatMap((entry) => entry.inputs)];
  for (const mark of [interaction, color, plain, verbose, quiet, background]) {
    checkOneMark(
      all
        .filter((input) => isMarked(input.config, mark))
        .map((input) => names.get(input.name)?.site ?? globalSite(input)),
      mark,
    );
  }
  const variables = claimVariables([
    ...boundOptions(inputs, (input) => ({
      phrase: `global option ${quoted(input.name)}`,
      site: globalSite(input),
    })),
    ...plugins.flatMap((installed) => {
      const siteOf = pluginSites(installed.identity, installed.inputs);
      return boundOptions(installed.inputs, (input) => ({
        phrase: `plugin ${quoted(installed.identity)} option ${namedInput(input)}`,
        site: siteOf(input),
      }));
    }),
  ]);
  return { names, options, removed, variables };
}

/** Every global option of a graph whose omission or value a run validates, the removed ones last. */
function validatedGlobals({ inputs, removed }: BuiltGlobals): readonly OptionInput[] {
  return [...inputs, ...removed.map(({ input }) => input)];
}

/**
 * The validated value of each named option, under that name. Entries become own keys even for a
 * name such as `__proto__`, which assignment would not.
 */
function optionValues(
  named: readonly (readonly [name: string, input: OptionInput])[],
  values: ValidatedInputs,
): Record<string, unknown> {
  return Object.fromEntries(named.map(([name, input]) => [name, values.read(input)]));
}

/**
 * The validated value of each named option, under that name, as a plugin reads it: each value a plain-data copy frozen to every depth, as the request's values are, so a plugin that
 * reaches into one contributes nothing to what another plugin or the action receives.
 */
function frozenValues(
  named: readonly (readonly [name: string, input: OptionInput])[],
  values: ValidatedInputs,
): Readonly<Record<string, unknown>> {
  return Object.freeze(
    Object.fromEntries(named.map(([name, input]) => [name, snapshot(values.read(input))])),
  );
}

/**
 * The table one graph build shares, which every earlier call already proved free of collisions.
 * A plugin's options are global options, so they join the application's in every reading.
 */
function buildGlobals(node: GlobalsState, plugins: readonly BuiltPlugin[]): BuiltGlobals {
  const inputs = [...node.inputs, ...plugins.flatMap((installed) => installed.inputs)];
  const sites = new Map<InputDeclaration, InputSite>(
    node.inputs.map((input) => [input, globalSite(input)]),
  );
  for (const installed of plugins) {
    const siteOf = pluginSites(installed.identity, installed.inputs);
    for (const input of installed.inputs) {
      sites.set(input, siteOf(input));
    }
  }
  const table = globalTable(node.inputs, plugins);
  for (const { input, site } of table.removed) {
    sites.set(input, site);
  }
  return {
    ...table,
    inputs,
    plugins,
    sites,
    table: new Map(tableEntries(table.options, true)),
  };
}

/**
 * One Command's own options against the globals table, compiled for dispatch. The table holds the
 * application's global options and every plugin's, so a local collision reads the same sentence
 * whichever scope on the other side claimed the name, the spelling, or the variable. One
 * invocation's scope is this Command's own options and the table, so a variable binds one option
 * there, while a sibling Command may bind it again. `scope` names the Command and places each of
 * its options. `compile` answers the declarations' own table, which a caller holding an earlier
 * compile of them reads rather than compiling them again. It runs after the key check, so a key
 * collision reports before any fault the declarations' own compile finds.
 */
function checkLocalOptions(
  own: {
    declarations: readonly OptionInput[];
    compile: () => ReadonlyMap<string, OptionSpelling>;
  },
  table: GlobalTable,
  scope: CompileScope<OptionInput>,
): ReadonlyMap<string, OptionSpelling> {
  const { compile, declarations } = own;
  const { contributor, foreign, siteOf, subject } = scope;
  const local: OptionOwner = { contributor, kind: 'local', subject };
  const ownGlobals = contributor === undefined ? noEntries : ownEntries(table, contributor);
  for (const declaration of declarations) {
    const entry = () => ({ input: declaration, owner: local, site: siteOf(declaration) });
    // A plugin's own repeated name comes first, because no rename resolves it.
    // Another plugin's option may share the name, because each plugin's code reads its own.
    const name = authoredNameOf(declaration);
    const twin = foreign?.has(declaration) ? undefined : ownGlobals.get(name);
    if (twin) {
      throw ownNameTwice({ ...entry(), name }, twin);
    }
    const claimed = table.names.get(declaration.name);
    if (claimed) {
      throw keyCollision(claimed, entry());
    }
  }
  const options = compile();
  for (const [spelling, option] of options) {
    const global = table.options.get(spelling);
    const claimed = global && table.names.get(global.name);
    // Only a spelling the table also claims needs the declaration that reports it.
    const declaration = claimed && declarations.find((input) => input.name === option.name);
    if (global && claimed && declaration) {
      throw spellingCollision(
        spelling,
        { ...claimed, origin: global },
        { input: declaration, origin: option, owner: local, site: siteOf(declaration) },
      );
    }
  }
  claimVariables(
    boundOptions(declarations, (input) => ({
      phrase: `${subject} option ${namedInput(input)}`,
      site: siteOf(input),
    })),
    table.variables,
  );
  return options;
}

/**
 * Whether one edit removed two options a plugin's Command could read, which share its key. An edit
 * under a key like that could mean either option, so it is the fault a rename of the key is.
 */
function checkRemovedOptions(
  removed: readonly RemovedOption[],
  table: GlobalTable,
  { siteOf, subject }: CompileScope<OptionInput>,
): void {
  const held = new Map(table.removed.map(({ input, site }) => [input.name, site]));
  for (const input of removed) {
    const first = held.get(input.name);
    const site = siteOf(input);
    if (first) {
      throw removedTwice(input, subject, [first, site]);
    }
    held.set(input.name, site);
  }
}

/** One edit that would remove two options of a plugin's Command, which share its key. */
function removedTwice(
  input: RemovedOption,
  subject: string,
  sites: readonly InputSite[],
): DeclarationError {
  return new DeclarationError(optionDeclaredTwice, {
    correction:
      'Remove the edit, or declare one of the two options under another name in the plugin.',
    findings: sites.map((site, index) =>
      siteFinding(
        site,
        site.named,
        index === 0 ? 'the first declaration' : 'the second declaration',
      ),
    ),
    sentence: `${input.removed.owner} declares option ${quoted(declaredNameOf(input))} twice on ${subject}, so one edit removes both options.`,
  });
}

/** No option of the globals table. */
const noEntries: ReadonlyMap<string, TableEntry> = new Map();

/**
 * One plugin's global options in the table, the removed ones included, by the name its Commands'
 * actions read each by.
 */
function ownEntries(table: GlobalTable, identity: string): ReadonlyMap<string, TableEntry> {
  return new Map(
    [...table.names.values(), ...table.removed]
      .filter(({ owner }) => pluginOf(owner) === identity)
      .map((entry) => [authoredNameOf(entry.input), entry]),
  );
}

/** The descriptors a declaration's extension values name, by identity. */
type Descriptors = ReadonlyMap<string, AdmittedDescriptor>;

/**
 * One input's extension values, validated at the call that declared it, and the descriptors they
 * name joined to `descriptors`, which stays as it was. An input that declares no value registers no
 * descriptor and needs no site.
 */
function inputExtensions(
  input: InputDeclaration,
  slot: { descriptors: Descriptors; siteOf: () => InputSite; subject: ExtensionSubject },
): { descriptors: Descriptors; record: Readonly<Record<string, unknown>> } {
  const layers = input.kind === 'option' ? (input.layers ?? []) : [];
  if ((input.config.extensions ?? []).length === 0 && layers.length === 0) {
    return { descriptors: slot.descriptors, record: noExtensions };
  }
  const descriptors = new Map(slot.descriptors);
  return { descriptors, record: layeredRecord(input, { ...slot, descriptors }) };
}

/**
 * One input's extension record: the values its own config declares, validated here, and then each
 * layer an edit added, which its own call validated. Every descriptor joins `descriptors`.
 */
function layeredRecord(
  input: InputDeclaration,
  slot: { descriptors: DescriptorRegistry; siteOf: () => InputSite; subject: ExtensionSubject },
): Readonly<Record<string, unknown>> {
  const { descriptors } = slot;
  const site = slot.siteOf();
  const record = buildExtensions({
    declared: input.config.extensions,
    descriptors,
    site: { ...site, at: `${site.at}.extensions` },
    subject: slot.subject,
  });
  const layers = input.kind === 'option' ? (input.layers ?? []) : [];
  for (const { descriptor } of layers.flat()) {
    registerDescriptor(descriptors, descriptor, { place: siteFinding(site, site.named) });
  }
  return extendRecord(record, layers);
}

/**
 * Everything one local option proves on its own once its config is copied, at the call that
 * declared it: its extension values, and its name, spellings, and settings alone, beside the options
 * before it, and against the globals table. `option()` and `options(set)` on a Command and
 * `optionSet()` for each entry judge an option through it, so a rule added here reaches each of
 * them. Whether the name is a valid name at all is judged earlier, by `copyLocalOption`, before the
 * config is read. `declarations` ends with the option, `compile` answers their table, and
 * `extensions` names the option in an extension fault.
 */
function admitLocalOption(
  input: OptionInput,
  judgment: {
    compile: () => ReadonlyMap<string, OptionSpelling>;
    declarations: readonly OptionInput[];
    descriptors: Descriptors;
    extensions: ExtensionSubject;
    scope: CompileScope<OptionInput>;
  },
  table: GlobalTable,
): { descriptors: Descriptors; record: Readonly<Record<string, unknown>> } {
  const { compile, declarations, scope } = judgment;
  const extended = inputExtensions(input, {
    descriptors: judgment.descriptors,
    siteOf: () => scope.siteOf(input),
    subject: judgment.extensions,
  });
  checkLocalOptions({ compile, declarations }, table, scope);
  return extended;
}

/**
 * The option a declaration holds: a copy of the declared one, made after its name is judged. The
 * name fault reads none of the config, so `unread` is the option's site with the config elided.
 * `option()`, `options(set)`, and `optionSet()` copy each option through it.
 */
function copyLocalOption<Name extends string, Config extends OptionConfig>(
  declared: OptionInput<Name, Config>,
  unread: () => InputSite,
): OptionInput<Name, Config> {
  checkOptionName(declared.name, unread);
  return { ...declared, config: { ...declared.config } };
}

/** The options in one list that bind a variable, each named and placed by its scope. */
function boundOptions(
  inputs: readonly OptionInput[],
  describe: (input: OptionInput) => Omit<BoundOption, 'variable'>,
): BoundOption[] {
  return inputs.flatMap((input) => {
    const variables = envNames(input.config);
    // An option that binds no variable is never described, so its site is never built.
    if (variables.length === 0) {
      return [];
    }
    const described = describe(input);
    return variables.map((variable) => ({
      phrase: described.phrase,
      site: described.site,
      variable,
    }));
  });
}

/** One plugin's options joining the table the application's globals already hold. */
function join(
  owner: OptionOwner & { kind: 'plugin' },
  inputs: readonly OptionInput[],
  table: { names: Map<string, TableEntry>; options: ReturnType<typeof compileOptions> },
): void {
  const { names, options } = table;
  const siteOf = pluginSites(owner.identity, inputs);
  // The plugin's own options answered these rules at its call, so only an edit can break one here.
  const compiled = compileOptions(inputs, {
    contributor: owner.identity,
    siteOf,
    subject: 'the Application',
  });
  for (const input of inputs) {
    const claimed = names.get(input.name);
    if (claimed) {
      throw keyCollision({ input, owner, site: siteOf(input) }, claimed);
    }
    names.set(input.name, { input, owner, site: siteOf(input) });
  }
  for (const [spelling, option] of compiled) {
    const existing = options.get(spelling);
    const claimed = existing && names.get(existing.name);
    const own = names.get(option.name);
    if (existing && claimed && own) {
      throw spellingCollision(
        spelling,
        { ...own, origin: option },
        { ...claimed, origin: existing },
      );
    }
    options.set(spelling, option);
  }
}

/**
 * The long spellings of the Application's option that carries `mark`, the color mark, the plain
 * mark, or the background mark, each with the value it supplies, from the globals table every
 * earlier call already proved, or `undefined` when no option carries the mark. A short alias never reaches the
 * read of argv, because a marked option declares none.
 */
function markedSpellings(
  inputs: readonly OptionInput[],
  plugins: readonly BuiltPlugin[],
  mark: Mark,
): ReadonlyMap<string, OptionSpelling> | undefined {
  const marked = [...inputs, ...plugins.flatMap((installed) => installed.inputs)].find((input) =>
    isMarked(input.config, mark),
  );
  if (marked === undefined) {
    return undefined;
  }
  const { options } = globalTable(inputs, plugins);
  return new Map(
    [...options].filter(([, option]) => option.name === marked.name && option.role !== 'short'),
  );
}

export type { BuiltGlobals, GlobalsState, GlobalTable, InputRecords, OptionOwner, TableEntry };
export {
  admitLocalOption,
  boundOptions,
  buildGlobals,
  checkLocalOptions,
  checkRemovedOptions,
  copyLocalOption,
  declareGlobalOption,
  emptyGlobals,
  frozenValues,
  globalSite,
  globalTable,
  inputExtensions,
  layeredRecord,
  markedSpellings,
  optionValues,
  pluginSites,
  validatedGlobals,
};
