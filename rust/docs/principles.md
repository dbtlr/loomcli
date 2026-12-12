---
description: How the Rust implementation of Loom CLI applies the eight shared principles to Rust, std, tokio, and Cargo's ecosystem.
binds: rust
---

# Principles in Rust

This page applies Loom's [eight shared principles](../../docs/principles.md) to the Rust implementation under `rust/`. The shared principles rank above this page and bind every implementation; this page states how they read in Rust's ownership model, type system, and ecosystem. See [core API design](design/core-api.md) and the port's [decision records](decisions/README.md) for the concrete API shapes.

## Composition and typing

`Application<I, R, S>` and `Command<I, R, S>` are typed builders that consume `self` and return the next state (`Configuring`, `Fresh`, `Group`, `Done`), paired with `#[derive(Inputs)]` and `#[derive(GlobalInputs)]` to carry typed input structs into actions. Output types Loom produces are `#[non_exhaustive]`; types the author constructs use builders.

## 1. Own what Loom ships; trust the author

- **`std` and `tokio` are underneath.** An author who needs a timeout, concurrency primitive, or platform facility Loom does not offer uses `std` and `tokio` directly.
- **What Loom ships here** is the library crates under `rust/crates/` and the files they write. Author code is trusted. `Result` is the ordinary failure path for actions, views, encoders, and hooks; a panic in author code is Rust's own report of a broken invariant and core does not catch unwinds around author futures.
- **No `unsafe` outside one audited core module.** Workspace crates forbid `unsafe` except for the audited OS calls recorded in [port ADR-0008](decisions/0008-unsafe-is-forbidden-outside-one-audited-module-of-core.md).

## 2. Preserve the operator’s input

**Keep native paths intact and reject invalid text.** A Unix filename can contain bytes outside UTF-8. Keep the original OS words through argument parsing and pass native paths to the file system. When a declaration requires text, reject invalid UTF-8 with a usage error before dispatch. Never substitute a replacement character to make an input fit. A literal U+FFFD is valid text. The encoding of a file’s contents is independent of its name.

## 5. One system per concept

- **One builder and one mechanism per concept.** One dynamic builder (`Application`, `Command`) serves both dynamic declarations and the derive macros that expand to it ([port ADR-0004](decisions/0004-one-dynamic-builder-and-a-derive-that-expands-to-it.md)). One `IntoList<T>` pattern accepts single items, arrays, slices, `Vec`, and heterogeneous tuples.

## 6. Ecosystem standards

Beyond the shared command-line standards in [principle 6](../../docs/principles.md#6-standards-before-inventions), the Rust implementation follows Rust's ecosystem standards:

- **Errors:** `std::error::Error` chains (`source()`) and `std::backtrace::Backtrace`, with typed `Result` returns and explicit translators.
- **Serialization and schemas:** `serde` (`Serialize`, `DeserializeOwned`) for results, rows, and configuration files, with `serde_json` preserving declaration order.
- **Async runtime:** `tokio`, with `Send + Sync + 'static` handlers returning `Send` futures ([port ADR-0003](decisions/0003-a-run-is-asynchronous-on-tokio.md)).
- **Linting and testing:** `rustc` (`#[must_use]`, `const` assertions, `#[diagnostic::on_unimplemented]`), `clippy`, `rustdoc`, and `cargo test` (with `loomcli-testing`).

## 7. Guide with types, then `#[must_use]` and clippy, then diagnostics

1. **Types, `const` checks, and derive errors first.** Typestate bounds (`Open`, `TakesGlobals`, `NoResultYet`, `CarriesResult`) with `#[diagnostic::on_unimplemented]` messages turn wrong authoring order into clear compile errors. Ownership (`Command` is not `Clone`) makes attaching one Command twice unreachable. `const` assertions in `FailureClass::new`, `FailureExitCode::new`, and `diagnostic_rule` catch invalid failure codes, exit codes, and rule identities at compile time. `#[derive(Inputs)]` checks literal names, aliases, arity, and group membership at compile time.
2. **`#[must_use]`, clippy, `assert_described`, and rustdoc second.** `#[must_use]` on every builder, `Registration`, and `Next` catches discarded declarations and unobserved middleware calls in the compiler. `loomcli_testing::assert_described(&app)` catches undescribed members in `cargo test`. Clippy's `disallowed-methods`, in the managed `clippy.toml` that `loom init` writes in a Rust package, covers host bypasses, and rustdoc warns against strict serde attributes and unrooted project configuration.
3. **Developer Diagnostics third.** Call-time declaration faults panic with `#[track_caller]` at the author's line with the full Developer Diagnostic; assembly-time faults return `DeclarationError` from `inspect()` and `check()` and render in `run()`.
4. **No guards against bypassed invariants or hostile constructions.** Loom adds no guards against `unsafe` misuse in author code or adversarial custom trait implementations built only to break the framework.
