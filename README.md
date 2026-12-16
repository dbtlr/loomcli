---
description: Loom is a batteries-included framework and toolchain for building agent-first CLIs with typed commands, structured output, MCP tools, and installable skills.
---

# ![Loom](brand/shuttle.svg)

**Loom is a batteries-included framework for building agent-first CLIs.** Define a command once. People can read its results in a table, scripts can request just the fields they need, and Claude Code and Codex can call it as an MCP tool.

You write the action and declare its inputs and results. Loom ships [plugins](docs/plugins/README.md) for the parts you’d otherwise build and maintain yourself.

- **Inspect a command before running it.** [`--manifest`](docs/plugins/manifest.md) describes the installed command’s inputs, constraints, defaults, and declared failures as JSON.
- **Run unattended.** [`--no-input`](docs/plugins/interaction.md) turns off prompts. Loom sends progress and warnings to stderr to keep stdout clean.
- **Return just the data an agent needs.** The [formatter](docs/plugins/format.md) adds JSON, JSON Lines, field selection with `--fields`, and machine-readable errors.
- **Expose commands as MCP tools.** You choose which commands to share. Loom [generates the tool schemas](docs/plugins/mcp.md) and can register the server with Claude Code and Codex.
- **Ship skills with your app.** You write the workflow. The [skills plugin](docs/plugins/skills.md) adds command references generated from the installed binary.

People get [help that fits the terminal](docs/plugins/help.md), [shell completion](docs/plugins/completion.md), prompts, progress, and suggestions when a command is misspelled. The [`loom` toolchain](docs/toolchain/README.md) also gives coding agents version-specific guidance for building, testing, and shipping your app.

