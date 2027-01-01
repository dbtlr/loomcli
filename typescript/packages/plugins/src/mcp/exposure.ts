import { readExtension } from '@loomcli/core';
import type { CommandGraph, CommandNode, OptionNode } from '@loomcli/core';

import { completionInput } from '../completion/extension.js';
import { helpInput } from '../help/extension.js';
import { mcpArgument, mcpInput } from './extension.js';
import type { McpExposure } from './extension.js';

/* Who may supply an option of a tool: its caller, the host alone, or nobody in any call. */

/** What an option's `mcpInput` values say together, which every rule of a tool's inputs reads. */
interface InputFacts {
  /** The last description, unless a later value excludes the option. */
  readonly description: string | undefined;
  /** Whether any value excludes the option from every tool. */
  readonly excluded: boolean;
  /** The last exposure stated, unless a later value excludes the option. */
  readonly exposure: McpExposure;
}

/**
 * Folds the option's `mcpInput` values, its declaration's and then each edit's, into one result. The
 * last description and the last exposure win, each on its own. An exclusion holds whatever follows,
 * and sets aside what was stated before it, so an exposure that remains beside it was stated later.
 */
function inputFacts(option: OptionNode): InputFacts {
  let facts: InputFacts = { description: undefined, excluded: false, exposure: 'inherit' };
  for (const { description, exclude, exposure } of readExtension(option, mcpInput)) {
    facts =
      exclude === true
        ? { description: undefined, excluded: true, exposure: 'inherit' }
        : {
            description: description ?? facts.description,
            excluded: facts.excluded,
            exposure: exposure ?? facts.exposure,
          };
  }
  return facts;
}

/** Whether the author excluded the option from every tool with `mcpInput({ exclude: true })`. */
function excluded(option: OptionNode): boolean {
  return inputFacts(option).excluded;
}

/** Whether a tool lists the option, so a call may name it. */
function exposed(option: OptionNode): boolean {
  const facts = inputFacts(option);
  if (option.hidden || option.control || facts.excluded) {
    return false;
  }
  return facts.exposure === 'inherit' ? option.cli !== false : facts.exposure === 'allow';
}

/** Every option a run of the Command reads: its local options, then the global ones. */
function optionsOf(graph: CommandGraph, command: CommandNode): readonly OptionNode[] {
  return [...command.options, ...graph.globals];
}

/** Every option the Command's tool leaves out of a call: its excluded local options and every excluded global option. */
function excludedNames(graph: CommandGraph, command: CommandNode): readonly string[] {
  return optionsOf(graph, command)
    .filter(excluded)
    .map(({ name }) => name);
}

/**
 * Who can supply a missing option of a call, by name, where it differs from what the option's CLI
 * input says: `false` for an option an operator types and the tool does not list, and `true` for one
 * the tool lists and no operator types. An excluded option has no part in the call.
 */
function callerInput(
  graph: CommandGraph,
  command: CommandNode,
): readonly (readonly [name: string, caller: boolean])[] {
  return optionsOf(graph, command).flatMap((option) => {
    const listed = exposed(option);
    const typed = option.cli !== false;
    return excluded(option) || listed === typed ? [] : [[option.name, listed] as const];
  });
}

/**
 * Whether a call must supply the option: a string or content option that is required, a content
 * option with a positive minimum included, or that is required when the run is not interactive,
 * which a tool call never is.
 */
function requiredInCall(option: OptionNode): boolean {
  return (
    (option.type === 'string' || option.type === 'content') &&
    (option.required || option.requiredWhen === 'non-interactive')
  );
}

/** The extensions that say how an option is shown or completed, and never where its value comes from. */
const unbinding: ReadonlySet<string> = new Set([
  mcpInput.identity,
  mcpArgument.identity,
  helpInput.identity,
  completionInput.identity,
]);

/**
 * Whether a source of the server might supply the option. Beside a configuration source, any other
 * extension might bind a key, which only the source knows.
 */
function maybeSourced(graph: CommandGraph, option: OptionNode): boolean {
  const [variable] = option.env;
  return (
    variable !== undefined ||
    (graph.configuration !== null &&
      Object.keys(option.extensions).some((identity) => !unbinding.has(identity)))
  );
}

/** What keeps an option from every call of a tool: its exclusion, its denial, or its lack of CLI input. */
type Closure = 'denied' | 'excluded' | 'untyped';

/**
 * What keeps the option from every call of the Command's tool, or `undefined` for one a call can
 * hold: the tool's caller or a source might supply it. A hidden or a control option the author did
 * not exclude stays a rule the run checks.
 */
function closureOf(graph: CommandGraph, option: OptionNode): Closure | undefined {
  const facts = inputFacts(option);
  if (facts.excluded) {
    return 'excluded';
  }
  if (option.hidden || option.control || exposed(option) || maybeSourced(graph, option)) {
    return undefined;
  }
  return facts.exposure === 'deny' ? 'denied' : 'untyped';
}

export {
  callerInput,
  closureOf,
  excluded,
  excludedNames,
  exposed,
  inputFacts,
  optionsOf,
  requiredInCall,
};
export type { Closure };
