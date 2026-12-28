- Change `loom build` so a compiled binary ignores the `bunfig.toml` and the `.env` files of the folder it is started in. Bun read both before the application's code ran, so a project's `preload` ran inside an application started in that project, a `preload` Bun could not find or a `bunfig.toml` it could not parse ended the application with exit 1, and the project's `.env` values reached `host.env`. An application that reads `.env` installs the [dotenv plugin](../../../docs/plugins/dotenv.md). See [loom build](../../../docs/toolchain/build.md#loom-build).

### Migration

**Affected surface.** No compile error: behavior changes at run time. The surface is a binary `loom build` compiles that relied on Bun to load `.env` or `bunfig.toml` from the working directory. The libraries' changelog covers a bundle that Bun runs.

**Why.** An application is started in folders that belong to other projects, whose Bun configuration is not the application's.

**Before and after.**

Before, a compiled application read a variable that Bun had loaded from `.env`:

```ts
import { Application } from '@loomcli/core';

export const app = new Application('notes', { description: 'Keep notes.' });
```

After, the dotenv plugin loads it:

```ts
import { Application } from '@loomcli/core';
import { dotenv } from '@loomcli/plugins/dotenv';

export const app = new Application('notes', { description: 'Keep notes.', plugins: [dotenv()] });
```

**Steps.**

1. When the application reads variables from the working directory's `.env` files, install `dotenv()`. Compare each value that holds `$` or a backslash, because the plugin reads some of them differently from Bun, as [References](../../../docs/plugins/dotenv.md#references) describes.
2. When it relied on `.env.development` or `.env.development.local`, set `NODE_ENV=development` in the environment that starts it, or move the values to `.env` or `.env.local`. Bun loaded those two files with `NODE_ENV` unset. The plugin reads a `.env.<mode>` file only when `NODE_ENV` names the mode, and a value inside a `.env` file never sets it.
3. Where a module reads such a variable from `process.env` as it loads, move the read into an action, which reads `host.env`, or bind it to an option with `env`. Bun set the variable before any code ran, and the plugin supplies it during the run.

**Validation.** Build the application. In an empty folder, write `preload = ["missing/register"]` to `bunfig.toml` and start the compiled binary there. It runs, where it failed with `preload not found` before. Then copy the `.env` files the application reads into that folder, start the application the same way, and check that each variable it reads has the same value as before.
