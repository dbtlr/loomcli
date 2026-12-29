- Change the bound of `Plugin::middleware` and `Plugin::source` from `O: Inputs` to `O: PluginShape<L>`, which every `GlobalInputs` type implements. A function generic over a plugin's options that calls either one takes `O: GlobalInputs`.

### Migration

**Affected surface.** Generic code that takes a `Plugin<O>` with `O: Inputs` and calls `middleware` or `source` on it. The compiler reports it. A plugin whose options type is named, and a generic function that calls neither, compile as before.

**Why.** A plugin's type can now name a local option set, whose options its middleware does not read as global options. The handler's `MiddlewareContext` holds the global options alone, so the bound says which type those are.

**Before and after.**

```rust
fn audited<O: Inputs>(plugin: Plugin<O>) -> Plugin<O> {
    plugin.middleware(Activation::Always, audit::<O>)
}
```

```rust
fn audited<O: GlobalInputs>(plugin: Plugin<O>) -> Plugin<O> {
    plugin.middleware(Activation::Always, audit::<O>)
}
```

**Steps.**

1. Replace `Inputs` with `GlobalInputs` in the bound of each function the compiler reports, and import `loomcli_core::GlobalInputs`.

**Validation.** Build the crate that defines the function. `cargo check` reports no unsatisfied `PluginShape` bound.
