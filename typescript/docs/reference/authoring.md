---
description: TypeScript-specific authoring patterns for Loom CLI: Register module augmentation, modular Commands, lazy action loading with dynamic import(), and compile-time typed invoke() paths.
binds: typescript
---

# TypeScript authoring

This page documents authoring patterns specific to the TypeScript implementation (`@loomcli/core`). For the shared Command, routing, and invocation rules that bind every implementation, see [Commands and global options](../../../docs/core/commands.md) and [Invocation](../../../docs/core/invocation.md).

## Modular authoring

The Application declares globals once and registers its shallow environment in the same TypeScript project. Commands import neither the Application nor its globals. Registration supplies their global output types, including validator transformations.

```ts
// src/application.ts
import { Application } from '@loomcli/core';
import type { EnvironmentOf } from '@loomcli/core';
import { get } from './commands/get.js';

const configured = new Application('jsonkit')
  .globalOption('verbose', { type: 'count' });

declare module '@loomcli/core' {
  interface Register {
    environment: EnvironmentOf<typeof configured>;
  }
}

export const jsonkit = configured.command(get);

// src/commands/get.ts
import { Command } from '@loomcli/core';

export const get = new Command('get')
  .argument('path', { required: true })
  .action(({ args, options, out }) => {
    const verbose: number = options.verbose;
    return out.print(verbose > 0 ? `Path: ${args.path}` : args.path);
  });
```

Register the configured Application before attaching Commands or registering its action. Registering the completed Application creates a circular dependency through the Commands that consume its types. `EnvironmentOf` reads a type-only marker containing global outputs and the installed plugin tuple. It contains no Command graph or root-local inputs and exposes no runtime property.

