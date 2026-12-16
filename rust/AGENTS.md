---
description: What the Rust implementation ports, where its behavioral contract lives in this repository, and the conventions every change under rust/ follows.
---

# Loom CLI for Rust

This workspace is the Rust implementation of [Loom CLI](../README.md), a framework for agent-first command-line applications whose reference implementation is the TypeScript workspace beside it. An author declares one command graph, and people, agents, and automation are all served from it: help, a machine-readable manifest, MCP tools, shell completion, structured output, and structured failures.

## The contract is the TypeScript reference

The reference is the TypeScript workspace at [`../typescript`](../typescript) and the repository's shared documents at [`../docs`](../docs). They bind this port, and the repository's [AGENTS.md](../AGENTS.md) holds the rules every language follows. [ADR-0217](../docs/decisions/0217-parity-between-looms-implementations-is-the-operators-experience.md) states what parity between the two implementations covers.

- [docs/principles.md](docs/principles.md) applies the shared [principles](../docs/principles.md) to Rust (`std` and `tokio` underneath; types, then `#[must_use]` and `clippy`, then diagnostics).
- `../docs/core`, `../docs/plugins`, `../docs/libs`, and `../docs/toolchain` state behavior. Open the page for the area under change, and the decision records it cites, before writing code.
- `../typescript/packages/*/tests` are the behavioral oracle. Port a behavior's test cases with the behavior, into the owning crate's tests.

Parity is the experience [ADR-0217](../docs/decisions/0217-parity-between-looms-implementations-is-the-operators-experience.md) names, not a copy of the reference's code: the same operator contract, the same benefits for an agent, and the same batteries-included features for an author, so an author never builds what the reference gives them. The contract covers messages, help pages, tables, manifest and MCP JSON, completion output, and exit codes, and the shared conformance cases hold those byte for byte, except at a limit of the programming language. The authoring API is Rust-native and follows the port's own [decision records](docs/decisions/README.md) and [core API design](docs/design/core-api.md).

How the port produces that experience is its own. A difference that leaves the experience intact, such as a Rust-native mechanism or a failure path that behaves better than the reference's, is decided in the work and recorded as a deviation; when it shows a defect in the reference, file the reference fix too. A difference that would change the experience for an operator, an agent, or an author is not decided in the work: bring it to the project's maintainers with its background, the problem it solves, when it happens, each option's effect on operators, agents, and authors, and a recommendation.

A difference from the reference contract that the port chooses is a **deviation**. Record each one in `docs/deviations.md` with its reason, and list the cases it changes in [conformance/accepted.json](conformance/accepted.json), in the change that introduces it. Any other difference is a defect. One the shared cases show and [conformance/behind.json](conformance/behind.json) lists is known and owed to the catch-up, as [ADR-0006](docs/decisions/0006-rust-tracks-the-shared-conformance-cases-it-is-behind-on-in-a-list-apart-from-deviations.md) records. One that no shared case shows, and that the register lists under "Defects owed a fix", is known and has a task, and its fix removes the row.

## Where things are

- [README.md](README.md): the crate map, the checks, and the conformance harness; the guides under [docs/guide](docs/guide/application.md) document the framework for authors and agents. Every Rust example in them compiles as a doctest of `docs/check`, so a change that breaks one fails `cargo test --workspace --all-features --doc`.
- [skills/loom-rust](skills/loom-rust/SKILL.md): the Rust authoring skill, which `loom init` writes into a Rust package to teach a coding agent how an application on these crates fits together. It is written by hand, and its examples compile as doctests of `docs/check` beside the guides'. `loom` ships it, so a change under `skills/` runs the TypeScript checks and takes a fragment under `../typescript/.changes/` or the `skip-changelog` label, under [ADR-0232](../docs/decisions/0232-the-rust-authoring-skill-lives-under-the-rust-root-and-its-links-name-the-rust-release-that-reviewed-it.md). The [release procedure](docs/maintaining/release.md#review-the-authoring-skill) reviews it and sets its `metadata.version`.
- [docs/design/core-api.md](docs/design/core-api.md): the authoring contract, concept by concept, and where each rule is enforced.
- [docs/decisions/README.md](docs/decisions/README.md): the decisions that shape the port, held to the same rules as the repository's records.
- `../conformance/` holds the invocations both languages share with the stdout, stderr, exit code, and files the TypeScript reference produces. The Rust binaries reproduce them except where [conformance/accepted.json](conformance/accepted.json) or [conformance/behind.json](conformance/behind.json) lists a difference. Rust work only shrinks the second list.
- [docs/maintaining/release.md](docs/maintaining/release.md): how a maintainer cuts and publishes the eight library crates, tags `rust/v<version>`, and recovers from a release that stops partway. Every member that is not one of those crates sets `publish = false`, and an internal requirement between them is declared once, in the root's `[workspace.dependencies]`.
- The toolchain is not in this tree: the reference's `loom`, under `../typescript/packages/loom`, serves a Rust package through its Rust language adapter, and [Shipping](docs/guide/shipping.md#the-loom-toolchain) shows what it does for one.

