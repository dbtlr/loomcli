import { DeclarationError, escapeControlCharacters, readExtension } from '@loomcli/core';
import type {
  ArgumentNode,
  CommandGraph,
  CommandNode,
  OptionNode,
  ResultNode,
  View,
} from '@loomcli/core';

import { encodeText } from '../encode.js';
import { singleLineOf } from '../lines.js';
import { visibleOptionGroups } from '../option-groups.js';
import { isPlainJson } from '../plain-data.js';
import { failureCodeConflict } from '../rules.js';
import { manifestCommand } from './extension.js';

/**
 * The document `--manifest` prints, as JSON. Every field is present; an absent scalar reads `null`
 * and an empty list reads `[]`. Each object lists its keys in the order the contract gives them.
 */
interface ManifestDocument {
  readonly name: string;
  readonly version: string;
  readonly description: string | null;
  readonly tokens: string;
  readonly exitCodes: Readonly<Record<string, string>>;
  readonly encodings: { readonly json: string; readonly jsonl: string };
  readonly globals: readonly ManifestOption[];
  readonly configuration: CommandGraph['configuration'];
  readonly command: ManifestCommand;
}

interface ManifestCommand {
  /** A standalone `.stdin()` declaration, or `null` when the Command declares none. */
  readonly stdin: { readonly description: string | null; readonly required: boolean } | null;
  readonly passthrough: { readonly description: string | null } | null;
  readonly name: string | null;
  /** The visible aliases, as bare names; an alias that is not visible never appears. */
  readonly aliases: readonly string[];
  readonly path: readonly string[];
  readonly description: string | null;
  readonly details: readonly string[];
  readonly examples: readonly { readonly command: string; readonly note: string | null }[];
  readonly deprecated: string | null;
  readonly hasAction: boolean;
  /** Whether the Command runs only where stdin and stderr are terminals, outside CI. */
  readonly needsTerminal: boolean;
  readonly result: ResultNode | null;
  readonly failures: readonly ManifestFailure[];
  readonly arguments: readonly ManifestArgument[];
  readonly optionGroups: CommandNode['optionGroups'];
  readonly options: readonly ManifestOption[];
  readonly children: readonly ManifestCommand[];
}

interface ManifestFailure {
  readonly code: string;
  readonly exitCode: number;
  readonly meaning: string;
}

interface ManifestArgument {
  /** The content variant's facts, first on a content argument; a plain argument carries none. */
  readonly type?: 'content';
  readonly stdin?: boolean;
  readonly min?: number | null;
  readonly max?: number | null;
  readonly name: string;
  readonly description: string | null;
  readonly required: boolean;
  readonly requiredWhen: 'non-interactive' | null;
  readonly variadic: boolean;
  readonly schema: Readonly<Record<string, unknown>> | null;
  readonly default: { readonly value: unknown } | null;
}

type ManifestOption =
  | {
      readonly type: 'string' | 'content';
      /** The content variant's facts, after `type` on a content option; a string option carries none. */
      readonly stdin?: boolean;
      readonly min?: number | null;
      readonly max?: number | null;
      readonly name: string;
      readonly description: string | null;
      readonly deprecated: string | null;
      readonly control: boolean;
      readonly long: string | null;
      readonly short: string | null;
      readonly aliases: readonly string[];
      readonly required: boolean;
      readonly requiredWhen: 'non-interactive' | null;
      readonly multiple: boolean;
      /** The count of words an occurrence takes, `null` without one; a content option carries none. */
      readonly arity?: number | null;
      /** Whether a later occurrence replaces an earlier one; a content option carries none. */
      readonly lastWins?: boolean;
      readonly schema: Readonly<Record<string, unknown>> | null;
      readonly env: readonly string[];
      readonly envDelimiter: string | null;
      /** Whether an empty value of the variable supplies the option; a content option carries none. */
      readonly envAllowEmpty?: boolean;
      readonly default: { readonly value: unknown } | null;
      readonly implied: string | null;
      /** The background mark, last on the string variant; a content option carries none. */
      readonly background?: boolean;
    }
  | {
      readonly type: 'boolean';
      readonly name: string;
      readonly description: string | null;
      readonly deprecated: string | null;
      readonly control: boolean;
      readonly long: string | null;
      readonly short: string | null;
      readonly negative: string | null;
      readonly aliases: readonly string[];
      readonly interaction: boolean;
      readonly color: boolean;
      /** Whether the option carries the plain mark, whose spellings turn the run's plain switch on. */
      readonly plain: boolean;
      readonly polarity: 'positive' | 'negative' | 'both';
      readonly schema: Readonly<Record<string, unknown>> | null;
      readonly env: readonly string[];
    }
  | {
      readonly type: 'count';
      readonly name: string;
      readonly description: string | null;
      readonly deprecated: string | null;
      readonly control: boolean;
      readonly long: string | null;
      readonly short: string | null;
      readonly aliases: readonly string[];
      readonly verbose: boolean;
      readonly quiet: boolean;
      readonly schema: null;
      readonly env: readonly string[];
    };

