---
type: adr
title: ADR-0222 - Principles bind every language, with one page per implementation that applies them
description: docs/principles.md is restated without JavaScript, Node, Bun, Standard Schema, or ESLint specifics so all eight principles bind every implementation. Command-line standards stay in the shared principles; language-ecosystem standards, runtime details, and type/lint specifics move to each implementation's own principles page (typescript/docs/principles.md, rust/docs/principles.md).
status: accepted
binds: all
created: 2026-12-05
modified: 2026-12-05
---

# ADR-0222 - Principles bind every language, with one page per implementation that applies them

## Context

[docs/principles.md](../principles.md) ranks above the decision records and the core reference. When Loom had only a TypeScript implementation, the principles named JavaScript and TypeScript specifics directly: TanStack Router, Node and Bun, conditional types over overloads, Standard Schema, ESLint and oxlint, `@loomcli/eslint-plugin`, and bypassing types via JavaScript, `any`, or throwing `Proxy` traps.

With Rust now at parity with TypeScript at 0.20.0 under [ADR-0217](0217-parity-between-looms-implementations-is-the-operators-experience.md), and Go and Python planned, the principles that rank above every record must speak in language-neutral terms while each implementation explains how those same eight principles apply to its own language, runtime, compiler, and linter.

## Decision

This record binds every [implementation](../glossary.md#implementations).

- **Shared principles are language-neutral.** [docs/principles.md](../principles.md) keeps all eight principles and their ranking above the decision records and references, restated without JavaScript, Node, Bun, Standard Schema, or ESLint specifics. Command-line standards (`getopt`, `no-color.org`, `sysexits`, Cobra's completion protocol, MCP, OpenTelemetry log shapes) stay in the shared principles.
- **One principles page per implementation.** Each implementation keeps a `docs/principles.md` page under its workspace root ([typescript/docs/principles.md](../../typescript/docs/principles.md), [rust/docs/principles.md](../../rust/docs/principles.md), and matching pages when Go and Python join). That page applies the eight shared principles to the implementation's own runtime, composition model, ecosystem standards, and type/lint/diagnostic lanes.
- **Hierarchy.** The shared [docs/principles.md](../principles.md) ranks above each implementation's principles page, which in turn guides that implementation's authoring API and port records.

## Considered options

- **Keep JavaScript examples in `docs/principles.md` and translate them in each language's `AGENTS.md`.** Rejected. Translation notes in `AGENTS.md` drift and still leave the top-ranking document written as if TypeScript were the only implementation.
- **Write four separate top-level principle documents with no shared root.** Rejected. The eight principles — ownership, operator experience, forgiveness with helpfulness, defaults not handcuffs, one system per concept, standards before inventions, types/lint/diagnostics, and depth following reach — are what make all four implementations one framework.

## Status

Accepted on merge. It governs Loom's shared principles and per-language documentation structure, which no library release ships, so it binds from the merge rather than from a release cut.

## Changelog

- 2026-12-05: Accepted. Restates [docs/principles.md](../principles.md) for every implementation and adds [typescript/docs/principles.md](../../typescript/docs/principles.md) and [rust/docs/principles.md](../../rust/docs/principles.md).
