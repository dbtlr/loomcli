import { registerRule } from '../diagnostics/diagnostic-text.js';
import { DeclarationError } from '../failures/errors.js';
import { commandSentence, quoted } from '../failures/wording.js';
import { envNames } from '../inputs/bindings.js';
import type { OptionInput } from '../inputs/declarations.js';
import { membersOf, requiresPresence } from '../inputs/option-groups.js';
import type { OptionGroup } from '../inputs/option-groups.js';
import { installedSource } from '../inputs/sources.js';
import { carriesBinding } from '../plugins/extension.js';
import { inputFinding, optionsOf } from './inputs.js';
import type { Declared } from './state.js';
import type { BuildContext } from './types.js';

const withoutSource = registerRule('@loomcli/core/option-without-source', {
  explanation:
    'A required option or option group must have a way to receive a value when the Command runs from the command line.',
  headline: 'Option has no source',
});

/**
 * Refuses a required option or group no command line could satisfy, and answers every option the
 * installed configuration source can supply. A default never satisfies a presence rule. Only an
 * installed source can supply its binding.
 */
function checkOptionSources(command: Declared, context: BuildContext): ReadonlySet<string> {
  const { configured, unavailable } = sourcesOf(optionsOf(command.inputs), context);
  if (unavailable.size > 0) {
    checkRequirements(command, context.path, unavailable);
  }
  return configured;
}

function checkRequirements(
  command: Declared,
  path: readonly string[],
  unavailable: ReadonlyMap<string, OptionInput>,
): void {
  const fail = (names: readonly string[], rule: string) => {
    const missing = names.flatMap((name) => unavailable.get(name) ?? []);
    throw new DeclarationError(withoutSource, {
      correction: 'Enable CLI input or bind an environment variable or configuration key.',
      findings: missing.map((input) => inputFinding(path, input)),
      sentence: `${commandSentence(command.name)} cannot satisfy ${rule} because no source supplies ${missing.map(({ name }) => quoted(name)).join(', ')}.`,
    });
  };
  const required = [...unavailable.values()].find(requiresPresence);
  if (required) {
    fail([required.name], 'a required option');
  }
  const group = command.optionGroups.find((entry) => impossible(entry, unavailable));
  if (group) {
    fail(membersOf(group), group.kind);
  }
}

/** The options a configuration key can supply, and those without CLI input that nothing supplies. */
function sourcesOf(options: readonly OptionInput[], context: BuildContext) {
  const binding = installedSource(context.plugins)?.source.binding;
  const configured = new Set<string>();
  const unavailable = new Map<string, OptionInput>();
  for (const input of options) {
    if (binding !== undefined && carriesBinding(context.extensions.get(input), binding)) {
      configured.add(input.name);
    } else if (input.config.cli === false && envNames(input.config).length === 0) {
      unavailable.set(input.name, input);
    }
  }
  return { configured, unavailable };
}

/** A requirement with an unreachable trigger imposes no obligation on a CLI run. */
function impossible(group: OptionGroup, unavailable: ReadonlyMap<string, OptionInput>): boolean {
  const missing = (name: string) => unavailable.has(name);
  switch (group.kind) {
    case 'oneRequired': {
      return group.options.every(missing);
    }
    case 'requiredTogether': {
      return group.options.some(missing) && !group.options.every(missing);
    }
    case 'requires': {
      return !missing(group.option) && group.requires.some(missing);
    }
    default: {
      return false;
    }
  }
}

export { checkOptionSources };