[Start with TypeScript](#start-a-typescript-app) · [Explore Rust](rust/README.md) · [Read the docs](docs/README.md)

## At the terminal

Use a [table](docs/plugins/pack-views.md#table) to compare rows and [records](docs/plugins/pack-views.md#records) to read one item at a time. The [Loom theme](docs/plugins/theme.md) adapts to light and dark terminals. Here it dims the labels and draws your eye to the total word count and the names of the JSON keys.

<img src="brand/table.png" width="388" alt="textstat counts words in seven Markdown files. The counts line up on the right and the total of 21,600 is highlighted in copper."> <img src="brand/records.png" width="388" alt="jsonkit shows two records. The name key holds a string and plugins holds an array with two items. The keys are highlighted and the labels are dimmed.">

The screenshots come from two small applications that Loom's [shared tests](conformance/README.md) run. `textstat` counts words in [the toolchain docs](docs/toolchain/README.md), and `jsonkit` describes the two keys of `{"name":"Loom","plugins":["help","mcp"]}`.

### The same rows as JSON Lines

The [structured-result lesson](typescript/examples/structured-result/README.md) hands two rows to Loom once with `out.results(...)`. The formatter lets an agent ask for just the project names, one per line.

[Set up the lessons](typescript/examples/README.md#set-up-once), then run this from `typescript/examples/structured-result` in the checkout.

```sh
bun src/main.ts --format jsonl --fields project
```

```jsonl
{"project":"loom"}
{"project":"norn"}
```

A result can also [declare a separate view for pipes](docs/core/results.md#the-piped-view), so it prints records at a terminal and JSON Lines when piped.

## One command, two questions

“Where did we leave off?” In [Mimir](https://dbtlr.com/projects/mimir/), a project tracker built with Loom, `mimir overview -s AUR` opens with the project’s status and direction.

```text
direction
  Finish onboarding and delivery-receipt review before widening the release.
  Offline work follows once the welcome flow is stable.
```

“Which tasks can I pick up?” An agent can ask the same command for the IDs in one call.

```console
$ mimir overview -s AUR | jq -r '.next.tasks[].id'
AUR-11
AUR-28
```

In [this demo](https://dbtlr.com/projects/loomcli/), Mimir renders the overview as text at the terminal and JSON in a pipe. An agent gets structured data on its first call without looking up a format flag.

## From a CLI flag to an MCP tool

An agent can inspect `ruler --manifest` before it runs the command. It learns that `--length` is required and takes a whole number from 1 through 20. After the [setup](typescript/examples/README.md#set-up-once), try the [manifest and MCP lesson](typescript/examples/manifest-and-mcp/README.md) from `typescript/examples/manifest-and-mcp`.

```console
$ bun src/main.ts --length 5
-----
```

Served over MCP with `bun src/main.ts mcp`, a `tools/call` for `ruler` with `{"length":"5"}` runs the same [action](typescript/examples/manifest-and-mcp/src/main.ts) and returns `-----`.

The validator for `--length` accepts integers from 1 to 20. Change that range once. The CLI enforces it, the manifest publishes it, and the MCP tool advertises it in its input schema. They all read one **typed command graph**. You can also [invoke commands in your own process](docs/core/invocation.md) or extend Loom through the same [plugin API](docs/core/plugin-contract.md) its built-in plugins use.

## Start a TypeScript app

Install [Bun](https://bun.sh) 1.4.4 or later, [Node.js](https://nodejs.org) 22.23.2 or later, and [pnpm](https://pnpm.io). Start in a new directory and accept the defaults when prompted.

```sh
mkdir notes && cd notes
bunx @loomcli/loom init
pnpm install
pnpm check
pnpm build
node dist/main.js
```

You should see `notes is ready. Replace this action with your own.` The installer warning is expected until the package names a GitHub repository.

Edit `src/application.ts` to change the action. Keep the generated test. It catches problems like two plugins claiming the same option when the app comes together.

### Build with Claude Code or Codex

[`loom init`](docs/toolchain/init.md) puts authoring and changelog skills in `.agents/skills/`. The authoring skill shows an agent how to declare commands, connect plugins, and test the app in process. Its references point to the version you installed. Try this in the new project.

> Read the Loom authoring skill in `.agents/skills/`. Add a `notes list` command that lists Markdown files in the current directory. Show a table by default and support `--format json`. Test both views against the same two files, then run `pnpm check`.

### Teach agents to use the app you ship

Bundle a [skill](docs/plugins/skills.md) that tells the agent how your team uses notes. For example, “Before starting a release, list the notes and read the newest one tagged `release`.” With the skills plugin, `notes skills install` writes that workflow and the generated command references where Claude Code and Codex can find them. `notes skills status` reports when a copy is out of date.

## Ship the app

The [`loom` toolchain](docs/toolchain/README.md) writes a Markdown command reference, cuts a version and changelog, and builds a bundle or standalone binary. It can generate an [installer that verifies the download](docs/toolchain/install.md) and a Homebrew formula. Add [self-update](docs/plugins/self-update.md) to let people upgrade from the CLI. You choose when and where to publish.

## TypeScript and Rust

[TypeScript](typescript/docs/README.md) is the reference implementation on npm. The native [Rust implementation](rust/README.md) is on crates.io. Each has its own author API. [Shared tests](conformance/README.md) check what people and agents see when they run the same commands.

This README follows `main`.

## Explore the lessons

Each [lesson](typescript/examples/README.md) answers one question, such as how to accept arguments and options, print one result in several formats, or let an agent call a command. In a terminal at the repository root, build them once.

```sh
cd typescript
pnpm install --frozen-lockfile
pnpm build
```

Each lesson runs from its own folder. Stay in `typescript/` to try the formatter and the manifest.

```sh
(cd examples/structured-result && bun src/main.ts --format json)
(cd examples/manifest-and-mcp && bun src/main.ts --length 21)
(cd examples/manifest-and-mcp && bun src/main.ts --manifest)
```

See the [Rust lessons](rust/examples/README.md) for the same questions in Rust, and [the Rust guide](rust/docs/guide/agents.md) for calling commands from another program.

For contributions, start with the [principles](docs/principles.md), [TypeScript checks](typescript/AGENTS.md), [Rust checks](rust/AGENTS.md), and [change fragment guide](typescript/.changes/README.md).
