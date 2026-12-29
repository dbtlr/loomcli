---
description: "The formatter plugin: the --format and --fields options, the json and jsonl views, the media type it states at a group, and the failure encoders that write a failed run in the chosen format."
binds: mixed
---

# Formatter plugin

The formatter lets an operator choose the presentation of a [result](../core/results.md) without changing the action. Install `format()` from `@loomcli/plugins/format` for `--format` or `format({ short: 'f' })` to add `-f`. The plugin claims no slot and declares no global option.

The attachment hook adds missing JSON and JSON Lines views without replacing the author’s views. It declares `--format` for results and `--fields` where it contributes an encoding. At a group it adds hidden options so a failure can still be encoded. Middleware applies the operator’s selection before dispatch. Core resolves the selected view and runs any [result transform](../core/middleware.md). The plugin supplies [failure encoders](../core/failure-views.md#failure-encoders) for its two media types.

```ts sketch
// @loomcli/plugins/format
interface FormatSettings {
  readonly short?: NonNullable<StringOption['short']>; // one ASCII letter, as every option's short spelling is
}
function format(settings?: FormatSettings): Plugin<{}, {}, 'fields' | 'format'>;
interface EncodingConfig<Data> {
  readonly map?: (data: Readonly<Data>) => unknown;
}
function json<Data>(config?: EncodingConfig<Data>): View<Data>; // mediaType 'application/json'
function jsonl<Data>(config?: EncodingConfig<Data>): View<Data>; // mediaType 'application/jsonl'
function jsonlRows<Row>(config?: EncodingConfig<Row>): RowView<Row>; // mediaType 'application/jsonl'; map applies per row
```

```ts
import { readFile } from 'node:fs/promises';
import { Application } from '@loomcli/core';
import { format } from '@loomcli/plugins/format';
import { help } from '@loomcli/plugins/help';
import { table } from '@loomcli/plugins/table';
import { version } from '@loomcli/plugins/version';

interface Row { count: number; source: string }

export const textstat = new Application('textstat', { plugins: [help(), version(), format({ short: 'f' })] })
  .argument('files', { required: true, variadic: true })
  .rows<Row>({
    views: {
      table: table({
        columns: [
          { key: 'count', header: 'COUNT', align: 'right' },
          { key: 'source', header: 'SOURCE' },
        ],
      }),
    },
  })
  .action(async ({ args, out }) => {
    const rows = await Promise.all(args.files.map(async (source) => ({
      source,
      count: (await readFile(source)).length,
    })));
    await out.results(rows);
  });
```

```text
$ textstat --format json one.txt      # the rows as one JSON array on stdout, warnings on stderr
$ textstat --format yaml one.txt
textstat: Option "--format": Supply one of table, json, jsonl.
$ textstat --format json --metric nope one.txt
{"error":{"code":"invalid-input","exitCode":2,"message":"Option \"--metric\": Expected one of: bytes, words, lines.","hints":["Run \"textstat --help\" to see the usage."]}}
$ jsonkit get --format json user.name -f doc.json
jsonkit: Command "get" does not take "--format". Commands that take it: keys.
Run "jsonkit get --help" to see the usage.
```

`get` declares no result here and `keys` declares one. The last line is [help's failure hint](suggestions.md#helps-failure-hint).

An application whose operators and scripts already type `-f` for the format gives it as the short spelling, and the help row carries it:

```ts
import { Application } from '@loomcli/core';
import { format } from '@loomcli/plugins/format';
import { help } from '@loomcli/plugins/help';

new Application('store', { plugins: [help(), format({ short: 'f' })] });
```

```text
$ store list --help
store list

USAGE
  store list [options]

OPTIONS
  -f, --format <format>  Select the output format, table by default. One of: table, json, jsonl.

GLOBAL OPTIONS
  -h, --help  Show this help.
```

`store list -f json` then selects `json` as `store list --format json` does. The default stays no short spelling, because an application such as jsonkit already spells `--file` as `-f`.

A Command whose result names a [piped view](../core/results.md#the-piped-view), such as `.views({}, { piped: 'json' })` over a `records` default, carries both views in its row:

```text
OPTIONS
  -f, --format <format>  Select the output format, records on a terminal and json otherwise. One of: records, json, jsonl.
```

A Command that names no piped view, or names its default, keeps the `by default` line.

An application that already uses `--format` for something else [renames the formatter's option](../core/plugin-contract.md#renaming-an-attached-option), and `--fields` the same way:

```ts
import { Application } from '@loomcli/core';
import { format } from '@loomcli/plugins/format';

new Application('reel', { plugins: [format().withOptions({ format: { name: 'output' } })] });
```

```text
$ reel shows --format 35mm --output jsonl --fields start
{"start":"17:10"}
$ reel shows --format 35mm --fields start
reel: Option "--fields" applies only to the json and jsonl output the formatter provides. Remove the option, or select json or jsonl with "--output".
```

The new name holds on every Command and group. The views, the field selection, and the JSON failure line are the ones `--format` gives. This page says `--format` and `--fields` for whatever names the application chose.

At a group, the root of a group application included, `--format` states the media type the operator asked for, which a takeover such as the [extended version](version.md#the-json-form) and a failure encoder read. For a `notes` application whose root registers no action and attaches `add` and `list`, with help, the formatter, and `version({ extended: true })` installed in that order:

```text
$ notes --version --format json   # the extended version as one JSON object on stdout
$ notes --format json
{"error":{"code":"missing-subcommand","exitCode":2,"message":"A command is required. Use one of: add, list.","hints":["Run \"notes --help\" to see the usage."]}}
$ notes --format json list        # list's result as JSON, as notes list --format json prints it
$ notes --format yaml
notes: A command is required. Use one of: add, list.
Run "notes --help" to see the usage.
```

When declaring views by hand, pick `jsonl()` to map and encode the whole value or collected array, and `jsonlRows()` to map and write each row as it arrives.

- **Views.** `json()` and `jsonl()` are whole views: under `result<Value>` they receive the value, and under `rows<Row>` core collects the sequence and they receive the array. `jsonlRows()` is the row view. `map` reshapes what they receive, identity by default. They are bare pack views under [Row views](../core/results.md#row-views), typed by contextual typing inside a `views` record and as the second argument of `out.render`, and stated, `json<Summary>()`, when hoisted. They render as ordinary views with the plugin uninstalled, so a Command that names `json: json()` first prints JSON by default with no `--format` anywhere. `json()` declares the [media type](../core/results.md#media-types) `application/json` and `jsonl()` declares `application/jsonl`, whatever `map` they take and whatever key holds them. `jsonlRows()` is the row form of `jsonl()`: a [row view](../core/results.md#row-views) that core feeds as the rows arrive, so each line is written before the source finishes and an unbounded source prints as it goes. It has no head and no tail, declares `application/jsonl` under every `map`, and takes the same `EncodingConfig`, whose `map` applies to each row, where `jsonl()`'s applies to the collected array. `json`, `jsonl`, `jsonlRows`, and their configuration type `EncodingConfig` are exported from `@loomcli/plugins/format` and from its views module, `@loomcli/plugins/format/views`, which installs nothing.
- **Bytes.** `json()` writes `JSON.stringify(mapped, null, 2)` and one newline. `jsonl()` writes one line per element when the mapped value is an array, each `JSON.stringify(element)` and one newline, and one such line otherwise; an empty array prints nothing. `jsonlRows()` writes one line per row, each `JSON.stringify(map(row))` and one newline, through the same encoding and escaping, so its bytes equal `jsonl()`'s for the same rows, and an empty sequence prints nothing. A source that stops early leaves the lines already written and no tail, under [A sequence that stops early](../core/results.md#a-sequence-that-stops-early). `toJSON` is honored and an `undefined`, function, or symbol property is dropped, as `JSON.stringify` does. The text is data: each view escapes it through `style.escape` and replaces every character from U+007F to U+009F with its `\uXXXX` escape, four lowercase hex digits, so nothing the [rendering policy](../core/styles.md#rendering-policies) would strip or read as a terminal control reaches it, and applies no style, so the bytes are the same under every capability.
- **The hook.** A Command that registers an action and declares no result is returned unchanged. On one with a result, the hook appends `json` and then `jsonl` to the `views` record where the record lacks the key, the `jsonl` entry being `jsonlRows()` under a `rows<Row>` result and the whole `jsonl()` under a `result<Value>`, so an author's own `json: json({ map })` or `json: myView` is kept as written and the default is unchanged, then declares the local string option `format` after the author's options, with the short spelling `settings.short` names, or none when it is omitted, `control: true` under [Control options](../core/commands.md#control-options), and no default, the description `Select the output format, <default> by default.`, where `<default>` is the declared default at that hook, or `Select the output format, <default> on a terminal and <piped> otherwise.` when the result's [piped view](../core/results.md#the-piped-view) at that hook differs from its default, such as `Select the output format, records on a terminal and json otherwise.`, and a validator that accepts each key and returns the issue `Supply one of <names>.` for anything else. The validator also accepts `ndjson` and transforms it to `jsonl`, unless the record names `ndjson` itself; `ndjson` is an unadvertised alias under [Aliases](../core/commands.md#aliases). The validator maps `ndjson` to `jsonl` before it checks the record's keys, so the option's [input schema](../core/validation.md#input-schema) is the enum of the record's keys and the unadvertised alias stays out of it. The option is an ordinary local option in every respect: parsed at local placement, on the help page as `--format <format>`, or `-f, --format <format>` under `format({ short: 'f' })`, with its description and its accepted values, under the node's `options` in `inspect()`, reaching the action at run time under `options.format` and absent from its types. The `short` setting's type takes one ASCII letter, and the option it spells meets the ordinary option declarations, under [Plugin settings](../core/plugin-contract.md#plugin-settings). A key or spelling collision with an option the Command, the Application, or another plugin declares, the chosen short spelling included, is the hook-collision build error, naming the plugin, the Command, and the declaration that already holds the name or spelling, and the developer resolves it, by renaming either option, or by changing a short spelling where the two share one. A plugin whose hook adds a view installs ahead of `format()` if `--format` is to accept its name. The same order lets the description reflect a hook's changed default or piped view. The help page, the [skills](skills.md) plugin's command reference, the [man page](manpage.md), the [completion](completion.md) description, and the [manifest](manifest.md) each print the option's description as written, so the one sentence reaches all five.
- **The hook at a group.** On a [group](../glossary.md#authoring), a Command that registers no action, the hook adds no view, because a group declares no result, and declares the local string option `format` with `hidden: true`, `control: true`, no default, the description `Select the output format.`, the short spelling `settings.short` names, or none, and the validator over the names `json` and `jsonl`, which returns the issue `Supply one of json, jsonl.` for anything else and accepts `ndjson` for `jsonl`. Routing reads a group's own options as a parent's own, under [Nested Commands and groups](../core/commands.md#nested-commands-and-groups), so `notes --format json list` binds the occurrence to `list`'s own `--format`, by the spelling the operator typed, and `notes --format json plain`, where `plain` registers an action and declares no result, is the [misplaced-option error](../core/commands.md#an-option-the-routed-command-does-not-take) on `plain`, which names the Commands that take `--format`. A child that declares its own string option `--format` and no result takes the occurrence too, so `notes --format csv export` binds `csv` to `export`'s `--format` and runs it. At a group, `--format` is read as the group's own option, so every form of it is judged there or at the Command it binds to: with no value it is the missing-value error, a repeat is the repeated-option error, a value the formatter rejects at the group leaves the missing subcommand, and a value bound to a child is judged by that child's `--format`, so under `--version` the view it selects, or, when the child rejects the value, the child's default view on a terminal and its piped view otherwise, decides the version form. The option is hidden because a bare group invocation always fails with the missing subcommand, so help, the manifest, and completion list it nowhere and no page changes, while `inspect()` publishes it on the group's node with `hidden: true`. Completion completes past a hidden option typed in full, under [Completion](completion.md), so `notes --format <Tab>` offers `json` and `jsonl`, and `notes --format json <Tab>` offers the root's children. A collision on a group is the hook-collision build error, as on a Command with a result: an application whose group declares its own option named `format`, or an option with the short spelling `settings.short` names, fails every run with exit 1, under `@loomcli/core/option-declared-twice` or `@loomcli/core/spelling-taken`, and the developer renames one of the two options or changes a short spelling.
- **The middleware.** `activate: 'always'`, because a hook-declared option cannot activate it. When the routed Command declares a result and [`ownOptions`](../core/middleware.md) holds a string under `format`, it assigns that string to `view` and calls `next()`; when the option was omitted it assigns nothing, so an earlier plugin's selection stands, and with none core's own choice stands: the default on a terminal and the piped view otherwise. When the routed Command is a group and `ownOptions` holds `json` or `jsonl` under `format`, it assigns `application/json` or `application/jsonl`, the media type that name's view declares, to `mediaType`, and calls `next()`; core validates the group's `--format` for `ownOptions` under the held missing-subcommand fault, so the value is there whenever it validated. On a successfully routed Command that declares a result it never assigns `mediaType`, because there the selected view states it. On every other routed run it assigns nothing and calls `next()`. Before it calls `next()` it also sets the run's result transform from `--fields`, or fails the run, under [Selecting fields](#selecting-fields). A held fault on another input, a structural one such as `--bogus` and an input-source one such as a configuration file that cannot be read included, leaves `format` in `ownOptions`, so the selection stands for the failure, and the fault is raised at the dispatch boundary unless a later middleware takes over. A `--format` its validator rejected is absent from `ownOptions`, so the middleware assigns nothing and the failure's selection stays as it was, the default view when nothing else selected one: `textstat --format yaml one.txt` is the validator's issue, exit 2, written as text because textstat's default view, `table`, declares no media type, and `--format yaml --help` with help installed after the formatter still prints the page. At a group, `notes --format yaml` is the missing subcommand, exit 2, written as text, because the missing subcommand ranks ahead of the rejected value and no media type was assigned.
- **An unknown command.** The formatter [reads its supplied option](../core/middleware.md#options-on-an-unknown-command) on the last Command reached. Both `notes --format json nope` and `notes nope --format=jsonl` write one error line on stderr. A missing or invalid format leaves the original text error. Install the formatter before an alias middleware so the latter can read the selected media type and raise its own failure through the same encoder. A successful takeover keeps its own output.
- **The failure encoders.** The plugin registers one encoder for `application/json` and one for `application/jsonl`, the media types its views declare, so a failed run whose [media type](../core/failure-views.md#failure-view-context) is one of them, a selected `json()`, `jsonl()`, or `jsonlRows()` view or `--format json` or `--format jsonl` at a group, writes its [failure form](../core/failures.md#the-failure-form) as JSON. With no explicit selection, failures follow the declared default’s media type even when a pipe selects a different view for success. For example, a text default and a piped `json` view give a text failure until `--format json` selects JSON explicitly. The two encoders write the same bytes: one line, `JSON.stringify({ error: form })` with the form's keys in the order `code`, `exitCode`, `message`, `hints`, then one newline, to stderr. Every character from U+007F to U+009F is replaced by its `\uXXXX` escape, four lowercase hex digits, as the views replace it, and no style applies. An author's own view that declares either media type selects the same encoder. `--format` on a Command that registers an action and declares no result is the [misplaced-option error](../core/commands.md#an-option-the-routed-command-does-not-take), or the unknown-option error when that error has no Command to name, and `--format` twice or with no value follows the rules every string option follows.

## Selecting fields

`--fields` keeps the named top-level keys under the `json` and `jsonl` views the formatter appended, so an agent or a script reads the fields it needs and no others, as `gh --json <fields>` does:

```text
$ notes list --format jsonl --fields title,id
{"title":"Groceries","id":1}
{"title":"Ideas","id":2}
$ notes list --format json --fields title --fields id    # the same fields, repeated
$ notes list --format jsonl --fields titel,id            # the warning is on stderr, and the run exits 0
⚠ Option "--fields" names "titel", which the first row does not hold. The first row holds id, title, tags.
{"id":1}
{"id":2}
$ notes list --fields title
notes: Option "--fields" applies only to the json and jsonl output the formatter provides. Remove the option, or select json or jsonl with "--format".
Run "notes list --help" to see the usage.
```

- **The option.** The hook declares the local string option `fields` after `--format` on every Command it gives `--format` and appended `json`, `jsonl`, or both to, with `multiple: true`, so it may repeat, `control: true` under [Control options](../core/commands.md#control-options), so it is on the help page as `--fields <fields>` and in `inspect()` and stays off [MCP](mcp.md) tool inputs, no short spelling, no default, and the description `Select top-level fields of json and jsonl output, as a comma list.` Each comma separates two field names. Names match literally with spaces preserved. The validator rejects any empty name with the issue `Supply field names separated by commas, such as name,size.` The names of every occurrence join in order, and a name given twice counts once. A field is a top-level key; a dotted name such as `owner.name` names the key `owner.name`, never a path. A collision with an option named `fields` that the Command, the Application, or another plugin declares is the hook-collision build error, as for `--format`. A positional argument named `fields` also collides, with `@loomcli/core/name-shared-across-kinds`: rename the argument and update action code reading `args.fields`. On a group the hook declares it hidden, as the group's `--format` is: it parses there, and the run fails with the missing subcommand, as `--format` does.
- **Where it applies.** The middleware reads `--fields` only on a run core holds no fault for, so a held fault stays the one raised, and on a Command that declares a result. When the selected view is one of the `json` and `jsonl` views the formatter's hook appended, the [piped view](../core/results.md#the-piped-view) off a terminal included, it sets the run's result transform, which reshapes the result before that view renders it. The hook records the names it appended in a command extension, and the middleware reads those names through `readExtension`. An author-declared view is excluded, even an unmapped `json()` or `jsonl()` under the same key and media type. An author who declares their own JSON view shapes the data themselves, in the action or the view's `map`. Under any other view, a table or a records list among them, it fails before the action runs with an `InputError`, exit 2. When both formatter views were appended, the sentence is `Option "--fields" applies only to the json and jsonl output the formatter provides. Remove the option, or select json or jsonl with "--format".` The sentence names only the formatter-appended views this Command has, so it never offers a view the Command lacks: when the author declares `json`, it reads `Option "--fields" applies only to the jsonl output the formatter provides. Remove the option, or select jsonl with "--format".`, and when the author declares `jsonl`, it names `json` the same way. When the author declares both, the hook declares no `--fields`, because no view the option applies to exists there: the help page, `inspect()`, and completion list none, `--fields` is core's [misplaced-option error](../core/commands.md#an-option-the-routed-command-does-not-take) where another Command under the same parent takes it and the unknown-option error where none does, exit 2, and an option named `fields` that the Command itself declares there is no collision, and the middleware leaves its value to its author. An Application's or another plugin's `fields` option is global, so it still collides with the `--fields` on every Command the formatter appended a view to and, hidden, on the root and every other group. The refusal is thrown from the middleware before `next()`: help installed after the formatter cannot take over this refusal, unlike a rejected `--format` value.
- **What it keeps.** Each object keeps the named keys it holds, in the order the operator named them, and drops every other key. Integer-like keys, such as `"200"` and `"404"`, come out in ascending order regardless of the order in `--fields`, as JavaScript objects order them; the json view does the same without `--fields`. Under `result<Value>` the value is an object, or an array whose elements each are. A value, an element, or a row that has a `toJSON` is read as what it returns, as `JSON.stringify` reads it and under the same key, so the named fields are judged and picked from the keys of what it returns, a key whose value is `undefined` included: an instance whose `toJSON` returns an object keeps the named fields of that object, and a `Date` or a `URL` is a string. When `toJSON` turns a value into an array, each element keeps the named fields, and `jsonl` still writes that array as one line. An array's own `toJSON` applies under `json` alone, because `jsonl` writes the array's elements. Under `rows<Row>` core passes each row through the transform as it arrives, so `jsonlRows()` still writes each line before the source finishes. A row or an element that lacks a named key leaves that key out, so `{"title":"Ideas"}` follows `{"title":"Groceries","id":1}`. Without `--fields` every byte is unchanged.
- **After the action has run.** Loom first sees a result's fields when the action emits the result, because a declaration carries [no schema](../core/results.md#declaring-a-result). By then the action may have written a file or sent a request, and a failure would read as a rejected command and invite a retry that repeats the effect. So a field selection the output cannot meet never fails the run. The formatter prints what it can, writes a warning to stderr through [`out.warn`](../core/output.md), and leaves the exit code alone. A warning says what the output holds and asks for no correction. Each of the two warnings below is written at most once per run, and `-q` hides neither.
- **A field the output does not hold.** The named fields the output does hold are printed, and the warning names each of the others and lists the keys the output holds: `Option "--fields" names "titel", which the output does not hold. The output holds id, title, tags.` The keys are judged against the value once its `toJSON` has applied: an object's own keys, or under an array the keys any element holds. An empty array prints as it is, with no warning. An object that holds none of the named fields prints as `{}`. Under `rows<Row>` the first row alone decides, because under the `jsonl` view the later rows have not arrived. That view's warning is written as the first row arrives, before the source finishes. The whole `json` view reads the rows once the source has ended, so its warning comes then. Either warning says which row it read: `Option "--fields" names "titel", which the first row does not hold. The first row holds id, title, tags.` A later row that holds the field still prints it, and a first row that is not an object takes the next rule alone. An output that holds no keys says so: `Option "--fields" names "id", but the output holds no fields.`, with `the first row` in place of `the output` under rows.
- **A value that is not an object.** A value, an element, or a row that is not an object, once its `toJSON` has applied, is printed unchanged, and the warning names the first such value's kind: `Option "--fields" selects fields of objects, but the output holds a string, which is printed unchanged.`, with `a number`, `a Boolean`, `null`, `an array`, or `a value that is not an object` in place of `a string`. The objects beside it keep the named fields alone.
- **By name.** An [invocation by name](../core/invocation.md#invocation-by-name) types no spelling, so there each `--fields` warning and the refusal name the options by their public names, as core's own problems do: with neither renamed, the sentence reads `Option "fields"` and the refusal's correction `with "format"`, and the refusal's problem has the `spelling` `fields`.

## When author code fails

A `map` that throws takes the [ordinary failure path](../core/failures.md#the-ordinary-failure-path), and an author's catch is final. One outcome has its own text. A value that encodes to nothing, `undefined` at the top, or that `JSON.stringify` throws on, a `bigint` or a cycle, makes the view throw `The value cannot be encoded as JSON. Emit plain JSON data from the action.`, or for `undefined`, `The value cannot be encoded as JSON, because it is undefined. Emit plain JSON data from the action.`, reported through the output-view row of the [ordinary failure path](../core/failures.md#the-ordinary-failure-path). The message carries no engine reason, which differs between runtimes; the thrown error keeps the engine's error as its `cause`.
