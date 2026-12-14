# Subcommands

Route one application to two sibling Commands, `hello` and `goodbye`, that differ only in their name and their action.

**Entry point:** [`src/main.ts`](src/main.ts) declares a `Command` named `hello` and a `Command` named `goodbye`, each with the same optional `name` argument and a one-line inline action. The root `Application` named `greet` attaches each one with `command()`. The root registers no action, so it is a group: the operator names a Command to run.

## Run it

After the [setup](../README.md#set-up-once), run these from `typescript/examples/subcommands`:

```sh
bun src/main.ts hello
```

The first word names the Command, and the `name` argument falls back to its default. The application writes one line to standard output and exits with 0:

```text
Hello, world!
```

```sh
bun src/main.ts hello Ada
```

The words after the Command fill its arguments, and the application exits with 0:

```text
Hello, Ada!
```

```sh
bun src/main.ts goodbye Ada
```

The same input routed to the other Command prints a different line and exits with 0:

```text
Goodbye, Ada!
```

```sh
bun src/main.ts wave
```

A word that names no Command writes one line to standard error and exits with 2:

```text
greet: Unknown command "wave". Use one of: hello, goodbye.
```

## Try this

Change `'goodbye'` in `new Command('goodbye', ...)` to `'bye'`, then run `bun src/main.ts bye Ada`. Only the name an operator types changes. The action, the argument, and the `command(goodbye)` call that attaches it stay as they are.

## Reference

[Nested Commands and groups](../../../docs/core/commands.md#nested-commands-and-groups) describes `command()` on the root, groups, and how routing selects a Command.
