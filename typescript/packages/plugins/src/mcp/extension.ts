import { extension } from '@loomcli/core';
import type { Extension, StandardSchemaV1 } from '@loomcli/core';
import {
  boolean,
  check,
  literal,
  never,
  object,
  optional,
  picklist,
  pipe,
  string,
  union,
} from 'valibot';

import { packageName } from '../constants.js';
import { exactFacts } from '../exact-facts.js';
import { proseRule } from '../lines.js';

/**
 * The MCP plugin's facts, as declarations alone. A Command opts in as a tool by carrying an
 * `mcpCommand` value, an input's `mcpInput` or `mcpArgument` value words its property for an agent,
 * and an option's `mcpInput` value also says who may supply it. They ship apart from the plugin's entry, so a Command library opts in without importing the
 * server, and they name no protocol type. Each descriptor's published schema is a Standard Schema
 * over the interface it names, so an author's type check loads no validation library's
 * declarations.
 */

/**
 * The hints a tool carries about its effects. The author owns them and Loom never verifies or
 * infers one, so an unset hint stays unset and the protocol's own default applies.
 *
 * @public
 */
interface McpAnnotations {
  /** Whether the tool may destroy data. Unset, the protocol default applies. */
  readonly destructive?: boolean | undefined;
  /**
   * Whether calling the tool again with the same input has no further effect. Unset, the protocol
   * default applies.
   */
  readonly idempotent?: boolean | undefined;
  /**
   * Whether the tool reaches beyond the application, such as the network. Unset, the protocol
   * default applies.
   */
  readonly openWorld?: boolean | undefined;
  /** Whether the tool changes nothing. Unset, the protocol default applies. */
  readonly readOnly?: boolean | undefined;
}

/**
 * The MCP plugin's facts on a Command that opts in as a tool: its description for an agent, prose
 * whose every line holds a character other than whitespace, its effect hints, and the view its
 * calls render when that is not the Command's piped view.
 *
 * @public
 */
interface McpCommandFacts {
  /** The tool's effect hints. */
  readonly annotations?: McpAnnotations | undefined;
  /** The tool's description for an agent. */
  readonly description?: string | undefined;
  /**
   * The name of a view the Command's result declares, which every call on the tool renders in
   * place of the Command's piped view. It changes the tool alone. A name the result does not
   * declare, or a name on a Command with no result, fails every build.
   */
  readonly view?: string | undefined;
}

/**
 * Whether a tool's caller may supply an option. `inherit` follows the option's CLI input, `allow`
 * lets the caller supply an option with no CLI input, and `deny` leaves an option to the server's
 * own sources. None of them changes the command line.
 *
 * @public
 */
type McpExposure = 'allow' | 'deny' | 'inherit';

/**
 * An option's facts for an agent: a description in place of its core description and who may supply
 * it, one of the two at least, or its exclusion from every tool, which stands alone.
 *
 * @public
 */
type McpInputFacts =
  | {
      readonly description: string;
      readonly exposure?: McpExposure | undefined;
      readonly exclude?: undefined;
    }
  | {
      readonly description?: undefined;
      readonly exposure: McpExposure;
      readonly exclude?: undefined;
    }
  | {
      readonly description?: undefined;
      readonly exposure?: undefined;
      readonly exclude: true;
    };

/**
 * An argument's facts for an agent: a description in place of its core description.
 *
 * @public
 */
interface McpArgumentFacts {
  /** The argument's description for an agent, in place of its core description. */
  readonly description: string;
}

const annotations = object({
  destructive: optional(boolean()),
  idempotent: optional(boolean()),
  openWorld: optional(boolean()),
  readOnly: optional(boolean()),
});

const prose = pipe(string(), check(proseRule.test, proseRule.message));

const exposure = picklist(['allow', 'deny', 'inherit']);

/** The value that describes an option, and may say who may supply it. */
const described = object({
  description: string(),
  exclude: optional(never()),
  exposure: optional(exposure),
});

