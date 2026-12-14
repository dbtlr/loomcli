# Hello world

Declare the smallest Loom application: one action that prints a greeting.

**Entry point:** [`src/main.ts`](src/main.ts) declares an `Application` named `hello`, registers an inline action that calls `out.print`, and runs the application on the current process with `run()`.

## Run it

After the [setup](../README.md#set-up-once), run this from `typescript/examples/hello-world`:

```sh
bun src/main.ts
```

The application writes one line to standard output and exits with 0:

```text
Hello, world!
```

## Try this

Change `'Hello, world!'` in `src/main.ts` to a greeting of your own, then run the lesson again. The action's `out.print` call writes the text and ends it with one line break.

## Reference

[Application declarations](../../../docs/core/application.md) describes `new Application(name, options)` and the authoring calls, and [Output](../../../docs/core/output.md) describes `out.print`.
