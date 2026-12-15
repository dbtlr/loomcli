---
type: adr
title: ADR-0013 - Core installs no plugins by default, and contributions compose first-in-wins with single-owner slots
description: Every capability beyond core, first-party included, is an ordinary plugin an Application installs explicitly. There is no deregistration. Composable contributions resolve first-in-wins in installation order with core defaults last, and a second claim on a single-owner slot fails compilation.
status: accepted
binds: all
created: 2026-09-07
modified: 2026-12-15
---

# ADR-0013 - Core installs no plugins by default, and contributions compose first-in-wins with single-owner slots

## Context

Help, version, manifests, completions, and agent projections all sit outside the core contract. The question is whether some of them are privileged.

They are not. Core installs nothing by default and offers no disable or deregistration. Every first-party capability ships as an ordinary plugin that an Application installs explicitly through the same public extension contract a third-party plugin uses. Replacing a first-party behavior means omitting one implementation and installing another.

Where contributions compose, they resolve first-in-wins: caller-supplied facts, then plugins in installation order, then core defaults as the trailing fallback. A second claim on a single-owner slot is an invariant violation and fails compilation. Duplicate plugin identities fail compilation. Contribution names sit inside the declaring plugin's namespace.

## Status

Accepted 2026-09-09 with the code that installs plugins through the `plugins` list alone, composes their contributions first-in-wins, and fails a duplicate identity or a second slot claim at build.

## Considered options

- **Implicit help and version plugins.** Rejected. A bundled layer is a second extension surface with privileges a third party cannot get, and removing it needs a deregistration path.
- **Privileged first-party branches in core.** Rejected for the same reason: one contract for every plugin, or the contract is not the contract.
- **Plugin-reorderable precedence.** Rejected. Installation order is visible in the application source; a precedence system is not.

## Consequences

An application that wants help output installs the help plugin. Core stays small and host-independent, and the plugin contract is designed once for every consumer.

## Changelog

