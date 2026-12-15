---
description: Release history of the Loom CLI crates for Rust, and migration instructions for breaking changes.
---

# Changelog

Release history starts with the first release of the crates, 0.21.0. Pending changes live in [.changes/](.changes/README.md), and the [release procedure](docs/maintaining/release.md) cuts and publishes them.

## v0.21.0 - 2026-12-15

### Features

- Add Loom CLI for Rust, the first release of the Rust implementation of Loom CLI, at the shared feature set of 0.21. An author declares an Application and its Commands once, with typed inputs and declared results, and installs plugins that serve people, agents, and automation from that one command graph: help pages, a machine-readable manifest, structured output and failures, MCP tools that answer what each Command prints or the view it names for MCP, and shell completion. What an operator or an agent reads matches the TypeScript implementation byte for byte, except the differences [the deviations register](docs/deviations.md) lists. [The Rust README](README.md) shows a complete application, and [the author guides](docs/guide/application.md) document the framework.
- Add eight crates, each at 0.21.0:
  - `loomcli-core`: Applications and Commands, typed inputs through `#[derive(Inputs)]` and the builder, validation, the run, output and views, failures, the plugin contract, providers, and the host. It re-exports `loomcli-derive` and `loomcli-style`, so an application depends on neither.
  - `loomcli-plugins`: every first-party plugin and the pack views, one Cargo feature each and no default features, so an application compiles only the plugins it installs.
  - `loomcli-validators`: the validator catalog, such as `integer`, `url`, `path`, and `duration`, with `create_validator` and `pipe`.
  - `loomcli-prompts`: questions and progress lines for an action.
  - `loomcli-testing`: the assembly check, the mock process, and the context builders for an application's tests.
  - `loomcli-mcp`: the Model Context Protocol server over stdio and streamable HTTP that the MCP plugin serves through.
  - `loomcli-derive` and `loomcli-style`: the procedural macros and the style module that `loomcli-core` re-exports.
- Add a Rust application's toolchain through `loom` 0.21.0 or later, which serves a Rust package through its Rust adapter: `loom init --language rust` scaffolds an application that depends on `loomcli-core` and tests with `loomcli-testing`, and writes the Rust authoring skill, `loom-rust`, which teaches a coding agent how an application on these crates fits together, and `loom build`, `loom changelog`, `loom docs`, `loom skills export`, the installer script, and the Homebrew formula act on it as [Shipping](docs/guide/shipping.md) describes.

- Read supplied globals and a plugin’s own attached options with [`MiddlewareContext::routing_option`](docs/guide/writing-a-plugin.md#options-on-an-unknown-command). The formatter now honors `--format json` and `--format jsonl` on either side of an unknown command and writes one error line to stderr.

- Add [`Plugin::on_unknown_option`](docs/guide/writing-a-plugin.md#handling-an-unknown-long-option) so an application can handle or remap an unmatched long spelling after declared options and aliases take precedence.
