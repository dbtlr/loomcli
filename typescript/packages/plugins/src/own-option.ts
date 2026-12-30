/*
 * How a first-party plugin names its own options as the application installed them: a sentence
 * about an option of the running Command, and a command line that runs any of the plugin's
 * Commands. Both read the option's node through `ownOption`, so an application's edit is followed.
 */
import { reportedSpelling } from '@loomcli/core';
import type { CommandGraph, CommandNode, OptionNode } from '@loomcli/core';

/** Finds the node of one of the plugin's options, by the name the plugin declares. */
type OwnOption = (name: string, command?: CommandNode) => OptionNode | null;

/** How a problem names one of the plugin's options: its public name, and what a sentence prints. */
interface NamedOption {
  readonly name: string;
  readonly spelling: string;
}

/**
 * One of the plugin's options as the application named it: by its spelling, or, in an invocation by
 * name, by its public name, as core names an option there.
 */
function namedOption(
  scene: { readonly invokedBy: 'argv' | 'name'; readonly ownOption: OwnOption },
  declared: string,
): NamedOption {
  const node = scene.ownOption(declared);
  const name = node?.name ?? declared;
  if (scene.invokedBy === 'name') {
    return { name, spelling: name };
  }
  return { name, spelling: node === null ? `--${declared}` : reportedSpelling(node) };
}

/** The Command at a path the plugin declares, whose names no edit changes. */
function commandAt(graph: CommandGraph, path: readonly string[]): CommandNode | undefined {
  let node: CommandNode | undefined = graph.root;
  for (const name of path) {
    node = node?.children.find((child) => child.name === name);
  }
  return node;
}

/** What a plugin Command's action says about the plugin's options. */
interface OwnSpellings {
  /** An option of the running Command, as a sentence names it. */
  readonly named: (declared: string) => NamedOption;
  /** An option of the plugin Command at `path`, as a command line types it. */
  readonly typed: (path: readonly string[], declared: string) => string;
}

/**
 * The spellings of one run of a plugin Command, read from its action context. An action context does
 * not say whether the run was invoked by name, so a sentence here always holds the spelling.
 */
function ownSpellings({
  graph,
  ownOption,
}: {
  readonly graph: CommandGraph;
  readonly ownOption: OwnOption;
}): OwnSpellings {
  // The plugin declares the option on the Command, and an edit renames it and never removes it.
  const spelled = (declared: string, command?: CommandNode) => {
    const node = ownOption(declared, command);
    return node === null
      ? { name: declared, spelling: `--${declared}` }
      : { name: node.name, spelling: reportedSpelling(node) };
  };
  return {
    named: (declared) => spelled(declared),
    typed: (path, declared) => spelled(declared, commandAt(graph, path)).spelling,
  };
}

export { namedOption, ownSpellings };
export type { NamedOption, OwnOption, OwnSpellings };
