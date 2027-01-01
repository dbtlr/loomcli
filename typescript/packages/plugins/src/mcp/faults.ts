import { DeclarationError } from '@loomcli/core';
import type {
  CommandGraph,
  CommandNode,
  GraphBuiltHook,
  OptionGroup,
  OptionNode,
} from '@loomcli/core';

import {
  mcpExposureConflict,
  mcpPropertyNameTaken,
  mcpRequiredInputExcluded,
  mcpToolNameTaken,
  mcpToolNeedsTerminal,
  mcpToolViewNotDeclared,
  mcpToolWithoutAction,
} from '../rules.js';
import { closureOf, inputFacts, optionsOf, requiredInCall } from './exposure.js';
import type { Closure } from './exposure.js';
import { propertiesOf, toolEntries } from './tools.js';
import type { Property } from './tools.js';

/** A Command as a sentence that opens with it names it: its quoted path, or the root Command. */
function opening(command: CommandNode): string {
  const [first] = command.path;
  return first === undefined ? 'The root Command' : `Command "${command.path.join(' ')}"`;
}

/**
 * The pair of Commands in a name collision, the earlier in graph order first. The root comes first
 * in graph order, so only the earlier can be the root, when a child is named like the application.
 */
function pair(earlier: CommandNode, later: CommandNode): string {
  const [first] = earlier.path;
  if (first === undefined) {
    return `The root Command and Command "${later.path.join(' ')}"`;
  }
  return `Commands "${earlier.path.join(' ')}" and "${later.path.join(' ')}"`;
}

/** An option as a sentence names it, a global option included. */
function optionSubject(node: OptionNode, global: boolean): string {
  return `${global ? 'global option' : 'option'} "${node.name}"`;
}

/** The first argument and listed option that share a name, if any. */
function sharedName(properties: readonly Property[]) {
  for (const argument of properties) {
    if (argument.kind === 'argument') {
      const option = properties.find(
        (each) => each.kind === 'option' && each.node.name === argument.node.name,
      );
      if (option?.kind === 'option') {
        return { argument, option };
      }
    }
  }
  return undefined;
}

/** The fault, if any, of one opted-in Command's inputs. */
function propertyFault(graph: CommandGraph, command: CommandNode): DeclarationError | undefined {
  const shared = sharedName(propertiesOf(graph, command));
  if (shared === undefined) {
    return undefined;
  }
  return new DeclarationError(mcpPropertyNameTaken, {
    correction: 'Rename one of them, or remove mcpCommand.',
    sentence: `${opening(command)} declares argument "${shared.argument.node.name}" and ${optionSubject(shared.option.node, shared.option.global)}, which one MCP tool lists under one name.`,
  });
}

/**
 * The fault, if any, of an option whose exposure promises a tool's caller an input no tool can list:
 * one the author allows after excluding it, or allows while it is hidden or a control option.
 */
function exposureFault(graph: CommandGraph, command: CommandNode): DeclarationError | undefined {
  const option = optionsOf(graph, command).find(
    (each) =>
      inputFacts(each).exposure === 'allow' &&
      (inputFacts(each).excluded || each.hidden || each.control),
  );
  if (option === undefined) {
    return undefined;
  }
  const subject = optionSubject(option, graph.globals.includes(option));
  if (inputFacts(option).excluded) {
    return new DeclarationError(mcpExposureConflict, {
      correction: 'Remove exclude from its mcpInput value, or remove the exposure stated after it.',
      sentence: `${opening(command)} excludes ${subject} from its MCP tool and then allows it to callers of the tool.`,
    });
  }
  const allows = `${opening(command)} allows ${subject} to callers of its MCP tool`;
  return option.hidden
    ? new DeclarationError(mcpExposureConflict, {
        correction:
          'Remove hidden from the option, or remove the exposure from its mcpInput value.',
        sentence: `${allows} and hides it.`,
      })
    : new DeclarationError(mcpExposureConflict, {
        correction:
          'Remove control from the option, or remove the exposure from its mcpInput value.',
        sentence: `${allows} and makes it a control option.`,
      });
}

