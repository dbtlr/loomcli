---
description: "The plugin contract: identity and installation, global options and settings from plugins, plugin Commands, activation, environment preparation, and views from plugins."
binds: mixed
---

# Plugin contract

Core installs no plugins. An Application opts in to each plugin, first-party or third-party, through the same public contract. An author can replace a capability by choosing a different plugin without first undoing a built-in registration.

A TypeScript plugin is a frozen value returned by `plugin(identity, definition)`. Its entry module supplies declarations. The Application attaches the plugin’s [Commands](#plugin-commands) when constructed. [Build hooks](lifecycle-hooks.md) can contribute to individual Commands and check the finished graph. [Graph reuse](graph-inspection.md#reusing-the-built-graph) skips those hooks on later runs of that build.

During a run, [lifecycle hooks](lifecycle-hooks.md) receive specific events, such as preparing the environment or reporting a failure. A [middleware](middleware.md) can wrap dispatch or take over the invocation. Core loads the middleware only if it [activates](#activation) and the chain reaches it. A plugin that contributes only declarations needs no middleware.

The optional [theme contribution](styles.md#plugindefinitiontheme-field) claims the single theme slot, and the optional configuration source claims the single source slot. A plugin declares no part in the process's signals: it registers an [`onShutdown`](signals.md#onshutdown) handler from its middleware's context when it must restore something at a shutdown.

```ts sketch
interface PluginDefinition<Options extends PluginOptions, Theme extends ThemeMapping = ThemeMapping, Names extends Readonly<Record<string, string>> = Readonly<Record<string, string>>, Returned extends AttachedCommand = AttachedCommand> {
  theme?: Theme & ThemeConstraint<Theme>;
  options?: Options;
  localOptions?: OptionSet<Readonly<Record<string, OptionConfig>>, Names>; // see Attaching an option set
  middleware?: {
    activate: 'always' | readonly (keyof Options & string)[];
    load: () => Promise<{ default: Middleware<Plugin<Options>> }>;
  };
  onCommandAttach?: (command: AttachedCommand<never>) => Returned;
  onUnknownOption?: UnknownOptionHook;
  onGraphBuilt?: GraphBuiltHook; // see Judging the built graph
  onFailure?: FailureHook;
  onLog?: LogHook; // see Observing log events
  onLiveRegions?: LiveRegionsHook; // see Observing live regions
  onEnvironment?: EnvironmentHook; // see Environment preparation
  extensions?: readonly AnyExtension[];
  views?: readonly ViewContribution[];
  translators?: readonly Translation[];
  failureEncoders?: readonly FailureEncoding[]; // see Failure encoders
  phrasebooks?: Readonly<Record<string, readonly Phrasebook[]>>; // see Localization
  source?: {
    binding: AnyExtension & { readonly target: 'option' };
    load: () => Promise<{ default: SourceResolver<Plugin<Options>> }>;
    schema?: StandardSchemaV1; // the configuration's Standard Schema, whose JSON Schema the graph publishes
  };
  commands?: readonly Command<unknown, unknown, PluginOptionValues<Options> & OwnOptionValues<Options>>[];
}
```

`Plugin<Options>` carries its options as a type parameter used in a read position alone and defaults to `Plugin<PluginOptions>`, so a `plugins` list holds plugins with different options the way `views` holds overrides for different keys. The parameter is therefore covariant, which is what lets `plugins`, `Middleware`, and `load` accept a narrower plugin; Command globals instead express a requirement on the receiving Application. `AnyExtension` is the descriptor supertype a plugin's `extensions` list uses: it publishes the identity, the target, and whether the extension collects, and erases both the schema and the factory call signature, because a schema-typed call signature relates only by schema identity and a list cannot name one schema per element. A descriptor is assignable to it; an extension value is not. A plugin that loads a middleware annotates its factory's return type, and exports its options type when it declares options. That annotation is the boundary that breaks the type cycle between the entry module, which names the middleware module in `load`, and the middleware module, which type-imports the plugin.

```ts sketch
// src/help/plugin.ts, the entry module of the @loomcli/plugins/help subpath
import { plugin } from '@loomcli/core';
import type { Plugin, PluginOptions } from '@loomcli/core';

import { packageName } from '../constants.js';
import { attachHelp } from './attach.js';
import { helpArgument, helpCommand, helpInput } from './extension.js';
import { helpHint } from './hint.js';
import { helpPage } from './views.js';

const options = {
  help: { control: true, description: 'Show this help.', short: 'h', type: 'boolean' },
} satisfies PluginOptions;
export type HelpOptions = typeof options;

export function help(): Plugin<HelpOptions, {}, never> {
  return plugin(`${packageName}/help`, {
    extensions: [helpArgument, helpCommand, helpInput],
    middleware: { activate: ['help'], load: () => import('./middleware.js') },
    onCommandAttach: attachHelp,
    onFailure: helpHint,
    options,
    views: [helpPage],
  });
}
```

For TypeScript packages, keep the package name in a constant, as the pack does in `src/constants.ts`, and check it against `package.json` in a test. This keeps a plugin’s identity independent of the build layout. Importing the package manifest at runtime can copy a second manifest with workspace dependencies and export paths into a compiler’s output. A module inside the output must not import its own package by name.

## Identity and installation

A plugin's, an extension's, and a view's identity is a string core compares by equality. By convention it is an npm package name, scoped or unscoped, of lowercase letters, digits, `-`, `.`, and `_`, then zero or more subpath segments, each after a `/` and each of lowercase letters and digits in words joined by single hyphens, such as `help`, `@acme/config`, `@loomcli/plugins/help`, and `@loomcli/core/lanes/stdout`. The package part is the package part of a [rule identity](declaration-faults.md#developer-diagnostics), which adds a mandatory rule name and which `diagnosticRule()` checks, so a package that declares diagnostic rules keeps its identity in the convention. `plugin()`, `extension()`, and `view()` do not check the convention. An identity installed twice, and two distinct descriptors or declared views that share an identity, stay declaration faults.

For a plugin, the convention is the package name for a package that ships one plugin, and `<package name>/<plugin>` for a package that ships several, both built from the package-name constant, which a test keeps equal to the `name` in `package.json`, so the identity and the package stay in sync. An application-local plugin names itself the same way, under the application's own name. Identity is fixed where the plugin is defined and never changes at installation, because the extensions a plugin defines carry that identity in modules the plugin's consumers import statically.

An Application installs plugins through `plugins` in its options object. Installation order is the order every plugin contribution composes in, so the application source shows the precedence. The list is the only way in: there is no install call on the fluent chain, no default set, and no removal. Replacing a first-party behavior means omitting one plugin and installing another. The constructor rejects a plugin another installed copy of `@loomcli/core` built and an identity installed twice.

```ts
// src/application.ts
import { Application } from '@loomcli/core';
import { help } from '@loomcli/plugins/help';

import Package from '../package.json' with { type: 'json' };

export const jsonkit = new Application('jsonkit', {
  plugins: [help()],
  version: Package.version,
});

// package.json
{ "name": "jsonkit", "version": "0.2.0", "type": "module" }
```

## Global options from plugins

```ts sketch
type GlobalOptionConfig = OptionConfig & { readonly required?: never; readonly validateOmitted?: never };
type PluginOptions = Readonly<Record<string, GlobalOptionConfig>>;
type PluginOptionValues<Options extends PluginOptions> = {
  readonly [Name in keyof Options & string]: OptionValue<Options[Name]>;
};
```

```ts
// src/plugin.ts
import { plugin } from '@loomcli/core';
import type { Plugin, PluginOptions } from '@loomcli/core';
import { oneOf } from '@loomcli/validators';

const packageName = '@acme/log';

const options = {
  level: { description: 'Set the log level.', env: 'ACME_LOG', type: 'string', validate: oneOf(['debug', 'info', 'warn']) },
} satisfies PluginOptions;
export type LogOptions = typeof options;

export function log(): Plugin<LogOptions> {
  return plugin(packageName, { middleware: { activate: 'always', load: () => import('./middleware.js') }, options });
}

// Any action of an application that installs log() reads it typed:
//   const level: 'debug' | 'info' | 'warn' | undefined = options.level;

// src/middleware.ts
import type { Middleware } from '@loomcli/core';
import type { log } from './plugin.js';

const middleware: Middleware<typeof log> = async ({ next, options, log }) => {
  if (options?.level === 'debug') log.debug('Dispatching command');
  await next();
};
export default middleware;
```

A plugin declares global options under `options`, keyed by name. They are global options with no difference from the ones `globalOption()` declares.

- **One configuration.** An entry takes `GlobalOptionConfig`, the configuration `globalOption()` takes: everything `option()` takes except the [presence rules](commands.md#a-global-option-declares-no-presence-rule). Every option kind, a [counted option](options.md#counted-options) included, a validator, a default, an [implied value](options.md#implied-values), `multiple`, an [environment binding](input-sources.md), the core facts, and `extensions` all apply, under the rules of [Local options](options.md). `plugin()` applies every rule an option declaration meets at its call. `satisfies PluginOptions` checks each entry's keys, but not a default against its type or its validator's input, which `option()` checks at compile time, so a default its validator rejects meets `@loomcli/core/invalid-default` from `run()`.
- **One parse.** Routing reads a plugin's option like every global option, and every Command's table holds it, so it shares short groups with the routed Command's local options: `textstat -ht` sets help's `help` and the root's `total`. A structural fault on it is the fault any option produces, held under [Global consumption and routing](commands.md#global-consumption-and-routing).
- **One validation.** Its value validates with the other global options, in authoring order after the application's own and then in plugin installation order, and a rejected value is an ordinary input problem with exit code 2.
- **Every reader.** Its validated value reaches every action and every middleware's `options`. An action's type names it through the installed plugin tuple: the Application's own action reads it from the constructor's `plugins`, and a Command built where the Application's `Register` augmentation is visible reads it through `EnvironmentOf`, under [Modular authoring](commands.md#modular-authoring). A [plugin Command](#plugin-commands) receives it at run time, and its types name no global option but those its [providers](providers.md) read, because it compiles without the Application. A plugin typed as the wide `Plugin`, or a list widened to `Plugin[]`, names no option in an action's type; the value still reaches the action at run time.
- **Its own plugin keeps three things.** [Activation](#activation) lists the plugin's own option names, [`spellings`](middleware.md) records how its own options were typed, and [`ownOptions`](middleware.md) holds its own options' validated values under a held fault. None reaches another plugin's options or the application's. An application can [edit the option](#editing-a-plugins-options), and the plugin's code keeps [its own name](#a-plugins-own-names) for it.
- **Collisions.** Every collision is a declaration error, by key, by spelling, or by variable, against an application global option, a local option on any Command, or another plugin's option, under [Plugin declaration errors](#plugin-declaration-errors).
- **Types.** `GlobalOptionConfig`, `PluginOptions`, and `PluginOptionValues<Options>` are exported, as `OptionsOf` is. `PluginOptionValues` maps each declaration through the same `OptionValue` an action's options use, so a validated option reads as its validator's output.

## Plugin settings

A plugin factory that lets an application choose a spelling takes one optional settings object, and a chosen short spelling is its `short` key, one ASCII letter, so `format({ short: 'f' })` gives `--format` the spelling `-f`. Every first-party plugin that offers a short spelling takes it this way. No factory takes a setting for a long spelling, because an application [edits any plugin's options](#editing-a-plugins-options) the same way. A factory with no settings, or settings without `short`, declares its option with the short spelling it ships with, which may be none.

```ts sketch
function isProseLine(value: unknown): value is string;
```

A factory judges its own settings: it fills each omitted setting with its default and judges only a real conflict between settings. Core exports no settings check: each factory's typed settings reject a settings value of the wrong shape at compile time, and core adds no rule for a value that bypasses them. A `short` setting reaches core as the option's short spelling, whose ownership is judged at the earliest point that knows both owners: construction or an option or Command attachment for globals, and graph build for a hook-declared option.

`isProseLine(value)` answers whether a value is one line of prose: a string that holds a character other than whitespace and no line terminator, the rule a configuration source's label follows. A plugin whose setting prints inside one line judges it against core's rule instead of a copy, as `version()` judges its postfix, and throws its own rule's `DeclarationError`. `isProseLine` is exported from `@loomcli/core`.

### Editing a plugin's options

An application can give an option that a plugin contributes another name, another short spelling, other aliases, or more [extension values](options.md#what-an-edit-changes), [turn off its CLI input](options.md#options-supplied-by-the-host), or [remove it](#a-removed-option). `withOptions(edits)` is on every plugin value, so a plugin needs no setting for it:

```ts
import { Application, Command } from '@loomcli/core';
import { format } from '@loomcli/plugins/format';
import { table } from '@loomcli/plugins/table';

interface Screening { screen: string; start: string }

const shows = new Command('shows', { description: 'List the screenings.' })
  .option('format', { description: 'Keep one film format.', type: 'string' })
  .rows<Screening>({
    views: {
      list: table({
        columns: [
          { key: 'start', header: 'START' },
          { key: 'screen', header: 'SCREEN' },
        ],
      }),
    },
  })
  .action(({ out }) => out.results([{ screen: '02', start: '17:10' }]));

export const reel = new Application('reel', {
  plugins: [format().withOptions({ format: { name: 'output' } })],
}).command(shows);
```

```text
$ reel shows --format 35mm --output jsonl
{"screen":"02","start":"17:10"}
```

```ts sketch
type ShortLetter = NonNullable<StringOption['short']>; // one ASCII letter
interface OptionEdit {
  readonly cli?: boolean;
  readonly name?: string; // a bare name such as 'output'
  readonly short?: ShortLetter | false; // false removes the short spelling
  readonly aliases?: readonly string[]; // replaces the unadvertised aliases
  readonly visibleAliases?: readonly string[]; // replaces the advertised aliases
  readonly extensions?: readonly ExtensionValue<'option'>[]; // one more layer of values
}
// `Attached` holds the declared names of the options the plugin attaches and of its Commands' options.
// `Names` maps a global option's declared name to its public name, where an edit renamed it, and to
// `false`, where an edit removed it. Such a key takes `false` alone.
interface Plugin<Options, Theme = {}, Attached extends string = string, Names = {}> {
  withOptions<
    const Edits extends {
      readonly [Name in (keyof Options & string) | Attached]?: Name extends keyof Names
        ? Names[Name] extends false ? false : OptionEdit | false
        : OptionEdit | false;
    },
  >(
    edits: Edits, // a new name for a global option that is not one literal string does not compile
  ): Plugin<Options, Theme, Attached, RenamedGlobals<Options, Names, Edits>>;
}
```

- **Which options.** Every option the plugin contributes: its global options, the local options it attaches through `localOptions` or `onCommandAttach`, and the options its own [Commands](#plugin-commands) declare, at every depth. The plugin's identity and its Commands' names stay as they are.
- **What an edit changes.** The [properties of an option edit](options.md#what-an-edit-changes): the name, CLI exposure, the short spelling, the two alias lists, and extension values, or `false` to remove the option. A factory's own setting, such as `format({ short: 'f' })`, applies first, then an attached set's edits, then the plugin's in the order of the calls. The last value stated for a property wins, and a property no edit states keeps the value it had. Extension values add up in layers instead. Everything else about the option stays: its type, validator, default, and environment variables, and its configuration key unless an extension value the edit states binds another.
- **One mapping, everywhere.** An edit applies wherever the plugin contributes an option under that declared name, a group's hidden one included. It never changes which Commands receive the option.
- **Keyed by the declared name.** The key is the name in the plugin's code, or in the set's `optionSet()` call when the option comes from a set, whether the plugin attaches the set or one of its Commands applies it, and whether or not the set or an earlier `withOptions()` renamed it. So one edit reaches a set the plugin attaches and its own Command applies. An action on a plugin Command that applies a renamed set still reads the option under the name the set gave it, the name it compiled against. One call can swap two names or two short letters, because core judges the spellings that result and no step between.
- **A new value.** `withOptions()` leaves its receiver as it was, so one plugin value can serve two applications under different names.
- **The plugin reads its own names.** [Code a plugin supplies](#a-plugins-own-names) finds the option under the declared name. Everyone else uses the public name: the operator, the application's actions, another plugin, a middleware's `request`, `inspect()`, every projection, and [`invoke()`](invocation.md#invocation-by-name).
- **When an edit is judged.** `withOptions()` throws for a name or an alias that breaks the [declared-name rule](options.md). It judges no collision, because options on separate Commands may take one name, and a later call may change an edit. A global option's edits, and those of an option the plugin's Commands declare, apply when the Application is constructed, so a collision throws where the same collision of unedited options throws. An attached option's edits are judged at build, where the option meets its Command.
- **Collisions.** Core judges public names and the spellings that result once every edit has applied. A name or a spelling something else holds is the collision error under [Plugin declaration errors](#plugin-declaration-errors), and names both owners. One plugin that attaches two options of one declared name to one Command, or one with the declared name of its own global option, is the same error whatever their public names, because its middleware could not tell them apart. A plugin's Command can still hold two options under one key when a set gave them different names: from two sets the Command applies, or from a set the Command applies renamed and the plugin attaches as declared. The application builds, and the plugin's code reads each under the name its set gave it, but an edit of that key is the same error, because it could mean either.
- **Keys core knows.** On a plugin whose type states every option, a key outside them does not compile. That is a `plugin()` call with neither a hook nor `commands`, and a factory annotated with the third type argument, as `format()` returns `Plugin<{}, {}, 'fields' | 'format'>` and `help()` returns `Plugin<HelpOptions, {}, never>`. On any other plugin, editors complete the global options, the names in `localOptions`, and the names a hook's returned value carries, and any other key compiles too, because a hook that builds its value up in one variable carries only the names of the first assignment, and a list of Commands states no option. Build checks every key the types let through.
- **Types.** An action that reads the plugin's options from the installed plugin tuple reads a renamed global option under its new name, with the option's own type, and the old name is not on its `options`. A removed global option is not on them either. So a global option's new name is [one statically known name](application.md#authoring-order), as in `globalOption()`.
- **A key that matches nothing.** After every hook has run over the whole graph, an edit whose key names no option the plugin contributed is a declaration error: [`@loomcli/core/option-edit-unmatched`](diagnostics.md#loomclicoreoption-edit-unmatched). It names the plugin and the key, as `Plugin "@acme/stamp" has an edit for option "stmap", which it adds nowhere in this application.` A key in `localOptions` always matches. An edit of the formatter's `fields` fails in an application where the formatter adds `--fields` nowhere. Another owner's option of that name never satisfies it.

### A removed option

`withOptions({ fields: false })` [removes the option](options.md#removing-an-option) wherever the plugin contributes it, and leaves the rest of the plugin working: its other options, its middleware, its Commands, its views, and its hooks. This fits an option the application does not want to offer, or whose name it needs for a meaning of its own:

```ts
import { Application } from '@loomcli/core';
import { format } from '@loomcli/plugins/format';

// --format json still works, and --fields is free for the application's own Commands.
export const notes = new Application('notes', {
  plugins: [format().withOptions({ fields: false })],
});
```

- **What the plugin reads.** [The plugin's own code](#a-plugins-own-names) reads the value an invocation that omits the option gives: its validated default, `undefined` for a string or scalar content option without one, no items for a list, `0` for a count, and a Boolean's [absent value](options.md#boolean-polarity), which is `true` for a `negative` one. An option that declares `validateOmitted` still passes its omission to its validator. The option is absent from `supplied` and `spellings`, and `ownOption()` and `routingOption()` find nothing.
- **A question or a missing-input failure.** A [question](../libs/prompts.md) linked to a removed option, and [`missingInputError()`](interaction.md) for one, name an option the Command no longer has. They raise the fault of an undeclared option, [`@loomcli/prompts/link`](diagnostics.md#loomclipromptslink) and [`@loomcli/core/missing-input-name`](diagnostics.md#loomclicoremissing-input-name), and never read another owner's option of that name. So an application that removes an option a plugin Command asks for learns that the Command needs it.
- **Another option of that name.** An application or another plugin can declare an option under the released name. The plugin never reads it: its own declared name still means its own, removed option.
- **Activation.** A removed option never [activates](#activation) the middleware. A middleware that lists other options still activates by them, one that lists only removed options never runs, and an `'always'` middleware runs as before.
- **Groups.** A hook's group call may name a removed option. The call is judged over every option it names, removed ones included, and the group then [reduces](options.md#removing-an-option) at build as a set's does. Core judges the groups of an attached option at build, after every hook has run, and those of a plugin Command when the Application is constructed.
- **A set the plugin attaches.** An option the plugin's author removed from a set before attaching it is not the plugin's option. `false` for that key changes nothing, and any other edit of it is the same [`option-already-removed`](diagnostics.md#loomclicoreoption-already-removed) fault, raised where core [judges an edit](#editing-a-plugins-options) of an option from that place. When the plugin also contributes a live option under that declared name, the edit is that option's, `false` included, and the set's removed key plays no part.
- **An edit still has to match.** Apart from a key its author removed from a set, `false` under a key that names no option the plugin contributes is the [`option-edit-unmatched`](diagnostics.md#loomclicoreoption-edit-unmatched) fault, as any edit is.
- **A plugin that prints the option.** A sentence or a command that needs the option is left out, because `ownOption()` returns `null`. Where another route gives the same result, the plugin names that one, as [help's hints](../plugins/help.md#help-variants) name the help Command.

### A plugin's own names

A plugin's **own options** are its global options, the options it attached, and the options its own Commands declare. Code the plugin supplies is written against the names it declares, so an application's edit never changes it. Each reader below holds the plugin's own options under their declared names, and every other option under its public name. When both exist under one name, the plugin's own option is meant.

| Code | What it reads by its own names |
| --- | --- |
| [Middleware](middleware.md) | `ownOptions`, `spellings`, `ownOption()`, and `routingOption()`. `options` holds the plugin's own global options by declared name. |
| [Activation](#activation) | The names `activate` lists. |
| A [configuration source](input-sources.md#configuration-sources) | `options`, and `ownOption()`. |
| A [hook](lifecycle-hooks.md#names-in-a-hook) | The names it declares, groups and remaps, and `ownOption()` in `onFailure`. |
| A plugin Command's action | `options`, `supplied.options`, `ownOption()`, and the option name it passes to core's `missingInputError()` or links a [question](../libs/prompts.md) to. |
| A validator of the plugin's option, or of an argument its Command or hook declares | `input.name` and `supplied.options` of its [validation context](validation.md#validation-context), whose `publicName` names the input to the operator. |
| A [provider that states its plugin](providers.md#a-plugins-provider) | `options`, and `ownOption()`. |

Everything else holds public names for everyone: `request`, `inspect()`, `graph`, `command`, the position [`locate`](graph-inspection.md#locating-a-word) reports, a configuration source's requests, and the words a [completer](../plugins/completion.md#named-completers) reads, because the application installs completers. Every caller passes public names to [`invoke()`](invocation.md#invocation-by-name), a plugin's own code included, and a command line a plugin starts holds the installed spellings. A plugin that prints its option's name, passes it to `invoke()`, or reads it from one of these asks for the node first:

```ts sketch
ownOption(name: string, command?: CommandNode): OptionNode | null;
```

`ownOption(name)` returns the graph's node for the plugin's own option of that declared name: a global option, or an option of the routed Command. `ownOption(name, command)` looks on another Command of the run's `graph`, as `mcp uninstall` does to name an option of `mcp install`. It returns `null` when the plugin contributed no such option there, and when the application [removed it](#a-removed-option). The node is there whether or not the invocation supplied the option, and its `name`, `long`, `short`, and `aliases` are the ones the application chose. A sentence names the option by [`reportedSpelling(node)`](failures.md), or by `node.name` where its context states that `invokedBy` is `'name'`. An action's context does not state how the run was started, so a plugin Command's sentences hold the spelling on every run. Leave out any command-line step that needs an absent option or one with `cli: false`. The public name that `reportedSpelling` returns for the latter identifies it in a diagnostic.

In a plugin Command's action, `ownOption(name)` finds the plugin's options alone, each under the name the action reads it by, and returns `null` for another owner's. In an application's own action, it finds the option the action reads as `options[name]`, a plugin's global option under its public name included.

### First-party and example short spellings

Help, version, and verbose declare a short spelling and take no setting for it. Configuration, the formatter, and the manifest let the application choose theirs through `short` and have none by default. An [option edit](#editing-a-plugins-options) replaces or removes any of them. The example applications choose these spellings without collisions:

| Declaration | Long spelling | Short spelling | Rule |
| ----------- | ------------- | -------------- | ---- |
| Help | `--help` | `-h` | Selects compact help. |
| Version | `--version` | `-V` | Leaves lowercase `-v` available. |
| Configuration | `--config` | None by default; textstat chooses `-c`. | `configuration({ schema, short: 'c' })`. |
| Configuration | `--no-config` | None | Long-only. |
| Formatter | `--format` | None by default; textstat chooses `-f`, jsonkit chooses `-o`. | Keeps jsonkit's `-f` for its document. |
| Manifest | `--manifest` | None by default; both examples choose `-M`. | Keeps textstat's `-m` for its metric. |
| Example `explain` plugin | `--explain` | `-e` | Declared by the example plugin. |
| Verbose | `--verbose` | `-v` | jsonkit installs it. |
| Verbose | `--quiet` | `-q` | jsonkit installs it. |
| textstat | `--metric` | `-m` | Selects bytes, words, or lines. |
| textstat | `--min-bytes` | `-b` | Selects the byte threshold; `--minimum` remains an unadvertised alias. |
| textstat | `--total` | `-t` | Adds the total row. |
| textstat | `--timing` | None | Hidden diagnostic option, kept long-only. |
| jsonkit | `--file` | `-f` | Global document option. |
| jsonkit select | `--field` | `-F` | Local multiple option; lowercase `-f` belongs to the document. |

## Plugin Commands

A plugin attaches Commands to the root through `commands`, a list of the same Command values an application builds with `new Command(name)`. Once attached, a plugin Command is an ordinary child of the root.

```ts sketch
interface PluginDefinition<Options extends PluginOptions, Theme extends ThemeMapping = ThemeMapping> {
  commands?: readonly Command<unknown, unknown, PluginOptionValues<Options> & OwnOptionValues<Options>>[];
  // ...
}
```

```ts
// src/plugin.ts, the entry module of a package that ships one plugin
import { Command, plugin } from '@loomcli/core';
import type { Plugin } from '@loomcli/core';

import { box } from '@loomcli/plugins/box';
import { heading } from '@loomcli/plugins/heading';
import { list } from '@loomcli/plugins/list';
import { rule } from '@loomcli/plugins/rule';

const packageName = '@acme/cache';

const doctorCommand = new Command('doctor', { description: 'Check the host this application runs on.' }).action(
  async ({ host, out }) => {
    const output = host.terminal.stdout.isTTY ? 'a terminal' : 'not a terminal';
    await out.render('Host checks', heading());
    await out.render([`Platform: ${host.platform}`, `Output: ${output}`], list<string>());
    await out.render('', rule());
    await out.render('All checks passed.', box({ title: 'Result' }));
  },
);

export function doctor(): Plugin {
  return plugin(packageName, { commands: [doctorCommand] });
}
```

- **Where and when.** When the Application is constructed, core attaches each installed plugin's Commands to the root, in plugin installation order and in list order within one plugin, ahead of the application's own Commands, which attach later through `command()`. The root's authoring order is therefore the plugins' Commands first, and help's command rows, `inspect()`, and the manifest list them in that order.
- **An ordinary Command.** Every Command rule applies to a plugin Command unchanged, at every depth of its subtree: naming, [aliases](commands.md#aliases), hidden and deprecated, routing, parsing, the [input-source stage](input-sources.md), validation, and every row under [Command declaration errors](commands.md#command-declaration-errors). The [`onCommandAttach` hooks](lifecycle-hooks.md) visit it in the same root-first, depth-first walk, including the hook of the plugin that contributed it. Nothing `inspect()` publishes records which plugin attached it. A hook reads another plugin's identity through [`otherPlugin`](lifecycle-hooks.md#attaching-an-option-set). Its action receives what every action receives, every global option's value included, and runs only when routing selects its Command, with one difference: its `log` names the plugin that listed it, or that listed a Command above it, so its [change events](logging.md#change-events) tell the plugins apart. Core keeps that record beside the graph. The plugin Commands attach before any call on the root, so the closures `action()` applies never meet them.
- **Globals.** The list is typed over the plugin's own option values, read by its action as `PluginOptionValues<Options>` and by [its provider](providers.md#a-plugins-provider) as `OwnOptionValues<Options>`, so a plugin Command requires no global option beyond its own plugin's: a plugin cannot know the Application it is installed in. A Command that opts in to a [provider](providers.md) requires the options that provider reads, so a plugin ships one only when its own options declare them, as a database plugin's `db migrate` opts in to the pool its `--database-url` configures. A plugin therefore builds its Commands in its own compilation, where no Application registers globals. A Command built where an Application's `Register` augmentation is visible carries that Application's globals and does not compile into the list, whether or not its action reads them.
- **No rename or removal.** The application cannot rename or remove a plugin Command. An application that does not want it does not install the plugin. The application can [edit the Command's options](#editing-a-plugins-options), and the Command's action keeps reading [its own names](#a-plugins-own-names).
- **Collisions.** A plugin Command whose name or alias repeats another root child's, from the application or from another plugin, is a declaration error under [`@loomcli/core/sibling-name-taken`](diagnostics.md#loomclicoresibling-name-taken). The constructor throws it when two installed plugins attach one name, and the application's own `command()` call throws it otherwise. An application that also attaches the plugin's Command value to the root fails the same way, and one that attaches it under another Command fails under [`@loomcli/core/command-attached-twice`](diagnostics.md#loomclicorecommand-attached-twice).
- **A root with arguments.** A root that declares arguments holds a plugin's Commands like any children. An exact child name routes first, so on a root without the passthrough mode an operator passes such a word as an argument after `--`: `textstat -- completion` fills `files` with `completion`.
- **Cost.** A plugin's Commands are declarations its entry module imports, so they load with that module like any Command, and each action is lazy as every action is. An action can load the module that holds its work with `import()` when it runs, so an invocation that routes elsewhere never evaluates that module or a module only it imports. The first-party completion, manpage, and MCP plugins load each Command's work this way.

## Activation

A middleware declares what activates it, and there is no default. `activate` is a list of the plugin's own option names, or `'always'`. With a list, the middleware runs when any listed option is present in the invocation; present means supplied as a token, in any spelling including a negative Boolean form, or filled by the environment or the configuration source under [Input sources](input-sources.md), whatever value the fill holds, so a declared default never activates anything. With `'always'`, the middleware runs on every invocation that reaches the chain. A run that holds an unknown command runs the `'always'` middleware alone, because [reading a supplied option on an unknown command](middleware.md#options-on-an-unknown-command) never activates middleware, so `jsonkit --help nope` reports the unknown command; a middleware reads the word under [`unknownCommand`](middleware.md).

Activation is evaluated after the input-source stage, from which tier supplied each option: a token or a fill activates whatever value it holds, and a declared default never does. It is evaluated before any middleware module loads. Core calls `load` only for a middleware whose activation matched and only when the chain reaches it, so an invocation of `jsonkit get -f doc.json` with help, version, and manifest plugins installed imports none of their middleware modules. Each plugin's entry module and the declarations it imports, its declared views included, load at install whatever the invocation. A plugin whose middleware must observe every invocation, such as a logging or color policy, declares `'always'` and pays for its module on every run that reaches it; a plugin that only acts on a request declares the options that make the request. The plugin author chooses, and the choice is visible in the descriptor.

An activation name that is not one of the plugin's declared options is a compile error when the plugin declares options, because the list is typed from the declaration. Core checks no activation at `plugin()`: a name the plugin does not declare, and an empty list, never wake the middleware. A local option a plugin attached, by its `onCommandAttach` hook or its `localOptions`, is not one of the plugin's `options` and cannot activate it: a middleware that reads such an option declares `'always'`, as the [formatter](../plugins/format.md) does. A `load` that throws, rejects, or resolves to a module with no default middleware function, is an internal error with code 1.

## Environment preparation

A plugin's `onEnvironment` hook returns additions before any declared value or input validates.
Core calls hooks in installation order after graph build, only for a new outer run.
`inspect()` and `check()` call none. An action's `invoke()` inherits preparation.

```ts sketch
import type { Host, Log, Out } from '@loomcli/core';

type EnvironmentHook = (context: EnvironmentContext) =>
	Readonly<Record<string, string>> | void | Promise<Readonly<Record<string, string>> | void>;

interface EnvironmentContext {
	readonly host: { readonly cwd: Host['cwd']; readonly env: Readonly<Host['env']>; readonly undecoded?: Host['undecoded'] };
	readonly out: Pick<Out, 'warn'>;
	readonly log: Log;
}
```

Each hook sees a read-only environment snapshot containing earlier additions.
A hook's `out` warns the operator, and its `log` records what it did, which the run's [verbosity](verbosity.md), settled before preparation, shows at `-v` and `-vv`, so a hook says what it imported and passed over, as [dotenv](../plugins/dotenv.md#at--v-and-in-the-log) does.
Core merges the returned record as it is. A record whose names or values the hook's type rejects gets no rule.
Defined variables, including empty strings, win. The first hook that fills a missing variable wins.
The report host and log destination share the merged map, even if logging was initialized earlier.
Each accepted answer merges and, where allowed, passes to the process handle's `publishEnv` before the next hook runs.
Later failures do not roll back additions. [Dotenv](../plugins/dotenv.md) specifies the process-write boundary.

Core checks cancellation before each hook and after awaiting its answer, before applying additions.
An abort starts no later hook and discards an answer still in flight. Core awaits started work without imposing a timeout.
A nonfunction hook fails at declaration. A hook's throw takes the ordinary failure path: a failure class keeps its class, exit code, and message, and any other throw is a foreign throw, an `InternalError` with exit 1 under `@loomcli/core/foreign-throw`.
Application translators do not see the throw, and a middleware takeover cannot suppress it.

Host capture precedes preparation. Release facts, declared rendering policy overrides, program words, and `host.timeZone` retain their captured values.
Output capability detection reads the current environment on each emission. Imported `NO_COLOR`, `FORCE_COLOR`, and `TERM`, and the depth hints `COLORTERM`, `TERM_PROGRAM`, and `TERM_PROGRAM_VERSION`, affect subsequent output.
When the operator's [color choice](color.md) set the `color` field, an imported `NO_COLOR`, `FORCE_COLOR`, or `TERM` no longer turns color on or off, and `FORCE_COLOR` and `TERM` still affect automatic modifiers.
The run's [background](background.md) settles before preparation from the captured environment, so an imported `COLORFGBG`, `TERM`, `STY`, or `INSIDE_EMACS` changes no background, and an imported `NO_COLOR` or `FORCE_COLOR` that turns color on or off leaves the background as settled.
A hook's `out.warn` uses the environment at the time of the warning. Core captures [log events](logging.md) at the call, including the time and a copy of the fields. It delivers them in order when preparation ends, before input validation or a failure report. A later hook can therefore supply the log file and level for an earlier hook's events. If preparation fails or the run is cancelled, the log destination sees the additions already accepted. On cancellation, core delivers pending events immediately, even while it awaits the current hook. Later log calls deliver immediately.
Importing `TZ` may change the process time zone while validators retain `host.timeZone`.
The hook exposes no parsed options, routing, cleanup, or general lifecycle participation.

## Views from plugins

A plugin's `views` list holds the views it declares and the overrides it makes, in one list, the way `extensions` holds descriptors on a plugin and values on a declaration. A declared view is the value `view(identity, definition)` returned, its identity named under the [identity convention](#identity-and-installation), and listing it is what puts its identity on the graph for the duplicate rule; an override is the value `override(key, view)` returned, and it enters the resolution [Views](views.md) describes: the application's overrides first, then each plugin's in installation order, then the declaring contributor's default. A plugin can override a view another plugin declares. A plugin can list an override for its own declared view, and it resolves like any other, but the declared default is the place for that function. Two overrides for one key inside one contributor resolve to the first, as the same key overridden by the application and by a plugin, or by two plugins, resolves first-in-wins.

Overriding a plugin's view replaces its function alone: the plugin stays installed and its middleware, options, and facts are unchanged. Replacing the capability itself still means omitting the plugin and installing another, the rule the [first-party plugins](../plugins/README.md) follow.

```ts sketch
// src/help/plugin.ts
import { plugin } from '@loomcli/core';
import type { Plugin } from '@loomcli/core';
import type { HelpOptions } from '@loomcli/plugins/help';

import { packageName } from '../constants.js';
import { attachHelp } from './attach.js';
import { helpArgument, helpCommand, helpInput } from './extension.js';
import { helpHint } from './hint.js';
import { helpPage } from './views.js';

// The options are declared in the plugin entry module shown above.
export function help(): Plugin<HelpOptions, {}, never> {
  return plugin(`${packageName}/help`, {
    extensions: [helpArgument, helpCommand, helpInput],
    middleware: { activate: ['help'], load: () => import('./middleware.js') },
    onCommandAttach: attachHelp,
    onFailure: helpHint,
    options,
    views: [helpPage],
  });
}
```

## Plugin declaration errors

Each rule below is a `DeclarationError` with code 1 that throws at the moment [Declaration faults](declaration-faults.md) assigns it. Each is a plausible fault the types cannot express: two plugins or two declarations that collide in the assembled Application, a value another installed copy of `@loomcli/core` built, an extension value its schema rejects, or a lifecycle hook's contribution. The types reject the shape of every slot, list, hook, loader, translation key, encoder, and middleware activation at the call, and core adds no rule for a value that bypasses them. A repeated declaration adds nothing: a second value of one extension in one layer replaces the first whole, and one key overridden twice in one contributor resolves to the first override, as two contributors resolve first-in-wins. Identities are not checked, under [Identity and installation](#identity-and-installation).

- **Another copy of core.** An Application holds no plugin that another installed copy of `@loomcli/core` built, and a plugin holds no local option set, extension value, declared view or override, translation, or failure encoding that another copy built: [`@loomcli/core/foreign-value`](diagnostics.md#loomclicoreforeign-value).
- **Installed once.** An identity is installed once: [`@loomcli/core/plugin-installed-twice`](diagnostics.md#loomclicoreplugin-installed-twice).
- **Option keys.** A plugin's option repeats neither a global option's key, a local option's key on any Command, nor another plugin's option key: [`@loomcli/core/option-declared-twice`](diagnostics.md#loomclicoreoption-declared-twice). A local option a plugin's hook declared reports through the hook-collision rule below instead.
- **Option spellings.** A plugin's option spelling is used by no other option: [`@loomcli/core/spelling-taken`](diagnostics.md#loomclicorespelling-taken).
- **One owner of a slot.** A second claim on the theme slot or the configuration source is a declaration error: [`@loomcli/core/slot-taken`](diagnostics.md#loomclicoreslot-taken).
- **One failure encoder per media type.** Two failure encoders for one media type are a declaration error, which `plugin()` throws for two in one plugin and the Application constructor throws for two plugins, with a finding for each entry: [`@loomcli/core/failure-encoder-taken`](diagnostics.md#loomclicorefailure-encoder-taken).
- **Diagnostic rule identities.** A `diagnosticRule()` identity names a package part, optional subpath segments, and a kebab-case rule name. An empty segment, an uppercase letter in any segment, and a trailing `/` fall outside it: [`@loomcli/core/rule-identity`](diagnostics.md#loomclicorerule-identity).
- **One descriptor per identity.** Two descriptors that share an identity, and two distinct objects that share a view identity, a plugin's override key from a second copy of a package included, are a declaration error: [`@loomcli/core/two-package-copies`](diagnostics.md#loomclicoretwo-package-copies).
- **Extension values.** An extension value its schema rejects is a declaration error, as is one whose schema does not answer synchronously: [`@loomcli/core/invalid-extension-value`](diagnostics.md#loomclicoreinvalid-extension-value).
- **Extension output.** An extension's output is plain data: strings, numbers, booleans, null, arrays, and plain objects: [`@loomcli/core/extension-output`](diagnostics.md#loomclicoreextension-output).
- **Hook-declared input.** An option or an argument that a plugin's `onCommandAttach` hook declares, or an option its `localOptions` attached, never shares a name or a spelling with a local option, a global option, an option a plugin declares, an option or an argument another plugin's hook declared, or an argument. A collision carries a finding for the hook's input and one for the declaration that already holds the name or spelling, and reports under the rule the application's own collision of that pair breaks: two options under one key under [`@loomcli/core/option-declared-twice`](diagnostics.md#loomclicoreoption-declared-twice), two arguments under one name under [`@loomcli/core/argument-declared-twice`](diagnostics.md#loomclicoreargument-declared-twice), and a spelling under [`@loomcli/core/spelling-taken`](diagnostics.md#loomclicorespelling-taken). An argument and an option under one name report under [`@loomcli/core/name-shared-across-kinds`](diagnostics.md#loomclicorename-shared-across-kinds), which only a hook reaches, because an author's argument and option may share a name. A sentence about any plugin's option names it by its declared name and, after a rename, adds its public name, as `option "stamp", renamed "label"`. When a plugin's option meets another option by name or by spelling, the correction offers `withOptions()` first, and it offers renaming the other option when the application declared it. A name one plugin uses twice is judged first and gives the declared name alone, because no rename resolves it.
- **An edit that matches nothing.** A plugin's option edit names an option the plugin contributes somewhere in the application, and a set's edit names an option the set declares: [`@loomcli/core/option-edit-unmatched`](diagnostics.md#loomclicoreoption-edit-unmatched), under [Editing a plugin's options](#editing-a-plugins-options).
- **An edit an option cannot take.** An edit neither removes the short spelling of an option that has no long one, nor gives such an option an alias, nor gives a short spelling to an option marked `color`, `background`, or `plain`: [`@loomcli/core/option-edit-spelling`](diagnostics.md#loomclicoreoption-edit-spelling), under [What an edit changes](options.md#what-an-edit-changes).
- **A removal the application cannot make.** An edit never removes an option that a required input or an option group still needs: [`@loomcli/core/option-still-needed`](diagnostics.md#loomclicoreoption-still-needed). No edit but another `false` names an option an earlier edit removed: [`@loomcli/core/option-already-removed`](diagnostics.md#loomclicoreoption-already-removed). Both are under [Removing an option](options.md#removing-an-option).

A value an `onCommandAttach` hook returns that core did not build throws a `TypeError`, and a value an `onGraphBuilt` hook returns is ignored; the hook types reject both.

An `extensions` fault on the Application names the root Command, the declaration that carries the value, so it reads `The root Command holds ...`. A schema that throws where it is called rejected the value the only way it could, so it reports through the invalid-value row with the thrown reason as its message.

## When author code fails

Author code in a plugin that throws or rejects, a middleware, a translator, a source resolver, a failure view or encoder, or a lifecycle hook, takes the [ordinary failure path](failures.md#the-ordinary-failure-path), and an author's catch is final. The faults below differ, because core raises them for the plugin contract itself. The invocation-time faults are defects with code 1, which `run()` renders by build under [Development builds](release-facts.md#development-builds).

- **A graph hook that throws.** An `onGraphBuilt` hook that throws is a declaration error under [`@loomcli/core/broken-graph-hook`](diagnostics.md#loomclicorebroken-graph-hook), and an `onCommandAttach` hook that throws is one under [`@loomcli/core/broken-attach-hook`](diagnostics.md#loomclicorebroken-attach-hook). The reason is the thrown value's, escaped, with a full stop added when it carries none, and the thrown value is the fault's `cause`. A thrown `DeclarationError` reports as itself instead.
- **A loader that fails.** A `load` that throws or rejects, and one that resolves to a module that exports no default middleware function, is a defect under [`@loomcli/core/plugin-loader-failed`](diagnostics.md#loomclicoreplugin-loader-failed).
- **A misused `next()`.** A middleware that calls `next()` twice, or after its middleware returned, raises a defect under [`@loomcli/core/next-misuse`](diagnostics.md#loomclicorenext-misuse).
- **A bad view selection.** A middleware that assigns `view` a name the routed Command's record does not hold, or any name on a Command that declares no result, raises a defect under [`@loomcli/core/view-selection`](diagnostics.md#loomclicoreview-selection). The no-result fault wins when both apply. A starting selection [`invoke()`](invocation.md#invocation-by-name) made that no middleware replaced reports the same two faults, naming `invoke()` in place of the plugin. The faults are raised at the dispatch boundary, and a takeover or a cancellation that never lets the chain reach it leaves a bad assignment unobserved.
- **A provider that states no plugin.** On a plugin's own Command, an opener whose provider states no `plugin` that reads an option of that plugin by a name the application changed raises [`@loomcli/core/provider-plugin`](diagnostics.md#loomclicoreprovider-plugin), under [A plugin's provider](providers.md#a-plugins-provider).
- **A read through the wrong descriptor.** A typed read through a descriptor that did not produce the stored value throws a `DeclarationError`, which the failure path reports with code 1 when it happens inside a run.
- **A configuration source.** A source has its own invocation-time faults, listed under [When author code fails](input-sources.md#when-author-code-fails) on the input sources page.
- **An `onFailure` hook that throws.** It reports under [Failure hints](lifecycle-hooks.md#failure-hints).
