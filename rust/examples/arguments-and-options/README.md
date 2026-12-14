# Arguments and options in a greeting

Accept an argument and an option: greet the name an operator supplies, and let `--uppercase` change the result.

**Entry point:** [`src/main.rs`](src/main.rs) keeps the [Hello world](../hello-world/README.md) setup and adds a `GreetingInputs` struct. `#[derive(Inputs)]` declares `name` as an argument with a default of `"world"` and `uppercase` as a Boolean option, and `.inputs::<GreetingInputs>()` applies the declaration. Loom parses the command line and gives the action the typed values: `context.inputs.name` is a `String` and `context.inputs.uppercase` is a `bool`.

## Run it

After the [setup](../README.md#set-up-once), run these from `rust/`.

Greet the default name. Each command writes one line to standard output and exits with 0:

```sh
cargo run -q -p arguments-and-options
```

```text
Hello, world!
```

Greet a name:

```sh
cargo run -q -p arguments-and-options -- Ada
```

```text
Hello, Ada!
```

Add the option to change the result:

```sh
cargo run -q -p arguments-and-options -- Ada --uppercase
```

```text
HELLO, ADA!
```

An operator may write the option before the name, so `cargo run -q -p arguments-and-options -- --uppercase Ada` also prints `HELLO, ADA!`. With no name, `cargo run -q -p arguments-and-options -- --uppercase` prints `HELLO, WORLD!`.

A second name is an error. Loom reports it on standard error and exits with 2, and the action does not run:

```sh
cargo run -q -p arguments-and-options -- Ada Bob
```

```text
hello: The root Command accepts 1 argument. Remove the extra values.
```

## Try this

Change `Hello` in `"Hello, {name}!"` to another word, or add a second Boolean field such as `#[option] shout: bool` to `GreetingInputs`, name `shout` in the action's `let GreetingInputs { … }` pattern too, and end the greeting with `!!!` when it is set. Run the lesson again with `--shout`. The new field appears in `context.inputs` with its own type, and the action needs no parsing code.

## Reference

[Inputs through the derive](../../docs/guide/application.md#inputs-through-the-derive) describes `#[derive(Inputs)]`, `#[argument]`, and `#[option]`.
