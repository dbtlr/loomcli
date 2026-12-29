# Test an action in isolation

Move an action into its own module and call it with a context you prepare, so a test checks what the action does without parsing arguments, assembling the application or starting a process.

**Entry point:** [`src/main.ts`](src/main.ts) declares an `Application` named `slugify` with one argument, `title`, and runs it. It is the one boundary this lesson needs apart: [`src/slugify.ts`](src/slugify.ts) holds the action, typed `ActionHandler<typeof application>`, which receives the context and prints the title's words in lowercase, joined with hyphens. It takes only the type from `main.ts`, so [`tests/slugify.test.ts`](tests/slugify.test.ts) imports the action and the application never runs. The test builds the context with `actionContext` from `@loomcli/testing`.

## Run it

After the [setup](../README.md#set-up-once), run this from `typescript/examples/test-an-action`:

```sh
bun src/main.ts 'Ten Tips: Testing CLIs!'
```

The application writes one line to standard output and exits with 0:

```text
ten-tips-testing-clis
```

## Run the test

Run this from `typescript/`:

```sh
pnpm exec vp test --run examples/test-an-action
```

The test file holds one test, and it passes. The runner prints other lines around these, such as a note, the Vitest version and folder, the test file and the test it ran, a start time, and a duration, which vary:

```text
 Test Files  1 passed (1)
      Tests  1 passed (1)
```

The imports from `vite-plus/test` are this repository's own. In your project, import `test`, `expect` and `vi` from `vitest`, or `test`, `expect` and `mock` from `bun:test` and use `mock()` in place of `vi.fn()`.

The test states the handler's `args`, `options` and `provided` values, and an `out.print` that records its calls. It leaves out what this action does not use. If your action reads a member such as `host`, the read throws an error that tells you to state it. The test then calls `slugify(context)` itself and asserts the text the action handed to `print`.

## When to use this

Use it for the logic inside an action: here, which characters end a word and how the words are joined. It does not check parsing, validation, defaults, views or the exit status, because none of them runs. [Test a command in process](../test-a-command/README.md) covers a whole run.

## Try this

In `src/slugify.ts`, change `words.join('-')` to `words.join('_')`, then run the test again. It fails and the runner shows the expected text and the received text one above the other:

```text
AssertionError: expected "vi.fn()" to be called with arguments: [ 'ten-tips-testing-clis' ]

Received:

  1st vi.fn() call:

  [
-   "ten-tips-testing-clis",
+   "ten_tips_testing_clis",
  ]
```

Change the text back to see the test pass again.

## Reference

[actionContext](../../docs/reference/testing.md#actioncontext) lists what a test states and what the built context holds for the rest. [Modular authoring](../../docs/reference/authoring.md#modular-authoring) describes extracted handlers.
