# Test an action in isolation

Move an action into its own function and call it with a context you prepare, so a test checks what the action does without parsing arguments, assembling the application or starting a process.

**Entry point:** [`src/main.rs`](src/main.rs) declares an `Application` named `slugify` with one argument, `title`, and runs it. It is the one boundary this lesson needs apart: [`src/lib.rs`](src/lib.rs) declares the input struct `Title` and the action `slugify`, which receives `Context<Title>` and prints the title's words in lowercase, joined with hyphens. So [`tests/slugify.rs`](tests/slugify.rs) calls the action, and the `slugify` application is never built. The test uses `action_context`, `ActionValues`, `mock_process` and `MockFields` from `loomcli-testing`.

## Run it

After the [setup](../README.md#set-up-once), run this from `rust/`:

```sh
cargo run -q -p test-an-action -- 'Ten Tips: Testing CLIs!'
```

The application writes one line to standard output and exits with 0:

```text
ten-tips-testing-clis
```

## Run the test

Run this from `rust/`:

```sh
cargo test -q -p test-an-action
```

The test file holds one test, and it passes. Cargo also runs the crate's other test targets, which hold no tests, so the output has more `test result` lines than this one:

```text
running 1 test
.
test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s
```

The test builds a `Title` itself and passes it to `ActionValues::new`. `process` gives the context a mock process, which receives what the action writes. The test then awaits `slugify(context)` itself and asserts the text in `stdout_text()`.

## When to use this

Use it for the logic inside an action: here, which characters end a word and how the words are joined. It does not check parsing, validation, defaults, views or the exit status, because none of them runs. [Test a command in process](../test-a-command/README.md) covers a whole run.

## Try this

In `src/lib.rs`, change `words.join("-")` to `words.join("_")`, then run the test again. It fails and the runner shows both texts:

```text
slugify_joins_the_words_of_a_title_with_hyphens --- FAILED

failures:

---- slugify_joins_the_words_of_a_title_with_hyphens stdout ----

thread 'slugify_joins_the_words_of_a_title_with_hyphens' (...) panicked at examples/test-an-action/tests/slugify.rs:22:5:
assertion `left == right` failed
  left: "ten_tips_testing_clis\n"
 right: "ten-tips-testing-clis\n"
```

The thread number and the line number vary with the file. Change the text back to see the test pass again.

## Reference

[Testing](../../docs/guide/application.md#testing) describes `action_context`, `mock_process`, and what the mock records.
