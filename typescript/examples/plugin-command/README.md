# Add a command through a plugin

Install a small plugin in an application, and run the Command the plugin adds.

**Entry points:** [`src/plugin.ts`](src/plugin.ts) is the plugin. It declares a `Command` named `hello` with a fixed response, and `greeter()` wraps it with `plugin('@loom/plugin-command', { commands: [hello] })`. By convention a plugin's identity is its package name. [`src/main.ts`](src/main.ts) is the application. It declares an `Application` named `notes` whose own action prints a line, and installs the plugin with `plugins: [greeter()]`. The two files are the plugin boundary: `main.ts` never declares `hello`, and `plugin.ts` never mentions the application.

## Run it

After the [setup](../README.md#set-up-once), run these from `typescript/examples/plugin-command`:

```sh
bun src/main.ts hello
```

The installation adds `hello` to the root of the application. The Command writes one line to standard output and exits with 0:

```text
Hello from a plugin!
```

```sh
bun src/main.ts
```

The application's own action still runs when no Command is named. The plugin leaves that action unchanged, and the application exits with 0:

```text
No notes yet.
```

## Try this

Delete the `plugins: [greeter()],` line from `src/main.ts`, then run `bun src/main.ts hello` again. Without the installation, the application has no `hello` Command, and the root action accepts no arguments. The application writes one line to standard error and exits with 2:

```text
notes: The root Command accepts no arguments. Remove the supplied values.
```

Put the line back to restore the Command.

## Reference

[Plugin contract](../../../docs/core/plugin-contract.md) describes `plugin()`, installation through `plugins`, and [Plugin Commands](../../../docs/core/plugin-contract.md#plugin-commands).
