---
description: "How an Application is declared: its name, version, description, root Command, plugins, and the facts it carries."
binds: mixed
---

# Application declarations

`new Application(name)` creates an application with an unnamed root Command. The name is a [portable name](../glossary.md#names-and-routing): `A-Z`, `a-z`, `0-9`, `.`, `_`, and `-`, not starting with `-` or `.`, because an operator types it as a command at the shell prompt. Core exports the predicate as `isPortableName(name)`, which the [lint plugin](../../typescript/docs/reference/eslint-plugin.md) calls to judge a literal name as core does. The constructor takes no input type parameter. `new Application(name, options)` takes one options object. `plugins` installs the plugins described in [Plugins](plugin-contract.md) in composition order, and `views` holds the view overrides described in [Views](views.md), which is where an application replaces the view function of a failure class, a lane, a help page, or any other declared view. `description` and `version` are core graph facts every projection reads, and `extensions` carries the root's [extension values](extensions.md). An omitted `version` is `0.0.0`, which means unversioned, so the graph always carries one; the root cannot be hidden or deprecated, so the Application options carry neither fact. `translators` holds the application's [translators](failures.md#translators). `shutdown.timeout` is the [shutdown budget](signals.md#the-shutdown), the milliseconds a run gets to unwind after an ending signal, 500 unless the application sets another; it is a whole number from 0 through 2147483647, and any other value is a declaration error from the constructor. A larger budget makes every cancelled run take longer to end when its work does not stop, so an application keeps its unwind short and the budget small. `log.redact` lists the field paths whose values every [log event](logging.md#redaction) reads as `"[Redacted]"`, which core applies when it copies the fields, so no `onLog` hook, log line, or record sees them; a path that is not dotted nonempty keys is a declaration error from the constructor, and an Application that sets none redacts nothing. `uses` lists the [providers](providers.md) whose values the root's own action reads under `provided`; a child Command opts in through its own options. The build an application runs as is not an option: core reads it from the [release facts](release-facts.md) the build baked in.

```ts sketch
interface ApplicationOptions<Plugins extends readonly Plugin[] = readonly Plugin[], Uses extends readonly AnyProvider[] = []> {
  plugins?: Plugins;
  rendering?: RenderingPolicy;
  views?: readonly ViewOverride[];
  translators?: readonly Translation[];
  description?: string;
  version?: string;
  extensions?: readonly ExtensionValue<'command'>[];
  shutdown?: { readonly timeout?: number };
  log?: { readonly redact?: readonly string[] }; // see Logging
  uses?: Uses; // see Providers
}
```

```ts
import { Application } from '@loomcli/core';

const app = new Application('paths')
  .argument('files', { variadic: true, required: true })
  .action(({ args, out }) => out.print(args.files.join('\n')));

await app.run();
```

Every authoring call returns a new declaration and leaves its receiver unchanged. Keep the returned value. For example, `const forked = base.option('verbose', { type: 'boolean' })` leaves `base` without `verbose`. An extracted handler can use `ActionHandler<typeof app>` with a type-only import of its declaration.

**Recognizing an Application.** `value instanceof Application` recognizes an Application in every authoring state and excludes a named Command. The narrowed type exposes `name`, `inspect()`, `check()`, `run()`, `invoke()` and `extend()`. These are safe even if the author has already registered the action.

## Authoring order

Each declaration carries the types its action will read. TypeScript removes a call as soon as using it could invalidate that contract. In particular, attaching a child fixes the Application’s global options, and registering an action fixes its inputs. An imported Command can still receive [extension values](extensions.md) and changes to its [result views](results.md) without changing its action.

| Call | Effect on the calls available next |
| --- | --- |
| `argument()`, `option()`, [`options()`](options.md#sharing-options) | Keep the same calls. Arguments and children may be declared in either order. |
| [`exclusive()`, `oneRequired()`, `requiredTogether()` and `requires()`](options.md#declared-option-groups) | Keep the same calls. The relationship names local options already declared. |
| [`stdin()`](validation.md#content-inputs) | Keeps the same calls. Core checks for a second stdin claim when it is made. |
| [`alias()` and `visibleAlias()`](commands.md#aliases) | Keep the same calls. Only a named Command has aliases. |
| `globalOption()` | Keeps the same calls. Only an Application declares globals. |
| `command()` | Closes `globalOption()` on an Application. |
| [`needsTerminal()`](commands.md#a-command-that-needs-a-terminal) and [`passthrough()`](options.md#passthrough) | Each closes itself. |
| `result()` and `rows()` | Either closes both and adds `views()`. |
| `views()` and `extend()` | Keep the same calls, even after `action()`. |
| `action()` | Closes the other authoring calls, including itself. |

A Command with children and no action is a [group](commands.md#nested-commands-and-groups). It may still gain an action while being declared. Core checks the finished Command when it joins its parent, or at graph build for the root. Only a Command with an action can receive arguments, stdin, a passthrough tail or a terminal requirement. A Command with neither children nor an action fails that check.

`Command` and `Application` take a fourth type parameter that lists the authoring calls a value still offers. It defaults to `never`, so `Command<Args, Options, Globals>` and `Application<Args, Options, Globals>` accept a declaration in any state, one that registered its action included. Write the parameter only to require a state. The fresh states are the exported `CommandMethod` and `ApplicationMethod` unions, which also let a consumer emit declarations for a value that has not registered its action. An explicit `any` in that position removes the lock, as `any` does anywhere else.

A value that bypasses these types, from JavaScript or through `any`, gets no rule of Loom's: the platform's own error reports it. [Declaration faults](declaration-faults.md) names the moment of every rule a type cannot express. A plugin's [Commands](plugin-contract.md#plugin-commands) join the root when the Application is constructed, outside the authoring types, so a root that declares arguments holds them like any other children.

TypeScript requires one statically known name for each `argument()`, `option()`, and `globalOption()` declaration, and for each key of an [`optionSet()`](options.md#sharing-options) record, so a computed key typed `string` is rejected. Literal-typed constants such as `const name = 'metric'` are valid. Widened `string` types, unions such as `'left' | 'right'`, and open template types are rejected. One declaration creates one handler key, so its type cannot promise several possible keys at once. A rejected name reports the missing property `'Declaration names must be one literal string'`. A JavaScript declaration's name is checked at the call instead.

A Command accepts arguments in declaration order. A scalar argument, with optional `variadic: false`, binds one token and produces one `string`, or the validator output when validated. A variadic argument, `{ variadic: true }`, takes the tokens the other arguments leave. A Command declares at most one, and only `required: true` scalar arguments that are not content arguments follow it, as in `copy <src...> <dest>`.

A scalar argument is optional when it omits `required` or declares `required: false`. It then binds the next bare token when one exists, and its action value is `string | undefined`, or the validator output or `undefined`. The presence rules are the option rules: `required: true` excludes `default`, a declared default removes `undefined` from the action value, and omission with no default is `undefined` with no call to the validator. A validated optional argument can declare `validateOmitted: true` to send its omission to its own validator, as [Absence and defaults](validation.md#absence-and-defaults) describes. An argument may instead declare `required: 'non-interactive'`, which makes it required only when the run is not [interactive](interaction.md) and sits after every `required: true` argument and before every optional one, under [An argument's place](interaction.md). An optional argument declares after every required one, among the arguments up to and including a variadic argument. Optional arguments may follow one another, and bare words fill them left to right, as clap and Cobra read them, so `app keys` and `app keys a.b` both bind.

A variadic argument follows the presence rules of a [multiple option](options.md#repeated-string-values). `required: true` means at least one token and excludes `default`; without it the argument is optional and can declare a default. Its action value is `string[]`, or the array of its validator's outputs, and never `undefined`: an empty tail is an accurate empty list, and it calls no validator. A default is a `string[]`, or an array of the validator's input type when the declaration validates, each value passes through the validator, and it reaches each invocation as its own copy.

```ts
import { Command } from '@loomcli/core';

const keys = new Command('keys').argument('path', {}).action(({ args, out }) => {
  const path: string | undefined = args.path;
  return out.print(path ?? 'the root');
});
```

The Command's plain words fill its arguments: those before the first bare `--` and, on a Command without the [passthrough mode](options.md#passthrough), those after it, in order. Local options can appear before, between, or after the words before the `--`.

- **Without a variadic argument.** The words fill the arguments left to right. A word with no argument left to fill is the unexpected-argument error, with exit 2.
- **With a variadic argument.** The words fill the arguments after the variadic from the end of the line first, then the arguments before it from the start, and the variadic takes the words between, in order. So `copy a b c` with `src...` and `dest` gives `src` the list `a`, `b` and `dest` the word `c`, and `mv [src...] <dest>` reads `mv c` as an empty `src` and `dest` `c`.
- **Too few words.** The arguments after the variadic fill first, so `copy a`, with a required `src...` and a required `dest`, fills `dest` with `a` and reports `src` missing.
- **A word that starts with a hyphen.** A word such as `-notes.txt` is an option word, so an operator writes it after `--`, as `rm -- -notes.txt`, or as an explicit relative path, `./-notes.txt`. On a Command with the passthrough mode, only the relative path fills an argument.

Application methods apply the same declaration transitions as a Command to the unnamed root's state. Build produces a graph with that root, and routing selects the Command for normal validation and dispatch. There is no separate root action runner. An action is lazy by definition: registering it runs nothing, and core calls it only when routing selects its Command and the invocation reaches the dispatch boundary, whether the application or a [plugin](plugin-contract.md#plugin-commands) attached that Command.

`argument()` rejects an invalid or repeated argument name, an argument after a variadic argument that is not a `required: true` scalar argument or that is a content argument, and, up to and including a variadic argument, a required argument that follows an optional one; optional arguments may follow each other, and bare words fill them left to right. The types close every declaration call after `action()`. Attach rejects a Command with neither children nor an action, and graph build applies the same rule to the root. [Declaration faults](declaration-faults.md) names the moment of every rule. No action runs after a declaration or input failure.

## The post-install declaration

The Application declares no installation step. The [post-install command and message](../toolchain/install.md#the-post-install-command) the installer script runs and prints live in the `postInstall` key of the package's [toolchain configuration file](../toolchain/build.md#the-configuration-file), because only `loom init` reads them.

## When author code fails

An action that throws or rejects takes the [ordinary failure path](failures.md#the-ordinary-failure-path), and an author's catch is final. Registering an action runs nothing, so a mistake in a declaration surfaces as a [declaration fault](declaration-faults.md) before any action runs.
