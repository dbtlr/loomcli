# Read a setting from a configuration file

Let a JSON file supply the `--greeting` option, by linking the option to a key of the file.

**Entry point:** [`src/main.rs`](src/main.rs) declares an `Application` named `hello` whose inputs, a `#[derive(Inputs)]` struct, hold one `--greeting` option with the default `Hello`. The `CONFIG_INPUT` extension in the field's `option` attribute links it to the `greeting` key of [`hello.json`](hello.json). The configuration plugin finds that file, and its scopes setting reads the project scope alone, so it does not look in your home folder. The action receives one `String` in `context.inputs.greeting`. The string comes from `--greeting` when the operator gives it, otherwise from the file, otherwise from the default.

## Run it

After the [setup](../README.md#set-up-once), run these from `rust/examples/configuration-file`, not from `rust`. The plugin looks for `hello.json` from the folder you run in, and Cargo still finds the workspace from there. Each command exits with 0.

The file holds one setting:

```json
{
  "greeting": "Howdy"
}
```

With no option, the action receives the file's value:

```sh
cargo run -q -p configuration-file
```

```text
Howdy, world!
```

An option on the command line wins over the file:

```sh
cargo run -q -p configuration-file -- --greeting Welcome
```

```text
Welcome, world!
```

## Try this

Change `"Howdy"` in `hello.json` to `"Ahoy"`, then run the first command again. The new value reaches the action and the code stays the same:

```sh
cargo run -q -p configuration-file
```

```text
Ahoy, world!
```

## Reference

[Configuration](../../docs/guide/plugins.md#configuration) describes `configuration`, `CONFIG_INPUT`, and where the plugin looks for the file.
