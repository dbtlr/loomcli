---
description: Build and run the textstat and jsonkit examples with typed schema validation and named commands, then verify the public Loom CLI package.
---

# Loom CLI

Loom CLI is a TypeScript framework for command applications. The current increment runs named Commands under application-global options, with required scalar and variadic arguments, local options, Standard Schema validation, and passthrough.

## What Loom ships

- [`@loomcli/core`](typescript/packages/core/README.md): declaring an application and running it. Core installs no plugin by itself.
- [`@loomcli/plugins`](typescript/packages/plugins/README.md): every first-party plugin, each its own subpath export, such as help, version, shell completion, configuration, the manifest, and MCP.
- [`@loomcli/validators`](typescript/packages/validators/README.md): Standard Schema validators for common input shapes.
- [`@loomcli/prompts`](typescript/packages/prompts/README.md): questions and progress lines an action shows the operator.
- [`@loomcli/testing`](typescript/packages/testing/README.md): the assembly check and test helpers.
- [`@loomcli/eslint-plugin`](typescript/packages/eslint-plugin/README.md): lint rules for a Loom application.
- [`@loomcli/loom`](typescript/packages/loom/README.md): the `loom` bin, which scaffolds, builds, and releases an application.

The [documentation map](docs/README.md) routes to each reference.

## Run textstat

