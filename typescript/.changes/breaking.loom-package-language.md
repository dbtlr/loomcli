- Change every `loom` command to find its package by a `package.json` or a `Cargo.toml`, and to pick the package's language from the manifests in a directory that holds both. When exactly one of them depends on Loom's core, `loom` serves that one's language. When neither depends on core, or both do, the command fails with exit 1, names both files, and says to set the new [`language`](../docs/toolchain/build.md#the-configuration-file) key in `loom.config.json`, which decides the language only then. A package whose `package.json` depends on `@loomcli/core` is unchanged, with or without a `Cargo.toml` beside it, unless that `Cargo.toml` depends on `loomcli-core` too. [ADR-0223](../docs/decisions/0223-loom-serves-each-language-through-a-language-adapter.md) records the rule.

### Migration

**Affected surface.** No compile error: a `loom` command changes at run time. The surface is a directory that holds both a `package.json` and a `Cargo.toml`, such as a repository root with JavaScript tooling beside a Cargo workspace, where `loom changelog check`, `loom changelog write`, `loom build`, or another `loom` command ran on the `package.json` before. It changes in three of the four ways the two manifests can depend on Loom's core:

| `package.json` depends on `@loomcli/core` | `Cargo.toml` depends on `loomcli-core` | Before | After |
| --- | --- | --- | --- |
| Yes | No | TypeScript | TypeScript, unchanged |
| No | Yes | TypeScript | Rust, with no failure; `language` does not change it |
| No | No | TypeScript | Fails with exit 1 until `language` is set |
| Yes | Yes | TypeScript | Fails with exit 1 until `language` is set |

**Why.** `loom` now serves Rust packages as well. In such a directory a dependency on Loom's core names the package's language, and when the manifests do not settle it, `loom` asks for it instead of guessing.

**Before and after.**

Before, `loom` acted on the `package.json` and read no `Cargo.toml`. After, a directory whose manifests do not settle the language needs it named once:

```json
{ "language": "typescript" }
```

A directory where only the `Cargo.toml` depends on `loomcli-core` is a Rust package to `loom`, which then versions, builds, and checks the Rust package.

**Steps.**

1. Run the `loom` commands the package's scripts and CI use, from the package directory.
2. Where one fails and names both `package.json` and `Cargo.toml`, add `"language": "typescript"` to `loom.config.json` in that directory, creating the file when it is missing.
3. Where only the `Cargo.toml` depends on `loomcli-core` and the TypeScript package is the one to serve, move the TypeScript package to a directory of its own, because `language` does not override the manifests.

**Validation.** Run `loom changelog check` in the package directory. It checks the fragments of the language the table names.
