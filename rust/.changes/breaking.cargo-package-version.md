- Add `CargoPackage::version`, the version Cargo recorded for the running binary's crate, and take it as the third argument of `Installation::cargo`. The JSON of a Cargo installation in `host.release` gains the member too, between `name` and `source`.

### Migration

**Affected surface.** Calls to `Installation::cargo`, which are usually in tests that supply release facts. The compiler reports each one.

**Why.** The update notice of an application installed with Cargo compares the version Cargo recorded with the newest one on crates.io.

**Before and after.**

```rust
Installation::cargo("/home/me/.cargo/bin/notes", "notes-cli", source)
```

```rust
Installation::cargo("/home/me/.cargo/bin/notes", "notes-cli", "1.5.0", source)
```

**Steps.**

1. Pass the crate's installed version between its name and its source in each call.

**Validation.** Run `cargo check --all-targets`.
