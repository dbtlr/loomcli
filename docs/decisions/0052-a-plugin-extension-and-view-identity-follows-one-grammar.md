---
type: adr
title: ADR-0052 - A plugin, extension, and view identity follows one grammar, checked at the declaring call
description: A plugin, extension, or view identity is an npm package name, scoped or unscoped, followed by zero or more kebab-case subpath segments. plugin(), extension(), and view() check it at the call and raise one shared rule, @loomcli/core/invalid-identity, for a value outside it. A diagnostic rule's identity is this grammar plus a kebab-case rule name, built from the same source in core. The check rejects identities accepted since 0.2.0, so it is a breaking change.
status: superseded
binds: mixed
superseded_by: ADR-0096
created: 2026-09-30
modified: 2026-12-05
---

# ADR-0052 - A plugin, extension, and view identity follows one grammar, checked at the declaring call

## Context

An identity keys what a plugin contributes. Core finds a plugin installed twice by its identity, compares extension descriptors and declared views by identity to find two copies of one package, and names the plugin in every diagnostic. Since [ADR-0051](0051-a-developer-diagnostic-teaches-the-author-what-broke-and-how-to-fix-it.md), an identity also prefixes the rule identities its package declares, such as `@loomcli/plugins/manifest/failure-name-conflict` under the plugin `@loomcli/plugins/manifest`.

[ADR-0013](0013-core-installs-no-plugins-and-composes-first-in-wins.md) made the package name a plugin identity's convention, and [ADR-0020](../../typescript/docs/decisions/0020-first-party-plugins-ship-in-one-package-as-subpaths.md) extended it to `<package>/<plugin>` for a package that ships several. Neither made it a rule. `plugin()` accepted any nonempty string, and `extension()` and `view()` accepted any value, so an identity such as `Help` or `audit/owner_name` passed while a rule identity with the same prefix failed `diagnosticRule()`. The rule-identity grammar itself was written twice, once in core and once in `@loomcli/validators` for issue codes.

## Decision

- **The grammar.** A plugin, extension, or view identity is an npm package name, scoped or unscoped, of lowercase letters, digits, `-`, `.`, and `_` and at most 214 characters with its scope, followed by zero or more subpath segments, each after a `/` and each of lowercase letters and digits in words joined by single hyphens. `help`, `@acme/config`, `@loomcli/plugins/help`, and `@loomcli/core/lanes/stdout` are identities. `''`, `Help`, `@acme`, `@acme/`, `a b`, `~x`, `x//y`, `@loomcli/plugins/Help`, and `x/under_score` are not, and neither is a package name of 215 characters. The package name follows npm's own rules for a new name, so it holds no `~` and its length, scope included, is capped at 214 characters; the subpath segments do not count.
- **One source.** A rule identity is an identity followed by a mandatory kebab-case rule name. Core builds both grammars from one package-name pattern and one segment pattern, so every rule identity's prefix is a valid identity. Core exports `isRuleIdentity(value)`, and `@loomcli/validators` checks its issue codes with it instead of a copy.
- **At the declaring call.** `plugin()`, `extension()`, and `view()` check the identity before any other rule on the call, under [ADR-0034](0034-a-declaration-fault-throws-at-the-earliest-point-that-knows-it.md): the call holds the data that proves the fault, so graph build does not wait for it.
- **Hand-built descriptors.** Core recognizes an extension descriptor by its shape, so a callable object with an `identity` and a `target` that `extension()` did not make is a descriptor too. `plugin()` checks such a descriptor's identity when it admits the plugin's `extensions` list, which also covers the source binding, one of those extensions. It reads the identity once and uses that value for the check, the registry key, and every sentence, so a getter cannot answer the check with one value and the registry with another. The sentence names the plugin that holds it, `Plugin "@acme/notes" holds the extension identity`, and the finding marks the list entry.
- **One rule.** A value that is not a string, an empty string, and a string outside the grammar report under one rule, `@loomcli/core/invalid-identity`, headlined `Invalid identity`, under ADR-0051's one rule per reason. The sentence names the declarer, `A plugin declares`, `An extension declares`, or `A view declares`, and quotes the identity escaped, and the finding marks the identity on the rebuilt call. The rule replaces `@loomcli/core/plugin-identity`. `@loomcli/core/rule-identity` stays a separate rule, because a rule identity also requires a rule name.
- **A break.** The check rejects identities accepted since 0.2.0, so it ships as a breaking change with migration steps.

