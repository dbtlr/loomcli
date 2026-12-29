# Supply an option from the environment

Let an environment variable supply the `--greeting` option, by naming the variable in the option's declaration.

**Entry point:** [`src/main.ts`](src/main.ts) declares an `Application` named `hello` with one `--greeting` option that has the default `Hello` and binds `env: 'HELLO_GREETING'`. The action receives one string in `options.greeting` and prints it in a greeting. The string comes from `--greeting` when the operator gives it, otherwise from `HELLO_GREETING`, otherwise from the default.

## Run it

After the [setup](../README.md#set-up-once), run these from `typescript/examples/option-from-environment`. The outputs assume that `HELLO_GREETING` is not already set in your shell. Each command exits with 0.

With no option and no variable, the action receives the default:

```sh
bun src/main.ts
```

```text
Hello, world!
```

A `NAME=value` prefix sets the variable for that one command only. The action receives its value:

```sh
HELLO_GREETING=Howdy bun src/main.ts
```

```text
Howdy, world!
```

An option on the command line wins over the variable:

```sh
HELLO_GREETING=Howdy bun src/main.ts --greeting Welcome
```

```text
Welcome, world!
```

## Try this

Change `default: 'Hello'` in `src/main.ts` to `default: 'Hi'`, then run the first two commands again. Only the run with no variable changes, because the default applies when nothing else supplies the option:

```sh
bun src/main.ts
```

```text
Hi, world!
```

```sh
HELLO_GREETING=Howdy bun src/main.ts
```

```text
Howdy, world!
```

## Reference

[Environment bindings](../../../docs/core/input-sources.md#environment-bindings) describes `env`, and [Precedence](../../../docs/core/input-sources.md#precedence) describes which source wins.
