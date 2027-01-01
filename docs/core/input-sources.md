---
description: "Where an input reads a value besides argv: environment bindings, configuration sources, and the source resolver contract."
binds: mixed
---

# Input sources

This page states where an input reads a value besides argv: environment bindings and configuration sources. An author uses it to bind an option to a variable or a configuration key, and to write a configuration source.

```ts sketch
// `StringOption`, `ContentOption`, `BooleanOption`, `CountOption`, and `GlobalOptionConfig` accept `env`, except an option that carries the color, verbose, or quiet mark, so `{ type: 'count', verbose: true, env: 'V' }` fails to compile.
// A multiple option binds `env` only beside `envDelimiter`, so `{ multiple: true, env: 'FIELDS' }` fails to compile and `{ multiple: true, env: 'FIELDS', envDelimiter: ',' }` compiles. `envDelimiter` on an option that is neither multiple nor a scalar arity option, or on one that binds no variable, fails to compile.
// Only a scalar string option that binds `env` declares `envAllowEmpty`, so `{ type: 'string', env: 'APP_PREFIX', envAllowEmpty: true }` compiles, and the key on an option that binds no variable, on a multiple option, or on a Boolean, counted, or content option fails to compile.
// Core exports `EnvBinding`, `StringBinding`, and `ListBinding`, so a helper that builds one binding for several options can name it, and `SourceResolver`, `SourceContext`, `SourceAnswer`, and `ContextualStyle`, the type of an action's `style`.
interface EnvBinding {
  env?: string | readonly [string, ...string[]]; // one name, or a non-empty list: AWS_REGION first, then AWS_DEFAULT_REGION
  envDelimiter?: never; // only a multiple or a scalar arity option declares a delimiter
  envAllowEmpty?: never; // only a scalar string option's binding declares it
}
type StringBinding = // a scalar string option's binding: the plain binding, or a variable an empty value may supply
  | EnvBinding
  | {
      env: string | readonly [string, ...string[]];
      envDelimiter?: never;
      envAllowEmpty?: boolean; // true: the first defined name supplies the option, an empty value included
    };
type ListBinding = // a multiple option's binding: no variable, or a variable and its delimiter
  | { multiple: true; env?: never; envDelimiter?: never; envAllowEmpty?: never }
  | {
      multiple: true;
      env: string | readonly [string, ...string[]];
      envDelimiter: string; // the non-empty string that separates the variable's items
      envAllowEmpty?: never;
    };

interface PluginDefinition<Options extends PluginOptions, Theme extends ThemeMapping = ThemeMapping> {
  // ...
  source?: {
    binding: AnyExtension & { readonly target: 'option' };
    load: () => Promise<{ default: SourceResolver<Plugin<Options>> }>;
    schema?: StandardSchemaV1; // the configuration's Standard Schema, whose JSON Schema the graph publishes
  };
}
type SourceResolver<P extends Plugin | ((...args: never[]) => Plugin)> = (
  context: SourceContext<OptionsOf<P>>,
) => Promise<Readonly<Record<string, SourceAnswer>>>;
interface SourceContext<Options extends PluginOptions = PluginOptions> {
  readonly host: Host;
  readonly options: PluginOptionValues<Options>;
  readonly requests: readonly OptionNode[];
  readonly graph: CommandGraph;
  ownOption(name: string, command?: CommandNode): OptionNode | null; // the plugin's own option, by declared name
  readonly out: Out;
  readonly style: ContextualStyle;
  readonly invokedBy: 'argv' | 'name'; // see Invocation by name
  readonly log: Log; // see Logging
}
interface SourceAnswer {
  readonly value: string | boolean | number | readonly string[] | readonly (readonly string[])[]; // a number for a counted option, a tuple or a list of tuples for an arity option
  readonly label: string;
  readonly directory?: string; // the absolute directory of the file the value came from
  readonly strict?: boolean; // true: a value the option's validator rejects fails the run instead of falling back
}
```