/** The token rule, stated once so no entry repeats it. */
const tokens =
  "Every input is a string token. An input's schema describes the value one token must satisfy, and each token of a multiple option or a variadic argument, and each word of an arity option, satisfies it alone. The configuration schema describes the configuration the application reads, not a token. A null schema means the accepted shape is unknown, not that every token is accepted. An example's command holds the tokens after the application name.";

/** The Meaning column of core's Invocation table, with its code formatting removed. */
const coreExitCodes: Readonly<Record<string, string>> = {
  '0': 'Successful execution and core output',
  '1': 'Expected action failure, internal failure, or invalid declarations',
  '2': 'Invalid invocation inputs',
  '129': 'Cancelled by SIGHUP',
  '130': "Cancelled by SIGINT, a caller-supplied abort, or the action's cancel()",
  '131': 'Cancelled by SIGQUIT',
  '141': 'Stopped because the reader of stdout closed the pipe',
  '143': 'Cancelled by SIGTERM',
};

/**
 * What the media types `application/json` and `application/jsonl` promise, under the keys the
 * document has always carried. A result's `mediaTypes` names the views that declare each, so the
 * statements apply by media type and never by view name.
 */
const encodings = {
  json: "The output is one JSON document. Unless the Command's view reshapes it, a value result is the value and a rows result is the array of its rows.",
  jsonl:
    'Each line is one JSON document: one line per element when the printed value is an array, nothing for an empty array, and one line otherwise. Unless the view reshapes it, a rows result prints one line per row.',
} as const;

/** `JSON.stringify`'s indent for the document, the same as the formatter's `json()`. */
const indentSpaces = 2;

/** A declared default as the document carries it: the value, or `null` for none or `undefined`. */
function defaultOf(node: { readonly default: { readonly value: unknown } | undefined }) {
  return node.default === undefined || node.default.value === undefined
    ? null
    : { value: node.default.value };
}

/**
 * A description or a migration message as the document carries it: on one line, a line break the
 * author wrote read as a space, or `null` for none.
 */
function lineOf(text: string | undefined): string | null {
  return singleLineOf(text) ?? null;
}

/**
 * One option's entry: its node without `hidden`, `extensions`, `visibleAliases`, and the schema-run
 * flags, with `aliases` holding the visible aliases alone, after `short`, or after `negative` on the
 * Boolean variant.
 */
function optionEntry(node: OptionNode): ManifestOption {
  const common = {
    name: node.name,
    description: lineOf(node.description),
    deprecated: lineOf(node.deprecated),
    control: node.control,
    long: node.long,
    short: node.short,
  };
  const aliases = node.visibleAliases;
  switch (node.type) {
    case 'boolean': {
      return {
        type: 'boolean',
        ...common,
        negative: node.negative,
        aliases,
        polarity: node.polarity,
        interaction: node.interaction,
        color: node.color,
        plain: node.plain,
        schema: node.schema,
        env: node.env,
      };
    }
    case 'count': {
      return {
        type: 'count',
        ...common,
        aliases,
        verbose: node.verbose,
        quiet: node.quiet,
        schema: node.schema,
        env: node.env,
      };
    }
    case 'content':
    case 'string': {
      return {
        type: node.type,
        ...(node.type === 'content'
          ? { stdin: node.stdin, min: node.min ?? null, max: node.max ?? null }
          : {}),
        ...common,
        aliases,
        required: node.required,
        requiredWhen: node.requiredWhen,
        multiple: node.multiple,
        ...(node.type === 'string' ? { arity: node.arity, lastWins: node.lastWins } : {}),
        schema: node.schema,
        env: node.env,
        envDelimiter: node.envDelimiter,
        ...(node.type === 'string' ? { envAllowEmpty: node.envAllowEmpty } : {}),
        default: defaultOf(node),
        implied: node.implied,
        ...(node.type === 'string' ? { background: node.background } : {}),
      };
    }
    default: {
      const exhaustive: never = node;
      return exhaustive;
    }
  }
}

/** One argument's entry: its node without `validated`, `validateOmitted`, and `extensions`. */
function argumentEntry(node: ArgumentNode): ManifestArgument {
  return {
    ...(node.type === 'content'
      ? {
          type: 'content' as const,
          stdin: node.stdin ?? false,
          min: node.min ?? null,
          max: node.max ?? null,
        }
      : {}),
    name: node.name,
    description: lineOf(node.description),
    required: node.required,
    requiredWhen: node.requiredWhen,
    variadic: node.variadic,
    schema: node.schema,
    default: defaultOf(node),
  };
}

