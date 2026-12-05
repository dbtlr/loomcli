---
type: adr
title: ADR-0022 - Renderers return marked strings, and a theme maps semantic names to concrete styles
description: Ordinary strings carry composable terminal styles, semantic tokens, glyphs, and deferred padding. Core resolves them under one rendering policy, and one optional theme plugin supplies concrete token mappings.
status: accepted
binds: mixed
created: 2026-09-11
modified: 2026-12-05
---

# ADR-0022 - Renderers return marked strings, and a theme maps semantic names to concrete styles

## Context

A renderer does not own its destination or know the terminal's capabilities. If each renderer emits final escape bytes, capability detection and output policy diverge between renderers. Core must resolve the presentation for the destination while preserving ordinary string composition.

A style call therefore returns an ordinary marked string. It works through interpolation, concatenation, and `join()` without a separate text type. Direct terminal colors and modifiers compose independently. A semantic token can supply either or both. Chains apply left to right, nested spans restore their enclosing attributes, and scoped resets make explicit clearing possible.

Private-use characters are legal data. They make markup uncommon in ordinary text, not impossible. Normal style calls retain existing markup so nesting works. `style.escape()` is the explicit literal-data escape; it adds no style. The [wire contract](../maintaining/style-wire.md) specifies recognized frames, literal unmatched delimiters, and malformed input. First-party renderers escape raw data values while preserving authored marked messages.

Core supplies `style` to actions and a second immutable renderer context with `style` and destination-aware `width()`. Renderers remain pure and synchronous, take no output handle, and return strings with their own trailing newline. `pad()` also returns marked text and defers spaces until core resolves glyph forms. Measurement uses terminal columns, including combining marks, wide characters, emoji sequences, and eight-column tab stops.

A theme is one explicitly installed plugin mapping semantic names to concrete style chains. `theme()` supplies a bare mapping, and `loomTheme()` supplies Loom defaults with whole-token overrides. Both are constructors for the same plugin at `@loomcli/plugins/theme`. Future named themes use the same public contribution contract. Mapping values cannot reference tokens. Omitted mappings inherit the surrounding style. Core installs no theme; direct terminal styles remain available without one.

Custom names come directly from theme configuration. There are no token descriptors, style groups, record-specific namespaces, or theme references on individual Commands. One Application-owned type registration carries the derived names to independent Command modules and renderers. The shallow Application environment excludes the completed command tree so handlers do not create circular inference. Restoring that general type foundation precedes this feature's implementation; this record does not replace it with another authoring mechanism.

The core glyph inventory follows the pinned [Inquirer figures catalog](../maintaining/glyphs.md), including its compatibility fallbacks and semantic aliases. Compatibility is not an ASCII-only promise. Every glyph is unstyled, and glyph selection is independent of theme, color policy, and redirection. A renderer explicitly styles any glyph it uses.

Application and invocation options contain `rendering`. One policy covers both streams; automatic capability detection evaluates each destination separately. Invocation overrides replace only supplied policy fields. `color`, `modifiers`, and `hyperlinks` accept `auto`, `always`, or `never`. `terminalControls` accepts `strip` or `preserve`, with stripping as the default. Policy describes desired output; Host describes captured facts.

Explicit policy takes precedence over environment defaults. Nonempty `FORCE_COLOR` wins over nonempty `NO_COLOR`; either treats `"0"` as nonempty. Numeric forcing values do not select color depth. `NO_COLOR` suppresses foreground and background colors, including embedded ANSI colors, without removing modifiers or hyperlinks. General terminal controls and hyperlinks have independently configurable policies. ANSI resets restore enclosing Loom styles instead of breaking composition.

The [core reference](../core/styles.md) defines the inventories, public syntax, detection rules, degradation, and acceptance cases. A lane renderer receives the original message string and owns its gutter and continuation layout. No structured multiline message type is introduced.

## Considered options

