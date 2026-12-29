# Supply an option from the environment

Let an environment variable supply the `--greeting` option, by naming the variable in the option's declaration.

**Entry point:** [`src/main.rs`](src/main.rs) declares an `Application` named `hello` whose inputs, a `#[derive(Inputs)]` struct, hold one `--greeting` option. The field's `option` attribute gives it the default `Hello` and binds `env = "HELLO_GREETING"`. The action receives one `String` in `context.inputs.greeting` and prints it in a greeting. The string comes from `--greeting` when the operator gives it, otherwise from `HELLO_GREETING`, otherwise from the default.

## Run it

After the [setup](../README.md#set-up-once), run these from `rust`. The outputs assume that `HELLO_GREETING` is not already set in your shell. Each command exits with 0.

With no option and no variable, the action receives the default:

```sh
cargo run -q -p option-from-environment
```

```text
Hello, world!
```

A `NAME=value` prefix sets the variable for that one command only. The action receives its value:

```sh
HELLO_GREETING=Howdy cargo run -q -p option-from-environment
```

```text
Howdy, world!
```

An option on the command line wins over the variable:

```sh
HELLO_GREETING=Howdy cargo run -q -p option-from-environment -- --greeting Welcome
```

```text
Welcome, world!
```

## Try this

Change `default = "Hello"` in `src/main.rs` to `default = "Hi"`, then run the first two commands again. Only the run with no variable changes, because the default applies when nothing else supplies the option:

```sh
cargo run -q -p option-from-environment
```

```text
Hi, world!
```

```sh
HELLO_GREETING=Howdy cargo run -q -p option-from-environment
```

```text
Howdy, world!
```

## Reference

[Inputs through the derive](../../docs/guide/application.md#inputs-through-the-derive) describes `default`, `env`, and which source wins.
