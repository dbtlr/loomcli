---
description: "The manifest plugin: the --manifest option, the JSON document it prints for the routed Command, and the manifestCommand extension that supplies details, examples, and declared failures."
binds: all
---

# Manifest plugin

This page documents the manifest plugin: the `--manifest` option, the JSON document it prints for the routed Command, and the `manifestCommand` extension that supplies details, examples, and declared failures. An author installs it so an agent can read how to invoke a Command before it does.

```ts sketch
// @loomcli/plugins/manifest
import type { BooleanOption, OptionGroup, Plugin, PluginOptions, ResultNode } from '@loomcli/core';

const options = {
  manifest: { control: true, description: "Print this command's manifest as JSON.", type: 'boolean' },
} satisfies PluginOptions;
export type ManifestOptions = typeof options;
export interface ManifestSettings {
  readonly short?: NonNullable<BooleanOption['short']>;
}
export declare function manifest(settings?: ManifestSettings): Plugin<ManifestOptions>;

// The document the option prints, as JSON. The package exports no type for it.
interface ManifestDocument {
  readonly name: string;
  readonly version: string;
  readonly description: string | null;
  readonly tokens: string;
  readonly exitCodes: Readonly<Record<string, string>>; // core's eight rows and a row per declared code, in ascending numeric order
  readonly encodings: { readonly json: string; readonly jsonl: string };
  readonly globals: readonly ManifestOption[];
  readonly configuration: { readonly schema: Readonly<Record<string, unknown>> | null } | null;
  readonly command: ManifestCommand;
}
interface ManifestCommand {
  readonly stdin: { readonly description: string | null; readonly required: boolean } | null; // a standalone .stdin() declaration
  readonly passthrough: { readonly description: string | null } | null; // the passthrough mode
  readonly name: string | null;
  readonly aliases: readonly string[]; // the visible aliases, see Visible aliases
  readonly path: readonly string[];
  readonly description: string | null;
  readonly details: readonly string[];
  readonly examples: readonly { readonly command: string; readonly note: string | null }[];
  readonly deprecated: string | null;
  readonly hasAction: boolean;
  readonly needsTerminal: boolean; // whether the Command needs a terminal
  readonly result: ResultNode | null;
  readonly failures: readonly ManifestFailure[];
  readonly arguments: readonly ManifestArgument[];
  readonly optionGroups: readonly OptionGroup[]; // see Declared option groups; a group with a hidden member is omitted
  readonly options: readonly ManifestOption[];
  readonly children: readonly ManifestCommand[];
}
interface ManifestFailure {
  readonly code: string; // the class's failure code
  readonly exitCode: number;
  readonly meaning: string;
}
type ManifestArgument =
  | {
      readonly name: string;
      readonly description: string | null;
      readonly required: boolean;
      readonly requiredWhen: 'non-interactive' | null; // see Interaction
      readonly variadic: boolean;
      readonly schema: Readonly<Record<string, unknown>> | null;
      readonly default: { readonly value: unknown } | null;
    }
  | {
      readonly type: 'content'; // see Content inputs
      readonly stdin: boolean;
      readonly min: number | null; // a collection's declared bounds, null when it declares none
      readonly max: number | null;
      readonly name: string;
      readonly description: string | null;
      readonly required: boolean;
      readonly requiredWhen: 'non-interactive' | null; // see Interaction
      readonly variadic: boolean;
      readonly schema: Readonly<Record<string, unknown>> | null;
      readonly default: { readonly value: unknown } | null;
    };
type ManifestOption =
  | {
      readonly type: 'string';
      readonly name: string;
      readonly description: string | null;
      readonly deprecated: string | null;
      readonly control: boolean; // see Control options
      readonly long: string | null;
      readonly short: string | null;
      readonly aliases: readonly string[]; // the visible aliases, see Visible option aliases
      readonly required: boolean;
      readonly requiredWhen: 'non-interactive' | null; // see Interaction
      readonly multiple: boolean;
      readonly arity: number | null; // see Option value arity
      readonly lastWins: boolean; // see Last occurrence wins
      readonly schema: Readonly<Record<string, unknown>> | null;
      readonly env: readonly string[];
      readonly envDelimiter: string | null;
      readonly envAllowEmpty: boolean;
      readonly default: { readonly value: unknown } | null;
      readonly implied: string | null;
      readonly background: boolean; // see Background
    }
  | {
      readonly type: 'content'; // see Content inputs
      readonly stdin: boolean;
      readonly min: number | null; // a multiple option's declared bounds, null when it declares none
      readonly max: number | null;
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
      readonly schema: Readonly<Record<string, unknown>> | null;
      readonly env: readonly string[];
      readonly envDelimiter: string | null;
      readonly default: { readonly value: unknown } | null;
      readonly implied: string | null;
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
      readonly polarity: 'positive' | 'negative' | 'both';
      readonly interaction: boolean; // see Interaction
      readonly color: boolean; // see Color
      readonly plain: boolean; // see The plain switch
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
      readonly verbose: boolean; // see Verbosity
      readonly quiet: boolean; // see Verbosity
      readonly schema: null;
      readonly env: readonly string[];
    };
```

