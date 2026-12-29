import type { StandardSchemaV1 } from '@standard-schema/spec';

import { captureHost, settleTerminal, statedBackground } from '../host/host.js';
import type { ProcessHandle } from '../host/types.js';
import type { ActionContext } from '../invocation/types.js';
import type { InputIdentity, SuppliedInputs, ValidationContext } from './types.js';

/**
 * The `libraryOptions` key core writes its context under. It names the package that owns it.
 *
 * @example
 * ```ts
 * import { validationContextKey } from '@loomcli/core';
 * import type { StandardSchemaV1 } from '@loomcli/core';
 *
 * export function carriesCoreContext(options: StandardSchemaV1.Options | undefined): boolean {
 *   return options?.libraryOptions?.[validationContextKey] !== undefined;
 * }
 * ```
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/validation.md#validation-context
 * @public
 */
const validationContextKey = '@loomcli/core';

/**
 * Every context core has emitted. The accessor answers from this registry alone, so a value some
 * other caller wrote under the same key reads as no context, and the reading needs no assertion.
 */
const emitted = new WeakMap<object, ValidationContext>();

/** One linked input as its validator reads it, whatever name the action links it by. */
interface LinkedReading {
  readonly name: string;
  readonly publicName: string;
  readonly supplied: SuppliedInputs;
}

/** Finds the reading of one input by the name the action links it by, or nothing for no such input. */
type ReadLinked = (link: {
  kind: 'argument' | 'option';
  name: string;
}) => LinkedReading | undefined;

/**
 * How a question reads the inputs behind each `supplied` record core handed an action. The record
 * holds the action's names, and a validator reads its plugin's declared ones.
 */
const readings = new WeakMap<SuppliedInputs, ReadLinked>();

/** Records how a question linked to one of an action's inputs reads them for its validator. */
function rememberReading(supplied: SuppliedInputs, read: ReadLinked): void {
  readings.set(supplied, read);
}

/** The options of one schema call, with its context registered for the accessor to recognize. */
function schemaOptions(context: ValidationContext): StandardSchemaV1.Options {
  emitted.set(context, context);
  return { libraryOptions: { [validationContextKey]: context } };
}

/** One raw option value of the supplied record. */
type SuppliedOption = SuppliedInputs['options'][string];

/**
 * Whether a raw list holds a multiple arity option's tuples rather than single words. An empty list
 * holds neither, and copies alike either way.
 */
function holdsTuples(
  value: readonly string[] | readonly (readonly string[])[],
): value is readonly (readonly string[])[] {
  const entries: readonly unknown[] = value;
  return entries.every((entry) => Array.isArray(entry));
}

/** The copy a raw option value is handed out as, a list of tuples copied at both depths. */
function copiedOption(value: SuppliedOption): SuppliedOption {
  if (typeof value !== 'object') {
    return value;
  }
  return holdsTuples(value) ? value.map((words) => [...words]) : [...value];
}

/** A schema call gets its own raw-input copies, as invocation validators do. */
function copiedSupplied(supplied: SuppliedInputs): SuppliedInputs {
  const args = { ...supplied.args };
  const options = { ...supplied.options };
  for (const [name, value] of Object.entries(args)) {
    if (typeof value === 'object') {
      args[name] = [...value];
    }
  }
  for (const [name, value] of Object.entries(options)) {
    options[name] = copiedOption(value);
  }
  return { args, options };
}

function questionIdentity(question: {
  message: string;
  option?: string;
  argument?: string;
}): InputIdentity | { kind: 'question'; name: string; global: false } {
  if (question.option !== undefined) {
    return { global: false, kind: 'option', name: question.option };
  }
  if (question.argument !== undefined) {
    return { global: false, kind: 'argument', name: question.argument };
  }
  return { global: false, kind: 'question', name: question.message };
}

/**
 * The prompts library uses the same authenticated Standard Schema channel as input validation.
 *
 * @example
 * ```ts
 * import { Command, questionValidationOptions } from '@loomcli/core';
 *
 * import { targetSchema } from './schemas.js';
 *
 * export const deploy = new Command('deploy')
 *   .option('target', { type: 'string' })
 *   .action(async (context) => {
 *     const options = questionValidationOptions(context, {
 *       message: 'Where to deploy?',
 *       option: 'target',
 *     });
 *     const result = await targetSchema['~standard'].validate('staging', options);
 *     context.out.print(result.issues === undefined ? 'valid' : 'invalid');
 *   });
 * ```
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/validation.md#validation-context
 * @public
 */
