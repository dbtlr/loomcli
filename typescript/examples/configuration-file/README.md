# Read a setting from a configuration file

Let a JSON file supply the `--greeting` option, by linking the option to a key of the file.

**Entry point:** [`src/main.ts`](src/main.ts) declares an `Application` named `hello` with one `--greeting` option that has the default `Hello`. The `configInput({ path: 'greeting' })` extension on the option links it to the `greeting` key of [`hello.json`](hello.json). The configuration plugin finds that file, and its `scopes` setting reads the project scope alone, so it does not look in your home folder. The action receives one string in `options.greeting`. The string comes from `--greeting` when the operator gives it, otherwise from the file, otherwise from the default.

## Run it

After the [setup](../README.md#set-up-once), run these from `typescript/examples/configuration-file`. The plugin looks for `hello.json` from the folder you run in. Each command exits with 0.

The file holds one setting:

```json
{
  "greeting": "Howdy"
}
```

With no option, the action receives the file's value:

```sh
bun src/main.ts
```

```text
Howdy, world!
```

An option on the command line wins over the file:

```sh
bun src/main.ts --greeting Welcome
```

```text
Welcome, world!
```

## Try this

Change `"Howdy"` in `hello.json` to `"Ahoy"`, then run the first command again. The new value reaches the action and the code stays the same:

```sh
bun src/main.ts
```

```text
Ahoy, world!
```

## Reference

[Linking an option](../../../docs/plugins/config.md#linking-an-option) describes `configInput`, [Lookup](../../../docs/plugins/config.md#lookup) describes where the plugin looks for the file, and [Precedence](../../../docs/core/input-sources.md#precedence) describes which source wins.