- **A separate styled-text value.** Rejected. It disrupts ordinary strings without adding a needed renderer capability.
- **Tokens limited to colors.** Rejected. Theme authors need to define complete semantic appearances, including modifiers.
- **Automatically colored glyphs.** Rejected. Glyph identity and theme appearance are independent choices.
- **Public token descriptors and style groups.** Rejected. A flat, inferred Application vocabulary removes the extra registration and override syntax.
- **Theme mappings that reference other tokens.** Rejected. Concrete mappings avoid dependency ordering and cycles while allowing shared concrete constants.
- **Manual theme propagation into each Command.** Rejected. Application types must flow automatically through the existing intended registration model.
- **Several installed themes composed first-in-wins.** Rejected. Exactly one plugin owns the theme mapping; named defaults and overrides belong to that contributor.
- **Unconditionally removing terminal controls.** Rejected. Authors need a supported exception for output that intentionally controls the terminal.
- **Separate policy configuration for stdout and stderr.** Rejected. One policy is sufficient; detection remains destination-specific.

## Relationship to accepted decisions

When accepted, this record supersedes ADR-0008's requirements that a renderer receives its value alone, produces exact output bytes, and keeps terminal styling outside core. The replacement is a pure renderer with a supplied context whose returned text core resolves. Neutral output, renderer-owned newlines, fixed semantic call shapes, output ordering, and failure handling remain unchanged.

When accepted, this record also supersedes ADR-0020's prohibition on a plugin-pack theme claiming an exclusive slot. A single theme owner is now a core invariant, with a second claimant rejected at build. Both pack factories construct that one plugin, so they share a subpath and identity rather than introducing bundled sibling plugins. Other plugins remain separately installable under ADR-0020.

ADR-0009's whole-field Host override rule remains unchanged. Rendering policy is a separate options block with a field-wise merge. ADR-0019's rejection of plugin-named config fields remains unchanged. Application-owned type registration is not plugin augmentation of a core config catalog.

## Status

Proposed. The API is an implementation target, not a claim about current exports. This record moves to accepted after the automatic type-propagation prerequisite, the style implementation, and the named Loom theme land with packed-consumer and Node/Bun evidence. The exact-byte and plugin-slot replacements above bind at that transition. The code remains governed by the current accepted records until then.

The view registry and results lane remain separate increments under ADR-0021 and ADR-0023. This contract supplies their string, theme, and resolution seam without implementing their registration APIs.

## Changelog

- 2026-09-11: Recorded the initial proposed marked-string and theme-palette direction.
- 2026-09-12: Replaced the initial proposal with the style contract. Tokens can combine colors and modifiers; themes use flat inferred names; glyphs are independent and retain upstream compatibility forms. Added ordinary-string composition, explicit escaping, scoped resets, destination-aware width, deferred padding, embedded ANSI handling, and configurable rendering policies. Removed the paired-token, strict-ASCII, descriptor-group, and mandatory automatic-escaping proposals. Recorded the pending replacements of the affected ADR-0008 and ADR-0020 clauses and the separate prerequisite for automatic Application type propagation.

- 2026-09-13: [ADR-0027](0027-core-resolves-marked-output-and-one-theme-contribution.md) accepts the implemented resolver and exclusive theme seam independently. It replaces the affected ADR-0008 and ADR-0020 clauses now. This proposal retains the named `loomTheme` palette and its acceptance gate.
- 2026-09-14: The view registry contract in [Views](../core/views.md) renames `Renderer` to `View` and `RendererContext` to `ViewContext`, and states newline ownership per write site: a view rendered through `out.render` or a failure diagnostic returns its own newline, and a lane view returns none because the semantic method appends one. The palette this record proposes is unaffected. This entry binds when [ADR-0021](0021-every-rendered-byte-passes-through-one-registry-of-replaceable-views.md) is accepted with the registry implementation.