```ts
// src/config/extension.ts
import { extension } from '@loomcli/core';
import { z } from 'zod';

// The binding names a key in the plugin's settings file.
export const configKey = extension('@acme/config/key', { schema: z.string(), target: 'option' });

// src/config/plugin.ts
import { plugin } from '@loomcli/core';
import type { Plugin } from '@loomcli/core';
import { configKey } from './extension.js';

const options = { config: { description: 'Read settings from this file.', type: 'string' } } as const;

export function config(): Plugin<typeof options> {
  return plugin('@acme/config', {
    extensions: [configKey],
    options,
    source: { binding: configKey, load: () => import('./source.js') },
  });
}

// src/config/source.ts
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { readExtension } from '@loomcli/core';
import type { SourceAnswer, SourceResolver } from '@loomcli/core';
import { z } from 'zod';
import { configKey } from './extension.js';
import type { config } from './plugin.js';

// Loaded only when an unfilled option carries configKey.
const source: SourceResolver<typeof config> = async ({ host, options, requests }) => {
  const path = options.config ?? './.acme.json';
  const file = await readFile(resolve(host.cwd, path), 'utf8');
  const settings = z.record(z.string(), z.unknown()).parse(JSON.parse(file));
  const answers: Record<string, SourceAnswer> = {};
  for (const request of requests) {
    const key = readExtension(request, configKey);
    const value = key === undefined ? undefined : settings[key];
    if (typeof value === 'string') {
      answers[request.name] = { label: `${key} in ${path}`, value };
    }
  }
  return answers;
};
export default source;

// src/application.ts
import { Application } from '@loomcli/core';
import { z } from 'zod';
import { configKey } from './config/extension.js';
import { config } from './config/plugin.js';

const digits = z.string().regex(/^[0-9]+$/u, 'Supply a whole number.');

// The application binds --limit to a variable and to a configuration key.
const app = new Application('textstat', { plugins: [config()] })
  .option('limit', { env: 'TEXTSTAT_LIMIT', extensions: [configKey('limits.bytes')], type: 'string', validate: digits })
  .action(({ options, out }) => out.print(String(options.limit ?? 'unlimited')));
```

The environment and the configuration map into options, and everything downstream reads options. A value from either is an alternative to giving the option, in every way.

## Precedence

