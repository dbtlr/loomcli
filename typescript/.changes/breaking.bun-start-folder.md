- Change `loom build` so a compiled binary ignores the `bunfig.toml` and the `.env` files of the folder it is started in. Bun read both before the application's code ran, so a project's `preload` ran inside an application started in that project, a `preload` Bun could not find or a `bunfig.toml` it could not parse ended the application with exit 1, and the project's `.env` values reached `host.env`. An application that reads `.env` installs the [dotenv plugin](../docs/plugins/dotenv.md). See [loom build](../docs/toolchain/build.md#loom-build).
- Change `host.program` to hold `--no-env-file` and `--config=/dev/null` between the runtime and the script when Bun runs a bundle on Linux or macOS, so whatever starts the bundle from it ignores both files too: an agent hook, an MCP registration, a service unit, the update refresh, and an author's own `host.spawn`. A bundle started as `bun main.js` still reads both files. See [How Bun starts a bundle](../docs/core/host.md#how-bun-starts-a-bundle).

### Migration

**Affected surface.** No compile error: behavior changes at run time. The surface is a binary `loom build` compiles, or a bundle for Bun started from `host.program`, that relied on Bun to load `.env` or `bunfig.toml` from the working directory. It is also code that reads the script as `host.program[1]`, and the hooks, MCP registrations, and services an earlier version installed for a bundle that Bun runs, which keep their old command.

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

1. When the application reads variables from the working directory's `.env` files, install `dotenv()`.
2. Where code reads the script from `host.program`, take the last word of a list that holds more than one, not the second.
3. For an application that ships as a bundle Bun runs, tell operators to run `hooks install`, `mcp install`, and `service install` again. `hooks status` shows an older hook as `stale`. Commands installed for a compiled binary do not change.

**Validation.** Build the application. In an empty folder, write `preload = ["missing/register"]` to `bunfig.toml` and start the application there. It runs, where it failed with `preload not found` before. Then put a variable the application reads in `.env`, and check that the application sees it only with the dotenv plugin installed.
