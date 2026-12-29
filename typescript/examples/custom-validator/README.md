# Write a custom validator

Turn one token into a typed value of your own, here a grid size, when no catalog validator describes it.

**Entry point:** [`src/main.ts`](src/main.ts) declares an `Application` named `grid` with one required `size` argument. The argument's validator is `gridSize`, which the application builds with `createValidator`. Its `parse` turns a token such as `3x4` into `{ rows: 3, columns: 4 }`, so the action receives that object and draws from its two numbers.

## Run it

After the [setup](../README.md#set-up-once), run these from `typescript/examples/custom-validator`.

A size of 3 rows by 4 columns draws the grid and exits with 0:

```sh
bun src/main.ts 3x4
```

```text
####
####
####
Cells: 12
```

A side outside 1 through 9 is rejected. The command prints one line to standard error, runs no action, and exits with 2:

```sh
bun src/main.ts 2x12
```

```text
grid: Argument "size": Expected a size as ROWSxCOLUMNS, such as 3x4, with each side from 1 through 9.
```

A token of another shape, such as `banana`, gets the same message and exit status.

## Try this

Allow wider grids: change `const largest = 9` in `src/main.ts` to `const largest = 12`. Run `2x12` again. The same token now draws the grid and exits with 0:

```text
############
############
Cells: 24
```

A rejection now names the new limit, because the message reads the same constant as the rule.

## Reference

[createValidator](../../../docs/libs/validators.md#createvalidator) describes `parse` and what it returns, and [Issues and validator failures](../../../docs/core/validation.md#issues-and-validator-failures) describes how a rejection reaches the operator.