An [option without CLI input](options.md#options-supplied-by-the-host) takes no value from command-line words. A value from an [invocation by name](invocation.md#invocation-by-name) still ranks as argv, including in exclusive groups. Core reads its bindings afresh on each run, validates the winning value and counts a host fill for middleware activation. A default alone never activates middleware. A diagnostic for this option uses the public key in place of a spelling and points to a [source for a missing value](interaction.md#missing-options-without-cli-input).

A [removed option](options.md#removing-an-option) takes part in no tier. Core reads no variable for it, and the configuration source receives no request for it. Another option may bind the same variable or key.

- **Precedence.** For each option, the first tier that supplies a value wins: argv, then the environment, then the configuration source, then the declared default, which for a Boolean option is its polarity's absent value and for a counted option is `0`. The order is fixed and core owns it. No input and no plugin reorders it. A multiple option and a counted option are supplied by argv when they have at least one occurrence, and so is a [last-wins option](options.md#last-occurrence-wins), whose last occurrence beats every other tier. An [implied value](options.md#implied-values) is a value argv supplies, through a bare spelling, so no source supplies one.
- **Exclusive groups.** In an [exclusive option group](options.md#declared-option-groups), the highest tier that claims a member wins: right after the stage fills, and before validation, core withdraws each member a lower tier claimed beside a member a higher tier claimed, so its value is never validated, it reads as unfilled by every tier, it is absent from the `supplied` record, and it activates nothing. A Boolean at its absent value, such as `EXPORT_YAML=0` on a `positive` or `both` option, claims nothing, so it is never withdrawn and never conflicts. So `json = true` in a configuration file with a typed `--yaml` runs with `yaml`, and with a typed `--no-yaml` runs with `json`. A variable outside its grammar on such a member, beside a sibling argv claims, reports no failure. Members one tier claimed still conflict. `oneRequired` counts a withdrawn member, and neither a `requiredTogether` group nor a [one-way requirement](options.md#a-one-way-requirement) that holds one is checked.

## The input-source stage

- **The stage.** Core fills options in one input-source stage, after parsing and before validation. The options in scope are the routed Command's local options and every global option. The stage fills the global options whatever was held, a structural fault on a global option and a group's missing-subcommand error included, so [activation](plugin-contract.md#activation) is identical to typing the flag. An occurrence that faulted supplies nothing, so the stage may fill its option. It fills the local options only when nothing is held, because the [request](middleware.md) is `null` otherwise. An unknown command skips the stage, because routing stopped at its word. An option an [invocation by name excludes](invocation.md#invocation-by-name) is out of scope: the stage reads no variable for it and never asks the configuration source for it, so it takes its declared default.

## Environment bindings

- **Environment binding.** `env` names the variable that supplies the option, or a non-empty list of them, and binding is explicit only: core derives no name, adds no prefix, and accepts no `env: true`. A local option and a global option may bind, whoever declares it, and the author of the declaration names the variable, so a logger plugin that declares `--log-level` binds it with `env: 'LOG_LEVEL'`. An argument cannot bind. A multiple option binds only beside the delimiter its declaration names, under **Environment lists** below, and so does a scalar [arity option](options.md#option-value-arity), under **Environment tuples** below, while a multiple arity option binds no variable. An option that carries the [color mark](color.md), the [verbose mark, or the quiet mark](verbosity.md) cannot bind, because the run reads each before environment preparation. The types reject each binding these rules forbid. The name is read from `host.env` case-sensitively, with no rule about case, so a name no shell sets, such as one that holds a hyphen, never fills the option. A list such as `env: ['AWS_REGION', 'AWS_DEFAULT_REGION']` lets an application migrate a variable name: the first name in list order that holds a non-empty value supplies the option, and the later names are read only when the earlier ones are unset or empty, unless the binding lets an empty variable supply the option, under **Empty values** below. Within one invocation's scope a variable binds at most one option, and a list claims every name it holds; a name the list repeats binds once. Two Commands may bind one variable to their own local options, because only one of them runs.
- **Environment values.** An empty variable is unset and falls through to the next name of its list and then to the next tier, the rule `NO_COLOR` and `FORCE_COLOR` follow, unless a string option's binding declares `envAllowEmpty: true`, under **Empty values** below. A string option receives the variable's value as its raw string. A Boolean option reads the whole value, case-insensitive and untrimmed: `true`, `yes`, `y`, `on`, and `1` are true, and `false`, `no`, `n`, `off`, and `0` are false. The value states the option's value, not a spelling, so `VERBOSE=false` means false under positive, negative, and both polarity. Any other value on the name that supplies the option is a usage failure naming that variable, and it never falls through to a later name of the list. The failure reads, `Option "--verbose" (from VERBOSE): Use true, false, yes, no, y, n, on, off, 1, or 0.`, and it fills nothing: no lower tier fills the option, and it activates nothing. A [counted option](options.md#counted-options) reads the whole value as a count when it is one or more ASCII decimal digits, so `0`, `3`, `007`, and `12` fill `0`, `3`, `7`, and `12`. Any other value, `-1`, `1.5`, ` 3`, and `three` included, is the same usage failure with the issue `Use a whole number of 0 or more.`, and it fills nothing in the same way. A variable fills a string option that declares an implied value with the string it holds, never with the implied value.
- **Values outside UTF-8.** A variable's value is judged as the same word in argv is. An option that takes a path, a content option included, opens exactly the file the value's own bytes name, and each item an `envDelimiter` splits keeps its bytes. An option that takes text rejects a value outside UTF-8 as a usage failure that names the variable and never repeats the value, `Option "--title" (from NOTES_TITLE): Supply valid UTF-8 text.`, and a Boolean or counted option rejects it with the issue of its own grammar. A variable no option in scope reads, or one a higher tier overrides, fails nothing. The TypeScript runtime replaces such bytes with U+FFFD before Loom reads the environment, so there the option receives the replaced text. [`host.undecoded`](host.md#text-outside-utf-8) names such a variable on Linux.
- **Environment lists.** A multiple string option and a multiple content option bind `env` beside `envDelimiter`, the string that separates the items, which the author declares and the types require; core derives no default delimiter. The variable that supplies the option is found as for every binding, and an empty variable is still unset. Its value splits at each occurrence of the delimiter, matched literally from left to right, and each piece is one item, in order, so with `envDelimiter: ','` the value `name,size` fills `['name', 'size']`, and a value that holds no delimiter fills a list of one item. No item is trimmed, and no character escapes the delimiter, so an item that holds it is supplied through argv or the configuration source. A delimiter at either end of the value or beside another fills an empty item in its place, so `name,` fills `['name', '']`, and each item passes the option's validator, as an occurrence in argv does: `z.string().nonempty('Supply a field name.')` rejects the stray delimiter with `Option "--field" (from FIELDS) at 1: Supply a field name.`, the item's position counted from 0. A content option reads each item as a path, as it reads the path a variable supplies to a scalar content option. The list is the environment tier's one fill: occurrences in argv supply the option first, and a variable that supplies the list keeps the configuration source and the default from applying and never joins them. A non-empty variable fills at least one item, so it satisfies `required`.
- **Environment tuples.** A scalar [arity option](options.md#option-value-arity) binds `env` beside `envDelimiter`, which the types require there as they do on a multiple option. The variable's value splits at each delimiter as a list does, untrimmed and with empty items kept, and must give exactly the declared count of items, so `BOX_SIZE=800x600` with `envDelimiter: 'x'` fills `['800', '600']`, and each item passes the option's validator as a word in argv does. Any other count is an `invalid` problem of the run's `InputError` with one issue, which renders in the environment fill's ordinary form, `Option "--size" (from BOX_SIZE): Use 2 values separated by "x".`, with exit code 2, and it fills nothing, as a Boolean variable outside its grammar fills nothing. An empty variable splits into one empty item and never fills the count, so the types reject `envAllowEmpty` beside `arity`, and an empty variable is unset and the option falls through to the next tier. A multiple arity option binds no variable, which the types reject, because one delimiter cannot separate the tuples from their words.
- **Empty values.** A scalar string option without an arity that binds `env` may declare `envAllowEmpty: true`, and the types accept the key on no other option. Under it, the first name in list order that the environment defines supplies the option, its value empty or not, and a name the environment does not define is skipped. So with `env: ['APP_PREFIX', 'LEGACY_PREFIX']` and `envAllowEmpty: true`, `APP_PREFIX=` fills `''`, `LEGACY_PREFIX` is never read, and the configuration source and the default do not apply, so an operator clears a prefix the configuration file supplies as `--prefix=` clears it. The empty string is an ordinary fill: it satisfies `required`, it passes the option's validator, so a validator that rejects an empty value fails with `Option "--prefix" (from APP_PREFIX): <issue>`, and it never fills the implied value. A [dotenv](../plugins/dotenv.md) file's `FOO=` is a defined empty variable once imported, so it supplies `''` under the key as a process's own empty `FOO` does. Without the key, or with `envAllowEmpty: false`, an empty variable is unset as above.
- **Host conventions.** `NO_COLOR`, `FORCE_COLOR`, and `TERM` are core's [rendering policy](styles.md#rendering-policies), read by presence. They are not environment bindings, and the Boolean grammar does not apply to them. An option may bind `NO_COLOR`, `FORCE_COLOR`, or `TERM`. Rendering policy still reads the variable by presence, and the binding reads it under the rules above. The option that carries the [color mark](color.md) binds no variable and no configuration key, and neither does the option that carries the [background mark](background.md). `COLORFGBG`, `STY`, and `INSIDE_EMACS` are inputs to the run's [background](background.md), read by presence and value from the captured environment. They are not environment bindings either.

## Configuration sources

- **Configuration source.** A plugin definition may declare `source: { binding, load }`. `binding` is an option-target descriptor the plugin lists under its own `extensions`. An option that carries a value of it is configuration-bound, so core knows which options to ask about without knowing what the binding means, and core holds no store, file format, or path grammar. After argv and the environment, core collects the in-scope options that are still unfilled, configuration-bound, and hold no environment fault, the global options first and then the routed Command's own, each in declaration order. When there are none, core never loads the source. Otherwise it loads the source lazily, as it loads a middleware, and calls the resolver once and awaits it. The context holds the host, the plugin's own option values, the requests, which are the `OptionNode` of each collected option, and `graph`, the graph `inspect()` would return, which a run that calls a source builds as a run with a middleware chain does. Each request is the node itself inside `graph`, so `graph.globals.includes(request)` tells a global option from a local one. It also holds `out`, the channel object a middleware receives, and `style`, the contextual style an action receives, so a source warns through `out.warn` and the `lanes.warn` view, escaping raw data with `style.escape` first. A warning writes when the source runs, ahead of any takeover, so a source that warns under `--help` prints the warning on stderr before the page. `out.fatal()` in a source throws a `FatalError`, which core reports with its message and its class's code, 1, as it reports any failure from a source, and `out.results()` takes a `never` argument, so a JavaScript call throws a plain `TypeError`, as a middleware's does. The source's own options resolve from argv, the environment, and their defaults, and pass their validators, before the call, and they are never requested. When one is rejected, core never calls the source and reports the problem with the other validation problems, in their order; a rejected own option is not a source failure. An option the skipped source would have filled reports no missing value, and an absence rule never judges its omission, because the operator's configuration may hold it. A binding value on an option of an application that does not install the declaring plugin is inert, as every extension value of an uninstalled plugin is.
- **The configuration schema.** A source may also declare `schema`, a Standard Schema for the whole configuration it reads. Core never validates with it and never passes it to the resolver: at graph build core derives its input-side JSON Schema through the Standard JSON Schema channel, as it derives an [input schema](validation.md#input-schema), and publishes it as the graph's `configuration` fact under [Graph inspection](graph-inspection.md), so the manifest and every other projection read the configuration's JSON Schema with no wiring. A schema with no converter publishes `null`, and so does a converter that throws or returns anything but a plain object, in every build and with no fault: unlike an input's converter, it is never `@loomcli/core/schema-converter-failed`, because the author installed the source to read a configuration, and a part JSON Schema cannot express, such as zod's `z.bigint()` or `z.date()`, must not fail their runs.
- **Answers.** The resolver returns a record keyed by `request.name`, the option's public name, whoever contributed the option. An [option edit](options.md#what-an-edit-changes) that renames the option changes that name and neither the option's variables nor its configuration binding, so a renamed option still reads the variable and the key it was declared with. An edit whose `extensions` hold a binding value replaces the declared binding. An answer holds a value of the option's raw type, a string for a string option, a Boolean for a Boolean option, a whole number of 0 or more for a counted option, a list of strings for a multiple option, a tuple of exactly the declared count of strings for an [arity option](options.md#option-value-arity), and a list of such tuples for a multiple arity option. An answer of another shape or length is outside the answer rule below, as an answer of the wrong raw type is, with the sentence `Plugin "<id>" answered option "<name>" with a value that is not an array of 2 strings.`, or `... an array of arrays, each of 2 strings.` on a multiple arity option. It also holds a label, one line that holds a character other than whitespace, which core prints in diagnostics. A requested option with no key in the record has no answer and falls through to its default. A configuration answer of an empty string or an empty list is a fill: it keeps the default from applying and activates, and only a missing key is no answer. An answer may hold `directory`, the absolute path of the directory of the file the value came from, under **File-relative values** below, and `strict`, under **Strict answers** below.
- **A rejected configuration fill falls back.** When the configuration source filled an option and the option's validator returns issues, core drops the fill, and the option reads as unfilled by every tier: its declared default applies, or it is omitted, under [Absence and defaults](validation.md#absence-and-defaults). A `required` option then reports its missing-value error, and an option that declares `validateOmitted` calls its validator with `undefined`. A dropped fill is not present, so it activates no middleware. A multiple option's list is one fill, so one rejected item drops the whole list, and an arity option's answer is one fill too, so a word its validator rejects drops the whole answer, or fails the run for a `strict` answer. A [content option](validation.md#content-inputs) has no validator, so a path the configuration source filled that core cannot read as content is dropped the same way, and the option then reads as unfilled. Core logs one `log.debug` event for each dropped fill, which shows at `-v` and above: `Ignored option "--min-bytes" from minBytes in .textstat.toml: Supply a byte count.`, naming the option by its [reported spelling](failures.md#failure-classes), the answer's label, and the first issue's message, with an issue path after the option as a failure prints it, `Ignored option "--field" at 1 from fields in .textstat.toml: Supply a field name.` A value from argv or the environment that its validator rejects still fails the run with code 2, and a validator that throws is still a developer error. The validation context's `supplied` record is taken before any validator runs, so it keeps the raw value the source filled.
- **Strict answers.** An answer that holds `strict: true` does not fall back. Core judges it as it judges an environment fill: a value that the option's validator rejects is an `invalid` problem, collected with the other validation problems, and the run fails with code 2. A content option's path that core cannot read fails the run in the same way. The diagnostic names the answer's label in parentheses, under **Diagnostics** below: `Option "--webhook" (from delivery.webhook in .collector.toml): Expected an absolute URL with the scheme https.` Core writes no `-v` line for such a fill. An answer without `strict`, or with `strict: false`, falls back as above. The flag changes nothing else: the value is a fill in every sense, `supplied` holds it, and an exclusive group that withdraws it never validates it. A `strict` that is not a Boolean is outside the answer rule below, with the sentence `Plugin "<id>" answered option "<name>" with a strict flag that is not true or false.` The [configuration plugin](../plugins/config.md#the-strict-setting) sets `strict: true` on each answer that its `strict` setting covers.
- **File-relative values.** An answer that holds `directory` is validated with a context whose `host` is the run's host with `cwd` replaced by that directory, so [`path()`](../libs/validators.md) and any validator that reads `host.cwd` resolve a relative value against the file's directory, and a content option reads a relative path against it too. Every other field of the host is the run's, and the action's `host` is unchanged. A dropped fill holds no value, so the omission call of an option that declares `validateOmitted` reads the run's own host. A `directory` that is not a string holding an absolute path is outside the answer rule below.
- **One source.** An application has at most one configuration source. A second installed plugin that declares one is a declaration error from the Application constructor naming both plugins, as a second claim on the [theme slot](styles.md#plugindefinitiontheme-field) is.

## Filled values

- **Supplied in every sense.** A filled value satisfies `required`, and a list satisfies the at-least-one rule of a required multiple option by its length, so an empty list still reports the required message. A filled value never triggers `validateOmitted`, because the validator receives the filled value and not `undefined`. It appears in the [validation context](validation.md#validation-context)'s `supplied` record as the raw value. The action, the request, and the graph cannot tell which tier supplied a value. Provenance is internal to core, which reads it for its failure messages and for exclusive option groups, and nothing publishes it, except that a [middleware](middleware.md) reads under `spellings` how its own plugin's options were typed, which a filled option never has.
- **Diagnostics.** A failure on a filled value keeps the option as its subject, named by its public key when CLI input is off and otherwise by the spelling an operator would type under [Absence and defaults](validation.md#absence-and-defaults), and adds the source in parentheses after it: `Option "--limit" (from TEXTSTAT_LIMIT): Supply a whole number.`. An issue path follows the parenthesis. A configuration fill its validator rejects, or a content path core cannot read, falls back rather than failing, unless its answer is strict, so a configuration label reaches a failure only through a strict answer or a presence rule, such as the required message for an empty list a source answers for a required multiple option. The environment's label is the name of the variable that supplied the value, so `Option "--region" (from AWS_DEFAULT_REGION): ...` when the first name was unset, and the configuration source supplies the label of each answer, such as `limits.bytes in ./.acme.json`. A message about a value given in argv is unchanged. A fault on a filled value is an ordinary `InputProblem`, and `InputProblem` gains no field. A Boolean variable outside the grammar is an `invalid` problem whose one issue reads `Use true, false, yes, no, y, n, on, off, 1, or 0.`, a counted option's variable outside its grammar one whose issue reads `Use a whole number of 0 or more.`, and an arity option's variable that splits into another count of items one whose issue reads `Use 2 values separated by "x".`, with the count and the delimiter its declaration names. The parenthesized source appears in core's default text alone, so a view that renders `problems` cannot print it.
- **Held faults.** Every environment and configuration fault is held like any validation fault under [Invocation](invocation.md) and raised only at the dispatch boundary, so a takeover such as `--help` reports none. A Boolean or counted variable outside its grammar and an issue on a filled value are validation-phase problems, collected in authoring order with the rest, the globals first. A plugin fault or a failure from the source stops the stage, fills nothing more, and takes the place of every problem collected, as a validator's developer error does. A structural fault and the missing-subcommand error keep their rank ahead of all of them, and after either one core validates the global options alone. Under any of these faults core still validates each of a plugin's own options whose tokens parsed, for [`ownOptions`](middleware.md) alone, so `textstat --format json -c missing.json one.txt` writes the configuration failure as the formatter's JSON line, and the held fault stays the one raised. A run cancelled while a source call is in flight awaits it, as it awaits a validator, and starts nothing further.

## Projections

- **Projections.** `inspect()` publishes `env` on every [`OptionNode`](graph-inspection.md) variant, an array of the bound variables in declaration order, empty when the option binds none, `envDelimiter` on the string and content variants, the delimiter a multiple or scalar arity option's binding declares, or `null` when the option declares none, and `envAllowEmpty` on the string variant alone, `true` when the binding declares `envAllowEmpty: true` and otherwise `false`. The [manifest](../plugins/manifest.md) copies `env` into every option entry, `envDelimiter` into the string and content entries, and `envAllowEmpty` into the string entry alone. Both help [variants](../plugins/help.md#help-variants) print each listed option's variables as its `env:` fact and its configuration key as its `config:` fact, names alone and never a value, unless the option's `helpInput` holds `hideBindings: true`, and the [man page](../plugins/manpage.md) prints them too. Help and the man page print a multiple option's delimiter beside its variables, and the man page says when an empty value supplies the option. A configuration binding is the declaring plugin's extension value, which `inspect()` already publishes under `extensions`, and core adds no fact for it.

## Input source declaration errors

Each rule below is a `DeclarationError` with code 1 that throws at the moment [Declaration faults](declaration-faults.md) assigns it. A diagnostic names the declaration as `Global option "limit"`, `Command "count" option "limit"` or `The root Command option "limit"` for a local option, and `Plugin "@loomcli/log" option "verbose"` for an option a plugin declares. The types reject `env` on an argument, with a value that is not a string, on a multiple option or a scalar arity option that declares no `envDelimiter`, and on a multiple arity option, and they reject `envDelimiter` on an option that is neither multiple nor a scalar arity option, or that binds no variable, and `envAllowEmpty` on an arity option.

- **One variable per option.** Within one invocation's scope a variable binds one option, and a list claims every name it holds. The two sides name any pair of a global option and a local option, and an option a plugin declares against an application's is the same fault: [`@loomcli/core/variable-bound-twice`](diagnostics.md#loomclicorevariable-bound-twice).
- **A non-empty delimiter.** A multiple option's or a scalar arity option's `envDelimiter` holds at least one character, because an empty string occurs between every two characters and separates no item: [`@loomcli/core/env-delimiter`](diagnostics.md#loomclicoreenv-delimiter).
- **One configuration source.** An application installs one configuration source: [`@loomcli/core/slot-taken`](diagnostics.md#loomclicoreslot-taken).

The types give a source a loader and an option-target binding. Core admits the binding's descriptor itself, so a binding the plugin does not also list under `extensions` works the same. A plugin's own options resolve before its source loads, so a value of the binding on one of them is never filled from that source.

## When author code fails

A source's loader or resolver that throws or rejects takes the [ordinary failure path](failures.md#the-ordinary-failure-path), and an author's catch is final. The outcomes below differ from an action's, and each is held and raised at the dispatch boundary, as the held-faults rule above states.

- **A `LoomError`.** A resolver that throws or rejects with a `LoomError` reports that failure with its class's code, as an action's failure reports, and an application's own failure class keeps its [declared code](failures.md#declared-exit-codes). Only the resolver's own throw or rejection reports this way: a failure thrown while core reads the answers, a `LoomError` included, is a plugin fault under **Any other throw**.
- **An `InputError`.** It is a usage failure with code 2, with the message and problems the source gave it. A source uses it for a mistake in the invocation that only it can see, such as a file the operator named that does not exist. A problem the source reports for a requested option names it by [`reportedSpelling(request)`](failures.md#failure-classes), the spelling core's own validation reports, so the source never derives it. In an [invocation by name](invocation.md#invocation-by-name), where `invokedBy` reads `'name'`, it names the option by its public name, `request.name`, as core's own problems do there.
- **Any other throw.** A resolver that throws or rejects with anything that is not a `LoomError` and that no [translator](failures.md#translators) answered is a defect of that plugin, an internal error with code 1: [`@loomcli/core/foreign-throw`](diagnostics.md#loomclicoreforeign-throw). A throw while core reads the source's answers, a getter on the record or on an answer included, is never offered to a translator. Both report as `Plugin "<id>" failed in its configuration source: <reason>.`
- **A loader that fails.** A `load` that throws or rejects, or a module that exports no default source function, is a defect with code 1: [`@loomcli/core/plugin-loader-failed`](diagnostics.md#loomclicoreplugin-loader-failed).
- **Answers outside the rule.** Answers that are not a record, an answer for an option core did not request, a value of the wrong type for its option, and an answer that is not `{ value, label }` with an optional `directory` and an optional `strict`, whose label is not one line that holds a character other than whitespace, whose `directory` is not an absolute path, or whose `strict` is not a Boolean are defects with code 1, each with its own sentence: [`@loomcli/core/source-answers`](diagnostics.md#loomclicoresource-answers).
- **A configuration file.** A missing or malformed configuration file is not a core fault: the configuration plugin decides how to treat one, and a source that answers nothing leaves every option to its default.

A fault of either kind renders by build, as the Developer Diagnostic in a development build and the generic defect message in a distributed one, under [Development builds](release-facts.md#development-builds).
