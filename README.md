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

The screenshots use short names for the example apps. `textstat` counts words in [the toolchain docs](docs/toolchain/README.md). `jsonkit` describes the two keys in the JSON document below.

### The same records as JSON Lines

The [jsonkit action](typescript/examples/jsonkit/src/actions/summarize.ts) hands the rows to Loom once with `await out.results(members)`. The formatter lets an agent ask for just the keys, one per line.

[Build the examples](#explore-the-examples), then run this from `typescript/` in the checkout.

```sh
echo '{"name":"Loom","plugins":["help","mcp"]}' |
  node examples/jsonkit/dist/main.js \
    --quiet --format jsonl --fields key
```

```jsonl
{"key":"name"}
{"key":"plugins"}
```

For an example that switches views automatically, see [`jsonkit paths`](typescript/examples/jsonkit/src/commands/paths.ts). It prints records at a terminal, a table with `-o table`, and JSON Lines when piped.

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

An agent can inspect `jsonkit get --manifest` before it opens the document. It learns that `path` is required and that `--compact` and `--indent` can’t be used together. From `typescript/`, try the [sample document](conformance/fixtures/doc.json).

```console
$ node examples/jsonkit/dist/main.js get user.name \
    -f ../conformance/fixtures/doc.json
"Ada"
```

With the MCP server running in `conformance/fixtures/`, calling `get` with `{"path":"user.name","file":"doc.json"}` runs the same [action](typescript/examples/jsonkit/src/actions/get-value.ts) and returns `"Ada"`.

The [validator for `--indent`](typescript/examples/jsonkit/src/json-layout.ts) accepts integers from 0 to 8. Change that range once. The CLI enforces it, the manifest publishes it, and the MCP tool advertises it in its input schema. They all read one **typed command graph**. You can also [invoke commands in your own process](docs/core/invocation.md) or extend Loom through the same [plugin API](docs/core/plugin-contract.md) its built-in plugins use.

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

[TypeScript](typescript/docs/README.md) is the reference implementation on npm. The native [Rust implementation](rust/README.md) is in development. Each has its own author API. [Shared tests](conformance/README.md) check what people and agents see when they run the same commands.

This README follows `main`. The [0.20.0 npm release](https://github.com/dbtlr/loomcli/tree/v0.20.0) predates two features shown here. On `main`, a result can [declare a separate view for pipes](docs/core/results.md), and `loom init` [links the generated skills into `.claude/skills/`](docs/toolchain/init.md#the-skill-root).

## Explore the examples

In a terminal at the repository root, build both examples.

```sh
cd typescript
pnpm install --frozen-lockfile
pnpm build
pnpm build:examples
```

Stay in `typescript/` to try the renderers and inspect a command.

```sh
(cd ../docs/toolchain && node ../../typescript/examples/textstat/dist/main.js -tm words *.md)
echo '{"name":"Loom","plugins":["help","mcp"]}' | node examples/jsonkit/dist/main.js
echo '{"user":{"name":"Ada"}}' | node examples/jsonkit/dist/main.js paths -o table
node examples/jsonkit/dist/main.js get --help
node examples/jsonkit/dist/main.js get --manifest
```

See [textstat](typescript/examples/textstat/README.md) for piped input and tables, [jsonkit](typescript/examples/jsonkit/README.md) for MCP and failures, and [the Rust guide](rust/docs/guide/agents.md) for calling commands from another program.

For contributions, start with the [principles](docs/principles.md), [TypeScript checks](typescript/AGENTS.md), [Rust checks](rust/AGENTS.md), and [change fragment guide](typescript/.changes/README.md).
