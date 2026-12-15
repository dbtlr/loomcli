---
type: adr
title: ADR-0234 - A plugin can handle an unknown long option
description: A synchronous hook can claim one unmatched long option during local parsing and remap it through the routed Command's table.
status: proposed
binds: all
created: 2026-12-15
modified: 2026-12-15
---

# ADR-0234 - A plugin can handle an unknown long option

## Context

A search Command may accept a field as an option name even when the application learns the fields only when it opens a collection. For example, `find --type note` may mean `find --eq type:note`. By the time middleware runs, an unknown option has already lost its attached value and a separate value may have filled an argument. Recovering it there would require a second parser.

## Decision

Extend [ADR-0028](0028-plugins-run-code-at-lifecycle-hooks-and-middleware-reads-the-request.md) with the synchronous [unknown-option hook](../core/lifecycle-hooks.md#handling-an-unknown-long-option). It runs during the routed Command's local parse, after exact spelling lookup. This narrows [ADR-0055](0055-an-invocation-routes-on-global-options-then-parses-the-routed-commands-words-against-one-table.md) only where an unknown long option would otherwise fail. A misplaced option keeps its diagnostic. Routing itself stays unchanged.

This hook narrows the composition rule of [ADR-0013](0013-core-installs-no-plugins-and-composes-first-in-wins.md) and ADR-0028. Nothing composes after a claim. Core stops calling hooks at the first claim. That plugin decides whether it takes one string value. It can handle the occurrence directly, report a failure, or supply replacement option words. Core reads replacements once against the same table at that position. The application owns the meaning of the spelling and any help content. The graph never acquires synthetic declarations.

[ADR-0042](0042-core-reads-a-partial-invocation-with-the-parsers-own-grammar.md) still governs partial input. Partial reads, including the early verbosity scan, apply the declared grammar alone. They never execute this hook. Completion cannot predict a claim, so it offers no position after an unresolved spelling. A replacement that targets a marked color, plain, background, verbose or quiet option fails as an unknown option under the original spelling. The run has already settled those choices.

## Considered options

A fixed collection of name/value pairs forces every application to consume a second input shape. Remapping lets it reuse a declared option's validation, repetition and action types. A callback that edits the remaining argument list could change routing or consume unrelated options. The hook instead answers for one occurrence at a time.

## Status

Proposed. The release that ships the hook accepts this record.
