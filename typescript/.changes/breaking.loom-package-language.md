- Change every `loom` command to find its package by a `package.json` or a `Cargo.toml`, and to fail with exit 1 in a directory that holds both when neither depends on Loom's core, or both do. The failure names both files and says to set the new [`language`](../docs/toolchain/build.md#the-configuration-file) key in `loom.config.json`. A package whose `package.json` depends on `@loomcli/core` is unchanged, with or without a `Cargo.toml` beside it, unless that `Cargo.toml` depends on `loomcli-core` too. [ADR-0223](../docs/decisions/0223-loom-serves-each-language-through-a-language-adapter.md) records the rule.

### Migration

**Affected surface.** No compile error: a `loom` command fails at run time. The surface is a directory that holds both a `package.json` and a `Cargo.toml`, such as a repository root with JavaScript tooling beside a Cargo workspace, where `loom changelog check`, `loom changelog write`, `loom build`, or another `loom` command ran on the `package.json` before, and either the `package.json` does not depend on `@loomcli/core`, or both manifests depend on Loom's core.

**Why.** `loom` now serves Rust packages as well, and in such a directory neither manifest says which language the package is.

**Before and after.**

Before, `loom` acted on the `package.json` and read no `Cargo.toml`. After, the same directory needs its language named once:

```json
{ "language": "typescript" }
```

**Steps.**

1. Run the `loom` commands the package's scripts and CI use, from the package directory.
2. Where one fails and names both `package.json` and `Cargo.toml`, add `"language": "typescript"` to `loom.config.json` in that directory, creating the file when it is missing.

**Validation.** Run `loom changelog check` in the package directory. It checks the fragments as before.
