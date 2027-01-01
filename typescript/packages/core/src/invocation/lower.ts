import type { BuiltGraph } from '../commands/build.js';
import type { ArgumentSlot, BuiltCommand } from '../commands/types.js';
import {
  undeclaredArgument,
  UnknownCommandError,
  declaredNoPassthrough,
  unknownOptionName,
} from '../failures/errors.js';
import type { LoomError } from '../failures/errors.js';
import type { CallerInput, InputDeclaration } from '../inputs/declarations.js';
import { emptyValues, positiveForm, reportedOf, spellingsOf } from '../inputs/options.js';
import type { OptionForm, OptionValues } from '../inputs/options.js';
import type { Phrase } from '../localization/phrase.js';
import { candidatesOf, unknownCommand, write } from './parse.js';
import type {
  BoundArguments,
  SuppliedOccurrence,
  ParsedInvocation,
  Routed,
  UnknownRouting,
} from './parse.js';
import { invocationPhrase } from './phrases.js';

/**
 * What an invocation by name names, read once where the call entered: the path from the root, the
 * values keyed by public name in the caller's key order, and the passthrough tail. A key whose
 * value is `undefined` is left out, because it reads as an absent key.
 */
interface NamedCall {
  path: readonly string[];
  args: readonly (readonly [string, unknown])[];
  options: readonly (readonly [string, unknown])[];
  /** Who can supply each option the call states, which its missing-value sentences read. */
  callerInput: CallerInput;
  /** The public names of the options the call leaves out of its run. */
  exclude: readonly string[];
  passthrough: readonly string[];
}

/** The token one value gives: a string as it is, a finite number as `String` writes it, or none. */
function tokenOf(value: unknown): string | undefined {
  if (typeof value === 'string') {
    return value;
  }
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : undefined;
}

/** The tokens one value of a collecting input gives, one per element, or none when one cannot be. */
function tokensOf(value: unknown): string[] | undefined {
  const elements: readonly unknown[] = Array.isArray(value) ? value : [value];
  const tokens: string[] = [];
  for (const element of elements) {
    const token = tokenOf(element);
    if (token === undefined) {
      return undefined;
    }
    tokens.push(token);
  }
  return tokens;
}

/**
 * Routing by name: each element reads as a plain word reads during routing, a canonical name or an
 * alias descending and a hidden Command routing. An element no child holds is the unknown Command
 * routing holds, with the elements after it, and so is one after a Command with no children, which
 * offers no candidates because a path names Commands alone. `walked` hears the path as each name
 * routes.
 */
function routeByName(
  graph: BuiltGraph,
  path: readonly string[],
  walked: (path: readonly string[]) => void,
): { command: BuiltCommand; path: string[] } | UnknownRouting {
  let command = graph.root;
  const routed: string[] = [];
  for (const [index, name] of path.entries()) {
    const child = command.routes.get(name);
    if (!child) {
      return {
        fault: new UnknownCommandError(
          name,
          command.children.size === 0 ? [] : candidatesOf(command),
        ),
        path: Object.freeze([...routed]),
        unknown: unknownCommand(name, path.slice(index + 1)),
      };
    }
    command = child.command;
    routed.push(child.name);
    walked(Object.freeze([...routed]));
  }
  return { command, path: routed };
}

/** What one lowering collects: the values, the bound arguments, the unlowered inputs, the fault. */
interface Reading {
  args: Map<InputDeclaration, string | string[]>;
  command: BuiltCommand;
  fault: LoomError | undefined;
  graph: BuiltGraph;
  path: readonly string[];
  excluded: ReadonlySet<string>;
  unlowered: Map<InputDeclaration, Phrase>;
  values: { globals: OptionValues; locals: OptionValues };
}

type NamedForm = OptionForm & { readonly global: boolean };
interface NamedOption {
  input: InputDeclaration;
  entries: NamedForm[];
  reported: string | undefined;
}

/** Named values use the declaration's value class and polarity, even without CLI spellings. */
function formsOf({ command, graph }: Reading, name: string): NamedOption | undefined {
  const local = command.inputs.find((input) => input.kind === 'option' && input.name === name);
  const input = local ?? graph.globals.inputs.find((entry) => entry.name === name);
  if (input?.kind !== 'option') {
    return undefined;
  }
  const global = local === undefined;
  const form = positiveForm(name, input.config);
  const entries: NamedForm[] = [{ ...form, global }];
  if (form.type === 'boolean' && input.config.polarity === 'both') {
    entries.push({ ...form, global, value: false });
  }
  return {
    entries,
    input,
    reported:
      input.config.cli === false ? undefined : reportedOf(spellingsOf(command.table, name), name),
  };
}

type Lowered = SuppliedOccurrence & { option: NamedForm };

/** What one value lowers to: the occurrences argv would give, or the issue that says what it takes. */
type Lowering<Occurrences> = { occurrences: Occurrences } | { issue: Phrase };

