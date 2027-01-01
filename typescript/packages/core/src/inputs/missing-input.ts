import { registerRule } from '../diagnostics/diagnostic-text.js';
import { DeclarationError, InputError } from '../failures/errors.js';
import { quoted } from '../failures/wording.js';
import type { Host } from '../host/types.js';
import { reportedSpelling } from '../inspection/inspect.js';
import type { OptionNode } from '../inspection/inspect.js';
import type { ActionContext } from '../invocation/types.js';
import type { OptionFix } from './messages.js';
import { inputPhrase } from './phrases.js';

/** Hosts belong to one invocation, so naming stays private while the action context is copied. */
const missingInput = registerRule('@loomcli/core/missing-input-name', {
  explanation: 'A missing input names a local option or an argument of the routed Command.',
  headline: 'Unknown missing input',
});

const named = new WeakSet<Host>();
const configured = new WeakMap<Host, ReadonlySet<string>>();

function rememberInputNames(
  host: Host,
  invokedBy: 'argv' | 'name',
  bindings: ReadonlySet<string>,
): void {
  if (bindings.size > 0) {
    configured.set(host, bindings);
  }
  if (invokedBy === 'name') {
    named.add(host);
  }
}

/** The parts of an action's context a missing-input failure reads. */
type MissingContext = Pick<ActionContext<unknown>, 'command' | 'host' | 'interactive'> &
  Partial<Pick<ActionContext<unknown>, 'ownOption' | 'supplied'>>;

/**
 * Whether another owner's option holds a name the action's own option gave up. It reads `supplied`,
 * which a test may leave unstated, so it is asked only where the option found is not the action's.
 */
function isReleased({ supplied }: MissingContext, input: string): boolean {
  return supplied !== undefined && !Object.hasOwn(supplied.options, input);
}

/**
 * The routed Command's local option an action reads by one name. An option the application removed
 * has no node and no key in `supplied`, so another owner's option of its name is never the answer.
 */
function localOption(context: MissingContext, input: string): OptionNode {
  const { ownOption } = context;
  // A context built by hand may have no ownOption, and then the option is found by its public name.
  const own = ownOption?.(input)?.name;
  const found = context.command.options.find((entry) => entry.name === (own ?? input));
  const option =
    found !== undefined &&
    own === undefined &&
    ownOption !== undefined &&
    isReleased(context, input)
      ? undefined
      : found;
  if (option === undefined) {
    throw new DeclarationError(missingInput, {
      correction: 'Supply the name of a local option of the routed Command.',
      findings: [],
      sentence: `missingInputError() received option ${quoted(input)}, which ${context.command.name === null ? 'the root Command' : `Command ${quoted(context.command.name)}`} does not declare.`,
    });
  }
  return option;
}

/**
 * Builds the ordinary missing-option failure for an action-owned question. `input` is the name the
 * action reads the option by, and the failure names the option as the operator knows it.
 *
 * @example
 * ```ts
 * import { Command, missingInputError } from '@loomcli/core';
 *
 * export const deploy = new Command('deploy')
 *   .option('target', { type: 'string', description: 'Where to deploy.' })
 *   .action((context) => {
 *     if (context.options.target === undefined) {
 *       throw missingInputError(context, 'target');
 *     }
 *     context.out.print(`Deploying to ${context.options.target}`);
 *   });
 * ```
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/interaction.md
 * @public
 */
function missingInputError(
  context: Pick<ActionContext<unknown>, 'command' | 'host' | 'interactive'> &
    Partial<Pick<ActionContext<unknown>, 'ownOption' | 'supplied'>>,
  input: string | { argument: string },
): InputError {
  if (typeof input !== 'string') {
    return missingArgument(context, input.argument);
  }
  const option = localOption(context, input);
  const spelling = named.has(context.host) ? option.name : reportedSpelling(option);
  const forms =
    option.type === 'boolean'
      ? [
          option.long,
          option.negative,
          ...(option.long === null && option.negative === null ? [option.short] : []),
        ].filter((form) => form !== null)
      : [];
  const valueFix: OptionFix =
    option.type === 'string'
      ? { arity: option.arity ?? undefined, collected: option.multiple, kind: 'values' }
      : { kind: 'value' };
  const fix: OptionFix =
    !named.has(context.host) && forms.length > 0
      ? { kind: 'spellings', spellings: forms }
      : valueFix;
  return new InputError(
    option.cli === false
      ? inputPhrase(
          'requiredHostOption',
          { kind: 'option', spelling },
          option.env[0],
          configured.get(context.host)?.has(option.name) === true,
        )
      : inputPhrase('requiredOption', { kind: 'option', spelling }, !context.interactive, fix),
    [
      {
        input: { global: false, kind: 'option', name: option.name },
        reason: 'missing',
        spelling,
      },
    ],
  );
}

function missingArgument(
  context: Pick<ActionContext<unknown>, 'command' | 'host' | 'interactive'>,
  name: string,
): InputError {
  const argument = context.command.arguments.find((entry) => entry.name === name);
  if (argument === undefined) {
    throw new DeclarationError(missingInput, {
      correction: 'Supply the name of an argument of the routed Command.',
      findings: [],
      sentence: `missingInputError() received argument ${quoted(name)}, which ${context.command.name === null ? 'the root Command' : `Command ${quoted(context.command.name)}`} does not declare.`,
    });
  }
  return new InputError(
    inputPhrase('requiredArgument', name, argument.variadic, !context.interactive),
    [{ input: { global: false, kind: 'argument', name }, reason: 'missing', spelling: name }],
  );
}

export { missingInputError, rememberInputNames };
