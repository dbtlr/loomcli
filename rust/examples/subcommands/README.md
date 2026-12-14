# Subcommands

Route one application to two sibling Commands, `hello` and `goodbye`, that differ only in their name and their action.

**Entry point:** [`src/main.rs`](src/main.rs) declares one `Name` input with `#[derive(Inputs)]`: an optional `name` argument that defaults to `"world"`. A `Command` named `hello` and a `Command` named `goodbye` each read it with `.inputs::<Name>()` and have a short inline action. The root `Application` named `greet` attaches each one with `command()`. The root registers no action, so it is a group: the operator names a Command to run.

## Run it

After the [setup](../README.md#set-up-once), run these from `rust/`:

```sh
cargo run -q -p subcommands -- hello
```

The first word names the Command, and the `name` argument falls back to its default. The application writes one line to standard output and exits with 0:

```text
Hello, world!
```

```sh
cargo run -q -p subcommands -- hello Ada
```

The words after the Command fill its arguments, and the application exits with 0:

```text
Hello, Ada!
```

```sh
cargo run -q -p subcommands -- goodbye Ada
```

The same input routed to the other Command prints a different line and exits with 0:

```text
Goodbye, Ada!
```

```sh
cargo run -q -p subcommands -- wave
```

A word that names no Command writes one line to standard error and exits with 2:

```text
greet: Unknown command "wave". Use one of: hello, goodbye.
```

## Try this

Change `"goodbye"` in `Command::new("goodbye")` to `"bye"`, then run `cargo run -q -p subcommands -- bye Ada`. Only the name an operator types changes. The action, the argument, and the `command(goodbye)` call that attaches it stay as they are.

## Reference

[Applications and Commands](../../docs/guide/application.md#applications-and-commands) describes `Command::new`, `command()`, and groups.