`jsonkit get --manifest` prints the document below, abridged here to its first global; the full `globals` list continues with `--version`, `--manifest`, `--explain`, `--color`, `--verbose`, and `--quiet`.

```json
{
  "name": "jsonkit",
  "version": "0.0.0",
  "description": "Read and reshape one JSON document.",
  "tokens": "Every input is a string token. An input's schema describes the value one token must satisfy, and each token of a multiple option or a variadic argument, and each word of an arity option, satisfies it alone. The configuration schema describes the configuration the application reads, not a token. A null schema means the accepted shape is unknown, not that every token is accepted. An example's command holds the tokens after the application name.",
  "exitCodes": {
    "0": "Successful execution and core output",
    "1": "Expected action failure, internal failure, or invalid declarations",
    "2": "Invalid invocation inputs",
    "65": "Declared failures: invalid-json, path-not-found",
    "129": "Cancelled by SIGHUP",
    "130": "Cancelled by SIGINT, a caller-supplied abort, or the action's cancel()",
    "131": "Cancelled by SIGQUIT",
    "141": "Stopped because the reader of stdout closed the pipe",
    "143": "Cancelled by SIGTERM"
  },
  "encodings": {
    "json": "The output is one JSON document. Unless the Command's view reshapes it, a value result is the value and a rows result is the array of its rows.",
    "jsonl": "Each line is one JSON document: one line per element when the printed value is an array, nothing for an empty array, and one line otherwise. Unless the view reshapes it, a rows result prints one line per row."
  },
  "globals": [
    {
      "type": "boolean",
      "name": "help",
      "description": "Show this help.",
      "deprecated": null,
      "control": true,
      "long": "--help",
      "short": "-h",
      "negative": null,
      "aliases": [],
      "polarity": "positive",
      "interaction": false,
      "color": false,
      "plain": false,
      "schema": null,
      "env": []
    }
  ],
  "configuration": null,
  "command": {
    "stdin": null,
    "passthrough": null,
    "name": "get",
    "aliases": [],
    "path": [
      "get"
    ],
    "description": "Read one value at a path.",
    "details": [
      "Quote a path that holds a shell metacharacter.",
      "A path is a dot-separated walk from the root of the document.\n\n- A **key** reads an object's member, such as `user.name`.\n- A **whole number** reads an array's item, such as `items.0`.\n\nThe document is *JSON*; see [the format](https://www.json.org/json-en.html).\n"
    ],
    "examples": [
      {
        "command": "get name -f doc.json",
        "note": null
      },
      {
        "command": "get nested.deep.value -f doc.json",
        "note": null
      }
    ],
    "deprecated": null,
    "hasAction": true,
    "needsTerminal": false,
    "result": null,
    "failures": [
      {
        "code": "path-not-found",
        "exitCode": 65,
        "meaning": "The path names no value in the document."
      },
      {
        "code": "invalid-json",
        "exitCode": 65,
        "meaning": "The document is not valid JSON."
      }
    ],
    "arguments": [
      {
        "name": "path",
        "description": "Dot path to read.",
        "required": true,
        "requiredWhen": null,
        "variadic": false,
        "schema": null,
        "default": null
      }
    ],
    "optionGroups": [],
    "options": [
      {
        "type": "content",
        "stdin": true,
        "min": null,
        "max": null,
        "name": "file",
        "description": "The document to read. Omit it to read piped text.",
        "deprecated": null,
        "control": false,
        "long": "--file",
        "short": "-f",
        "aliases": [],
        "required": true,
        "requiredWhen": null,
        "multiple": false,
        "schema": {
          "minLength": 1,
          "type": "string"
        },
        "env": [],
        "envDelimiter": null,
        "default": null,
        "implied": null
      }
    ],
    "children": []
  }
}
```