/** A listing omits every hidden member, as each projection's listing does. */
function visible<Member extends { readonly hidden: boolean }>(members: readonly Member[]) {
  return members.filter((member) => !member.hidden);
}

/** Whether two declared failures are the same entry: one failure code, one exit code, one meaning. */
function sameFailure(first: ManifestFailure, second: ManifestFailure): boolean {
  return (
    first.code === second.code &&
    first.exitCode === second.exitCode &&
    first.meaning === second.meaning
  );
}

/**
 * The failures one Command's `manifestCommand` values declare, concatenated in collection order.
 * An entry identical to an earlier one on the same Command is listed once, at the first.
 */
function failuresOf(node: CommandNode): ManifestFailure[] {
  const entries: ManifestFailure[] = [];
  for (const value of readExtension(node, manifestCommand)) {
    for (const declared of value.failures ?? []) {
      const entry = { code: declared.code, exitCode: declared.exitCode, meaning: declared.meaning };
      if (!entries.some((listed) => sameFailure(listed, entry))) {
        entries.push(entry);
      }
    }
  }
  return entries;
}

/** One declared failure and the Command that declares it, as a conflict names them. */
interface Declaration {
  readonly command: CommandNode;
  readonly failure: ManifestFailure;
}

/** Every Command in the application, hidden ones included: the root, then each child's subtree. */
function everyCommand(node: CommandNode): CommandNode[] {
  return [node, ...node.children.flatMap(everyCommand)];
}

/** How a conflict names one Command: by name, or as the unnamed root. */
function commandSubject(node: CommandNode): string {
  return node.name === null ? 'the root Command' : `Command "${node.name}"`;
}

/**
 * The finding for one declaration of a conflicting failure: the `manifestCommand()` value that
 * declared it, rebuilt with the entry the graph holds, marking the key the two declarations
 * disagree on, and noting the Command that holds it.
 */
function declarationFinding({ command, failure }: Declaration, key: 'exitCode' | 'meaning') {
  return {
    arguments: [{ failures: [failure] }],
    call: 'manifestCommand',
    mark: `0.failures.0.${key}`,
    note: `on ${commandSubject(command)}`,
  };
}

/**
 * The fault for one failure code declared with two exit codes, or with one exit code and two
 * meanings. It names the code and both Commands, the first declaration first, with a finding for
 * each.
 */
function conflictError(first: Declaration, second: Declaration): DeclarationError {
  const sameCode = first.failure.exitCode === second.failure.exitCode;
  const clause = ({ failure }: Declaration) =>
    sameCode
      ? `meaning "${escapeControlCharacters(failure.meaning)}"`
      : `exit code ${String(failure.exitCode)}`;
  const key = sameCode ? 'meaning' : 'exitCode';
  return new DeclarationError(failureCodeConflict, {
    correction: 'Declare one exit code and one meaning for each failure code.',
    findings: [declarationFinding(first, key), declarationFinding(second, key)],
    sentence: `Failure "${first.failure.code}" is declared with ${clause(first)} on ${commandSubject(first.command)} and ${clause(second)} on ${commandSubject(second.command)}.`,
  });
}

/**
 * Each failure the application declares, once per failure code, in the order a depth-first walk
 * from the root first meets it. A code means one failure across the application, so one declared
 * with a second exit code or meaning throws its `DeclarationError` here.
 */
function applicationFailures(root: CommandNode): ManifestFailure[] {
  const first = new Map<string, Declaration>();
  for (const command of everyCommand(root)) {
    for (const failure of failuresOf(command)) {
      const known = first.get(failure.code);
      if (known === undefined) {
        first.set(failure.code, { command, failure });
      } else if (!sameFailure(known.failure, failure)) {
        throw conflictError(known, { command, failure });
      }
    }
  }
  return [...first.values()].map((declaration) => declaration.failure);
}

/**
 * The exit-code table: core's seven rows, and a row for each other exit code a failure declared
 * anywhere in the application carries, naming its failure codes in the order the walk first meets
 * them. An exit code core's own row explains, 1 or 2, adds no row. JavaScript enumerates integer
 * keys in ascending order, so the rows print that way.
 */
function exitCodeTable(root: CommandNode): Readonly<Record<string, string>> {
  const codes = new Map<string, string[]>();
  for (const failure of applicationFailures(root)) {
    const exitCode = String(failure.exitCode);
    if (!Object.hasOwn(coreExitCodes, exitCode)) {
      codes.set(exitCode, [...(codes.get(exitCode) ?? []), failure.code]);
    }
  }
  const rows = [...codes].map(([exitCode, carried]) => [
    exitCode,
    `Declared failures: ${carried.join(', ')}`,
  ]);
  return { ...coreExitCodes, ...Object.fromEntries(rows) };
}

