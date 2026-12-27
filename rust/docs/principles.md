---
description: How the Rust implementation of Loom CLI applies the eight shared principles to Rust, std, tokio, and Cargo's ecosystem.
binds: rust
---

# Principles in Rust

The [shared principles](../../docs/principles.md) and [architecture](../../docs/core/architecture.md) govern the operator experience. The [core API design](design/core-api.md) explains how the Rust implementation delivers it.

## Composition and typing

`Application<I, R, S>` and `Command<I, R, S>` are typed builders that consume `self` and return the next state (`Configuring`, `Fresh`, `Group`, `Done`), paired with `#[derive(Inputs)]` to carry typed input structs into actions. The derive also implements `GlobalInputs` when every field is eligible as a global option. Output types Loom produces are `#[non_exhaustive]`; types the author constructs use builders.

## 1. Own what Loom ships; trust the author

- **`std` and `tokio` are underneath.** An author who needs a timeout, concurrency primitive, or platform facility Loom does not offer uses `std` and `tokio` directly.
- **What Loom ships here** includes the library crates under `rust/crates/`, the Cargo launcher under `rust/launcher/` and the files they write. Author code is trusted. `Result` is the ordinary failure path for actions, views, encoders, and hooks; a panic in author code is Rust's own report of a broken invariant and core does not catch unwinds around author futures.

### System calls

Use safe functions from the standard library and workspace dependencies first. A system call belongs in core’s private Unix [`host::sys`](../crates/loomcli-core/src/host/sys.rs) module only when an operator-facing requirement needs it, no existing dependency provides a safe path, and the soundness of each `unsafe` block can be explained in full. Review additions explicitly. Process environment writes cannot meet that test when other threads may read the environment. Use the run’s `host.env` instead.

## 2. Preserve the operator’s input

**Keep native paths intact and reject invalid text.** A Unix filename can contain bytes outside UTF-8. Keep the original OS words through argument parsing and pass native paths to the file system. When a declaration requires text, reject invalid UTF-8 with a usage error before dispatch. Never substitute a replacement character to make an input fit. A literal U+FFFD is valid text. The encoding of a file’s contents is independent of its name. Use [`path()`](guide/application.md#native-paths) for filenames and opt into `Passthrough::new().native()` for a tail of native words.

## 5. One system per concept

Derives expand to public builder calls. A hand-written declaration and one generated from a struct therefore run the same checks and produce the same graph. Cargo features decide which first-party plugins are available to compile. The Application chooses which to install, using the same [plugin builder](guide/writing-a-plugin.md) as any crate.

Core owns the parser because routing, completion and middleware need the same grammar. For example, an operator can ask for help before supplying a required argument. A parser that exits on the missing argument would prevent the help plugin from answering. Keeping a second command model in sync just to bypass its parsing and rendering would defeat that purpose.

## 6. Ecosystem standards

Follow the conventions of the Rust ecosystem.

- **Errors:** `std::error::Error` chains (`source()`) and `std::backtrace::Backtrace`, with typed `Result` returns and explicit translators.
- **Serialization and schemas:** `serde` (`Serialize`, `DeserializeOwned`) for results, rows, and configuration files, with `serde_json` preserving declaration order.
- **Async runtime.** Tokio supplies child programs, waits and cancellation. Asynchronous handlers return `Send` futures so independent invocations can run on separate tasks. An embedding application supplies its runtime. `Application::main` builds one for a standalone executable.
- **Linting and testing:** `rustc` (`#[must_use]`, `const` assertions, `#[diagnostic::on_unimplemented]`), `clippy`, `rustdoc`, and `cargo test` (with `loomcli-testing`).

## 7. Guide with types, then `#[must_use]` and clippy, then diagnostics

1. **Types, `const` checks, and derive errors first.** Typestate bounds (`Open`, `TakesGlobals`, `NoResultYet`, `CarriesResult`) with `#[diagnostic::on_unimplemented]` messages turn wrong authoring order into clear compile errors. Ownership (`Command` is not `Clone`) makes attaching one Command twice unreachable. `const` assertions in `FailureClass::new`, `FailureExitCode::new`, and `diagnostic_rule` catch invalid failure codes, exit codes, and rule identities at compile time. `#[derive(Inputs)]` checks literal names, aliases, arity, and group membership at compile time.
2. **`#[must_use]`, clippy, `assert_described`, and rustdoc second.** `#[must_use]` on every builder, `Registration`, and `Next` catches discarded declarations and unobserved middleware calls in the compiler. `loomcli_testing::assert_described(&app)` catches undescribed members in `cargo test`. Clippy's `disallowed-methods`, in the managed `clippy.toml` that `loom init` writes in a Rust package, covers host bypasses, and rustdoc warns against strict serde attributes and unrooted project configuration.
3. **Developer Diagnostics third.** Call-time declaration faults panic with `#[track_caller]` at the author's line with the full Developer Diagnostic; assembly-time faults return `DeclarationError` from `inspect()` and `check()` and render in `run()`.
4. **No guards against bypassed invariants or hostile constructions.** Loom adds no guards against `unsafe` misuse in author code or adversarial custom trait implementations built only to break the framework.
