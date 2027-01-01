import { authoredNameOf, declaredNameOf, isRemoved } from './declarations.js';
import type { InputDeclaration, OptionInput } from './declarations.js';

/**
 * One input a plugin contributed: a global option, an input its hook or its `localOptions` attached,
 * or an input one of its Commands declares, with the names the plugin's code knows it by. An
 * application's edit changes the input's public name and neither of these.
 */
interface OwnInput {
  /** The identity of the plugin that contributed the input. */
  readonly identity: string;
  /** The input under its public name. */
  readonly input: InputDeclaration;
  /** The name the plugin declares the input under. */
  readonly declared: string;
  /**
   * The name the action of a plugin's Command reads the input by: the name its set gave it on that
   * Command, and otherwise the declared name.
   */
  readonly authored: string;
}

/** The plugin that contributed each input of one graph, and nothing for an application's own. */
type Owners = ReadonlyMap<InputDeclaration, OwnInput>;

/**
 * Whose names one piece of code reads: a plugin's code by the declared names, the action of a
 * plugin's Command by the authored ones, and any other code, `undefined`, by the public ones.
 */
type NameReader =
  | { readonly identity: string; readonly names: 'authored' | 'declared' }
  | undefined;

/**
 * The inputs plugins contributed to one Command: what the hooks attached, and, on a plugin's
 * Command, what the Command declares. Where two of a plugin's options there share a key, or one
 * shares it with a global option of the plugin, the key alone would name both, so each option of
 * the Command goes by the name its call or set gave it. The global option keeps its own.
 */
function ownInputs(
  inputs: readonly InputDeclaration[],
  hooked: readonly OwnInput[],
  contributor: { identity: string; globals: readonly OptionInput[] } | undefined,
): OwnInput[] {
  if (contributor === undefined) {
    return [...hooked];
  }
  const { globals, identity } = contributor;
  const attached = new Set(hooked.map(({ input }) => input));
  const own = inputs
    .filter((input) => !attached.has(input))
    .map((input): OwnInput => {
      const authored = authoredNameOf(input);
      const declared = input.kind === 'option' ? declaredNameOf(input) : authored;
      return { authored, declared, identity, input };
    });
  const entries = [...own, ...hooked];
  const keyed = (entry: OwnInput) => entry.identity === identity && entry.input.kind === 'option';
  const keys = [
    ...globals.map(declaredNameOf),
    ...entries.filter(keyed).map(({ declared }) => declared),
  ];
  const shared = ({ declared }: OwnInput) => keys.indexOf(declared) !== keys.lastIndexOf(declared);
  return entries.map((entry) => {
    const { authored, declared, input } = entry;
    return {
      authored,
      declared: keyed(entry) && shared(entry) ? authored : declared,
      identity: entry.identity,
      input,
    };
  });
}

/** The name one reader's own code gives an input, or nothing where the input is not its own. */
function ownName(input: InputDeclaration, reader: NameReader, owners: Owners): string | undefined {
  if (reader === undefined) {
    return undefined;
  }
  const owner = owners.get(input);
  return owner?.identity === reader.identity ? owner[reader.names] : undefined;
}

/**
 * Each input beside the name one reader knows it by: its own inputs by its own names, and every
 * other by the public name. When both exist under one name, the reader's own input is meant, so the
 * other is left out. An option an edit removed is an input of its own plugin alone, and there it
 * still keeps another owner's option of its name out.
 */
function namedFor<Input extends InputDeclaration>(
  inputs: readonly Input[],
  reader: NameReader,
  owners: Owners,
): [name: string, input: Input][] {
  if (reader === undefined) {
    return inputs.filter((input) => !isRemoved(input)).map((input) => [input.name, input]);
  }
  const taken = new Set(
    inputs.flatMap((input) => {
      const name = ownName(input, reader, owners);
      return name === undefined ? [] : [`${input.kind} ${name}`];
    }),
  );
  return inputs.flatMap((input): [string, Input][] => {
    const own = ownName(input, reader, owners);
    if (own !== undefined) {
      return [[own, input]];
    }
    return isRemoved(input) || taken.has(`${input.kind} ${input.name}`)
      ? []
      : [[input.name, input]];
  });
}

/**
 * The inputs a reader may find supplied, each under the name it knows: those `namedFor` answers
 * without the options an edit removed, which nothing can supply.
 */
function suppliableFor<Input extends InputDeclaration>(
  inputs: readonly Input[],
  reader: NameReader,
  owners: Owners,
): [name: string, input: Input][] {
  return namedFor(inputs, reader, owners).filter(([, input]) => !isRemoved(input));
}

/** The option one reader calls its own by a name, or nothing where it contributed none. */
function ownOption<Input extends InputDeclaration>(
  inputs: readonly Input[],
  name: string,
  { owners, reader }: { owners: Owners; reader: NonNullable<NameReader> },
): Input | undefined {
  return inputs.find((input) => input.kind === 'option' && ownName(input, reader, owners) === name);
}

/** The reader a validator of one input is: the plugin that contributed the input, or nobody. */
function validatorReader(input: InputDeclaration, owners: Owners): NameReader {
  const owner = owners.get(input);
  return owner && { identity: owner.identity, names: 'declared' };
}

export type { NameReader, OwnInput, Owners };
export { namedFor, ownInputs, ownOption, suppliableFor, validatorReader };