- 2026-09-08: The contract that honors this record is shaped in the plugin section of `docs/core.md`. A plugin is a frozen value with an identity fixed at definition, installed through the `plugins` list on the Application options in composition order. Its contribution kinds are plugin options, which share the globals table but reach no action, one middleware with declared activation and a loader, extension values, failure renderers, and one claim on the signals slot. Three records carry the decisions that go beyond this one: ADR-0017 for the middleware chain and activation, ADR-0018 for cancellation and the signals slot, and ADR-0019 for descriptor-keyed extension values and the core-owned `description` and `version` facts. Three refinements to the wording above: a first-party plugin identity is the package name by convention; the namespace sentence applies to extension identities, which a plugin names under its own identity, rather than to option spellings, which share one table with the application's globals and fail on collision; and "fails compilation" above means graph build, the same surface every other declaration rule uses, because a duplicate identity and a second slot claim are facts of the installed list that the type system does not see. A fact whose plugin is not installed is inert rather than an error. The decision is unchanged, and these refinements bind with the records that carry them.
- 2026-09-09: Accepted. PR 36 (branch `feat/lm-60-plugins`) implements `plugin(identity, definition)` and the `plugins` list on the Application options as the one installation path, with no default plugin and no deregistration, and its tests prove first-in-wins composition: failure renderers from installed plugins resolve first-in-wins ahead of core's default text, and a duplicate plugin identity fails at build. The single-owner-slot invariant this record states in the general case is proven concretely by the signals slot that the third pull request of LM-60, whose number is not yet assigned, adds as the first slot the codebase carries: `packages/core/tests/plugins.test.ts` shows a second claim on it fails at build, naming both plugins.
- 2026-09-09: The identity convention in the 2026-09-08 entry above, "a first-party plugin identity is the package name by convention", is refined by ADR-0020: first-party plugins ship in one package, `@loomcli/plugins`, as separately installable subpaths, so a first-party plugin's identity is `<package>/<plugin>`, the convention the plugin contract gives a package that ships several. The package name alone remains the convention for a package that ships one plugin. This entry binds when ADR-0020 is accepted; until then the refinement is proposed, like the record that carries it.
- 2026-09-14: The view registry contract in [Views](../core/views.md) refines two clauses, binding when [ADR-0021](0021-every-rendered-byte-passes-through-one-registry-of-replaceable-views.md) is accepted. The contribution kind `failure renderers` becomes declared views and view overrides. Replacement by omission still governs a capability; restyling a plugin's page or line is a view override that leaves the plugin installed. The trailing fallback of the composition rule is the declaring contributor's default, which is core for core's views and the plugin for a plugin's.
- 2026-09-15: [ADR-0028](0028-plugins-run-code-at-lifecycle-hooks-and-middleware-reads-the-request.md), proposed, adds lifecycle hooks to the contribution kinds and qualifies the composition rule: contributions that resolve, such as view overrides, compose first-in-wins as above, a slot keeps its single owner, and hooks compose in sequence, each receiving what the previous plugin's hook returned, so a later hook can replace what an earlier one added and installation order is the only precedence. It binds when that record is accepted.
- 2026-09-24: [ADR-0032](0032-environment-and-configuration-map-into-options-through-one-core-input-source-stage.md), proposed, adds the configuration source to the contribution kinds as a single-owner position: a plugin definition may declare one `source`, and a second installed plugin that declares one fails at build naming both plugins, as a second claim on the signals slot does. The fixed precedence of argv, environment, configuration, and default is core-owned, and no plugin reorders it, which keeps this record's rejection of plugin-reorderable precedence. It binds when that record is accepted.
- 2026-09-25: [ADR-0033](0033-a-plugin-attaches-ordinary-commands-to-the-root.md), proposed, adds Commands to the contribution kinds: a plugin definition may list Commands, which attach to the root in installation order before the application's own. A plugin Command does not resolve first-in-wins; a name or alias that repeats another root child's fails the build under the ordinary sibling rules. It binds when that record is accepted.
- 2026-09-25: ADR-0033 is accepted. The entry above binds as written: a plugin Command composes by the collision rule, never first-in-wins.
- 2026-09-27: [ADR-0046](0046-a-failure-view-reads-where-the-run-was-and-plugins-add-hint-lines.md), proposed, narrows the hook clause above for `onFailure`: hooks still run in installation order, but each receives the failure and its context alone, and their hints accumulate in that order. It binds when that record is accepted.
- 2026-09-27: ADR-0046 is accepted. The entry above binds as written.
- 2026-09-30: [ADR-0052](0052-a-plugin-extension-and-view-identity-follows-one-grammar.md), proposed, makes the identity convention in the entries above a rule: a plugin identity is an npm package name followed by zero or more kebab-case subpath segments, and `plugin()` rejects any other value at the call under `@loomcli/core/invalid-identity`. The convention for which name a plugin takes stands. It binds when that record is accepted.
- 2026-09-30: [ADR-0052](0052-a-plugin-extension-and-view-identity-follows-one-grammar.md) is accepted, so the entry above binds.
- 2026-10-03: [ADR-0055](0055-an-invocation-routes-on-global-options-then-parses-the-routed-commands-words-against-one-table.md), proposed, ends plugin options as a contribution kind of their own. A plugin's options are global options, validated with the application's and reaching every action and every middleware. Composition order and the single-owner slots are unchanged. It binds when that record is accepted.
- 2026-10-10: [ADR-0069](0069-core-hands-log-events-to-onlog-hooks-and-writes-no-log-record.md), proposed, adds `onLog`, an observing hook: core calls every installed plugin's hook with the same frozen log event, and none receives what another returned, as [ADR-0046](0046-a-failure-view-reads-where-the-run-was-and-plugins-add-hint-lines.md) and [ADR-0060](0060-ongraphbuilt-judges-the-built-graph-and-never-contributes.md) already narrowed the sequential composition for `onFailure` and `onGraphBuilt`. Core gains `log`, which creates and delivers events and writes no record, so writing stays a plugin's capability. It binds when accepted.

- 2026-10-15: [ADR-0084](0084-dotenv-prepares-an-allowlisted-environment-before-inputs.md), proposed, narrows the blanket hook-composition clause for `onEnvironment`. Hooks run in installation order and receive the environment including earlier additions. Core fills only missing variables, so later hooks cannot replace earlier contributions. It claims no single-owner slot and binds when accepted.
- 2026-10-20: [ADR-0096](0096-the-identity-grammar-is-a-naming-convention.md), proposed, returns the identity rule in the 2026-09-30 entries to a convention: `plugin()` no longer checks an identity against the grammar, and `@loomcli/core/invalid-identity` goes. An identity installed twice stays a declaration fault, and the convention for which name a plugin takes stands. It binds when that record is accepted.
- 2026-12-15: [ADR-0234](0234-a-plugin-can-handle-an-unknown-long-option.md), proposed, narrows hook composition for an unknown long option. The first claim ends the calls. It binds when ADR-0234 is accepted.