/** What keeps options from every call, as the clause that follows what the Command requires. */
function closes(closure: Closure, options: string): string {
  switch (closure) {
    case 'excluded': {
      return `excludes ${options} from its MCP tool`;
    }
    case 'denied': {
      return `denies ${options} to callers of its MCP tool`;
    }
    case 'untyped': {
      return `gives ${options} no CLI input`;
    }
    default: {
      const exhaustive: never = closure;
      return exhaustive;
    }
  }
}

/** The fault of an option every call needs and no call can hold. */
function unsuppliedFault(
  command: CommandNode,
  option: OptionNode,
  closure: Closure,
): DeclarationError {
  const requires = `${opening(command)} requires option "${option.name}"`;
  return closure === 'excluded'
    ? new DeclarationError(mcpRequiredInputExcluded, {
        correction: 'Make the option optional, or remove exclude from its mcpInput value.',
        sentence: `${requires} and excludes it from its MCP tool, which leaves every call without a value.`,
      })
    : new DeclarationError(mcpRequiredInputExcluded, {
        correction: "Make the option optional, bind a source, or let the tool's caller supply it.",
        sentence: `${requires} and ${closes(closure, 'it')}, and no source supplies it, which leaves every call without a value.`,
      });
}

/** The fault, if any, of a required local option that no call of the tool can hold. */
function requiredFault(graph: CommandGraph, command: CommandNode): DeclarationError | undefined {
  for (const option of command.options.filter(requiredInCall)) {
    const closure = closureOf(graph, option);
    if (closure !== undefined) {
      return unsuppliedFault(command, option, closure);
    }
  }
  return undefined;
}

/** One name takes the singular noun. */
const singleName = 1;

/** Two names join with `and` alone. */
const pairSize = 2;

/** Option names joined for a sentence: `"a"`, `"a" and "b"`, or `"a", "b", and "c"`. */
function namesOf(names: readonly string[]): string {
  const quoted = names.map((name) => `"${name}"`);
  if (quoted.length <= pairSize) {
    return quoted.join(' and ');
  }
  const last = quoted.pop() ?? '';
  return `${quoted.join(', ')}, and ${last}`;
}

/** The declared options the names name, in their order. */
function nodesOf(command: CommandNode, names: readonly string[]): OptionNode[] {
  return names.flatMap((name) => {
    const option = command.options.find((each) => each.name === name);
    return option === undefined ? [] : [option];
  });
}

/** An option of a group, with what keeps it from every call, if anything does. */
interface Member {
  readonly option: OptionNode;
  readonly closure: Closure | undefined;
}

/** A group's option that no call of the tool can hold. */
interface ClosedMember extends Member {
  readonly closure: Closure;
}

/** Whether no call of the tool can hold the option. */
function isClosed(member: Member): member is ClosedMember {
  return member.closure !== undefined;
}

/** The declared options the names name, in their order, each with what keeps it from every call. */
function membersOf(
  graph: CommandGraph,
  command: CommandNode,
  names: readonly string[],
): readonly Member[] {
  return nodesOf(command, names).map((option) => ({ closure: closureOf(graph, option), option }));
}

/**
 * The fault, if any, of a requirement whose option a call can hold while it can never hold an option
 * the requirement needs, so every call that supplies the option fails. A hidden option the tool does
 * not list is still filled from the server's sources, so a call can hold it. The sentence names
 * every needed option and the first one no call can hold.
 */