- 2026-09-14: ADR-0021 is accepted and implemented; the results lane remains proposed under ADR-0023, whose contract in [Results](../core/results.md) adds a row view as a second shape of the marked-string view and changes nothing in the string, theme, or resolution seam this record describes.
- 2026-09-17: The [Loom theme contract](../plugins/theme.md) fixes `loomTheme(overrides?)`, the dark foreground defaults, custom-key inference and core-key completion, and replacement and clearing semantics. [ADR-0029](0029-explicit-color-fallbacks-preserve-theme-hues.md) proposes explicit reduced-color fallbacks. Background painting, light colors, and background detection are outside this increment. This record remains proposed until the named palette and its evidence land.

- 2026-09-17: Accepted with the named palette and explicit fallbacks implemented together. Exact output, composition, validation, packed consumers, and Node and Bun process tests cover the shared gate. The built factory passes compiler and editor-completion checks.
- 2026-09-25: [ADR-0034](0034-a-declaration-fault-throws-at-the-earliest-point-that-knows-it.md), proposed, supersedes the clause that a second theme claimant is rejected at build. The Application constructor, which holds every installed plugin, throws it, and `plugin()` applies the mapping checks. It binds when that record is accepted.
- 2026-09-25: ADR-0034 is accepted. The entry above binds as written.
- 2026-10-15: [ADR-0082](0082-an-action-asks-through-the-prompts-library-and-one-interaction-decision-governs-questions-and-conditional-requiredness.md), proposed, narrows the one `terminalControls` policy: `out.draw` keeps the control sequences of its own call when stderr is a terminal, whatever the policy says, so a question can move the cursor and erase its frame. Every other write keeps the policy, and every other rule here stands. It binds when that record is accepted.
- 2026-10-17: [ADR-0086](0086-renders-fit-the-destinations-live-columns-and-tables-shrink-to-fit.md), proposed, narrows the clause that the renderer context holds `style` and destination-aware `width()`: the view context also supplies the destination's `columns` and an eager `wrap(text, columns)`. `pad()` stays a deferred frame, and the wire gains one frame, `nowrap`, that line breaking keeps whole. Every other rule here stands. It binds when that record is accepted.
- 2026-10-19: [ADR-0089](0089-an-operators-color-or-no-color-settles-the-runs-color-right-after-host-capture.md), proposed, narrows the clause that explicit policy takes precedence over environment defaults, for the `color` field alone: an operator's `--color` or `--no-color`, a spelling of the option an Application marks with `color: true`, sets that field to `'always'` or `'never'` over the Application's and `run()`'s `rendering.color` and over `FORCE_COLOR` and `NO_COLOR`. `modifiers`, `hyperlinks`, and `terminalControls` keep their own policy, as `NO_COLOR` concerns color alone. Without such a spelling every rule here stands. It binds when that record is accepted.
- 2026-10-19: [ADR-0092](0092-core-settles-each-runs-background-once-and-a-theme-entry-may-adapt-to-it.md), proposed, narrows the clause that a theme maps semantic names to concrete style chains: an entry may also be an adaptive style, `style.adaptive({ dark, light })`, whose two sides are concrete chains and which core resolves against the run's background, a fact core settles once per run. `loomTheme()` makes its six colored tokens adaptive with a light palette, and a whole-token override stays whole. The rendering policy gains `background`, `'auto'`, `'dark'`, or `'light'`, and the view context gains the settled `background`. Mapping values still reference no token, and every other rule here stands. It binds when that record is accepted.
- 2026-10-27: [ADR-0114](0114-a-ci-run-is-not-interactive-draws-no-live-region-and-renders-as-the-standard-detectors-do.md), proposed, narrows automatic detection under CI: a terminal takes automatic color and modifiers only when supports-color's CI list names the CI system, at that list's depth, and automatic hyperlinks are off. This record's precedence of explicit policy, `FORCE_COLOR`, and `NO_COLOR` is unchanged. It binds when that record is accepted.
- 2026-12-05: **Binding scope.** Shared marked strings, composable styles, independent glyphs, theme palette slot, and rendering policy bind every implementation. Application-owned `Register` type propagation for custom theme tokens and the `@loomcli/plugins/theme` subpath bind TypeScript alone.