Install dependencies, build the packages, and bundle the examples. The build needs [Bun](https://bun.sh), because the `loom` bin and each example are bundled with [`loom build --target node`](docs/toolchain/build.md#loom-build), which runs `bun build` and bakes the [release facts](docs/core/release-facts.md) of a distributed build into the bundle through the `__LOOM_RELEASE__` define:

The TypeScript workspace sits in `typescript/`, and the commands below run from that directory.

```sh
cd typescript
pnpm install --frozen-lockfile
pnpm build
pnpm build:examples
node examples/textstat/dist/main.js ../README.md
```

The output is one table: a `COUNT` and `SOURCE` header, then one line per source with a right-aligned count and the supplied file path. The example reads files in argument order. Bytes are the default metric.

To count words and add a combined total:

```sh
node examples/textstat/dist/main.js --metric words --total ../README.md ../docs/glossary.md
node examples/textstat/dist/main.js -tm words ../README.md ../docs/glossary.md
```

`--metric` accepts `bytes`, `words`, or `lines`. Bytes count file bytes. Words are runs of non-whitespace characters after UTF-8 decoding, using JavaScript whitespace rules. Lines count LF characters; an unterminated final line adds no LF. Empty files count as zero for every metric.

`--total` or `-t` appends a `total` row, including for one file. Unsupported metrics fail before file access. The table renders once, after every source is counted, so a read error prints no table at all.

To keep only files with at least 100 bytes:

```sh
node examples/textstat/dist/main.js --min-bytes 100 --total ../README.md ../docs/glossary.md
```

`--min-bytes` uses a schema to transform decimal digits into a non-negative safe integer. Its declared default is `'0'`, which becomes numeric `0`. Filtered files do not contribute to the total. Invalid inputs report all schema issues before the action reads any files.

`--explain` prints the command's name, its description, and the details its declaration carries, then ends the invocation without reading a file.

The words after the first bare `--` are file paths too, so `textstat -- -notes.txt` counts a file whose name starts with a hyphen. `textstat` declares no passthrough, so it takes no tail.

The same built application runs with Bun:

```sh
bun examples/textstat/dist/main.js ../README.md
```

The bundle is a distributed build, so a defect prints `textstat: Something went wrong.`. The source is a development build, because nothing baked release facts into it, so they read `{ build: 'source' }`, and a defect prints its Developer Diagnostic when the source runs under Bun:

```sh
bun examples/textstat/src/main.ts ../README.md
```

The [example declaration](typescript/examples/textstat/src/application.ts) imports the built `@loomcli/core` package. It declares its options with validators from [`@loomcli/validators`](docs/libs/validators.md), ordinary Standard Schema values that core calls with no Loom adapter, and installs the [shared example plugin](typescript/examples/explain/src/plugin.ts) that contributes `--explain`. Its [separate action](typescript/examples/textstat/src/count-files.ts) derives argument and option types from that declaration, which declares its [table](typescript/examples/textstat/src/application.ts) as its result, and emits it through one `out.results` call.

## Run jsonkit

The second example reports the shape of one JSON document:

```sh
node examples/jsonkit/dist/main.js --file package.json
```

An info line on stderr names the kind of the root value: `object with N keys`, `array with N items`, `string`, `number`, `boolean`, or `null`. One member reads as `1 key` or `1 item`. For an object, stdout holds one record per top-level key, its `key` and its `kind`, in JavaScript property order, which lists integer-like keys first in ascending order and every other key in document order. The `keys` command uses the same order.

`--file` accepts a value before, between, or after the command name:

```sh
node examples/jsonkit/dist/main.js get name --file package.json
node examples/jsonkit/dist/main.js keys --file package.json
```

`get` takes one required dot-separated path. A segment of digits indexes an array; on an object every segment is a key.

```sh
node examples/jsonkit/dist/main.js --file package.json get repository.url
node examples/jsonkit/dist/main.js --file package.json get workspaces.1
```

The result prints as JSON text. Objects and arrays use two-space indentation, and scalars stay compact, so a string prints quoted. An unresolved path and invalid JSON each exit 65, `EX_DATAERR`, and an unreadable file exits 2. `keys` prints the top-level keys of an object, one per line, and rejects a non-object root. An unknown command name exits 2 and lists the choices.

`--explain` prints the routed command's name, its description, and the details its declaration carries, then ends the invocation without reading a document, so it needs no `--file`.

The [Application](typescript/examples/jsonkit/src/application.ts) declares global options with `globalOption()` and registers their types once for all [command modules](typescript/examples/jsonkit/src/commands), and each [action](typescript/examples/jsonkit/src/actions) derives its argument and option types from its own declaration. The application installs the same [shared example plugin](typescript/examples/explain/src/plugin.ts) that `textstat` does, and the private [doctor plugin](typescript/examples/doctor/src/plugin.ts), whose `doctor` Command leads the root's Commands, and overrides one failure view, the literal `FatalError` view, in [views.ts](typescript/examples/jsonkit/src/views.ts); every other failure keeps core's text.

## Verify the package

```sh
cd typescript
pnpm verify
```

This command builds ESM and declarations, checks source, tests a packed declaration consumer, and runs the tests with Node.

To run the same checks with the tests under Bun, both the test workers and the processes the tests start:

```sh
pnpm verify:bun
```

CI tests Node 22.23.2 and Bun 1.4.4 on macOS and Linux. These versions define the compatibility baseline for this increment. Windows is not exercised in CI and is unverified. TypeScript 7.0.2 checks emitted declarations with strict NodeNext resolution. Earlier versions are unverified.

The [documentation map](docs/README.md) lists every reference and who it is for. The [core reference](docs/core/README.md) defines invocation, output, and failure behavior. The [glossary](docs/glossary.md) names the concepts it uses, and the [decision records](docs/decisions/README.md) explain why the core is shaped the way it is.

## Contribute a change

Read the [change fragment guide](typescript/.changes/README.md) before opening a pull request. The [changelog](typescript/CHANGELOG.md) records library releases and migration instructions.

The [changelog compiler reference](typescript/docs/maintaining/changelog-compiler.md) describes this repository's synchronized release cut, its dry run, and release-file preparation. The [toolchain reference](docs/toolchain/changelog.md) describes `loom changelog check`, which validates the fragments.

Use the repository [release-cut skill](.agents/skills/release-cut/SKILL.md) to prepare a library release PR. It coordinates cycle review, isolated preparation, and PR validation. Merging the release PR is the only authorization to publish: the [release workflow](docs/maintaining/release-workflow.md) reconciles npm, the version tag, and the GitHub Release with the manifest version on every push to `main`, without a stored credential.
