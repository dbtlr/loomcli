---
description: The map of Loom's shared documentation and per-language documentation roots. Who each part is for and where to start.
binds: all
---

# Loom documentation

Loom is a toolkit for command-line applications implemented natively in several programming languages, held to one operator experience under [ADR-0217](decisions/0217-parity-between-looms-implementations-is-the-operators-experience.md). The author ships the application, and Loom ships the typed lanes it is built from.

This root `docs/` tree holds the shared principles, glossary, decision records, and behavioral contracts that bind every implementation (each page's `binds:` frontmatter states whether it is purely shared (`all`) or carries TypeScript reference signatures and limits (`mixed`) beside the shared contract). Documentation that binds one language alone lives under that language's root:

- [TypeScript documentation](../typescript/docs/README.md): principles in TypeScript, modular authoring, `@loomcli/testing`, `@loomcli/eslint-plugin`, `patch-console`, public exports, TypeScript-only ADRs, and workspace maintenance.
- [Rust documentation](../rust/README.md): [principles in Rust](../rust/docs/principles.md), [core API design](../rust/docs/design/core-api.md), [author guides](../rust/docs/guide/application.md), [deviations](../rust/docs/deviations.md), and [Rust decision records](../rust/docs/decisions/README.md).

## Start here

- [Principles](principles.md) state what Loom is for and how deep a solution goes. They rank above every other page.
- [Glossary](glossary.md) defines the domain terms every page uses.
- [Decision records](decisions/README.md) record why the contract is what it is. An accepted record constrains later work.

These pages are references, not tutorials. Tutorials and learning paths for people belong on a website, which Loom does not have yet. A lesson, in [TypeScript](../typescript/examples/README.md) or [Rust](../rust/examples/README.md), is a small application that teaches one technique. Teaching aimed at agents that build with Loom belongs in the repository as a skill for those agents, which Loom does not ship yet. Such a skill states the invariants an agent cannot infer from the code and the types.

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
- [Releasing the Rust crates](../rust/docs/maintaining/release.md): how a maintainer publishes the Rust crates, tags `rust/v<version>`, and records the GitHub Release.
- TypeScript workspace maintenance lives under [TypeScript documentation](../typescript/docs/README.md): [Core source modules](../typescript/docs/maintaining/core-modules.md) and [Changelog compiler](../typescript/docs/maintaining/changelog-compiler.md).
