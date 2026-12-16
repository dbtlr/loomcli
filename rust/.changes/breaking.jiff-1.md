- Upgrade `jiff` from `0.2` to `1` across `loomcli-core`, `loomcli-plugins`, and `loomcli-validators`, so `date_time()` outputs `jiff 1`'s `jiff::Timestamp` and `time()` outputs `jiff 1`'s `jiff::civil::Time`.

### Migration

**Affected surface.** No compile error on dynamic reads: `Context::argument`, `Context::option`, `MiddlewareContext::option`, and `InputValues::option`/`InputValues::argument` (including `ProviderContext.options`) calls requesting `Option<jiff::Timestamp>`, `Option<jiff::civil::Time>`, or `Vec<...>` from `jiff 0.2` satisfy `FromInputValue` at compile time and fail at run time with an `input-read` fault when a temporal value is stored because the validators store `jiff 1` values (omitted optional inputs return `None` and empty repeatable inputs return an empty vector without checking the element type). The Rust compiler reports every `#[derive(Inputs)]` declaration and direct use that passes `loomcli_validators::date_time()` (`jiff::Timestamp`) or `loomcli_validators::time()` (`jiff::civil::Time`) to `jiff 0.2` APIs.

**Why.** The workspace previously compiled both `jiff 0.2` and `jiff 1` (required by the Sigstore crates in `loomcli-plugins`'s `self-update-attestation` feature). Unifying on `jiff 1` aligns the public temporal types with the stable 1.x release and removes duplicate compilation.

**Before and after.**

Before, in the application's `Cargo.toml`:

```toml
[dependencies]
jiff = "0.2"
```

After:

```toml
[dependencies]
jiff = "1"
```

**Steps.**

1. Update the application's `jiff` dependency in `Cargo.toml` from `0.2` to `1`.
2. Update any application code affected by `jiff 1` API changes where `date_time()` or `time()` outputs are used.

**Validation.** Run `cargo check --all-targets` and `cargo test` in the application workspace to confirm all `jiff::Timestamp` and `jiff::civil::Time` uses compile and pass.
