# Lessons

Each lesson is a small application that teaches one technique. Read its source, run it, and change it. The lessons do not build on each other, so start with the question you have.

## Set up once

Install [rustup](https://rustup.rs). Cargo then installs the toolchain that `rust/rust-toolchain.toml` pins the first time it runs in `rust/`, so a lesson needs no other setup.

Each lesson runs from `rust/` with the command its README gives. A lesson that has no link yet is planned.

## Basics

- [How do I write the smallest Loom application?](hello-world/README.md) Hello world.
- [How do I accept arguments and options?](arguments-and-options/README.md) Arguments and options in a greeting.
- [How do I reject a bad value before my action runs?](validate-a-value/README.md) Validate a repeat count.
- [How do I give an application several commands?](subcommands/README.md) Route hello and goodbye as subcommands.

## Capabilities

- [How do I read the same input from a file or from stdin?](file-or-stdin/README.md) Read a file or stdin.
- [How do I print one result in several formats?](structured-result/README.md) Render a structured result.
- How do I let an agent call my command? Expose a command through the manifest and MCP.
- [How do I test a command?](test-a-command/README.md) Test a command in process.

## Extending Loom

- [How do I add a command from a plugin?](plugin-command/README.md) Add a command through a plugin.
- [How do I run code around an action when an option is set?](middleware-option/README.md) Activate middleware with an option.

## Other folders

`jsonkit`, `textstat`, `doctor`, and `explain` are not lessons. They are inputs to the [shared conformance cases](../../conformance/README.md) until those cases have replacements.