## Checks

Every command here runs from `rust/`, on the toolchain `rust-toolchain.toml` pins. For full workspace verification and review gates, run the canonical script (`./scripts/verify.sh` from `rust/`, or `rust/scripts/verify.sh` from the repository root):

```sh
./scripts/verify.sh
```

The script exports `CARGO_INCREMENTAL=0` (letting a configured compiler cache such as `sccache` store and reuse workspace crates across worktrees), normalizes `TMPDIR` under the worktree's `.scratch/tmp`, unsets `RUSTUP_TOOLCHAIN`, caps Cargo jobs to `-j 4` (overridable via `-j` or `CARGO_BUILD_JOBS`), and runs `fmt`, `clippy`, `test`, and the conformance harness. Pass `--no-conformance` when skipping conformance (such as on macOS) and `--isolation` to also run the per-crate and per-feature isolation checks. It checks and records git-tree verification receipts (`rust:clippy`, `rust:test`, `rust:conformance`, `rust:verify`) via `../scripts/verify-gate.mjs` (`--force` or `LOOM_VERIFY_FORCE=1` to bypass, `--no-receipts` or `LOOM_VERIFY_RECEIPTS=0` to disable) and honors `LOOM_BUILD_SLOTS` via `../scripts/gate-slot.sh`.

Keep default incremental builds for tight single-crate inner-loop iteration (`cargo test -p <crate> -j 4`), setting `TMPDIR` first as the scratch rule under Conventions says. When running individual commands by hand, the full gate corresponds to:

```sh
mkdir -p "$(pwd -P)/../.scratch/tmp" && export TMPDIR="$(cd .. && pwd -P)/.scratch/tmp"
CARGO_INCREMENTAL=0 cargo fmt --all --check
CARGO_INCREMENTAL=0 cargo clippy --workspace --all-targets --all-features -j 4 -- -D warnings
CARGO_INCREMENTAL=0 cargo test --workspace --all-features -j 4
```

CI also checks each library under `crates/` in isolation. For each crate you touch, run
`cargo check -p <crate> --lib -j 4` and `cargo check -p <crate> --lib --all-features -j 4` to catch missing
dependency features that a workspace build can mask.

CI also checks each feature of `loomcli-plugins` and `loomcli-testing` in isolation and treats
warnings as errors. To check one feature locally without splitting the dependency artifact graph or
dropping target rustflags, run
`cargo rustc --profile check -p <crate> --lib --no-default-features --features <feature> -j 4 -- -D warnings`.

