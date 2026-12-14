# Validate a repeat count

Reject a bad `--repeat` value before the action runs, by giving the option a catalog validator and leaving conversion and validation to Loom.

**Entry point:** [`src/main.ts`](src/main.ts) declares an `Application` named `hello` with one `--repeat` option. The option's validator is the catalog's `integer` with a minimum of one, so when the operator supplies `--repeat`, the action receives a whole number of at least one and prints the greeting that many times. When the operator leaves it out, the action receives no value and prints the greeting once.

## Run it

After the [setup](../README.md#set-up-once), run these from `typescript/examples/validate-a-value`.

A valid count prints the greeting that many times and exits with 0:

```sh
bun src/main.ts --repeat 2
```

```text
Hello, world!
Hello, world!
```

Leave `--repeat` out and the greeting prints once. A rejected count prints one line to standard error, runs no action, and exits with 2:

```sh
bun src/main.ts --repeat 0
```

```text
hello: Option "--repeat": Expected a whole number of at least 1.
```

A value that is not a whole number, such as `--repeat abc`, gets the same message and exit status.

## Try this

Raise the minimum from one to three: change `const minimum = 1` in `src/main.ts` to `const minimum = 3`. Run `--repeat 2` again. Loom now rejects it and exits with 2:

```text
hello: Option "--repeat": Expected a whole number of at least 3.
```

`--repeat 3` prints the greeting three times. The action did not change, because it never checks the count.

## Reference

[Validators reference](../../../docs/libs/validators.md#integer) describes `integer` and the message each rejection carries, and [Input validation](../../../docs/core/validation.md) describes how core runs a validator before the action.
