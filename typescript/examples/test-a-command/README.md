# Test a command in process

Check that an Application assembles and run one of its Commands on a mock process, so a test supplies the arguments and asserts the output and the exit status without starting a real process.

**Entry point:** [`src/main.ts`](src/main.ts) runs the application on the current process with `run()`. It is the one boundary this lesson needs: [`src/application.ts`](src/application.ts) declares and exports the `Application` named `greet` with one Command, `hello`, and never runs it, so [`tests/application.test.ts`](tests/application.test.ts) imports the application and no process starts. The test uses `assertAssembles` and `mockProcess` from `@loomcli/testing`.

## Run it

After the [setup](../README.md#set-up-once), run this from `typescript/examples/test-a-command`:

```sh
bun src/main.ts hello Ada
```

The application writes one line to standard output and exits with 0:

```text
Hello, Ada!
```

## Run the test

Run this from `typescript/`:

```sh
pnpm exec vp test --run examples/test-a-command
```

The test file holds two tests, and both pass. The runner also prints a note, the Vitest version and folder, a start time, and a duration, which vary:

```text
 Test Files  1 passed (1)
      Tests  2 passed (2)
```

This repository runs its tests with Vite+, so `vp test` runs Vitest and the test imports `test` and `expect` from `vite-plus/test`. In your own project, import them from `vitest` or `bun:test`, as `loom init` writes, and run `vitest run` or `bun test`. The `expect(...).not.toThrow()` wrapper around `assertAssembles` satisfies this repository's lint; `assertAssembles(application)` on its own checks the same thing.

The first test calls `assertAssembles(application)`. It throws one error that lists every fault, so a test that does not throw has checked the assembly. The second test calls `mockProcess({ argv: ['hello', 'Ada'] })`, which supplies the arguments an operator would type and reads nothing from the real process. It then runs `application.run({ process: mock })`, and asserts the exit status the call returns and the text the run wrote to `mock.stdout.text`.

## Try this

In `tests/application.test.ts`, change the expected text `'Hello, Ada!\n'` to `'Hi, Ada!\n'`, then run the test again. The second test fails and the runner shows the expected text and the received text one above the other:

```text
AssertionError: expected 'Hello, Ada!\n' to be 'Hi, Ada!\n' // Object.is equality

- Expected
+ Received

- Hi, Ada!
+ Hello, Ada!
```

Change the text back to see the test pass again.

## Reference

[Testing reference](../../docs/reference/testing.md) describes `assertAssembles` and `mockProcess`, the facts a mock process accepts, and what the mock records.
