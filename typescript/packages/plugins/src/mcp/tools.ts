import { readExtension } from '@loomcli/core';
import type { ArgumentNode, CommandGraph, CommandNode, OptionNode } from '@loomcli/core';
import { integer, number } from '@loomcli/validators';

import { singleLine, singleLineOf } from '../lines.js';
import { isPlainJson } from '../plain-data.js';
import { exposed, inputFacts, requiredInCall } from './exposure.js';
import { mcpArgument, mcpCommand } from './extension.js';
import { groupSchemas } from './groups.js';

/**
 * The tool table: which Commands are tools, what each is called, and the inputs each lists, all
 * derived from the graph where it is read. The build-fault hook and the `mcp` action each derive
 * it, so neither stores what the other read.
 */

/** A JSON Schema as plain data, the form a graph fact and a tool's input schema both take. */
type Schema = Readonly<Record<string, unknown>>;

/** One input a tool lists under its declared name: an argument, or an option the tool exposes. */
type Property =
  | { readonly kind: 'argument'; readonly node: ArgumentNode }
  | { readonly kind: 'option'; readonly node: OptionNode; readonly global: boolean };

/** One Command that serves a tool, under the tool's name and the view its mcpCommand value names. */
interface ToolEntry {
  readonly name: string;
  readonly command: CommandNode;
  /** The view every call renders in place of the Command's piped view, when the value names one. */
  readonly view: string | undefined;
}

/** The effect hints the protocol reads, in its own words. */
interface ToolAnnotations {
  readonly readOnlyHint?: boolean;
  readonly destructiveHint?: boolean;
  readonly idempotentHint?: boolean;
  readonly openWorldHint?: boolean;
}

/** One tool as the listing shows it. */
interface ListedTool {
  readonly name: string;
  readonly description?: string;
  readonly inputSchema: { readonly type: 'object' } & Schema;
  readonly annotations?: ToolAnnotations;
}

/** Every Command under `command`, itself first, depth first in authoring order. */
function walk(command: CommandNode): readonly CommandNode[] {
  return [command, ...command.children.flatMap(walk)];
}

/**
 * A tool's name: the Command's path joined by `_`, or the application name at the root, with each
 * `-` written as `_`. A portable name holds nothing else the protocol's tool names exclude.
 */
function toolName(graph: CommandGraph, command: CommandNode): string {
  const [first] = command.path;
  const words = first === undefined ? [graph.name] : command.path;
  return words.join('_').replaceAll('-', '_');
}

/** Every Command that carries an `mcpCommand` value, in graph order, under its tool name. */
function toolEntries(graph: CommandGraph): readonly ToolEntry[] {
  return walk(graph.root).flatMap((command) => {
    const facts = readExtension(command, mcpCommand);
    return facts === undefined
      ? []
      : [{ command, name: toolName(graph, command), view: facts.view }];
  });
}

/**
 * The inputs a Command's tool lists: its arguments in declaration order, then its local options in
 * authoring order, then every global option in graph order, limited to exposed options.
 */
function propertiesOf(graph: CommandGraph, command: CommandNode): readonly Property[] {
  return [
    ...command.arguments.map((node) => ({ kind: 'argument' as const, node })),
    ...command.options
      .filter(exposed)
      .map((node) => ({ global: false, kind: 'option' as const, node })),
    ...graph.globals
      .filter(exposed)
      .map((node) => ({ global: true, kind: 'option' as const, node })),
  ];
}

/**
 * A description for an agent, opened by a deprecation's migration message where there is one, then
 * a line break and the rest. The migration message is one line, a line break the author wrote read
 * as a space, so the line break after it is the only one between the two.
 */
function described(
  description: string | undefined,
  deprecated: string | undefined,
): string | undefined {
  if (deprecated === undefined) {
    return description;
  }
  const notice = `Deprecated: ${singleLine(deprecated)}`;
  return description === undefined ? notice : `${notice}\n${description}`;
}

/**
 * A published schema without its top-level `$schema` key. The property sits inside the tool's input
 * schema, whose default dialect on 2026-07-28 and 2025-11-25 is 2020-12, the converter's target.
 */
function withoutDialect(schema: Schema): Schema {
  return Object.fromEntries(Object.entries(schema).filter(([key]) => key !== '$schema'));
}

/** Several values of one schema, as a multiple option or a variadic argument takes them. */
function listOf(items: Schema): Schema {
  return { type: 'array', items };
}

/** Exactly `count` values of one schema, as one occurrence of an option with an arity takes them. */
function tupleOf(items: Schema, count: number): Schema {
  return { ...listOf(items), minItems: count, maxItems: count };
}

/** The schema of one value the input takes: the published one, or one derived from its kind. */
function valueSchema(property: Property): Schema {
  const { node } = property;
  if (node.schema !== null) {
    return withoutDialect(node.schema);
  }
  if (property.kind === 'option' && property.node.type === 'boolean') {
    return { type: 'boolean' };
  }
  if (property.kind === 'option' && property.node.type === 'count') {
    return { type: 'integer', minimum: 0 };
  }
  return { type: 'string' };
}

/** The count of words one occurrence takes, for an option that declares an arity. */
function arityOf(property: Property): number | undefined {
  if (property.kind === 'option' && property.node.type === 'string') {
    return property.node.arity ?? undefined;
  }
  return undefined;
}

/** Whether the input takes several values. */
function takesSeveral(property: Property): boolean {
  if (property.kind === 'argument') {
    return property.node.variadic;
  }
  return (
    (property.node.type === 'string' || property.node.type === 'content') && property.node.multiple
  );
}

/**
 * An option's core description on one line. An author describes a negative-only option for the
 * `--no-` spelling an operator types, and a call sends the declared name, so the value that spelling
 * gives opens the description. Without it, "Skip hooks." beside `hooks` reads as what `true` does.
 */