function requirementFault(
  graph: CommandGraph,
  command: CommandNode,
  group: Extract<OptionGroup, { readonly kind: 'requires' }>,
): DeclarationError | undefined {
  const [trigger] = membersOf(graph, command, [group.option]);
  const firstLeft = membersOf(graph, command, group.requires).find(isClosed);
  if (trigger === undefined || isClosed(trigger) || firstLeft === undefined) {
    return undefined;
  }
  const { closure } = firstLeft;
  const { name } = trigger.option;
  const left = `"${firstLeft.option.name}"`;
  const noun = group.requires.length === singleName ? 'option' : 'options';
  const requires = `${opening(command)} makes option "${name}" require ${noun} ${namesOf(group.requires)} and ${closes(closure, left)}`;
  return closure === 'excluded'
    ? new DeclarationError(mcpRequiredInputExcluded, {
        correction: `Exclude "${name}" from the tool as well, or remove exclude from the mcpInput value of ${left}.`,
        sentence: `${requires}, so a call that supplies "${name}" always fails.`,
      })
    : new DeclarationError(mcpRequiredInputExcluded, {
        correction: `Bind a source for ${left}, or let the tool's caller supply it.`,
        sentence: `${requires}, and no source supplies it, so a call that supplies "${name}" always fails.`,
      });
}

/** Each way the options are kept from every call, in their order, with the options it keeps. */
function closuresOf(members: readonly ClosedMember[]): readonly string[] {
  const names = new Map<Closure, string[]>();
  for (const { closure, option } of members) {
    names.set(closure, [...(names.get(closure) ?? []), option.name]);
  }
  return [...names].map(([closure, closed]) => closes(closure, namesOf(closed)));
}

/**
 * The fault of a `oneRequired` group whose every member is kept from every call. A group an edit
 * reduced to one option requires that option.
 */
function oneRequiredFault(
  command: CommandNode,
  members: readonly ClosedMember[],
): DeclarationError | undefined {
  const [only] = members;
  if (only === undefined) {
    return undefined;
  }
  if (members.length === singleName) {
    return unsuppliedFault(command, only.option, only.closure);
  }
  const names = namesOf(members.map(({ option }) => option.name));
  const requires = `${opening(command)} requires one of options ${names}`;
  return members.every(({ closure }) => closure === 'excluded')
    ? new DeclarationError(mcpRequiredInputExcluded, {
        correction: 'Remove exclude from the mcpInput value of one of them.',
        sentence: `${requires} and excludes every one from its MCP tool, which leaves every call without a value.`,
      })
    : new DeclarationError(mcpRequiredInputExcluded, {
        correction: "Bind a source for one of them, or let the tool's caller supply it.",
        sentence: `${[requires, ...closuresOf(members)].join(', ')}, and no source supplies them, which leaves every call without a value.`,
      });
}

/** The fault, if any, of a `requiredTogether` group that keeps some members from every call, and not all. */
function togetherFault(
  command: CommandNode,
  members: readonly Member[],
): DeclarationError | undefined {
  const left = members.filter(isClosed);
  const [firstLeft] = left;
  if (firstLeft === undefined || left.length === members.length) {
    return undefined;
  }
  const { closure } = firstLeft;
  const name = `"${firstLeft.option.name}"`;
  const names = namesOf(members.map(({ option }) => option.name));
  const requires = `${opening(command)} requires options ${names} together and ${closes(closure, name)}`;
  return closure === 'excluded'
    ? new DeclarationError(mcpRequiredInputExcluded, {
        correction: 'Exclude every option of the group from the tool, or none.',
        sentence: `${requires}, so a call that supplies the rest always fails.`,
      })
    : new DeclarationError(mcpRequiredInputExcluded, {
        correction: `Bind a source for ${name}, or let the tool's caller supply it.`,
        sentence: `${requires}, and no source supplies it, so a call that supplies the rest always fails.`,
      });
}

/** The fault, if any, of a group over all its members that no tool call can satisfy. */
function memberGroupFault(
  graph: CommandGraph,
  command: CommandNode,
  group: Exclude<OptionGroup, { readonly kind: 'requires' }>,
): DeclarationError | undefined {
  const members = membersOf(graph, command, group.options);
  switch (group.kind) {
    case 'oneRequired': {
      return members.every(isClosed) ? oneRequiredFault(command, members) : undefined;
    }
    case 'requiredTogether': {
      return togetherFault(command, members);
    }
    default: {
      return undefined;
    }
  }
}

