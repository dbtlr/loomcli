import { registerRule } from '../diagnostics/diagnostic-text.js';
import { DeclarationError, InputError } from '../failures/errors.js';
import { quoted } from '../failures/wording.js';
import type { Host } from '../host/types.js';
import { reportedSpelling } from '../inspection/inspect.js';
import type { OptionNode } from '../inspection/inspect.js';
import type { ActionContext } from '../invocation/types.js';
import { callerSupplies } from './declarations.js';
import type { CallerInput } from './declarations.js';
import type { OptionFix } from './messages.js';
import { inputPhrase } from './phrases.js';

/** Hosts belong to one invocation, so naming stays private while the action context is copied. */
const missingInput = registerRule('@loomcli/core/missing-input-name', {
  explanation: 'A missing input names a local option or an argument of the routed Command.',
  headline: 'Unknown missing input',
});

/** What one run's missing-value sentences read beyond the option: how it was called and who supplies what. */
interface RunFacts {
  readonly callerInput: CallerInput;
  /** The options the installed configuration source can supply. */
  readonly configured: ReadonlySet<string>;
  readonly invokedBy: 'argv' | 'name';
}

const runs = new WeakMap<Host, RunFacts>();

/** A context built by hand, whose host no run made, reads as a command line with no configuration. */
const handBuilt: RunFacts = { callerInput: new Map(), configured: new Set(), invokedBy: 'argv' };

function rememberRun(host: Host, facts: RunFacts): void {
  runs.set(host, facts);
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
  const { callerInput, configured, invokedBy } = runs.get(context.host) ?? handBuilt;
  const spelling = invokedBy === 'name' ? option.name : reportedSpelling(option);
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
    invokedBy === 'argv' && forms.length > 0 ? { kind: 'spellings', spellings: forms } : valueFix;
  return new InputError(
    callerSupplies({ cli: option.cli, name: option.name }, callerInput)
      ? inputPhrase('requiredOption', { kind: 'option', spelling }, !context.interactive, fix)
      : inputPhrase(
          'requiredHostOption',
          { kind: 'option', spelling },
          option.env[0],
          configured.has(option.name),
        ),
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

export { missingInputError, rememberRun };
