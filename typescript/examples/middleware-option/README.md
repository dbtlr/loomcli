# Activate middleware with an option

Run one Command two ways: an option activates middleware that answers in place of the action, and without the option the action runs.

**Entry point:** [`src/main.ts`](src/main.ts) declares a plugin named `@loom/middleware-option` that contributes one option, `--explain`, and one middleware that `--explain` activates. The application, named `hello`, installs the plugin and registers one inline action that prints a greeting. Both runs use that one Command.

The middleware is where the run continues or stops. It never calls `next()`, so the action does not run. The comment at the end of `explainMiddleware` marks that decision.

## Run it

After the [setup](../README.md#set-up-once), run these from `typescript/examples/middleware-option`:

```sh
bun src/main.ts
```

Without `--explain` the middleware does not join the run, and the action prints its greeting. The application writes one line to standard output and exits with 0:

```text
Hello, world!
```

```sh
bun src/main.ts --explain
```

The option activates the middleware, which prints the application's name and description and ends the run. The action never runs. The application writes one line to standard output and exits with 0:

```text
hello: Print a greeting.
```

## Try this

In `explainMiddleware`, add `next` to the destructured context, then add `await next();` after the `out.print` line and run `bun src/main.ts --explain` again. The middleware now continues the run after it prints, so the action runs too and the application writes both lines:

```text
hello: Print a greeting.
Hello, world!
```

Remove both edits, the `await next();` line and `next` in the parameter list, to stop the run again.

## Reference

[Middleware](../../../docs/core/middleware.md) describes what a middleware receives and how `next()` continues or ends a run, and [Plugin contract](../../../docs/core/plugin-contract.md) describes `plugin()` and the activation that decides when its middleware joins the run.
