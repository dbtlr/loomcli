# Lessons

Each lesson is a small application that teaches one technique. Read its source, run it, and change it. The lessons do not build on each other, so start with the question you have.

## Set up once

Run this from `typescript/`. The build needs [Node.js](https://nodejs.org), [Bun](https://bun.sh), and [pnpm](https://pnpm.io):

```sh
pnpm install
pnpm build
```

Each lesson's application then runs from its own folder with the command its README gives. The tests in [Test a command in process](test-a-command/README.md) and [Test an action in isolation](test-an-action/README.md) run from `typescript/`.

## Basics

- [How do I write the smallest Loom application?](hello-world/README.md) Hello world.
- [How do I accept arguments and options?](arguments-and-options/README.md) Arguments and options in a greeting.
- [How do I reject a bad value before my action runs?](validate-a-value/README.md) Validate a repeat count.
- [How do I give an application several commands?](subcommands/README.md) Route hello and goodbye as subcommands.
- [How do I let an environment variable supply an option?](option-from-environment/README.md) Supply an option from the environment.
- [How do I give several commands the same options?](shared-options/README.md) Share options across selected commands.

## Capabilities

- [How do I read the same input from a file or from stdin?](file-or-stdin/README.md) Read a file or stdin.
- [How do I read a setting from a configuration file?](configuration-file/README.md) Read a setting from a configuration file.
- [How do I print one result in several formats?](structured-result/README.md) Render a structured result.
- [How do I choose a table's columns and alignment?](table-columns/README.md) Choose columns and alignment for a table.
- [How do I print one view at a terminal and another in a pipe?](piped-view/README.md) Switch views when output is piped.
- [How do I print rows as they become available?](stream-rows/README.md) Stream rows as they become available.
- [How do I let an agent call my command?](manifest-and-mcp/README.md) Expose a command through the manifest and MCP.
- [How do I move one command to Loom when its option names are taken?](migrate-a-command/README.md) Migrate one command and keep its callers working.
- [How do I let the host choose a connection that a command line cannot?](host-selected-connection/README.md) Let the host choose the connection.
- [How do I give command-line and MCP callers different choices?](different-callers/README.md) Give command-line and MCP callers different choices.
- [How do I test a command?](test-a-command/README.md) Test a command in process.
- [How do I test an action on its own?](test-an-action/README.md) Test an action in isolation.

## Extending Loom

- [How do I add a command from a plugin?](plugin-command/README.md) Add a command through a plugin.
- [How do I run code around an action when an option is set?](middleware-option/README.md) Activate middleware with an option.
- [How do I write my own validator?](custom-validator/README.md) Write a custom validator.