The completed Application may also register its Command paths under `Register.paths`, as `PathsOf<typeof jsonkit>`, so an action's `invoke` types a literal path's values, under [Typed invocation paths](#typed-invocation-paths). An action reads them only inside its body, so that registration names the completed Application without a circular dependency.

Keep one registration per TypeScript compilation context. Separate applications with different registrations need separate compiler projects, including examples and tests. Ensure the registration module is included in each application's project. A reusable library compiles without the consumer's registration. Its emitted Commands retain their own action types and can attach when the Application satisfies their global requirements and their local keys do not collide. A Command's global requirements include those of the [providers](../../../docs/core/providers.md) it opts in to, and `command()` passes a child's requirements up to its parent, so a library's group requires what its children require. Public `Command` type annotations have neutral defaults; only construction reads the registration.

An extracted action type-imports its own declaration. Keep that declaration's initializer ending in `action(handler)`: TypeScript resolves its outermost call before checking the handler. Appending `extend()` in the same self-referencing initializer makes that action call an inner call and creates circular inference. Derive an enriched value from the completed declaration instead. Inline handlers have no such self-reference.

```ts
// src/commands/get.ts
import { Command } from '@loomcli/core';

import { getValue } from '../actions/get-value.js';

export const get = new Command('get')
  .argument('path', { required: true })
  .action(getValue);

// src/actions/get-value.ts
import type { ActionHandler } from '@loomcli/core';

import type { get } from '../commands/get.js';

export const getValue: ActionHandler<typeof get> = async ({ args, options, out }) => {
  const path: string = args.path;
  const verbose: number = options.verbose;
  if (verbose > 0) await out.info(`Reading ${path}.`);
  return out.print(path);
};

// src/application.ts
import { Application } from '@loomcli/core';
import type { EnvironmentOf } from '@loomcli/core';

const configured = new Application('jsonkit').globalOption('verbose', { type: 'count' });

declare module '@loomcli/core' {
  interface Register {
    environment: EnvironmentOf<typeof configured>;
  }
}
```

`ActionHandler<typeof declaration>` works for a Command and for the root alike. `ActionArgs<typeof declaration>` and `ActionOptions<typeof declaration>` derive the same two objects for a handler that names its parameters separately. A handler written inline in `action()` needs no helper, because it infers its context from the declaration it receives. An extracted handler is also what a unit test calls, with the context `@loomcli/testing`'s [`actionContext`](testing.md#actioncontext) builds for it; an inline handler has no public way to reach it.

### Loading an action's work when it runs

Core calls an action only when routing selects its Command, as [Application declarations](../../../docs/core/application.md) states, but every module the Application imports statically loads at launch, whichever Command runs. An action can load the module that holds its work with `import()` instead, so an invocation that routes elsewhere never evaluates that module or a module only it imports. The first-party completion, manpage, and MCP plugins load each Command's work this way, under [Plugin Commands](../../../docs/core/plugin-contract.md#plugin-commands). No API is involved: the declaration keeps an inline handler that imports the extracted one and passes it its context.

```ts
// src/commands/get.ts
import { Command } from '@loomcli/core';

export const get = new Command('get')
  .argument('path', { required: true })
  .action(async (context) => {
    const { getValue } = await import('../actions/get-value.js');
    return getValue(context);
  });

// src/actions/get-value.ts
import type { ActionHandler } from '@loomcli/core';
import type { get } from '../commands/get.js';

export const getValue: ActionHandler<typeof get> = async ({ args, options, out }) => {
  const path: string = args.path;
  const verbose: number = options.verbose;
  if (verbose > 0) await out.info(`Reading ${path}.`);
  return out.print(path);
};

// src/application.ts
import { Application } from '@loomcli/core';
import type { EnvironmentOf } from '@loomcli/core';

const configured = new Application('jsonkit').globalOption('verbose', { type: 'count' });

declare module '@loomcli/core' {
  interface Register {
    environment: EnvironmentOf<typeof configured>;
  }
}
```

`getValue` is the extracted handler shown above, unchanged. It type-imports its declaration, and a type import is erased, so the two modules share no runtime import. The declaration reaches the handler only through `import()`, so the declaration's module never loads the handler's module at launch.

- **What stays eager.** The declaration's module loads with the Application, with everything it imports statically: the Command's arguments and options, their validators and defaults, its description, and its extension values. Routing, `--help`, completion, and projections read them without running the action.
- **What moves.** The handler's module, and every module that only it imports, loads the first time its Command runs. A module that a declaration or another eager module also imports statically stays eager.
- **The bundle.** A `node` or `bun` bundle from [`loom build`](../../../docs/toolchain/build.md#loom-build) splits, so the loaded module and the modules only it imports go into a chunk of their own, which the runtime reads only when the action imports it. A compile target builds without splitting, so the module's code is part of the one program Bun compiles and is read at launch, but Bun defers evaluating it, and the modules only it imports, until the action imports it.
- **When it pays.** A bundle saves reading and evaluating the work the action loads, and a compiled binary saves evaluating it. It matters when a Command's work, or a dependency only that Command uses, is large next to the rest of the application. A small application whose launch is mostly core gains little.

## Typed invocation paths

`invoke` types a literal path and its values from the Command paths the Application declares, so `invoke(['gte'], …)` and `invoke(['get'], { options: { flie: 'x' } })` are compile errors rather than an `UnknownCommandError` and an `UnknownOptionError` at run time. Nothing changes at run time: the typing narrows what a call compiles with, and the [Invocation by name](../../../docs/core/invocation.md#invocation-by-name) rules hold for every call that compiles.

- **Command paths.** Each Command carries its entry under its canonical name: the value each of its arguments and local options takes, by declared name, and its children's entries, by canonical name. `command()` joins a child's entry to its parent's, and the Application's root entry adds every global option, a plugin's included. `PathsOf<typeof app>` reads an Application's paths, and `CommandPaths` names one entry's shape.
- **A literal path.** A path written as a tuple of string literals, `[]` for the root, is checked one name at a time against the canonical names its level declares, so a mistyped name reads `Type '"gte"' is not assignable to type '"get" | "remote"'`, and a name after a Command with no children reads as a path one element too long. Its `values` take the routed Command's arguments and local options and every global option, a plugin's under the name the application gave it, each optional, so an undeclared name is an excess property and a wrongly typed value a type error. Each value takes what [Lowering](../../../docs/core/invocation.md#invocation-by-name) accepts for its input: a string or a number on a string option or a scalar argument, a list of them on a multiple option or a variadic argument, `true` as well on an option with an implied value, a Boolean on a Boolean option, a count on a counted option, and a list of words on an arity option, whose length the run checks. `passthrough` is accepted on every path, and the run refuses a non-empty one on a Command without the passthrough mode.
- **A dynamic path.** A path typed as an array, such as `readonly string[]`, or a tuple with an element typed as the wide `string`, takes the dynamic `InvocationValues`, as every call did before. The MCP plugin and a caller that walks the graph pass their paths this way, and so does a caller whose values are typed as `InvocationValues`.
- **Canonical names only.** A literal path checked against canonical names takes canonical names alone. An [alias](../../../docs/core/commands.md#aliases) routes at run time, so a call that names one passes its path as `readonly string[]`; on an Application that installs a plugin, an undeclared root name, an alias at the root included, already reads dynamically, as the next bullets state.
- **One path, one Command.** A union of literal paths, such as `dry ? ['plan'] : ['apply']`, names no one Command whose values could type the call, so it takes the dynamic `InvocationValues`, and the run reports a misspelled branch. An explicit type argument, such as `invoke<string>(['get'], …)`, leaves the path at its default, so that call is dynamic too.
- **A union inside one name.** A path whose element is a union of literal names, such as `['remote', dry ? 'add' : 'rm']`, stays typed: its `values` take either Command's values, so an option either Command declares compiles, and a name neither declares is an excess property. The run checks the values against the Command the path routes to, so an option only the other Command declares fails there as an unknown option. A member that names no Command at its level, such as a misspelled `'rmm'`, makes the path read dynamically, so the run reports it.
- **Options a hook adds.** The values type the options a declaration states. An option a plugin's [`onCommandAttach`](../../../docs/core/lifecycle-hooks.md) hook adds exists only at run time, so a literal path rejects it: the [formatter](../../../docs/plugins/format.md)'s `--format`, which it adds to every Command with a result, and `--fields`, which it adds beside `--format` where it appended a `json` or `jsonl` view, are such options. Select a view with the call's `view`, as `invoke(['list'], {}, { view: 'json' })` does in place of `--format json`, or pass the path as a `readonly string[]` to supply them by name, each under the name the application gave it.
- **Names a plugin publishes.** A plugin's third type argument states the declared names of the options it attaches and of the options its own Commands declare. `withOptions()` completes and checks them beside the plugin's global options, which the first type argument states. `plugin()` infers the names of `localOptions`, and checks every key of a plugin that declares neither a hook nor `commands`. The names a hook attaches are completed and not checked, and a list of Commands names no option, under [Keys core knows](../../../docs/core/plugin-contract.md#editing-a-plugins-options). A factory that loads a middleware needs an annotated return type, so it states the names itself, as `Plugin<{}, {}, 'log-group' | 'stamp'>`, or `never` as `Plugin<HelpOptions, {}, never>` when its global options are all it contributes. `withOptions()` records the new name of a global option in the fourth type argument, so an action reads the option under it. A factory that returns an edited plugin therefore leaves its return type to inference, or states the new names there, as `Plugin<HelpOptions, {}, never, { help: 'usage' }>` for `help().withOptions({ help: { name: 'usage' } })`. `Plugin<HelpOptions, {}, never>` states the declared names, so it rejects a plugin whose global option was renamed. An edit of `false` [removes the option](../../../docs/core/plugin-contract.md#a-removed-option), so its key leaves an action's `options` and the values of a literal path, and the fourth type argument holds `false`, as `Plugin<HelpOptions, {}, never, { help: false }>` states for `help().withOptions({ help: false })`. A later edit of that key takes `false` alone. An edit that states only `cli`, `short`, `aliases`, `visibleAliases`, or `extensions` leaves every key as it was. An edit held in a variable typed `OptionEdit` may or may not state a name, so a typed set rejects it, and so does a plugin for one of its global options. Both also reject an edit typed as either `false` or a change, because no type could say whether the key stays. A plugin accepts it for an option it attaches or its Commands declare, whose names no type reads. Write the edit at the call, or check it with `as const satisfies OptionEdit`.
- **Where no type states the names.** A path deeper than four Commands reads dynamically, and so does a path through a Command whose name is typed as the wide `string`, from its level on. A plugin may contribute Commands at the root, which no type names, so on an Application that installs any plugin a first name the Application does not declare reads dynamically; the Commands it declares stay typed. The neutral `Application` annotation states no paths, so each of its calls is dynamic.
- **An action's `invoke`.** A Command declared in its own module cannot name the Application it attaches to, so an action's `invoke` reads the paths the Application registers under `Register.paths`, beside its [environment](#modular-authoring), and is dynamic where none is registered. Register the completed Application's paths: unlike the environment, they are read only inside an action's body, so the registration creates no circular dependency. The context's `invoke` names them only in the base type of its own interface, so they resolve where a call reads `invoke`, and an action that never calls it does not resolve the Application's type.

```ts
// src/application.ts
import { Application } from '@loomcli/core';
import type { EnvironmentOf, PathsOf } from '@loomcli/core';
import { get } from './commands/get.js';
import { report } from './commands/report.js';

const configured = new Application('jsonkit').globalOption('file', { type: 'string' });

export const jsonkit = configured.command(get).command(report);

declare module '@loomcli/core' {
  interface Register {
    environment: EnvironmentOf<typeof configured>;
    paths: PathsOf<typeof jsonkit>;
  }
}

// src/commands/get.ts
import { Command } from '@loomcli/core';

export const get = new Command('get')
  .argument('path', { required: true })
  .action(({ args, out }) => out.print(args.path));

// src/commands/report.ts
import { Command } from '@loomcli/core';

export const report = new Command('report').action(async ({ invoke, out }) => {
  const result = await invoke(['get'], { args: { path: 'user' }, options: { file: 'doc.json' } });
  if (result.status === 'completed') await out.print(result.output);
});
```

- **Two Applications, two types.** An Application's type carries its Command paths, so two Applications that declare different Commands have different types. A variable or a parameter that holds either takes the `Application` annotation, whose calls are dynamic.
