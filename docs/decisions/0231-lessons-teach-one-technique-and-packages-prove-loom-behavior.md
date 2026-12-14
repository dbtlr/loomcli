---
type: adr
title: ADR-0231 - Lessons teach one technique and packages prove Loom behavior
description: Each runnable lesson teaches an author one technique. The package that ships a behavior proves it through the public API, and shared conformance cases check parity between implementations.
status: accepted
binds: all
created: 2026-12-14
modified: 2026-12-14
---

# ADR-0231 - Lessons teach one technique and packages prove Loom behavior

## Context

An author learning how to declare an option needs a small example they can read, run, and change. Testing how Loom parses that option calls for stable inputs and assertions. When the same application serves both purposes, simplifying the lesson can remove the only proof of a behavior. Requiring a test for every capability the README mentions also gives the reader a test suite to work through.

Under [principle 8](../principles.md#8-depth-follows-reach), the parser needs full coverage because operators supply its inputs. The package that ships it can keep that coverage through changes to the lesson.

## Decision

- **A lesson teaches one authoring technique.** Its README shows what to try. Check formatting, run the linter, typecheck the lesson, and compile it. An ordinary lesson has no assembly check, test per README capability, unit tests, output snapshots, runtime matrix, or dependency on conformance. Only a lesson about testing runs tests, and it runs just the tests it teaches.
- **A package fixture proves a behavior Loom ships.** Keep the smallest declaration that exercises the public API with the owning package's tests. Before removing an example test, move any unique evidence of Loom behavior and its acceptance plan there. The sample application's own logic needs no coverage.
- **A [shared conformance case](../../conformance/README.md) checks [parity](0217-parity-between-looms-implementations-is-the-operators-experience.md).** Give each implementation the same invocation and compare stdout, stderr, exit code, and written files against the reference. Keep those inputs independent of lessons so a teaching change cannot alter the operator contract.

During migration, the legacy `jsonkit` and `textstat` applications and their `doctor` and `explain` plugins remain temporary conformance inputs even while they live under `examples/`. Keep both runners working against them until their cases have replacements.

## Scope

This record supersedes only the example provisions of two decisions.

- In [ADR-0100](0100-acceptance-plans-live-beside-the-tests.md), it replaces **Each example states its coverage** and the 2026-11-01 requirement for an assembly check and one case per README capability. Acceptance plans stay beside the tests that prove them.
- In [ADR-0103](0103-process-acceptance-comes-from-looms-own-pipeline-and-the-packed-consumer.md), it removes the requirement to run examples under **Everything else runs in-process** and the option to extend an example as proof under **Support follows the evidence**. A change needing new evidence gets a public-API fixture in the owning package.

All other provisions stand. Acceptance uses only public APIs and still requires human review of the authoring syntax. Tests run in-process with a mock process handle where possible. Reserve process tests for what only a process can show, such as a real shell or a process's own exit status, under [ADR-0107](0107-a-run-reads-the-process-through-one-process-handle.md).

Loom's pipeline still exercises the shipped CLI. TypeScript retains its packed type consumer, `pnpm check:packed` under Node and Bun on Linux and macOS, and its runtime CI matrix. Support still requires CI evidence on the actual platform and runtime, including the packed check for TypeScript.

The [application scaffold](../toolchain/init.md) and its testing guidance stay unchanged. An author keeps the [assembly test](0099-an-assembly-check-from-loomcli-testing-replaces-loom-check.md) that `loom init` writes. Checks of reference code blocks and guide doctests also stand.

## Status

Accepted on merge. This decision governs repository checks and teaching material independently of a library release.