/** The tokens of one scalar input's value: its one token, or none when no token spells it. */
function scalarTokens(value: unknown): string[] | undefined {
  const token = tokenOf(value);
  return token === undefined ? undefined : [token];
}

/** A Boolean lowers to a value its polarity accepts, or to absence when no form reads it. */
function booleanOccurrences(entries: readonly NamedForm[], value: unknown): Lowering<Lowered[]> {
  if (typeof value !== 'boolean') {
    return { issue: invocationPhrase('takesBoolean') };
  }
  const reading = entries.find((entry) => entry.type === 'boolean' && entry.value === value);
  return { occurrences: reading ? [{ option: reading, value }] : [] };
}

/** A whole number of 0 or more is that many occurrences of a counted option, so 0 is absence. */
function countOccurrences(option: NamedForm, value: unknown): Lowering<Lowered[]> {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    return { issue: invocationPhrase('takesCount') };
  }
  return { occurrences: value > 0 ? [{ option, value }] : [] };
}

/** The issue a string option reports for a value no token spells, by what the option takes. */
function stringIssue(option: NamedForm & { type: 'string' }): Phrase {
  const implied = option.valueClass === 'implied';
  if (option.multiple) {
    return invocationPhrase(implied ? 'takesListOrImplied' : 'takesList');
  }
  return invocationPhrase(implied ? 'takesImplied' : 'takesScalar');
}

/**
 * The issue an arity option reports for a value no tuple spells: a tuple of its count, or on a
 * multiple option a list of such tuples.
 */
function arityIssue(option: NamedForm & { valueClass: 'arity' }): Phrase {
  return invocationPhrase('takesTuple', option.arity, option.multiple);
}

/** One tuple's words, or none when the value is not a list of exactly `arity` tokens. */
function tupleTokens(arity: number, value: unknown): string[] | undefined {
  if (!Array.isArray(value) || value.length !== arity) {
    return undefined;
  }
  return tokensOf(value);
}

/** Each element of a list as one tuple, or none when an element is not a tuple of `arity` tokens. */
function tupleList(arity: number, elements: readonly unknown[]): string[][] | undefined {
  const tuples: string[][] = [];
  for (const element of elements) {
    const tuple = tupleTokens(arity, element);
    if (tuple === undefined) {
      return undefined;
    }
    tuples.push(tuple);
  }
  return tuples;
}

/**
 * The tuples one arity option's value gives, one occurrence each: the one tuple a scalar option
 * takes, and on a multiple option a list of tuples, where a single tuple is one occurrence and an
 * empty list none.
 */
function tuplesOf(
  option: NamedForm & { valueClass: 'arity' },
  value: unknown,
): string[][] | undefined {
  const single = tupleTokens(option.arity, value);
  if (single !== undefined) {
    return [single];
  }
  return option.multiple && Array.isArray(value) ? tupleList(option.arity, value) : undefined;
}

/** An arity option's value lowered to one occurrence per tuple, each holding the tuple's words. */
function arityOccurrences(
  option: NamedForm & { valueClass: 'arity' },
  value: unknown,
): Lowering<Lowered[]> {
  const tuples = tuplesOf(option, value);
  return tuples === undefined
    ? { issue: arityIssue(option) }
    : { occurrences: tuples.map((tuple) => ({ option, value: tuple })) };
}

/**
 * A string option's value: one token, or one per element on a multiple option, and `true` on an
 * option with an implied value, which is the bare spelling that supplies it.
 */
function stringOccurrences(
  option: NamedForm & { type: 'string' },
  value: unknown,
): Lowering<Lowered[]> {
  if (value === true && option.valueClass === 'implied') {
    return { occurrences: [{ implied: true, option, value: option.implied }] };
  }
  const tokens = option.multiple ? tokensOf(value) : scalarTokens(value);
  return tokens === undefined
    ? { issue: stringIssue(option) }
    : { occurrences: tokens.map((token) => ({ option, value: token })) };
}

/** One option's value lowered by the same value class the parser uses. */
function optionOccurrences(entries: readonly NamedForm[], value: unknown): Lowering<Lowered[]> {
  const [option] = entries;
  if (!option) {
    return { occurrences: [] };
  }
  switch (option.valueClass) {
    case 'boolean': {
      return booleanOccurrences(entries, value);
    }
    case 'count': {
      return countOccurrences(option, value);
    }
    case 'implied':
    case 'separate': {
      return stringOccurrences(option, value);
    }
    case 'arity': {
      return arityOccurrences(option, value);
    }
    default: {
      const exhaustive: never = option;
      return exhaustive;
    }
  }
}

/** One argument's value bound to its slot by name: one token, or one per element on a variadic. */
function argumentTokens(slot: ArgumentSlot, value: unknown): Lowering<string | string[]> {
  if (!slot.variadic) {
    const token = tokenOf(value);
    return token === undefined
      ? { issue: invocationPhrase('takesScalar') }
      : { occurrences: token };
  }
  const tokens = tokensOf(value);
  return tokens === undefined ? { issue: invocationPhrase('takesList') } : { occurrences: tokens };
}