The manifest plugin prints, for the routed Command, a self-contained JSON projection of the graph that an agent reads to construct a correct invocation before it makes one. The graph is the source of truth: the document copies facts [Graph inspection](../core/graph-inspection.md) publishes and adds nothing but the fixed statements of the envelope, and no projection, plugin, or core path reads a fact from it.

- **The option.** `manifest(settings?)` takes the optional `short` setting and declares one Boolean global option, `manifest`, with the description `Print this command's manifest as JSON.` and `control: true` under [Control options](../core/commands.md#control-options), and a middleware activated by it. `manifest({ short: 'M' })` adds `-M`; omitted or empty settings give it no short spelling. The `short` setting's type takes one ASCII letter, under [Plugin settings](../core/plugin-contract.md#plugin-settings). A collision follows the ordinary global option spelling-taken rule. Like `--help`, either spelling is consumed at any placement before `--`. It lists `manifestCommand` under its `extensions`, declares no view, and claims no slot.
- **The takeover.** The middleware prints the document for the routed Command and returns without calling `next()`, so the exit code is 0, the action never dispatches, and a fault core held from parsing or validation is never raised: a group prints its own document, and `jsonkit get --manifest` prints while `path` is missing. An unknown command activates no option-activated middleware, because routing stops at its word, so `jsonkit nope --manifest` reports the unknown command, and every other fault is held, so `--manifest` takes it over. An earlier-installed middleware that takes over wins, so in the example applications `jsonkit --help --manifest` prints help and `jsonkit --version --manifest` prints the version.
- **The slice.** `command` is the routed Command's entry with its visible descendants nested under `children`, and the envelope carries the Application's `name`, `version`, `description`, `globals`, and `configuration`, so a slice needs no second document. At the root the slice is the whole application. A hidden Command routed to directly prints its own slice, as its help page does.
- **What a listing omits.** A hidden Command, a hidden local option, and a hidden global option are omitted, as every listing omits them. An alias appears only when it is [visible](../core/commands.md#visible-aliases), and then only in the `aliases` field of its own Command's or option's entry, never as an entry of its own, so an agent never reads an alias as a second Command or a second option. An alias that is not visible never appears, a Command's or an option's. A deprecated member appears with its migration message under `deprecated`.
- **One line.** Every `description` and `deprecated` message the document carries, the Application's and the stdin input's included, is one line: each line break the author wrote, CRLF or a single terminator, reads as one space.
- **The envelope.** `name`, `version`, and `description` are the graph's, and so is `configuration`, the [configuration fact](../core/graph-inspection.md): `null` when the application installs no configuration source, and otherwise `{ schema }`, the JSON Schema of the configuration file the source reads, or a `null` schema when it is unknown. A configuration schema that is not plain JSON data fails the write, as an input's schema does, naming `the configuration schema`. An agent reads it to write a configuration file the application accepts, and an author who publishes the file's schema hosts this object, under [ADR-0121](../decisions/0121-the-configuration-source-publishes-its-files-json-schema-as-a-core-graph-fact.md). `tokens` states the token rule once, so no entry repeats it: what a schema describes, that a `null` schema means unknown, and that an example omits the application name. `exitCodes` carries the eight codes core resolves itself with the Meaning column's text from the [Invocation](../core/invocation.md) table, code formatting removed, and a row for each other code a [declared failure](#manifest-failures) carries anywhere in the application, as that section states. It omits the application's range row. `encodings` states what the [media types](../core/results.md#media-types) `application/json` and `application/jsonl` promise, under the keys `json` and `jsonl`; a Command's `result.mediaTypes` names the views that declare each, so the statements apply by media type and never by view name. The three statements are fixed strings, the same in every document.
- **A Command entry.** It mirrors `CommandNode` without `hidden`, `extensions`, and `visibleAliases`, with `aliases` holding the node's `visibleAliases`, so `.visibleAlias('ls')` reads `"aliases": ["ls"]` and an alias that is not visible is left out, and adds `details`, `examples`, and `failures` from the Command's [`manifestCommand`](#manifest-extension) values: `details` holds each value's `details`, one string per value that holds one, and `examples` and `failures` concatenate each value's lists, all in collection order. At the root, `description` is the Application's, as the graph reports it. `stdin` comes first: the Command's standalone [`.stdin()`](../core/validation.md#content-inputs) declaration as `{ description, required }`, its description `null` when it has none, or `null` when the Command declares none. `passthrough` follows it: the Command's [passthrough mode](../core/options.md#passthrough) as `{ description }`, its description `null` when it has none, or `null` when the Command does not declare the mode. `needsTerminal` follows `hasAction`: `true` when the Command [needs a terminal](../core/commands.md#a-command-that-needs-a-terminal), and `false` otherwise. `optionGroups` is the graph's [declared option groups](../core/options.md#declared-option-groups), less each group that names a hidden option, so the listing never reveals a hidden member. Each entry is the one [inspection](../core/graph-inspection.md) publishes: `{ kind, options }` for an exclusive, one-required, or required-together group, and `{ kind: 'requires', option, requires }` for a [one-way requirement](../core/options.md#a-one-way-requirement), such as `{ "kind": "requires", "option": "password", "requires": ["user"] }`.
- **An input entry.** An argument entry mirrors `ArgumentNode` without `validated`, `validateOmitted`, and `extensions`. A content input's entry, an argument's or an option's, opens with `type: "content"`, `stdin`, `min`, and `max`, the facts [Content inputs](../core/validation.md#content-inputs) describe, and `min` and `max` read `null` when the declaration states no bound. A plain argument's entry carries no `type`. An option entry mirrors its `OptionNode` variant without `hidden`, `extensions`, and `visibleAliases`, with `aliases` holding the node's `visibleAliases` as bare names, `["minimum"]` for `visibleAliases: ['minimum']`, after `short`, or after `negative` on the Boolean variant, so it carries `control`, which tells an agent the option controls the invocation rather than feeding the Command's work, and on the string variant without `validated` and `validateOmitted`, so a plugin's option and an application's read alike and the document names no plugin. `validated` and `validateOmitted` describe how core runs a validator, and an agent reads `schema: null` as unknown whatever they hold. `schema` is the graph's [input schema](../core/validation.md#input-schema), copied verbatim. `default` is `{ "value": <declared value> }`, or `null` when the input declares no default or declares `undefined`. `arity` follows `multiple` on the string variant alone and is absent from a content option entry, as `background` is: the count of separate words each occurrence takes under [Option value arity](../core/options.md#option-value-arity), or `null` on an option that declares none. An arity option's `schema` describes one word, its `default` wraps a tuple, or a list of tuples on a multiple option, and an agent that sets its variable joins exactly that many items with `envDelimiter`. `lastWins` follows `arity` on the string variant alone and is absent from a content option entry: `true` when the option declares [`lastWins: true`](../core/options.md#last-occurrence-wins), so a later occurrence on the command line replaces an earlier one instead of failing as a repeat, and `false` otherwise. `env` is the graph's [environment binding](../core/input-sources.md#environment-bindings), the array of variables an agent may set in place of the option, in the order core reads them, and `[]` when none; it sits before `default` on the string variant and last on the Boolean and counted variants, which carry no default. `envDelimiter` follows `env` on the string variant and on a content option entry: the delimiter that separates the items of a multiple option's variable under [Environment lists](../core/input-sources.md#environment-bindings), so an agent that sets `FIELDS` joins the items with it, or `null` when the option declares none. `envAllowEmpty` follows `envDelimiter` on the string variant alone and is absent from a content option entry, as `background` is: `true` means an empty value of the variable supplies the option, so an agent may clear the option by setting the variable to an empty value, and `false` means an empty variable is unset. `implied` is the string variant's [implied value](../core/options.md#implied-values), or `null`, followed by `background`, the [background mark](../core/background.md), last on that variant, and the counted variant, `type: "count"`, carries no `negative`, `polarity`, `required`, `multiple`, or `default`, because a [counted option](../core/options.md#counted-options) has none; an agent reads its value as the number of times it is supplied. A hook-declared option, `--format` included, is an ordinary local option entry, so its `description` is the one the formatter wrote, which names the piped view beside the default where they differ, as help prints it.
- **Absence.** Every field of an entry's shape is present in every entry of that shape: each option entry carries its variant's fields, and each `optionGroups` entry carries its kind's, `options` for an exclusive, one-required, or required-together group and `option` and `requires` for a requirement. An absent scalar reads `null`, an empty list reads `[]`, so an entry with no visible alias reads `"aliases": []`, and a Command with no result reads `result: null`, which is how an agent learns that `--format` is absent there.
- **Key order.** Every object the plugin builds holds its keys in the order the type block lists them. `result` holds `kind`, `views`, `default`, `piped`, and `mediaTypes` in that order, where `piped` is the [piped view](../core/results.md#the-piped-view), the view a stdout that is not a terminal reads when nothing selects another, and equals `default` when the Command names none, and `mediaTypes` holds its keys in record order. A `schema` object and a default value keep the key order of the graph's value, as JavaScript enumerates it.
- **Bytes.** The document is `JSON.stringify(document, null, 2)` and one newline, written to stdout with no style, so the bytes are the same under every capability. The text is escaped as the formatter's `json()` escapes it: through `style.escape`, with every character from U+007F to U+009F replaced by its `\uXXXX` escape in four lowercase hex digits. A declared default or a published schema that is not plain JSON data, meaning `null`, a Boolean, a finite number, a string, or an array or plain object holding only these, fails the write: the `out.render` call rejects as the output-view row of the [ordinary failure path](../core/failures.md#the-ordinary-failure-path) states, nothing is written, and the middleware's rejection reports `Internal error: The manifest cannot encode the default of option "--odd" as JSON. Supply a value that is null, a Boolean, a finite number, a string, or an array or plain object of these.` with code 1, as a throwing help page reports; a schema reads `the schema of option "--odd"` in the same place, and an argument reads `argument "<name>"`. A declared default is snapshotted as the author wrote it and a hand-written converter's schema keeps whatever it returned, so a `bigint`, `NaN`, a function, a `Date`, or a `Map` in either would otherwise print a value the author never declared, and a value that holds itself, which core copies with its cycle, has no JSON text at all. The middleware writes through a bare view the plugin does not declare, so no override reaches it: the document is data, as a result's `json` output is, and an application that wants another document writes its own projection.
- **Stability.** The document carries no version of its own. The Application's `version` is its only version identity. A field keeps its meaning across releases, a later fact arrives as a new field, and a consumer ignores fields it does not know. An option entry may arrive with a new `type`; a consumer reads an entry whose `type` it does not know by the fields it does know. An `optionGroups` entry may arrive with a new `kind` that carries fields of its own in place of `options`, as the `requires` kind does; a consumer reads `options` only on a kind it knows, and skips a group whose `kind` it does not know.

## Manifest extension

`manifestCommand`'s published schema is a [Standard Schema](https://standardschema.dev) whose input is `ManifestCommandInput` and whose output is `ManifestCommandFacts`, so an author's type check loads no validation library's declarations. The pack validates with valibot inside the module, under the pack's shared line and Markdown rules, which [help's text rules](help.md#help-extensions) state and help's schema also uses. A declared failure's input holds the class, and its output holds the class's failure code and declared exit code, read by the schema.

```ts sketch
// @loomcli/plugins/manifest/extension
import type { Extension, StandardSchemaV1 } from '@loomcli/core';

export interface CommandExample {
  readonly command: string;
  readonly note?: string | undefined;
}

// failure is a class that extends LoomError; the schema rejects any other value.
export interface DeclaredFailureInput {
  readonly failure?: unknown;
  readonly meaning: string;
}

export interface DeclaredFailure {
  readonly code: string; // the class's failure code
  readonly exitCode: number; // the class's declared exit code
  readonly meaning: string;
}

export interface ManifestCommandInput {
  readonly details?: string | undefined;
  readonly examples?: readonly CommandExample[] | undefined;
  readonly failures?: readonly DeclaredFailureInput[] | undefined;
}

export interface ManifestCommandFacts {
  readonly details?: string | undefined;
  readonly examples?: readonly CommandExample[] | undefined;
  readonly failures?: readonly DeclaredFailure[] | undefined;
}

export declare const manifestCommand: Extension<
  'command',
  StandardSchemaV1<ManifestCommandInput, ManifestCommandFacts>,
  true
>;
```

```ts
import { Command } from '@loomcli/core';
import { manifestCommand } from '@loomcli/plugins/manifest/extension';

const get = new Command('get', {
  description: 'Read one value at a path.',
  extensions: [manifestCommand({ details: 'Quote a path that holds a shell metacharacter.' })],
});
```

The declarations module, `@loomcli/plugins/manifest/extension`, holds the collecting extension through which the author and any plugin give a Command's entry its `details`, `examples`, and `failures`. It is declarations alone, apart from the plugin's entry, so help supplies values through it whether or not the manifest is installed.

- **The extension.** `manifestCommand` is a [collecting extension](../core/extensions.md#collecting-extensions) on Commands with the identity `@loomcli/plugins/manifest/command`. `details` is Markdown under the [Markdown rule](help.md#help-extensions) help's `details` follows: a string that holds a character other than whitespace, with blank lines allowed, carried as written. `examples` lists invocations: `command` holds the tokens after the application name as one [line](help.md#help-extensions), and `note` is one line.
- **Who supplies values.** A value is meant for an agent because it lands in the manifest. The author's own value is where an instruction goes that an agent needs beyond the help page. A plugin's value holds the facts that plugin chooses to project into the manifest, as help's hook does under [Help in the manifest](help.md#help-in-the-manifest).
- **An empty value.** A value that holds none of the fields is accepted and stored, and the manifest prints nothing for it.

## Manifest failures

```ts sketch
import { Command, EX_DATAERR, FatalError } from '@loomcli/core';
import { manifestCommand } from '@loomcli/plugins/manifest/extension';

import { getValue } from './actions/get-value.js';
import { InvalidJsonError } from './translators.js';

export class PathNotFoundError extends FatalError {
  static override readonly code = 'path-not-found';
  static override readonly exitCode = EX_DATAERR;
  // ...
}

// Shared by every Command that reads a document. InvalidJsonError declares the code invalid-json.
export const readFailures = [{ failure: InvalidJsonError, meaning: 'The document is not valid JSON.' }];

export const get = new Command('get', {
  description: 'Read one value at a path.',
  extensions: [
    manifestCommand({
      failures: [
        { failure: PathNotFoundError, meaning: 'The path names no value in the document.' },
        ...readFailures,
      ],
    }),
  ],
}).action(getValue);
```

A Command states the failures it can raise, each with the exit code its class declares and one line of meaning, so an agent reading the manifest knows what a code means before it runs the Command. The list is the manifest plugin's own fact, set by the author and by plugins, and core never checks it: the manifest is as accurate as its declarations.

- **An entry.** `failure` is the class, and the extension reads its [failure code](../core/failures.md#failure-codes) and its `exitCode` when the value is made, as [Declared exit codes](../core/failures.md#declared-exit-codes) lets a projection read a code without an instance. The schema outputs `{ code, exitCode, meaning }`, plain data alone as every extension value holds, so the class never reaches the graph. The schema's input type for `failure` is `unknown`, because no typed path names a class without an assertion, so a value that is not a failure class is rejected at run time alone. The entry carries no hand-written name: `code` is the class's failure code, which survives a minifying build where a class name does not, so a class that declares none lists the code it inherits, such as `fatal`. `meaning` is one line. A value that is not a class extending `LoomError` and a meaning that is not one line are rejected at the call by the extension's schema. A class whose failure code is outside its grammar is rejected there too, with the sentence core throws when it constructs that class, because the manifest lists a class no run may have constructed. The class's `exitCode` type bounds its code under [ADR-0095](../decisions/0095-the-type-bounds-a-declared-exit-code.md), so the extension judges no exit code.
- **Per Command.** A Command's list is what its own values declare. A Command inherits nothing from its parent or the root, so a failure every Command can raise is listed on each, and a shared constant, as above, keeps the lists in step.
- **From plugins.** A plugin that raises its own failures, or ships [translators](../core/failures.md#translators) that return them, supplies entries through its `onCommandAttach` hook, as help supplies `details`.
- **The entry's field.** `failures` lists `{ code, exitCode, meaning }` in collection order. Two entries on one Command with the same failure code, exit code, and meaning print once, at the first. A Command that declares none reads `[]`.
- **The table.** `exitCodes` keeps core's eight rows and their text. Each other code any Command in the application declares, hidden Commands included, gains a row, `Declared failures: ` followed by the failure codes that carry it, comma-separated, in the order they are first met walking the graph from the root depth-first, each Command's children in `CommandNode.children` order. A declared failure whose code is 1 or 2 adds no row, because core's row already explains the code, and it still appears in its Command's `failures`. The rows print in ascending numeric order, as JavaScript enumerates integer keys.
- **One code, one failure.** A failure code means one failure across the application. Two entries with one failure code and a different exit code or meaning, such as two `FatalError` subclasses that declare no code and different exit codes, are a `DeclarationError` under the rule [`@loomcli/plugins/manifest/failure-code-conflict`](../core/diagnostics.md#loomclipluginsmanifestfailure-code-conflict) that the manifest's middleware throws when it builds the document, naming the code and both Commands, which `run()` reports by build under [Development builds](../core/release-facts.md#development-builds). Its two findings rebuild each declaration as the `manifestCommand({ failures: [...] })` entry the graph holds, `{ code, exitCode, meaning }`, mark the key the two disagree on, and note the Command that declares it. The rule's identity follows the grammar of [diagnostic rules](../core/declaration-faults.md#developer-diagnostics), which `diagnosticRule()` checks: the package's name, the manifest plugin's subpath, and the rule name. The subpath follows the plugin's identity, which [ADR-0096](../decisions/0096-the-identity-grammar-is-a-naming-convention.md) makes a naming convention.
- **A `name` key.** The entry's schema names `failure` and `meaning` alone, so a `name` key is dropped like any key the schema does not name, not rejected. TypeScript rejects it only in an entry literal written inside the `manifestCommand()` call; a shared constant, such as `readFailures` above, compiles with it. Two classes left on an inherited code with different exit codes or meanings report the one-code rule above.
