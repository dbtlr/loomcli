# Changelog

## v0.23.0 - 2026-12-28

This is the first release of `loom` under a version of its own. It carries the 0.23.0 TypeScript libraries, and its version need not match theirs from now on. The changes below reach a compiled application or a script with no compile error, so check for them first:

- A binary that `loom build` compiles no longer reads the `.env` files and the `bunfig.toml` of the folder it starts in. An application that needs `.env` installs `dotenv()`. If it relied on `.env.development`, start it with `NODE_ENV=development` in its environment.
- `loom` releases are tagged `loom/v<version>`. The current `install.sh` installs them, by number or, with no version, the newest. To install 0.21.0 or 0.22.0 by number, use the script at that version's tag. A saved copy of an older script still installs the newest `loom` with no version, and cannot install a later version by number.
- A script or an update tool that keeps `@loomcli/loom` at the version of `@loomcli/core` updates each on its own.

### Breaking Changes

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

### Features

- Pin the running Loom CLI version once on full Rust `loom init`. The [Cargo launcher](../../../docs/toolchain/install.md#install-loom-with-cargo) uses this version for both `loom` and `cargo loom` across a package or workspace. Existing pins and partial setup such as `--only skill` stay unchanged.

- Release `loom` apart from the TypeScript libraries, under tags such as `loom/v0.23.0` and with a changelog of its own. A `@loomcli/loom` version need not match the version of `@loomcli/core`. `install.sh` with no version still installs the newest `loom`. To install 0.21.0 or 0.22.0 by number, use [the script at that version's tag](../../../docs/toolchain/install.md#the-loom-binary).
- Pin `@loomcli/core`, `@loomcli/testing`, and `@loomcli/eslint-plugin` in a new package at the library version `loom` was built with, and `@loomcli/loom` at its own version. The TypeScript authoring skill links to the documentation of the library release it names in `metadata.version`.
- Name the package to update when `loom build` cannot read the skills that `@loomcli/plugins` declared, instead of asking for `@loomcli/loom` and `@loomcli/plugins` at one version.

- Allow `paths.skillRoot` to be `"<repository>"`, which names the repository root, or else the workspace root, that `loom init` finds on each run, so a package that moves inside its repository keeps its agent skills at the root. Accepting the found root in init's question now saves this value instead of a relative path such as `"../.."`, and the line init prints when it asks nothing suggests it. A relative or absolute path works as before. A `loom` older than this release reads `"<repository>"` as a folder name, so upgrade `loom` in a package before its configuration file holds the value.

### Fixes

- Fix the fragment guide `loom init` manages at `<changes>/README.md`, which named the fragment folder and the changelog by their paths from the package directory, so both named other places when `paths.changes` put the folder outside the package. It now calls the folder this directory and names the changelog by its path from the guide. Run `loom init --only changes` to re-render an unedited guide.

- Fix the advice `loom init` gives when the agent skills would go in the home directory. In a package at the home directory, it says to pass the file that sets `paths.skillRoot` with `--config`, because `loom` never reads a `loom.config.json` in the home directory itself. For a new application, which ignores the configuration, it says only to run `loom init` in a directory below the home directory. It advised setting the key in `loom.config.json` in both cases, which changed nothing. See [The skill root](../../../docs/toolchain/init.md#the-skill-root).

- Keep `install.sh` with no version on the previous `loom` release until the new one carries every binary and `SHA256SUMS`. A new release used to become the latest before its files were uploaded, so an install failed until the upload ended.

- Update the Rust authoring skill for the 0.23.0 crates. It now teaches where an application's log goes and who can read it, for a user and for a system service, when `service install` refuses `sudo`, how a system service reads its values from the options of the install, which error reports an option a Command does not take, how to print a confirm answer in the operator's language, and how to check for a path outside UTF-8 before writing it into a file.
- Teach in the same skill how to upgrade a pinned Loom CLI and when to set `paths.skillRoot` to `"<repository>"`. Run `loom init --only skill` to refresh an unedited copy.

- Bring the TypeScript authoring skill `loom init` writes up to the 0.23.0 libraries. It now teaches when to allow a system service and who may install one, where each log goes and who owns it, how an application reads `.env` now that a binary and a bundle started from `host.program` on Linux or macOS ignore the folder's own, how to print Loom's text in a replaced view, and which failure classes an option the Command does not take raises.
- State in the skill that `@loomcli/loom` has a version of its own, that `metadata.version` names the library release the skill describes, that `paths.skillRoot` takes `"<repository>"`, and that a release must hold every file before it is published. Run `loom init --only skill` to refresh an unedited copy.