function questionValidationOptions(
  context: Pick<ActionContext<unknown>, 'host' | 'command' | 'supplied'> & {
    readonly passthrough?: readonly string[];
  },
  question: { message: string } & (
    | { option?: string; argument?: never }
    | { argument: string; option?: never }
  ),
): StandardSchemaV1.Options {
  const input = questionIdentity(question);
  const { kind, name } = input;
  const linked =
    kind === 'argument' || kind === 'option'
      ? readings.get(context.supplied)?.({ kind, name })
      : undefined;
  return schemaOptions({
    command: [...context.command.path],
    host: context.host,
    input: linked === undefined ? input : { ...input, name: linked.name },
    passthrough: [...(context.passthrough ?? [])],
    phase: 'question',
    publicName: linked?.publicName ?? name,
    supplied: copiedSupplied(linked?.supplied ?? context.supplied),
  });
}

/**
 * A context a test builds outside a run: the default or the invocation phase, with its fields.
 *
 * @public
 */
type ValidationOptionsContext =
  | {
      readonly phase: 'default';
      readonly input: InputIdentity;
      /** The name an operator knows the input by, `input.name` when omitted. */
      readonly publicName?: string;
    }
  | {
      readonly phase: 'invocation';
      readonly input: InputIdentity;
      /** The name an operator knows the input by, `input.name` when omitted. */
      readonly publicName?: string;
      /** `[]` when omitted, the root. */
      readonly command?: readonly string[];
      /** `[]` when omitted. */
      readonly passthrough?: readonly string[];
      /** `{ args: {}, options: {} }` when omitted. */
      readonly supplied?: SuppliedInputs;
    };

/**
 * The application name the host capture looks up an installation record under. Outside a run no
 * Application names one, and only a compiled binary with a baked release asset reads the record,
 * so the empty name stands for none: the record it would find, `installation/install.json` right
 * under the base folder, belongs to no application. A test running from source reads no record.
 */
const noApplication = '';

/**
 * The Standard Schema options a run passes to a validator in the default or invocation phase,
 * built over a process handle, so a test calls one validator with no Application. The host is
 * captured as `run()` captures it at entry, and nothing a run adds later applies: no environment
 * preparation, and no background query, so the background is the one the handle's terminal states.
 * A handle a run would fail to capture throws the failure the run would report.
 *
 * @example
 * ```ts
 * import { processHandle, validationOptions } from '@loomcli/core';
 *
 * import { portSchema } from './schemas.js';
 *
 * const options = validationOptions(processHandle({ env: {} }), {
 *   input: { global: false, kind: 'option', name: 'port' },
 *   phase: 'default',
 * });
 * const result = await portSchema['~standard'].validate('8080', options);
 * ```
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/validation.md#validation-options-outside-a-run
 * @public
 */
function validationOptions(
  handle: ProcessHandle,
  context: ValidationOptionsContext,
): StandardSchemaV1.Options {
  const capture = captureHost(noApplication, handle, handle.stderr);
  if ('failure' in capture) {
    throw capture.failure;
  }
  const { host } = capture;
  settleTerminal(host.terminal, statedBackground(host.terminal));
  const input = { ...context.input };
  const publicName = context.publicName ?? input.name;
  if (context.phase === 'default') {
    return schemaOptions({ host, input, phase: 'default', publicName });
  }
  return schemaOptions({
    command: [...(context.command ?? [])],
    host,
    input,
    passthrough: [...(context.passthrough ?? [])],
    phase: 'invocation',
    publicName,
    supplied: copiedSupplied(context.supplied ?? { args: {}, options: {} }),
  });
}

/**
 * Reads the context core attached to a schema call, or undefined when another caller ran it.
 *
 * @example
 * ```ts
 * import { validationContext } from '@loomcli/core';
 * import type { StandardSchemaV1 } from '@loomcli/core';
 *
 * export const upper: StandardSchemaV1<string, string> = {
 *   '~standard': {
 *     validate(value, options) {
 *       const context = validationContext(options);
 *       if (typeof value !== 'string') {
 *         return { issues: [{ message: 'Expected a string.' }] };
 *       }
 *       return { value: context?.phase === 'default' ? value : value.toUpperCase() };
 *     },
 *     vendor: 'example',
 *     version: 1,
 *   },
 * };
 * ```
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/validation.md#validation-context
 * @public
 */
function validationContext(
  options: StandardSchemaV1.Options | undefined,
): ValidationContext | undefined {
  const carried: unknown = options?.libraryOptions?.[validationContextKey];
  return carried !== null && typeof carried === 'object' ? emitted.get(carried) : undefined;
}

export type { ValidationOptionsContext };
export {
  holdsTuples,
  questionValidationOptions,
  rememberReading,
  schemaOptions,
  validationContext,
  validationContextKey,
  validationOptions,
};
