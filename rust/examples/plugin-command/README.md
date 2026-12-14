# Add a command through a plugin

Install a small plugin in an application, and run the Command the plugin adds.

**Entry points:** [`src/plugin.rs`](src/plugin.rs) is the plugin. `greeter()` builds a `Plugin` with the identity `@loom/plugin-command`, the identity the TypeScript lesson takes from its package name by convention, so both versions match, and attaches one `Command` named `hello`, whose action prints a fixed response, through `commands()`. [`src/main.rs`](src/main.rs) is the application. It declares an `Application` named `notes` whose own action prints a line, and installs the plugin with `.plugins((plugin::greeter(),))`. The two files are the plugin boundary: `main.rs` never declares `hello`, and `plugin.rs` never mentions the application.

## Run it

After the [setup](../README.md#set-up-once), run these from `rust/`:

```sh
cargo run -q -p plugin-command -- hello
```

The installation adds `hello` to the root of the application. The Command writes one line to standard output and exits with 0:

```text
Hello from a plugin!
```

```sh
cargo run -q -p plugin-command
```

The application's own action still runs when no Command is named. The plugin leaves that action unchanged, and the application exits with 0:

```text
No notes yet.
```

## Try this

Delete the `.plugins((plugin::greeter(),))` line from `src/main.rs`, then run `cargo run -q -p plugin-command -- hello` again. Without the installation, the application has no `hello` Command, and the root action accepts no arguments. The application writes one line to standard error and exits with 2:

```text
notes: The root Command accepts no arguments. Remove the supplied values.
```

The compiler also warns that `greeter` is never used, which marks the boundary from the other side: nothing calls the plugin. Put the line back to restore the Command.

## Reference

[Writing a plugin](../../docs/guide/writing-a-plugin.md#commands) describes `Plugin::new` and attaching Commands with `commands()`.
