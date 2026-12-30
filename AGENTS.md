---
description: Where each language lives, the project principles, and the rules every language follows - the domain glossary, architecture, pull request changelog decisions, and judging review findings.
---

# Loom CLI

## Layout

Each language is a root of its own, with its own conventions. Before you change files under a root, read its `AGENTS.md`:

- `typescript/`: the TypeScript workspace, the reference implementation, in [typescript/AGENTS.md](typescript/AGENTS.md).
- `rust/`: the Rust port, published to crates.io under `rust/v<version>` tags, in [rust/AGENTS.md](rust/AGENTS.md).

The shared documentation (`docs/`), the conformance cases both languages check (`conformance/`), the GitHub workflows (`.github/`), and the agent skills stay at the repository root, and bind every language.

## Principles and architecture

Read [Loom’s principles](docs/principles.md) before designing a change, writing a test or judging a finding. They apply to every implementation and take precedence over the references. Use the [glossary](docs/glossary.md) for names and update it when a term changes.

**Do not create architecture decision records (ADRs) or separate contract documents anywhere in this repository**, because they drift from the code. Agree a design in its task, and change the reference in the same pull request as the code. Keep the current design in the [architecture](docs/core/architecture.md) and the [reference for the concept](docs/README.md). Explain a non-obvious constraint and the reason for it where a maintainer would change the behavior. Put language-specific choices in that language’s guide. Git preserves past designs and rejected alternatives. They have no authority over current work.

Before changing a contract, compare the relevant page with the implementation and public tests. Resolve any disagreement explicitly. A passing test can preserve a bug, and a stale sentence can misdescribe a working feature. Update the specification, examples and affected tests in the same change. Keep each rule in one place and link to it from other pages.

## Lessons and acceptance evidence

Choose evidence by what the change needs to show. A lesson should be free to change without losing the only proof of a behavior.

| Goal | Where it belongs | Example |
| --- | --- | --- |
| Teach an author one technique | A runnable lesson in the language's `examples/` | Show how to install the help plugin. |
| Prove behavior Loom ships | A public-API fixture in the owning package's tests | Check how [the help plugin prints a required argument](typescript/packages/plugins/tests/help-page.test.ts) in the usage line. |
| Check parity between implementations | A [shared conformance case](conformance/README.md) | Compare the help page, stderr, and exit code for [`projections show --help`](conformance/cases/projections-help.json) in both languages. |

Check formatting, lint, typecheck, and compile each lesson. A file that a lesson keeps unchanged
from the program it migrates is exempt from formatting and lint. Skip assembly checks, tests per
README capability, unit tests, output snapshots, runtime matrices, and conformance. The sole
exception is a lesson about testing, which also runs the tests it teaches. Keep package fixtures and
conformance inputs independent of lessons.

Keep the acceptance plan beside the tests in the owning package. Exercise the public API in-process with a mock process handle unless only a real process can demonstrate the behavior, such as a shell loading a completion script or the exit status after a signal. Review the authoring syntax as well as the test results. Ship platform-specific code only with CI evidence on that platform. A simulated platform cannot establish support.

## Multi-agent caches and gate slots

Verification gates share local caches across worktrees so parallel and sequential agent sessions avoid repeating identical builds and proofs. All paths are configurable through environment variables and degrade gracefully when unavailable; caches are off by default on `CI` unless explicitly pointed at a directory.

- **Verification receipts (`scripts/verify-gate.mjs`):** Gates (`ts:verify`, `ts:verify:bun`, `ts:conformance`, `ts:packed`, `rust:clippy`, `rust:test`, `rust:conformance`, `rust:verify`) record passing JSON receipts keyed by the working tree's Git tree SHA and toolchain versions under `${LOOM_VERIFY_CACHE_DIR:-${XDG_CACHE_HOME:-$HOME/.cache}/loomcli-verify}`. Run `node scripts/verify-gate.mjs status` to inspect passing gates for the current tree; pass `--force` or `LOOM_VERIFY_FORCE=1` to re-run, or `LOOM_VERIFY_RECEIPTS=0` to disable.
- **Opt-in build slot cap (`scripts/gate-slot.sh`):** Set `LOOM_BUILD_SLOTS=<n>` (for example, `LOOM_BUILD_SLOTS=2`) to cap concurrent heavy gates (`pnpm verify`, `pnpm test`, `rust/scripts/verify.sh`) with `flock` locks under `${LOOM_BUILD_SLOT_DIR:-${XDG_RUNTIME_DIR:-${XDG_CACHE_HOME:-$HOME/.cache}}/loomcli-slots}`.

## Pull requests

Before opening or updating a PR, read [typescript/.changes/README.md](typescript/.changes/README.md). It defines when to add a fragment, when to apply `skip-changelog`, and how to document breaking changes or correct an earlier unreleased entry. Apply those rules to the final diff and state the fragment path or skip reason in the PR description. A change that touches only `docs/`, top-level Markdown, or `rust/` outside `rust/skills/` is outside [the paths the guard reads](docs/maintaining/pr-guards.md#ordinary-prs), so the guard requires neither a TypeScript fragment nor `skip-changelog`.

## Judging review findings

A review seat, a bot, or a probe reports what it can break, which is wider than what is a defect.
A finding is a defect only when it passes both tests, which apply principles 1 and 8:

1. **Loom produces it.** The bad value comes from something Loom ships (an implementation's core,
   plugins, validators, or toolchain, or a file one of them writes) or from operator input that
   reaches core through one of them. A value the author's own code creates belongs to the author.
   When the author's code is wrong, the run fails through the ordinary failure path, and a finding
   that asks Loom for a guard, a limit, a timer, or a special rule fails this test. A file in the
   operator's working directory, such as `.env` or a project configuration file, is the operator's
   own, and the operator does not attack their own computer, so a finding that assumes a hostile
   project file also fails this test. A value Loom reads from such a file and misreads or honors
   only in part is still Loom's.
2. **It plausibly happens.** The input fits how a command-line application is used. A construction
   built only to break the code, such as a default of a million shared paths, is a probe result.
   When a new operator sentence states a cause the code has not checked, judge the finding by how
   cheap the fact is to read, not by how rare the other causes are.

The first test covers the author's project layout too: beyond the paths its configuration names, a
toolchain does not adapt to how an author lays out their project. Each root's `AGENTS.md` names what
its implementation ships, and any layout case it has.

The controlling agent is the gate between a review and the board. A review seat, a fix round, or a
bot never creates a task or a seed. The controlling agent judges each finding first, and only a
finding that passes both tests is fixed, or filed as a task. A finding that fails either is
dismissed with that reason in the review record, and the review record is where it ends. A seed
records an ask someone made or a defect someone hit; a question an agent imagines, such as whether a
middleware should ever emit a result, is a finding and passes both tests before it becomes a seed.
A finding where either test is uncertain is held: once the task has settled, bring it to the user
with what it is and the reason it is uncertain, and decide together whether to fix it, file it, or
dismiss it. When the finding is about code the open pull request adds or changes, bring it to the user
before marking the pull request ready.

A finding that a lint rule could catch is not a review fix. A new lint rule is a change to Loom's
public surface: the controlling agent brings it to the user as a proposal, and it is agreed before it
is built.

Brief every review seat with both tests, and aim it at what Loom ships and what an operator can
reach, not at values only an author's code can construct.