For runnable lessons, follow [Lessons and acceptance evidence](../AGENTS.md#lessons-and-acceptance-evidence). Run lesson tests only when they demonstrate how to test. Guide doctests still run under `docs/check`. A lesson is a `publish = false` crate under `examples/`, so the workspace checks above format, lint, and compile it, and it gets a link in [examples/README.md](examples/README.md).

For changes to Loom's operator surface or a conformance input (including `jsonkit`, `textstat`, `doctor`, and `explain` under `conformance/apps/` during migration), also run the [conformance harness](../conformance/README.md#running-the-harness). Including `--workspace --all-features --tests` matches the feature unification of `cargo test --workspace --all-features` so only the conformance binaries link:

```sh
cargo build --workspace --all-features --tests --bin jsonkit --bin textstat --bin conformance-harness -j 4
"${CARGO_TARGET_DIR:-target}/debug/conformance-harness"
```

## Conventions

- **Operator-reachable code returns failures.** A panic, `unwrap`, or `expect` is for tests and for invariants a comment proves. The workspace warns on `clippy::unwrap_used` and `clippy::expect_used`, and the checks deny warnings, so a test file or inline test module that unwraps or expects opens with `#![allow(clippy::unwrap_used)]`, `#![allow(clippy::expect_used)]`, or both. Everything an operator can trigger ends in a failure class with a message that says what went wrong and what to do instead.
- **Bytes are the product.** Tests assert exact stdout, stderr, and exit code for operator output, through the public surface with a mock process handle. Tests never read the real environment, terminal, clock, or home folder.
- **Operator messages live in message modules.** Keep each sentence in the `messages.rs` of the concept module that raises or writes it. Use `src/messages.rs` for a flat crate or for files at the top of `src`. In each crate that joins localization, put the sentences in an inline `mod sentences` with `#[loomcli_core::messages(module = "<key>")]` and declare one `message_registry!` at the crate root. Write a visible `fn` that takes the values it repeats and returns `String`, or an `&str` `const` for a sentence with no values. Use the generated phrase constructors and constants at the call site, and render fixed-label constants through `ViewContext::localize`. Keep shared phrasing in `wording.rs` and Developer Diagnostics beside the code that raises them. See [ADR-0164](../docs/decisions/0164-looms-operator-messages-live-in-message-modules-and-a-voice-test-per-package-reads-them.md) and [ADR-0007](docs/decisions/0007-a-message-module-becomes-phrases-through-an-attribute-and-a-phrasebook-implements-its-trait.md).
- **A message never repeats an input value.** It may be a secret. Every name, spelling, path, or other text a sentence repeats passes through the control-character escape inside the message module. A translation escapes each value exactly as the English body does. For a path or URL framed with `nowrap`, use `nowrap(&escape(&escape_control_characters(value)))` with the public functions from `loomcli_core`. A sentence repeats a validator's issue as written after its input's subject, so a multi-line issue keeps its line breaks.
- **`unsafe` is forbidden** workspace-wide, except in one audited module of core, `crates/loomcli-core/src/host/sys.rs`. Reach terminal, signal, and system facilities through a dependency. [ADR-0008](docs/decisions/0008-unsafe-is-forbidden-outside-one-audited-module-of-core.md) names what that module holds, the facilities no workspace dependency reaches safely; a function enters it only by amending that record, and each `unsafe` block carries a `SAFETY` comment that states its soundness.
- **Dependencies are few.** Add one to `[workspace.dependencies]` in `rust/Cargo.toml`, and state why in the commit message. Hand-written protocol code (MCP, the markdown subset, roff, completion scripts) stays hand-written, as in the reference.
- **Public items carry rustdoc** that states the contract. Types Loom builds and the author reads are `#[non_exhaustive]`; types the author builds use builders.
- **JSON keeps declaration order.** `serde_json` runs with `preserve_order`, and number and escape formatting match `JSON.stringify` where a document is operator output.
- **Paths are configurable.** Code and tests name no machine-specific path.
- **The reference is read, not loaded.** Nothing under `rust/` reads a file under `../typescript` at build or test time. The shared conformance cases are captured from the reference into `../conformance/`; any other fact the port takes from the reference, such as a copied rule table, is captured into `rust/` and names the revision it came from.
- **Reuse the target directory.** In a dedicated worktree, build into the default `rust/target`.
  Use separate target directories only for builds that run at the same time in one checkout.
  Set `CARGO_TARGET_DIR` for each concurrent build to a distinct absolute, normalized path,
  such as `$(pwd -P)/.scratch/target-<name>` from the worktree root. Some tests embed the target
  path at compile time through `CARGO_TARGET_TMPDIR`.
  Run Cargo with `TMPDIR` set to an existing absolute, normalized path under the worktree's `.scratch/`,
  such as `$(pwd -P)/.scratch/tmp` from the worktree root, because `/tmp` is small and shared.
  Pass a job cap, such as `-j 4`, to every Cargo command that compiles.
  While iterating, check the affected crates with commands such as `cargo test -p <crate> -j 4`.
  Run the full workspace gate on the candidate revision. See [Checks](#checks) for when to run
  the conformance harness.
- **Change fragments.** A change to what a published crate does for an author or an operator adds a fragment under [.changes/](.changes/README.md), which holds the grammar, in the same pull request. The next release's section in [CHANGELOG.md](CHANGELOG.md) is cut from those fragments, so a change without one is missing from the release notes.
- **Commits** use `type(scope): summary`, such as `feat(core): route an invocation on global options`. When others are working in the same checkout, commit with an explicit pathspec: `git add <paths> && git commit -m "<message>" -- <paths>`.

## Judging review findings here

Under the repository's [two tests](../AGENTS.md#judging-review-findings), what this implementation ships is the library crates under `crates/` and the files they write. The examples and the conformance harness exercise it and ship nothing. The toolchain that builds a Rust package ships from the TypeScript root, so no layout case applies here.