/** The value that says who may supply an option and leaves its description alone. */
const exposing = object({
  description: optional(never()),
  exclude: optional(never()),
  exposure,
});

/** The value that excludes an option, which has no property to describe or expose. */
const excluding = object({
  description: optional(never()),
  exclude: literal(true),
  exposure: optional(never()),
});

const commandFactsSchema = object({
  annotations: optional(annotations),
  description: optional(prose),
  view: optional(string()),
});
const commandFacts = exactFacts<McpCommandFacts>()(commandFactsSchema);

const inputFactsSchema = union([described, exposing, excluding]);
const inputFacts = exactFacts<McpInputFacts>()(inputFactsSchema);

const argumentFactsSchema = object({
  description: string(),
});
const argumentFacts = exactFacts<McpArgumentFacts>()(argumentFactsSchema);

/**
 * Opts a Command in as a tool, with its description for an agent and its effect hints.
 *
 * @example
 * ```ts
 * import { Command } from '@loomcli/core';
 * import { mcpCommand } from '@loomcli/plugins/mcp/extension';
 *
 * export const get = new Command('get', {
 *   description: 'Read one value at a path.',
 *   extensions: [mcpCommand({ annotations: { openWorld: false, readOnly: true } })],
 * }).action(async () => {});
 * ```
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/plugins/mcp.md
 *
 * @public
 */
export const mcpCommand: Extension<
  'command',
  StandardSchemaV1<McpCommandFacts, McpCommandFacts>
> = extension(`${packageName}/mcp/command`, {
  schema: commandFacts,
  target: 'command',
});

/**
 * An option's description for an agent, in place of its core description, and who may supply it, or
 * its exclusion from every tool. A value that excludes an option holds nothing else, because an
 * excluded option has no property. The extension collects its values, so an option edit adds to what
 * the option's declaration says: the last description and the last exposure win, each on its own.
 * One declaration or one edit holds one value. A second value in the same `extensions` list replaces
 * the first whole, even a denial or an exclusion, so state both facts in one value.
 *
 * @example
 * ```ts
 * import { Command } from '@loomcli/core';
 * import { mcpInput } from '@loomcli/plugins/mcp/extension';
 *
 * export const get = new Command('get')
 *   .option('file', {
 *     extensions: [mcpInput({ description: 'The JSON document to read.' })],
 *     type: 'string',
 *   })
 *   .option('profile', {
 *     env: 'GET_PROFILE',
 *     extensions: [mcpInput({ exposure: 'deny' })],
 *     type: 'string',
 *   })
 *   .option('verbose', { extensions: [mcpInput({ exclude: true })], type: 'count' });
 * ```
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/plugins/mcp.md
 *
 * @public
 */
export const mcpInput: Extension<
  'option',
  StandardSchemaV1<McpInputFacts, McpInputFacts>,
  true
> = extension(`${packageName}/mcp/input`, {
  collect: true,
  schema: inputFacts,
  target: 'option',
});

/**
 * An argument's description for an agent, in place of its core description.
 *
 * @example
 * ```ts
 * import { Command } from '@loomcli/core';
 * import { mcpArgument } from '@loomcli/plugins/mcp/extension';
 *
 * export const get = new Command('get').argument('path', {
 *   extensions: [mcpArgument({ description: 'A dot-separated path from the document root.' })],
 *   required: true,
 * });
 * ```
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/plugins/mcp.md
 *
 * @public
 */
export const mcpArgument: Extension<
  'argument',
  StandardSchemaV1<McpArgumentFacts, McpArgumentFacts>
> = extension(`${packageName}/mcp/argument`, {
  schema: argumentFacts,
  target: 'argument',
});

export type { McpAnnotations, McpArgumentFacts, McpCommandFacts, McpExposure, McpInputFacts };

// The plugin pack's member of MessagePackages, which this entry's declarations load.
export type {} from '../registry.js';
