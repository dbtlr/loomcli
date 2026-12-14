---
type: adr
title: ADR-0221 - Per-language versions, tags, and change fragments with minors naming the shared feature set
description: The minor version names Loom's shared feature set and the patch belongs to each implementation. Lockstep minors are the stated ideal rather than a gate, and an implementation publishes a minor only when it carries the whole shared feature set. Releases use uniform per-language tags (<language>/v<version>), each implementation keeps its own .changes/ directory and changelog, ergonomic additions generally wait for a minor unless small, and Go's import path is deferred until Go joins. Supersedes the single-tag-per-repository model of ADR-0012 and ADR-0016.
status: accepted
binds: all
created: 2026-12-05
modified: 2026-12-14
---

# ADR-0221 - Per-language versions, tags, and change fragments with minors naming the shared feature set

## Context

[ADR-0012](0012-synchronized-versions-from-manifests-and-owned-fragments.md) and [ADR-0016](0016-a-release-merge-publishes-through-one-idempotent-workflow.md) assume this repository releases one set of TypeScript packages under one `v<version>` tag. [ADR-0217](0217-parity-between-looms-implementations-is-the-operators-experience.md) establishes Loom as one framework implemented natively in several programming languages in this one repository: TypeScript under `typescript/`, Rust under `rust/`, and Go and Python to follow.

Several native implementations in one repository need a release model that holds every implementation to one feature set without forcing a bug fix in one language to bump or republish the others. A Go module in a subdirectory (`go/`) also requires tags prefixed with its subdirectory path (`go/v<version>`), which a single `v<version>` tag cannot serve.

## Decision

This record binds every [implementation](../glossary.md#implementations).

- **The minor names the shared feature set; the patch belongs to the implementation.** Every implementation at a given minor (such as `0.21.x`) ships the same operator features and solves the same author problems. Patch numbers (`0.21.1`, `0.21.2`) advance independently per implementation for language-specific bug fixes, performance work, documentation, and dependency updates.
- **Lockstep minors are the stated ideal, not a gate.** Releasing every implementation on the same minor together is the goal, not a merge or publication blocker. The hard rule is completeness: an implementation publishes a minor only when it carries the whole shared feature set for that minor.
- **Uniform per-language tags: `<language>/v<version>`.** Every implementation tags its releases with its workspace directory name and a `v`-prefixed version: `typescript/v<version>`, `rust/v<version>`, `go/v<version>`, and `python/v<version>`. Existing tags `v0.1.0` through `v0.20.0` remain untouched as historical TypeScript releases. Each implementation's release PR title, GitHub Release, and pinned repository links (such as packed npm READMEs and authoring-skill links) use its own `<language>/v<version>` tag. This governs this repository's own releases alone; consumer applications built with Loom keep `v<version>`.
- **Go's import path is deferred.** Go releases use `go/v<version>` tags under the rule above. Whether Go modules publish under a vanity import path or under `github.com/dbtlr/loomcli/go` is deferred until the Go implementation joins (LM-610).
- **Per-language `.changes/` and `CHANGELOG.md`.** Each implementation keeps its own `.changes/` directory and `CHANGELOG.md` inside its workspace root (`typescript/.changes/`, `rust/.changes/`, `go/.changes/`, `python/.changes/`), and there is no repository-root `.changes/` directory. Each implementation records shared features, its own fixes, and its own breaking changes in its own `.changes/` as it implements them. Within each implementation, [ADR-0012](0012-synchronized-versions-from-manifests-and-owned-fragments.md)'s manifest-derived synchronized versioning, [ADR-0083](0083-a-synchronized-release-may-select-a-version-above-the-fragment-minimum.md)'s target floor, and [ADR-0145](0145-below-1-0-0-a-feature-fragment-advances-the-minor.md)'s bump table still apply. A breaking change to one implementation's author surface waits for the next minor below `1.0.0` (or the next major from `1.0.0`) and never lands in a patch.
- **Patch-level ergonomic conveniences default to waiting for a minor.** A new public API in one implementation — including a second idiomatic way to write something already solved — waits for the next minor by default. A small ergonomic addition that changes no operator behavior and adds no new capability may land in a patch by maintainer judgment when holding it for a minor is not worth the churn.
- **Supersession.** This record supersedes the single-repository scope and bare `v<version>` tag rule of [ADR-0012](0012-synchronized-versions-from-manifests-and-owned-fragments.md) and [ADR-0016](0016-a-release-merge-publishes-through-one-idempotent-workflow.md). Within each implementation, manifest-derived versions, owned fragments, guarded release PRs, and idempotent, token-free publication remain in force.

## Considered options

- **Keep bare `v<version>` for TypeScript and use `<language>/v<version>` for the other implementations.** Rejected. It creates a permanent special case in release tooling and docs, and a TypeScript-only patch tag such as `v0.21.1` reads like a repository-wide release beside `rust/v0.21.2`.
- **A shared root `.changes/` for feature and breaking fragments, plus per-language `.changes/` for fixes.** Rejected. Per-language `.changes/` keeps every implementation's release cut and changelog self-contained while languages are not in lockstep, and lets a single-language breaking change live solely in that implementation's changelog.
- **Strict ban on any public API addition in a patch, or unrestricted ergonomic additions in patches.** Rejected. Defaulting to minor releases preserves patch predictability while leaving maintainer judgment for tiny ergonomic conveniences that do not justify minor-release churn.
- **Settle Go's vanity import path now.** Rejected. Choosing a domain and hosting setup before the Go workspace exists adds premature coupling; the `go/v<version>` tag rule already matches Go's subdirectory module requirement either way.

## Consequences

- No branch in this repository may be named `typescript`, `rust`, `go`, or `python`, so `<language>/v<version>` tag refs and GitHub `blob/<language>/v<version>/` URLs remain unambiguous.
- Before the next TypeScript release cut, TypeScript's release tooling (`loom release plan`, `loom release record`, `loom release cut`, `loom pr check`), `typescript/scripts/readme-links.mjs`, `typescript/packages/loom/src/content/authoring-skill.ts`, and `.github/workflows/release.yml` update from `v<version>` to `typescript/v<version>`. Existing `v0.1.0` through `v0.20.0` tags and GitHub Releases stay in place.
- Each additional implementation adds its own release workflow or job, `.changes/` directory, and `<language>/v<version>` tag and GitHub Release when it begins publishing.

## Status

Accepted on merge. It governs how this repository versions and tags its implementations, which no library release ships, so it binds from the merge rather than from a release cut.

## Changelog

- 2026-12-05: Accepted. Supersedes the single-tag-per-repository release model of [ADR-0012](0012-synchronized-versions-from-manifests-and-owned-fragments.md) and [ADR-0016](0016-a-release-merge-publishes-through-one-idempotent-workflow.md).
- 2026-12-14: [ADR-0223](0223-loom-serves-each-language-through-a-language-adapter.md), proposed, gives `loom.config.json` the `tagPrefix` key, so a consumer application built with Loom may tag its releases `<tagPrefix>v<version>`, and [ADR-0229](0229-release-facts-carry-the-tag-prefix-and-self-update-reads-its-releases-under-it.md), proposed, has the self-update plugin read the application's releases under that prefix. The clause of **Uniform per-language tags** that consumer applications keep `v<version>` holds only for an application that sets no prefix. Both bind when those records are accepted.