/** The fault, if any, of the first option group no tool call can satisfy, in declaration order. */
function groupFault(graph: CommandGraph, command: CommandNode): DeclarationError | undefined {
  for (const group of command.optionGroups) {
    const fault =
      group.kind === 'requires'
        ? requirementFault(graph, command, group)
        : memberGroupFault(graph, command, group);
    if (fault !== undefined) {
      return fault;
    }
  }
  return undefined;
}

/** The fault, if any, of one opted-in Command alone: a tool needs an action to run. */
function actionFault(command: CommandNode): DeclarationError | undefined {
  if (command.hasAction) {
    return undefined;
  }
  return new DeclarationError(mcpToolWithoutAction, {
    correction: 'Remove mcpCommand, or opt in the Commands under it.',
    sentence: `${opening(command)} carries mcpCommand and registers no action.`,
  });
}

/** The fault, if any, of an opted-in Command that needs a terminal, which no tool call has. */
function terminalFault(command: CommandNode): DeclarationError | undefined {
  if (!command.needsTerminal) {
    return undefined;
  }
  return new DeclarationError(mcpToolNeedsTerminal, {
    correction: 'Remove mcpCommand, or remove needsTerminal from the Command.',
    sentence: `${opening(command)} carries mcpCommand and needs a terminal, which no tool call has.`,
  });
}

/**
 * The fault, if any, of an opted-in Command whose mcpCommand value names a view its result does
 * not declare, or that names one and declares no result.
 */
function viewFault(command: CommandNode, view: string | undefined): DeclarationError | undefined {
  const { result } = command;
  if (view === undefined || result?.views.includes(view) === true) {
    return undefined;
  }
  if (result === null) {
    return new DeclarationError(mcpToolViewNotDeclared, {
      correction: 'Remove view from mcpCommand, or declare a result with that view.',
      sentence: `${opening(command)} names view "${view}" for its MCP tool and declares no result.`,
    });
  }
  const [first] = result.views;
  return new DeclarationError(mcpToolViewNotDeclared, {
    correction:
      first === undefined
        ? 'Remove view from mcpCommand, or declare a result with that view.'
        : `Name a view from ${result.views.join(', ')}, or remove view from mcpCommand.`,
    sentence: `${opening(command)} names view "${view}" for its MCP tool, which its result does not declare.`,
  });
}

/** The fault, if any, of a tool name an earlier opted-in Command already serves. */
function nameFault(earlier: CommandNode | undefined, command: CommandNode, name: string) {
  if (earlier === undefined) {
    return undefined;
  }
  return new DeclarationError(mcpToolNameTaken, {
    correction: 'Rename one Command, or remove mcpCommand from one of them.',
    sentence: `${pair(earlier, command)} both serve the MCP tool "${name}".`,
  });
}

/**
 * Judges the opted-in Commands of every build, a run that never serves a tool included: each has
 * an action and needs no terminal, no two give one tool name, no exposure promises an input the tool
 * cannot list, no tool lists an argument and an option under one name, no tool keeps a required local
 * option or what a group needs from every call, and a view the tool names is one its result declares.
 */
const judgeTools: GraphBuiltHook = (graph) => {
  const named = new Map<string, CommandNode>();
  for (const { command, name, view } of toolEntries(graph)) {
    const fault =
      actionFault(command) ??
      terminalFault(command) ??
      nameFault(named.get(name), command, name) ??
      exposureFault(graph, command) ??
      propertyFault(graph, command) ??
      requiredFault(graph, command) ??
      groupFault(graph, command) ??
      viewFault(command, view);
    if (fault !== undefined) {
      throw fault;
    }
    named.set(name, command);
  }
  return undefined;
};

export { judgeTools };
