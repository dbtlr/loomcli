---
description: What the Rust implementation ports, where its behavioral contract lives in this repository, and the conventions every change under rust/ follows.
---

# Loom CLI for Rust

This workspace is the Rust implementation of [Loom CLI](../README.md), a framework for agent-first command-line applications whose reference implementation is the TypeScript workspace beside it. An author declares one command graph, and people, agents, and automation are all served from it: help, a machine-readable manifest, MCP tools, shell completion, structured output, and structured failures.

## The contract is the TypeScript reference

Start with the repository’s [AGENTS.md](../AGENTS.md), [shared principles](../docs/principles.md) and [architecture](../docs/core/architecture.md). Read the [reference](../docs/README.md) for the behavior under change. The [Rust principles](docs/principles.md) and [core API design](docs/design/core-api.md) describe how to express it in Rust.

Port the operator contract, the benefits for agents and the capabilities Loom supplies to authors. Rust’s types and conventions determine the API. Use `../typescript/packages/*/tests` to check the reference behavior and port its cases into the owning crate. If a difference exposes a reference defect, file the reference fix too.

- For a deliberate difference, apply the [deviation criteria](docs/deviations.md). If it changes what an operator, agent or author gets, bring it to maintainers with the problem, when it happens, the alternatives, their effects and a recommendation. Record an agreed deviation and its reason in the register and its affected cases in [accepted.json](conformance/accepted.json).
- Keep known mismatches in [behind.json](conformance/behind.json) until Rust catches up. Follow the [shared conformance rules](../conformance/README.md#running-the-harness). A defect outside those cases belongs in [Defects owed a fix](docs/deviations.md#defects-owed-a-fix) with its task until fixed.

## Where things are

- [README.md](README.md): the crate map, the checks, and the conformance harness; the guides under [docs/guide](docs/guide/application.md) document the framework for authors and agents. Every Rust example in them compiles as a doctest of `docs/check`, so a change that breaks one fails `cargo test --workspace --all-features --doc`.
- [skills/loom-rust](skills/loom-rust/SKILL.md): the Rust authoring skill, which `loom init` writes into a Rust package to teach a coding agent how an application on these crates fits together. It is written by hand, and its examples compile as doctests of `docs/check` beside the guides'. `loom` ships it, so a change under `skills/` runs the TypeScript checks and takes a fragment under `../typescript/packages/loom/.changes/` or the `skip-changelog` label. The [release procedure](docs/maintaining/release.md#review-the-authoring-skill) reviews it and sets its `metadata.version`.
- [docs/design/core-api.md](docs/design/core-api.md): the authoring contract, concept by concept, and where each rule is enforced.
- `../conformance/` holds the invocations both languages share with the stdout, stderr, exit code, and files the TypeScript reference produces. The Rust binaries reproduce them except where [conformance/accepted.json](conformance/accepted.json) or [conformance/behind.json](conformance/behind.json) lists a difference. Rust work only shrinks the second list.
- [docs/maintaining/release.md](docs/maintaining/release.md): how a maintainer cuts a release of the eight library crates, how the workflow publishes them and tags `rust/v<version>` when the cut merges, and how to recover a release that stops partway. The Cargo launcher is published with the [Loom tool](../docs/maintaining/release-workflow.md#the-cargo-launcher). Every other member sets `publish = false`, and an internal requirement between them is declared once, in the root's `[workspace.dependencies]`.
- The [Cargo launcher](launcher/README.md) runs the shared toolchain. The reference's `loom`, under `../typescript/packages/loom`, serves a Rust package through its Rust language adapter, and [Shipping](docs/guide/shipping.md#the-loom-toolchain) shows what it does for one.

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

CI also checks the published crates on the minimum Rust version they declare, `rust-version` in
`Cargo.toml`, because the pinned toolchain is newer and accepts code that version cannot compile.
Run `./scripts/check-minimum-version.sh -j 4` after using a recently stabilized feature or changing a
dependency; rustup installs the declared toolchain. When the check fails, change the code, or raise
`rust-version` and add a [change fragment](.changes/README.md), because an author then needs a newer
compiler. The check runs on Linux, so it does not compile code for macOS alone.

For runnable lessons, follow [Lessons and acceptance evidence](../AGENTS.md#lessons-and-acceptance-evidence). Run lesson tests only when they demonstrate how to test. Guide doctests still run under `docs/check`. A lesson is a `publish = false` crate under `examples/`, so the workspace checks above format, lint, and compile it, and it gets a link in [examples/README.md](examples/README.md).

For changes to Loom's operator surface or a conformance input, follow the [shared build and harness instructions](../conformance/README.md#running-the-harness) on Linux. Use the workspace build after the tests above to reuse the same feature set.

## Conventions

- **Operator-reachable code returns failures.** A panic, `unwrap`, or `expect` is for tests and for invariants a comment proves. The workspace warns on `clippy::unwrap_used` and `clippy::expect_used`, and the checks deny warnings, so a test file or inline test module that unwraps or expects opens with `#![allow(clippy::unwrap_used)]`, `#![allow(clippy::expect_used)]`, or both. Everything an operator can trigger ends in a failure class with a message that says what went wrong and what to do instead.
- **Bytes are the product.** Tests assert exact stdout, stderr, and exit code for operator output, through the public surface with a mock process handle. Tests never read the real environment, terminal, clock, or home folder.
- **Operator messages live in message modules.** Keep each sentence in the `messages.rs` of the concept module that raises or writes it. Use `src/messages.rs` for a flat crate or for files at the top of `src`. In each crate that joins localization, put the sentences in an inline `mod sentences` with `#[loomcli_core::messages(module = "<key>")]` and declare one `message_registry!` at the crate root. Write a visible `fn` that takes the values it repeats and returns `String`, or an `&str` `const` for a sentence with no values. Use the generated phrase constructors and constants at the call site, and render fixed-label constants through `ViewContext::localize`. View data that holds a sentence in English keeps its phrases in a private `TextPhrases`, and its view reads the sentence through `localized_text`. The prompts' frames and line pieces hold their issues and hints already in the run's language, so their views print them as they are. Keep shared phrasing in `wording.rs` and Developer Diagnostics beside the code that raises them. See [localization and voice checks](docs/design/core-api.md#14-localization).
- **A message never repeats an input value.** It may be a secret. Every name, spelling, path, or other text a sentence repeats is escaped once, inside the message module, for the text it enters, under [Values in marked text](../docs/core/styles.md#values-in-marked-text). **Values in marked text**, which is a `FatalError`'s sentence, a message handed to an `Out` method, or a hint, pass `escape(&escape_control_characters(value))` through the crate's one helper: `shown` in the plugins' `wording.rs`, and `literal` in the prompts'. Plain text, which is every other failure's sentence, an issue, a JSON note, an MCP reply, or a line written to a stream directly, passes `escape_control_characters` alone. A crate's voice test lists each plain sentence with its reason in `VoiceSinks::plain` and treats every other one as marked. Do not nest the full escape: a second pass prints the first one's escape characters. A translation escapes each value exactly as the English body does. For a path or URL framed with `nowrap`, use `nowrap(&escape(&escape_control_characters(value)))` with the public functions from `loomcli_core`. A sentence repeats a validator's issue as written after its input's subject, so a multi-line issue keeps its line breaks.
- **`unsafe` is forbidden** workspace-wide, except in one audited module of core, `crates/loomcli-core/src/host/sys.rs`. Adding a function there requires explicit review against the [safety criteria](docs/principles.md#system-calls). Document each block’s soundness in a `SAFETY` comment.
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
- **Change fragments.** A change to what a published crate does for an author or an operator adds a fragment under [.changes/](.changes/README.md), which holds the grammar, in the same pull request. The next release's section in [CHANGELOG.md](CHANGELOG.md) is cut from those fragments, so a change without one is missing from the release notes. A change to the Cargo launcher takes its fragment under `../typescript/packages/loom/.changes/` instead, because the launcher is released with the tool.
- **Commits** use `type(scope): summary`, such as `feat(core): route an invocation on global options`. When others are working in the same checkout, commit with an explicit pathspec: `git add <paths> && git commit -m "<message>" -- <paths>`.

## Judging review findings here

Under the repository's [two tests](../AGENTS.md#judging-review-findings), what this implementation ships includes the library crates under `crates/`, the Cargo launcher under `launcher/` and the files they write. The examples and the conformance harness exercise it and ship nothing. The toolchain that builds a Rust package ships from the TypeScript root, so no layout case applies here.
