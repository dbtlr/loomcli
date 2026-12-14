# Activate middleware with an option

Run one Command two ways: an option activates middleware that answers in place of the action, and without the option the action runs.

**Entry point:** [`src/main.rs`](src/main.rs) declares a plugin named `@loom/middleware-option` that contributes one option, `--explain`, and one middleware that `--explain` activates. The application, named `hello`, installs the plugin and registers one inline action that prints a greeting. Both runs use that one Command.

The middleware is where the run continues or stops. It drops `next` without running it, so the action does not run. The comment at the end of `explain_command` marks that decision.

## Run it

After the [setup](../README.md#set-up-once), run these from `rust/`:

```sh
cargo run -q -p middleware-option
```

Without `--explain` the middleware does not join the run, and the action prints its greeting. The application writes one line to standard output and exits with 0:

```text
Hello, world!
```

```sh
cargo run -q -p middleware-option -- --explain
```

The option activates the middleware, which prints the application's name and description and ends the run. The action never runs. The application writes one line to standard output and exits with 0:

```text
hello: Print a greeting.
```

## Try this

In `explain_command`, rename `_next` to `next`, end the `context.out.print(...)` call with `.await?;`, and add `next.run().await?; Ok(())` after it. Run `cargo run -q -p middleware-option -- --explain` again. The middleware now continues the run after it prints, so the action runs too and the application writes both lines:

```text
hello: Print a greeting.
Hello, world!
```

Restore the original to stop the run again.

## Reference

[Middleware and activation](../../docs/guide/writing-a-plugin.md#middleware-and-activation) describes `Plugin::middleware`, `Activation::options`, and how `next` continues or ends a run.
