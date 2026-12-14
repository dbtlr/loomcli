# Test a command in process

Check that an Application assembles and run one of its Commands on a mock process, so a test supplies the arguments and asserts the output and the exit status without starting a real process.

**Entry point:** [`src/main.rs`](src/main.rs) runs the application on the current process with `main()`. It is the one boundary this lesson needs: [`src/lib.rs`](src/lib.rs) declares `application()`, which builds the `Application` named `greet` with one Command, `hello`, and never runs it, so [`tests/application.rs`](tests/application.rs) can call it and no process starts. The test uses `assert_assembles`, `mock_process`, and `MockFields` from `loomcli-testing`.

## Run it

After the [setup](../README.md#set-up-once), run this from `rust/`:

```sh
cargo run -q -p test-a-command -- hello Ada
```

The application writes one line to standard output and exits with 0:

```text
Hello, Ada!
```

## Run the test

Run this from `rust/`:

```sh
cargo test -q -p test-a-command
```

The test file holds two tests, and both pass. Cargo also runs the crate's other test targets, which hold no tests, so the output has more `test result` lines than this one:

```text
running 2 tests
..
test result: ok. 2 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s
```

The first test calls `assert_assembles(&application())`. It panics with each fault's diagnostic, so a test that does not panic has checked the assembly. The second test calls `mock_process(MockFields::new().argv(["hello", "Ada"]))`, which supplies the arguments an operator would type and reads nothing from the real process. It then runs the application with `RunOptions::new().process(...)`, and asserts the exit code the run returns and the text the run wrote to `stdout_text()`.

## Try this

In `tests/application.rs`, change the expected text `"Hello, Ada!\n"` to `"Hi, Ada!\n"`, then run the test again. The second test fails and the runner shows both texts:

```text
hello_greets_the_name_it_is_given --- FAILED

failures:

---- hello_greets_the_name_it_is_given stdout ----

thread 'hello_greets_the_name_it_is_given' (...) panicked at examples/test-a-command/tests/application.rs:23:5:
assertion `left == right` failed
  left: "Hello, Ada!\n"
 right: "Hi, Ada!\n"
```

The thread number and the line number vary with the file. Change the text back to see the test pass again.

## Reference

[Testing](../../docs/guide/application.md#testing) describes `assert_assembles`, `mock_process`, `MockFields`, and what the mock records.