/**
 * One Command's entry, with its visible descendants nested under `children` and its visible
 * aliases under `aliases`, never an entry of their own. `details`,
 * `examples`, and `failures` are the Command's collected `manifestCommand` values, in collection
 * order.
 */
function commandEntry(node: CommandNode): ManifestCommand {
  const values = readExtension(node, manifestCommand);
  return {
    stdin:
      node.stdin === undefined
        ? null
        : { description: lineOf(node.stdin.description), required: node.stdin.required },
    passthrough:
      node.passthrough === null ? null : { description: lineOf(node.passthrough.description) },
    name: node.name,
    aliases: node.visibleAliases,
    path: node.path,
    description: lineOf(node.description),
    details: values.flatMap((value) => (value.details === undefined ? [] : [value.details])),
    examples: values.flatMap((value) =>
      (value.examples ?? []).map((example) => ({
        command: example.command,
        note: example.note ?? null,
      })),
    ),
    deprecated: lineOf(node.deprecated),
    hasAction: node.hasAction,
    needsTerminal: node.needsTerminal,
    result:
      node.result === null
        ? null
        : {
            kind: node.result.kind,
            views: node.result.views,
            default: node.result.default,
            piped: node.result.piped,
            mediaTypes: node.result.mediaTypes,
          },
    failures: failuresOf(node),
    arguments: node.arguments.map(argumentEntry),
    optionGroups: visibleOptionGroups(node),
    options: visible(node.options).map(optionEntry),
    children: visible(node.children).map(commandEntry),
  };
}

/**
 * The routed Command's slice: its entry, plus the Application facts and the fixed statements an
 * agent needs to read it with no second document. A hidden Command routed to directly is the
 * slice's own entry, as its help page is. The exit-code table reads the whole application, so every
 * slice carries the same table and a conflicting failure code fails every slice.
 */
function manifestDocument(graph: CommandGraph, command: CommandNode): ManifestDocument {
  return {
    name: graph.name,
    version: graph.version,
    description: lineOf(graph.description),
    tokens,
    exitCodes: exitCodeTable(graph.root),
    encodings,
    globals: visible(graph.globals).map(optionEntry),
    configuration: graph.configuration,
    command: commandEntry(command),
  };
}

/** How a diagnostic names one input: an option by its spelling, an argument by its name. */
function inputLabel(entry: ManifestOption | ManifestArgument): string {
  return 'long' in entry
    ? `option "${entry.long ?? entry.short ?? entry.name}"`
    : `argument "${entry.name}"`;
}

/** Every input a document lists: the globals, then each Command's arguments and options. */
function inputsOf(document: ManifestDocument): (ManifestOption | ManifestArgument)[] {
  const inputs: (ManifestOption | ManifestArgument)[] = [...document.globals];
  const pending = [document.command];
  for (let entry = pending.shift(); entry !== undefined; entry = pending.shift()) {
    inputs.push(...entry.arguments, ...entry.options);
    pending.push(...entry.children);
  }
  return inputs;
}

/**
 * The configuration schema when it is not plain JSON data, or else the first input in a document
 * whose declared default or published schema is not, named with the field that holds it, or
 * `undefined`. A declared default is snapshotted as the
 * author wrote it, and a converter's schema keeps any value it returned, so either can hold one.
 */
function unencodableInput(document: ManifestDocument): string | undefined {
  const fileSchema = document.configuration?.schema ?? null;
  if (fileSchema !== null && !isPlainJson(fileSchema)) {
    return 'the configuration schema';
  }
  for (const input of inputsOf(document)) {
    if ('default' in input && input.default !== null && !isPlainJson(input.default.value)) {
      return `the default of ${inputLabel(input)}`;
    }
    if (input.schema !== null && !isPlainJson(input.schema)) {
      return `the schema of ${inputLabel(input)}`;
    }
  }
  return undefined;
}

/**
 * The document as bytes: `JSON.stringify` with a two-space indent and one newline, escaped as the
 * formatter's `json()` escapes, with no style. It is a bare view the plugin never declares, so no
 * override reaches it: the document is data, as a result's `json` output is. A default or a schema
 * that is not plain JSON data fails the write instead of printing a value the author never declared.
 */
const manifestView: View<ManifestDocument> = {
  render: (document, context) => {
    const unencodable = unencodableInput(document);
    if (unencodable !== undefined) {
      throw new Error(
        `The manifest cannot encode ${unencodable} as JSON. Supply a value that is null, a Boolean, a finite number, a string, or an array or plain object of these.`,
      );
    }
    return encodeText(`${JSON.stringify(document, undefined, indentSpaces)}\n`, context);
  },
};

export { manifestDocument, manifestView };