The contract is in [Identity and installation](../core/plugin-contract.md#identity-and-installation) and the row in [Plugin declaration errors](../core/plugin-contract.md#plugin-declaration-errors).

## Considered options

- **Keep the convention unchecked.** Rejected. A rule prefix and a plugin identity could disagree, and an identity outside the convention surfaced only as an odd string in a diagnostic.
- **Check at graph build.** Rejected. An extension or a view never reaches build on its own, and a fault at build carries no stack at the offending line.
- **One rule for each declarer.** Rejected. The reason is the same for all three calls, and ADR-0051 keys a rule on the reason, not on the declarer.
- **A narrower grammar, the npm package name alone.** Rejected. Extensions and views are named under their plugin's identity with a suffix, and a package that ships several plugins names each with a subpath.

## Status

Accepted.

## Changelog

- 2026-09-30: Proposed with the identity grammar. The implementation lands in this change: `plugin()`, `extension()`, and `view()` raise `@loomcli/core/invalid-identity` at the call, core builds both grammars in one module and exports `isRuleIdentity`, and `@loomcli/validators` checks its issue codes with it.
- 2026-09-30: Review adds the hand-built descriptor clause above: `plugin()` checks the identity of a hand-built descriptor in its `extensions` list, and so of its source binding, when it admits the list, reading the identity once.
- 2026-09-30: Review holds the package name to npm's rules for a new name: no `~`, and at most 214 characters with its scope, the subpath segments not counted. The grammar is unreleased, so this narrows the proposal and adds no break.
- 2026-09-30: The implementation shipped in 0.6.0, published from `4c0f9a6`. Accepted.
- 2026-10-06: [ADR-0064](0064-a-failure-class-declares-a-failure-code-and-a-plugin-encodes-the-failure-form-by-media-type.md), proposed, renames the manifest's conflict rule `@loomcli/plugins/manifest/failure-code-conflict`, so the example above names it by its earlier identity, `@loomcli/plugins/manifest/failure-name-conflict`. The grammar and the prefix the plugin's identity gives the rule are unchanged. It binds when ADR-0064 is accepted.
- 2026-10-20: [ADR-0096](0096-the-identity-grammar-is-a-naming-convention.md), proposed, supersedes this record when it is accepted. `plugin()`, `extension()`, and `view()` stop checking an identity against the grammar and the 214-character limit, `@loomcli/core/invalid-identity` goes, and so does the hand-built descriptor clause. The faults for one identity used twice stay, the grammar becomes the plugin contract's naming convention, and the rule-identity grammar, `@loomcli/core/rule-identity`, and `isRuleIdentity` stay. This record binds as written until then, and its status moves to superseded in an ordinary PR before the release cut that accepts that record, because the release-PR guard admits only acceptances, as ADR-0050's supersession did.
- 2026-10-22: Superseded by [ADR-0096](0096-the-identity-grammar-is-a-naming-convention.md), which binds when accepted in the 0.15.0 release. The grammar becomes the plugin contract's naming convention and `plugin()`, `extension()`, and `view()` stop checking it. The rule-identity grammar and the faults for one identity used twice carry forward.
- 2026-12-05: **Binding scope.** Superseded by ADR-0096. The shared rule-identity grammar and naming convention carried forward bind every implementation; npm 214-character package-name runtime checks and JS getter guards bound TypeScript alone.
