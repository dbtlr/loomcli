---
type: adr
title: ADR-0002 - The command graph is a tree, and hidden aliases replace multi-parent attachment
description: A Command value attaches at one point in one Application's graph. Extra operator spellings are hidden aliases that route to the Command but never appear in any report.
status: accepted
binds: all
created: 2026-09-07
modified: 2026-10-04
---

# ADR-0002 - The command graph is a tree, and hidden aliases replace multi-parent attachment

## Context

Because Commands are values, one value could be attached under two parents. The only real use found for that was an operator synonym, such as `ls` for `list`. A graph with shared nodes has no single canonical path for a Command, which breaks help, manifests, diagnostics, and the routed path a schema reads.

The graph is a tree. Build rejects a Command value attached under two parents in one Application. A Command that belongs in two places comes from a function that returns a fresh value per placement.

`alias(...names)` declares hidden aliases on a named Command. An alias changes routing alone. The routed path, every diagnostic, the candidate list of an unknown-command or missing-subcommand error, and the validation context all report the canonical name, whichever token the operator typed. Every canonical name and alias under one parent shares one namespace, and build rejects a repeat. `inspect()` exposes `aliases` as its own field, so a completion or manifest consumer can read them while a help consumer omits them.

## Considered options

- **Multi-parent mounting.** Rejected. It was the original scope and was re-scoped once the synonym use case was the only one left.
- **Advertised aliases with deprecation messages.** Rejected. Hidden means hidden from operators, not from tooling. An advertised second name is a second contract to keep.
- **A public live `aliases` getter on the Command.** Rejected. It contradicts the promise that collected declarations stay private. Inspection is the one typed path to graph data.
- **A separate term instead of "alias".** Rejected. The word is shared with an option's short alias and disambiguated in prose: a short alias is a spelling of one option and appears in every projection; a hidden alias is a routing courtesy.

## Consequences

The unnamed root declares no aliases. A hidden alias never appears in a candidate list or a path, so a report that shows an alias is a bug.

## Changelog

- 2026-09-09: Terminology. The glossary now names this concept an alias, an unadvertised synonym for a common mistype or inference, and retires the name hidden alias, because hidden now names a different fact: a hidden Command is a full Command kept off every listing while it still routes and runs, recorded with `docs/core.md` and the dated 2026-09-09 entry of ADR-0019. The decision here is unchanged, and "hidden aliases" in this record's title and text reads as "aliases".
- 2026-09-24: The manifest omits aliases, as [Graph inspection](../core/graph-inspection.md) states since the 2026-09-18 correction and the [Manifest](../plugins/manifest.md) contract repeats. The sentence above that a manifest consumer can read them no longer holds: an alias is unadvertised, so of the projections only a completion script reads it.
- 2026-09-25: [ADR-0034](0034-a-declaration-fault-throws-at-the-earliest-point-that-knows-it.md), proposed, moves the moment the tree rules throw. A Command value reached through two paths is rejected when its subtree joins the Application, and an alias that repeats a sibling's name or alias is rejected by the `command()` call that attaches it, rather than by graph build. The rules are unchanged. [ADR-0035](0035-a-command-path-nests-at-most-two-levels-below-the-root.md), proposed, caps the tree at two levels below the root. Both bind when those records are accepted.
- 2026-09-25: ADR-0034 and ADR-0035 are accepted. The entry above binds as written.
- 2026-09-26: [ADR-0043](0043-shell-completion-follows-cobras-protocol-and-never-evaluates-typed-text.md), proposed, supersedes the clause that a completion consumer reads aliases, and the 2026-09-24 entry's conclusion that a completion script is the one projection that reads them. Completion never offers or rewrites an alias; routing and `locate` resolve a typed alias. No projection reads `aliases`, and `inspect()` still publishes the field. It binds when that record is accepted.
- 2026-09-27: ADR-0043 is accepted. The entry above binds as written.
- 2026-10-04: [ADR-0056](0056-an-option-alias-is-an-unadvertised-long-spelling-of-one-option.md), proposed, extends this record's doctrine to options: an option declares aliases, each an unadvertised long spelling of that one option, and an alias carries no deprecation message, as the rejected option above states for Commands. The decision here is unchanged.
- 2026-11-16: [ADR-0168](0168-a-command-or-an-option-may-declare-a-visible-alias-that-every-listing-shows-beside-its-canonical-name.md), proposed, supersedes in part the considered option that rejects advertised aliases with deprecation messages: `visibleAlias(...names)` declares an alias that help, the man page, completion, and the manifest show beside the Command's canonical name, while an alias's deprecation message stays rejected and `alias()` still declares an unadvertised alias. A visible alias is an alias in every other respect: it shares the one namespace under its parent, changes routing alone, and is never in a routed path, a diagnostic, the validation context, or a candidate list, so the consequence that a report that shows an alias is a bug holds for every alias that is not visible. `inspect()` keeps `aliases` as every alias and adds `visibleAliases`. It binds when that record is accepted.
