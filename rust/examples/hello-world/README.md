# Hello world

Declare the smallest Loom application: one action that prints a greeting.

**Entry point:** [`src/main.rs`](src/main.rs) declares an `Application` named `hello`, registers an inline action that calls `context.out.print`, and runs the application on the current process with `main()`.

## Run it

After the [setup](../README.md#set-up-once), run this from `rust/`:

```sh
cargo run -q -p hello-world
```

The application writes one line to standard output and exits with 0:

```text
Hello, world!
```

## Try this

Change `"Hello, world!"` in `src/main.rs` to a greeting of your own, then run the lesson again. The action's `context.out.print` call writes the text and ends it with one line break.

## Reference

[Declaring an application](../../docs/guide/application.md#running) describes `Application::new`, the action, and `main()`.
