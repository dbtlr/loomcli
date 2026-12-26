---
description: The map of Loom's shared documentation and per-language documentation roots. Who each part is for and where to start.
binds: all
---

# Loom documentation

Loom is a toolkit for building and shipping typed command-line applications. Its native implementations share [one operator experience](core/architecture.md#what-implementations-share).

The shared principles, glossary and behavioral references live here. A page marked `binds: all` applies to every implementation. A page marked `binds: mixed` also includes TypeScript signatures or language limits specific to the reference implementation. Each language documents its own authoring API and conventions.

- [TypeScript documentation](../typescript/docs/README.md) covers TypeScript principles, authoring, testing, lint, public exports and workspace maintenance.
- [Rust documentation](../rust/README.md) covers Rust principles, [core API design](../rust/docs/design/core-api.md), author guides and [deviations](../rust/docs/deviations.md).

## Start here

- [Principles](principles.md) state what Loom is for and how deep a solution goes. They rank above every other page.
- [Glossary](glossary.md) defines the domain terms every page uses.
- [Architecture](core/architecture.md) explains how the graph, plugins and host serve the terminal, automation and embedded callers.

Use a [TypeScript](../typescript/examples/README.md) or [Rust](../rust/examples/README.md) lesson to try one technique. For coding agents, [loom init](toolchain/init.md) installs an authoring skill for the package’s language.

New to Loom? Start with the Hello world lesson in the [TypeScript lessons](../typescript/examples/README.md) or the [Rust lessons](../rust/examples/README.md), then read [Application declarations](core/application.md), [Commands and global options](core/commands.md), [Invocation](core/invocation.md), and [Output](core/output.md), and scaffold your own application with [loom init](toolchain/init.md).

## Building an application

- [Core reference](core/README.md) is the behavioral contract of Loom's core: declaring an application, running it, output, failures, the plugin contract, providers, and the facts a shipped application reads. One page per concept. Its [diagnostics reference](core/diagnostics.md) lists every Developer Diagnostic rule by identity, with why it exists.
- [First-party plugins](plugins/README.md) document each first-party plugin, such as help, completion, configuration, and MCP, plus the pack views.
- [Libraries](libs/README.md) document the companion libraries an application uses beside core:
  - [Validators](libs/validators.md): the validator catalog and input grammars.
  - [Prompts](libs/prompts.md): asking the operator questions and showing progress.
  - TypeScript-specific libraries live under [TypeScript documentation](../typescript/docs/README.md): [Testing](../typescript/docs/reference/testing.md) (`@loomcli/testing`) and [ESLint plugin](../typescript/docs/reference/eslint-plugin.md) (`@loomcli/eslint-plugin`).

## Shipping an application

- [Toolchain reference](toolchain/README.md) documents the `loom` bin from `@loomcli/loom`: building, the package changelog, command reference files with `loom docs`, a committed copy of the application's skills with `loom skills export`, scaffolding with `loom init`, and the installer script.

## Maintaining Loom

The [maintaining router](maintaining/README.md) lists the pages for maintainers of this repository. Application authors do not need them.

- [Release workflow](maintaining/release-workflow.md): repository branch settings and how a merged release PR publishes packages.
- [PR guards](maintaining/pr-guards.md): the checks a PR passes before it merges.
- [Marked-string wire contract](maintaining/style-wire.md): the internal wire form of marked strings shared by implementations.
- [Glyph reference](maintaining/glyphs.md): the generated glyph catalog.
- [Releasing the Rust crates](../rust/docs/maintaining/release.md): how a maintainer cuts a Rust release, how the workflow publishes the crates, tags `rust/v<version>`, and creates the GitHub Release when the cut merges, and how to finish a release by hand.
- TypeScript workspace maintenance lives under [TypeScript documentation](../typescript/docs/README.md): [Core source modules](../typescript/docs/maintaining/core-modules.md) and [Changelog compiler](../typescript/docs/maintaining/changelog-compiler.md).