function optionDescription(node: OptionNode): string | undefined {
  const description = singleLineOf(node.description);
  return description !== undefined && node.type === 'boolean' && node.polarity === 'negative'
    ? `Send false for this: ${description}`
    : description;
}

/**
 * The input's description for an agent: its extension value's as written, or else its core
 * description on one line, a line break the author wrote read as a space.
 */
function propertyDescription(property: Property): string | undefined {
  if (property.kind === 'argument') {
    return (
      readExtension(property.node, mcpArgument)?.description ??
      singleLineOf(property.node.description)
    );
  }
  const { node } = property;
  return described(inputFacts(node).description ?? optionDescription(node), node.deprecated);
}

const numericReaders = {
  integer: integer()['~standard'].validate,
  number: number()['~standard'].validate,
};

/** Read the declared words without running the application's validator or changing the graph. */
function numericDefault(value: unknown, type: keyof typeof numericReaders): unknown {
  if (Array.isArray(value)) {
    const items = value.map((item: unknown) => numericDefault(item, type));
    return items.includes(undefined) ? undefined : items;
  }
  if (typeof value === 'number') {
    return type === 'number' || Number.isInteger(value) ? value : undefined;
  }
  if (typeof value !== 'string') {
    return undefined;
  }
  const parsed = numericReaders[type](value);
  return 'value' in parsed ? parsed.value : undefined;
}

/** The input's declared default in the type the tool advertises. */
function propertyDefault(
  property: Property,
  word: Schema,
): { readonly default: unknown } | undefined {
  const { node } = property;
  if (!('default' in node) || node.default === undefined || !isPlainJson(node.default.value)) {
    return undefined;
  }
  const { value } = node.default;
  const { type } = word;
  // An undefined value also clears a converter's default when the listing is serialized.
  return { default: type === 'integer' || type === 'number' ? numericDefault(value, type) : value };
}

/**
 * The item counts a list property declares: a content list's own minimum and maximum, and at least
 * one item for any other list a call must supply, because core reads an empty one as missing.
 */
function listBounds(property: Property): {
  readonly minItems?: number;
  readonly maxItems?: number;
} {
  const { node } = property;
  if (node.type === 'content') {
    // A call may leave out a required option the host can supply, so only a declared minimum binds it.
    const least = Number(node.required && !('cli' in node && !node.cli));
    return {
      minItems: Math.max(least, node.min ?? least),
      ...(node.max === undefined ? {} : { maxItems: node.max }),
    };
  }
  return isRequired(property) ? { minItems: 1 } : {};
}

/**
 * One property of a tool's input schema: the value's schema, wrapped as an array for several
 * values, at least one when the tool requires the input, with the description and default the
 * plugin sets in place of any the converter wrote.
 */
function propertySchema(property: Property): Schema {
  const word = valueSchema(property);
  const arity = arityOf(property);
  const value = arity === undefined ? word : tupleOf(word, arity);
  const description = propertyDescription(property);
  return {
    ...(takesSeveral(property) ? { ...listOf(value), ...listBounds(property) } : value),
    ...(description === undefined ? {} : { description }),
    ...propertyDefault(property, word),
  };
}

/**
 * Whether the tool requires the input: a required argument or a required local option. Core gives a
 * required option without CLI input a source of the host's, so a call may leave that one out.
 */
function isRequired(property: Property): boolean {
  if (property.kind === 'argument') {
    return property.node.required || property.node.requiredWhen === 'non-interactive';
  }
  return !property.global && property.node.cli !== false && requiredInCall(property.node);
}

/** The object a tool's arguments form, keyed by each listed input's declared name. */
function inputSchema(
  properties: readonly Property[],
  command: CommandNode,
): ListedTool['inputSchema'] {
  const groups = groupSchemas(command);
  const [firstGroup] = groups;
  const required = properties.filter(isRequired).map(({ node }) => node.name);
  const [firstRequired] = required;
  return {
    type: 'object',
    ...(firstGroup === undefined ? {} : { allOf: groups }),
    properties: Object.fromEntries(
      properties.map((each) => [each.node.name, propertySchema(each)]),
    ),
    ...(firstRequired === undefined ? {} : { required }),
    additionalProperties: false,
  };
}

/** The hints the author set, in the protocol's words. An unset hint is left out. */
function annotationsOf(command: CommandNode): ToolAnnotations | undefined {
  const hints = readExtension(command, mcpCommand)?.annotations;
  const projected: ToolAnnotations = {
    ...(hints?.readOnly === undefined ? {} : { readOnlyHint: hints.readOnly }),
    ...(hints?.destructive === undefined ? {} : { destructiveHint: hints.destructive }),
    ...(hints?.idempotent === undefined ? {} : { idempotentHint: hints.idempotent }),
    ...(hints?.openWorld === undefined ? {} : { openWorldHint: hints.openWorld }),
  };
  const [anyHint] = Object.keys(projected);
  return anyHint === undefined ? undefined : projected;
}

/** One tool as the listing shows it: its name, description, input schema, and hints. */
function listedTool(graph: CommandGraph, entry: ToolEntry): ListedTool {
  const { command, name } = entry;
  const description = described(
    readExtension(command, mcpCommand)?.description ?? singleLineOf(command.description),
    command.deprecated,
  );
  const annotations = annotationsOf(command);
  return {
    name,
    ...(description === undefined ? {} : { description }),
    inputSchema: inputSchema(propertiesOf(graph, command), command),
    ...(annotations === undefined ? {} : { annotations }),
  };
}

export { listedTool, propertiesOf, toolEntries };
export type { ListedTool, Property, ToolEntry };
