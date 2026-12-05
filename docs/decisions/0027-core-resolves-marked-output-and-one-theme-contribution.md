---
type: adr
title: ADR-0027 - Core resolves marked output and one theme contribution
description: Accept the implemented style seam independently of the proposed named Loom palette, replacing the affected renderer and plugin-slot clauses.
status: accepted
binds: mixed
created: 2026-09-13
modified: 2026-12-05
---

# ADR-0027 - Core resolves marked output and one theme contribution

## Context

ADR-0022 describes the style seam and a named Loom palette. Its acceptance gate includes that palette, which is a separate increment. The implemented seam needs an explicit replacement for two accepted constraints before the palette arrives.

## Decision

Core resolves ordinary marked strings for their destination. A pure synchronous Renderer receives its value and an immutable context with `style` and `width`. It returns text with its own newline. Core resolves style spans, glyphs, deferred padding, and embedded ANSI under the Application's rendering policy before writing.

The [core reference](../core/styles.md) specifies the public catalogs, captured capability facts, policy precedence, Unicode measurement, and literal-data escaping. The [wire contract](../maintaining/style-wire.md) specifies framing and resolution. These contracts govern the implemented seam independently of ADR-0022's named palette.

One optional plugin contributes a mapping from semantic names to unapplied concrete styles. A second theme contribution is a declaration error. The bare `theme(mapping)` factory uses the public contribution and the identity `@loomcli/plugins/theme`. Core installs no theme. Custom names flow through the shallow Application environment registration governed by ADR-0026.

The semantic methods retain their string-only signatures and append one newline. `print` is prefix-free. `info`, `success`, `warn`, and `error` add their matching glyph and one space. Continuation lines align after that measured gutter without repeating the glyph.

This decision supersedes only ADR-0008's value-only renderer input, exact-byte output, and exclusion of terminal styling from core. Renderer purity, neutral output, newline ownership, destination ordering, and failure accounting remain in force.

It also supersedes ADR-0007's exact-byte promise for working failure renderers. Failure renderers return marked text resolved for stderr. Class-keyed registration, precedence, exit codes, and plain fallback behavior remain unchanged.

For ADR-0020, this decision supersedes the prohibition on an exclusive theme slot and the unconditional requirement for a middleware module. A plugin that contributes middleware loads it lazily; a mapping-only theme needs no middleware. Other packaging rules remain in force, including separately installable subpath exports. ADR-0009's whole-field Host overrides remain unchanged: rendering policy is a separate options block with field-wise invocation overrides.

## Consequences

Renderers escape raw marker-bearing data with `style.escape()` while preserving authored marked messages. Existing one-argument renderers remain type-compatible. Embedded ANSI is subject to policy, so exact-byte consumers must review the migration instructions.

The named `loomTheme` palette remains proposed under ADR-0022. The view registry and results lane remain proposed under ADR-0021 and ADR-0023. This decision adds none of their registration or routing APIs.

## Changelog

- 2026-09-13: Accepted the implemented style seam separately from the named palette.
- 2026-09-13: Scoped the resource guarantee to linear framing and cached analysis for unchanged nested padding. Arbitrary nesting that changes content at every level can still require quadratic Unicode measurement and transient allocation. Removing that pathological cost is a separate performance increment and does not gate this seam.
- 2026-09-14: The view registry contract in [Views](../core/views.md) renames `Renderer` to `View` and `RendererContext` to `ViewContext`, and makes the semantic methods' glyph gutter the default of a lane view that an application can override, binding when [ADR-0021](0021-every-rendered-byte-passes-through-one-registry-of-replaceable-views.md) is accepted. The semantic method still appends its one newline outside the view. Every other clause stands.

- 2026-09-14: ADR-0021 is accepted and the view registry is implemented; the sentence above that calls it proposed predates that acceptance. The results lane remains proposed under ADR-0023, whose contract in [Results](../core/results.md) adds the row view as a second shape of the marked-string view this record defines, with no change to the string, theme, or resolution seam.
- 2026-09-17: [ADR-0029](0029-explicit-color-fallbacks-preserve-theme-hues.md) proposes an exception to the incorporated approximation rule: an explicit color fallback takes precedence at its named depth. Existing no-options behavior and every other constraint remain unchanged. This exception binds only when ADR-0029 is accepted with its implementation.
- 2026-10-15: [ADR-0082](0082-an-action-asks-through-the-prompts-library-and-one-interaction-decision-governs-questions-and-conditional-requiredness.md), proposed, narrows the resolution of embedded ANSI under the Application's rendering policy for `out.draw` alone, which keeps the terminal controls of its own call when stderr is a terminal. Style spans, glyphs, padding, and color policy resolve as before. It binds when that record is accepted.
- 2026-10-17: [ADR-0086](0086-renders-fit-the-destinations-live-columns-and-tables-shrink-to-fit.md), proposed, narrows two clauses. The renderer context of `style` and `width` also supplies the destination's `columns` and an eager `wrap`. The semantic methods' lane continuation now wraps: `info`, `success`, `warn`, and `error` wrap the message at the destination's columns minus the measured gutter when the destination's `columns` is defined, and `print` never wraps. A lane with no column left after the gutter leaves its message unwrapped. Without a terminal their output is unchanged. It binds when that record is accepted.
- 2026-10-19: [ADR-0092](0092-core-settles-each-runs-background-once-and-a-theme-entry-may-adapt-to-it.md), proposed, narrows the clause that the one theme contribution maps semantic names to unapplied concrete styles: an entry may also be an adaptive style holding one concrete style for each background, and core resolves it against the run's settled background. The contribution is still one mapping from one plugin, and a second claimant is still a declaration error. The view context gains `background`. It binds when that record is accepted.
- 2026-11-13: [ADR-0148](0148-a-semantic-method-takes-a-view-for-its-message-and-ends-it-with-one-line-break.md), proposed, narrows two clauses. The semantic methods' string-only signatures take an optional `View<string>` after the message, which replaces the lane view and its gutter for that call, and a semantic method ends its message with exactly one line break, appending one only when the view's text does not already end with one.

- 2026-11-16: [ADR-0163](0163-a-semantic-method-takes-a-stream-of-text-and-shows-each-chunk-as-it-arrives.md), proposed, narrows the semantic methods' string-only signatures again: each also takes an async iterable of its message's text, which draws through its lane view, glyph, gutter, and wrapping included, and ends with one line break once the iterable ends. Each chunk is marked text that core resolves as this record states. It binds when that record is accepted.
- 2026-12-05: **Binding scope.** Shared marked-string resolution, view context, single theme contribution slot, and semantic lane gutters bind every implementation. `@loomcli/plugins/theme` subpath layout, `Register` token propagation, and ADR-0020 lazy-loading packaging exceptions bind TypeScript alone.