/** Records the supplied value. Only an option that accepts CLI input records a spelling. */
function supplyOccurrence(read: Reading, occurrence: Lowered, spelling: string | undefined): void {
  const values = occurrence.option.global ? read.values.globals : read.values.locals;
  if (spelling !== undefined) {
    values.spellings.set(occurrence.option.name, spelling);
  }
  write(values, occurrence);
}

/**
 * Records each occurrence one option's value lowered to, or the issue against its declaration when
 * no token spells the value.
 */
function supplyOption(read: Reading, forms: NamedOption, value: unknown): void {
  const lowered = optionOccurrences(forms.entries, value);
  const { input } = forms;
  if (!('issue' in lowered)) {
    for (const occurrence of lowered.occurrences) {
      supplyOccurrence(read, occurrence, forms.reported);
    }
  } else {
    read.unlowered.set(input, lowered.issue);
  }
}

/**
 * Binds one argument's value to its slot, an empty list binding nothing, or records the issue
 * against its declaration when no token spells the value.
 */
function supplyArgument(read: Reading, slot: ArgumentSlot, value: unknown): void {
  const lowered = argumentTokens(slot, value);
  if ('issue' in lowered) {
    read.unlowered.set(slot.input, lowered.issue);
  } else if (lowered.occurrences.length > 0) {
    read.args.set(slot.input, lowered.occurrences);
  }
}

/**
 * Each `options` key read against the routed Command's inputs by public name. A key the Command
 * does not hold, or that names an excluded option, is the unknown option, held as argv holds one,
 * and the first held fault wins.
 */
function lowerOptions(read: Reading, entries: NamedCall['options']): void {
  for (const [name, value] of entries) {
    const forms = formsOf(read, name);
    if (forms === undefined || read.excluded.has(name)) {
      read.fault ??= unknownOptionName(name);
    } else {
      supplyOption(read, forms, value);
    }
  }
}

/** Each `exclude` name the routed Command does not hold is the unknown option. */
function checkExcluded(read: Reading, names: NamedCall['exclude']): void {
  for (const name of names) {
    if (formsOf(read, name) === undefined) {
      read.fault ??= unknownOptionName(name);
    }
  }
}

/**
 * Each `args` key bound to the slot its name declares, so a value never shifts into another
 * argument's slot. A key the routed Command does not declare is the unexpected argument, which
 * names the key.
 */
function lowerArguments(read: Reading, entries: NamedCall['args']): void {
  const { command, path } = read;
  for (const [name, value] of entries) {
    const slot = command.arguments.find((candidate) => candidate.input.name === name);
    if (slot) {
      supplyArgument(read, slot, value);
    } else {
      read.fault ??= undeclaredArgument(path, command.arguments.length, name);
    }
  }
}

/** A named tail on a Command without the mode ranks after every other unknown name. */
function checkPassthrough(read: Reading, passthrough: readonly string[]): void {
  if (read.command.passthrough === undefined && passthrough.length > 0) {
    read.fault ??= declaredNoPassthrough(read.path, read.command.arguments.length, passthrough);
  }
}

/**
 * An invocation by name read into the result the parser produces for argv words: routing by path,
 * then each value lowered to the tokens a command line would give, once, with no argv text built.
 * The first held fault is the first in the order `options` keys, then `exclude` names, then `args`
 * keys arrive. An unknown Command stops it, and nothing is lowered.
 */
function lowerInvocation(
  graph: BuiltGraph,
  call: NamedCall,
  walked: (path: readonly string[]) => void,
): Routed {
  const route = routeByName(graph, call.path, walked);
  return 'unknown' in route ? route : lowerRouted(graph, call, route);
}

/** The values of an invocation by name whose path routed to a Command, lowered against its table. */
function lowerRouted(
  graph: BuiltGraph,
  call: NamedCall,
  route: { command: BuiltCommand; path: string[] },
): ParsedInvocation {
  const { command, path } = route;
  const read: Reading = {
    args: new Map(),
    command,
    excluded: new Set(call.exclude),
    fault: undefined,
    graph,
    path,
    unlowered: new Map(),
    values: { globals: emptyValues(), locals: emptyValues() },
  };
  lowerOptions(read, call.options);
  checkExcluded(read, call.exclude);
  lowerArguments(read, call.args);
  checkPassthrough(read, call.passthrough);
  const args: BoundArguments = read.args;
  return {
    args,
    callerInput: call.callerInput,
    command,
    escapable: undefined,
    excluded: read.excluded,
    fault: read.fault,
    // A value no token spells is an input problem, never a faulted occurrence.
    faulted: new Set(),
    globalFault: false,
    passthrough: command.passthrough ? [...call.passthrough] : [],
    path,
    unlowered: read.unlowered,
    values: read.values,
  };
}

export type { NamedCall };
export { lowerInvocation };
