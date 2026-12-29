import type { BuiltGraph } from '../commands/build.js';
import type { BuiltCommand } from '../commands/types.js';
import { ownOption } from '../inputs/own-names.js';
import type { NameReader } from '../inputs/own-names.js';
import { graphMismatch, nodeAt } from '../inspection/inspect.js';
import type { CommandGraph, CommandNode, OptionNode } from '../inspection/inspect.js';

/** The built Command at one path of a graph, which the graph's own nodes prove is there. */
export function builtAt(graph: BuiltGraph, path: readonly string[]): BuiltCommand {
  let built = graph.root;
  for (const name of path) {
    const child = built.children.get(name);
    if (child === undefined) {
      throw graphMismatch(`The command "${path.join(' ')}" is not in the inspected graph.`);
    }
    built = child;
  }
  return built;
}

/** Where one lookup of a reader's own option starts: the graph, its nodes, and the Command reached. */
export interface OwnOptionScope {
  readonly graph: BuiltGraph;
  readonly inspected: () => CommandGraph;
  readonly path: readonly string[];
}

/**
 * The graph's node for one global option by the name its reader calls it, or `null` where the reader
 * has none: a plugin's own global option, or, for a reader that is no plugin, any global option by
 * its public name.
 */
export function ownGlobalNode(
  { graph, inspected }: Pick<OwnOptionScope, 'graph' | 'inspected'>,
  reader: NameReader,
  name: string,
): OptionNode | null {
  const { globals, owners } = graph;
  const input =
    reader === undefined
      ? globals.inputs.find((entry) => entry.name === name)
      : ownOption(globals.inputs, name, { owners, reader });
  // The contract answers null where the reader has no such option.
  // oxlint-disable-next-line unicorn/no-null
  return inspected().globals.find((option) => option.name === input?.name) ?? null;
}

/**
 * The `ownOption` one reader's context holds: the node of an option by the name the reader calls
 * it, a global option, or an option of the Command given, which is the one the run reached unless
 * the call names another. A plugin finds its own options alone, and a reader that is no plugin
 * finds any option by its public name.
 */
export function ownOptionReader(
  scope: OwnOptionScope,
  reader: NameReader,
): (name: string, command?: CommandNode) => OptionNode | null {
  return (name, command) => {
    const global = ownGlobalNode(scope, reader, name);
    if (global !== null) {
      return global;
    }
    const { graph, inspected } = scope;
    const node = command ?? nodeAt(inspected(), scope.path);
    const { inputs } = builtAt(graph, node.path);
    const input =
      reader === undefined
        ? inputs.find((entry) => entry.kind === 'option' && entry.name === name)
        : ownOption(inputs, name, { owners: graph.owners, reader });
    // The contract answers null where the reader has no such option.
    // oxlint-disable-next-line unicorn/no-null
    return node.options.find((option) => option.name === input?.name) ?? null;
  };
}
