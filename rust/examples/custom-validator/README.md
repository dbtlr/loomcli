# Write a custom validator

Turn one token into a typed value of your own, here a grid size, when no catalog validator describes it.

**Entry point:** [`src/main.rs`](src/main.rs) declares an `Application` named `grid` whose inputs, a `#[derive(Inputs)]` struct, hold one required `size` argument. The `size` field has the type `GridSize`, and its `validate` attribute builds a validator from the `grid_size` function with `create_validator`. The function turns a token such as `3x4` into a `GridSize` of 3 rows and 4 columns, so the action receives that struct and draws from its two numbers.

## Run it

After the [setup](../README.md#set-up-once), run these from `rust`.

A size of 3 rows by 4 columns draws the grid and exits with 0:

```sh
cargo run -q -p custom-validator -- 3x4
```

```text
####
####
####
Cells: 12
```

A side outside 1 through 9 is rejected. The command prints one line to standard error, runs no action, and exits with 2:

```sh
cargo run -q -p custom-validator -- 2x12
```

```text
grid: Argument "size": Expected a size as ROWSxCOLUMNS, such as 3x4, with each side from 1 through 9.
```

A token of another shape, such as `banana`, gets the same message and exit status.

## Try this

Allow wider grids: change `const LARGEST: u32 = 9` in `src/main.rs` to `const LARGEST: u32 = 12`. Run `2x12` again. The same token now draws the grid and exits with 0:

```text
############
############
Cells: 24
```

A rejection now names the new limit, because the message reads the same constant as the rule.

## Reference

[Validators](../../docs/guide/application.md#validators) describes the catalog, `create_validator`, and how a validator turns a token into the action's value.
