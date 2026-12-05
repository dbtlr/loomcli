---
type: adr
title: ADR-0004 - A Command declares arguments or attaches children, never both
description: A Command with children and no action is a group that routing passes through. Invoking a group, or a Command with neither children nor an action, is an error rather than a fallback.
status: accepted
binds: all
created: 2026-09-07
modified: 2026-11-15
---

# ADR-0004 - A Command declares arguments or attaches children, never both

## Context

A bare token under a Command with children is either a route or a positional input. Allowing both on one Command forces the router to guess, and the guess changes when a child is added later.

One Command declares arguments or attaches children, never both, and the rule applies to the unnamed root. The types remove the conflicting call at the second declaration, and graph build reports the same fault for JavaScript authors.

A Command with children and no action is a group. Routing passes through it to a child. An invocation that commits to a group fails in the routing phase with exit 2 and lists the children's canonical names, ranking before any local parsing so `store cache --verbose` reports the missing subcommand rather than an unknown option. A Command with children and an action runs the action when routing selects no child. A Command with neither children nor an action is a build error.

## Considered options

- **Silent fallback to the parent action on an unknown child.** Rejected. A typo would run the parent with the typo as an argument. An unknown child is always an unknown-command error with candidates.
- **Groups with their own local options.** Rejected under ADR-0003. Locals never inherit, so an option on a group reaches no handler.

## Consequences

A root with children accepts no arguments and reports that when given some. Help and manifest consumers can treat every Command as either a leaf with inputs or a container of children, with the mixed case only for a Command that has children and an action but no arguments.

## Changelog

- 2026-09-08: ADR-0017, proposed, places the plugin middleware chain between routing and the group check. Under it, an invocation that commits to a group still fails with exit 2, lists the children's canonical names, and ranks before any local parsing, but the check is judged after the chain rather than inside routing, so a plugin such as help can take over a group invocation. The failure's class, code, and rank are unchanged; only its position relative to the chain moves, and that placement binds when ADR-0017 is accepted.
- 2026-09-09: ADR-0017 is accepted. The entry above binds as written: the group check is judged after the middleware chain rather than inside routing.
- 2026-09-15: [ADR-0028](0028-plugins-run-code-at-lifecycle-hooks-and-middleware-reads-the-request.md), proposed, moves the check again: it is judged before the chain, held, and raised at the dispatch boundary, so a plugin still takes over a group invocation before the error is raised and the class, code, and rank are unchanged. It binds when that record is accepted.
- 2026-09-25: [ADR-0034](0034-a-declaration-fault-throws-at-the-earliest-point-that-knows-it.md), proposed, supersedes the clause that graph build reports arguments beside children for JavaScript authors. The second call throws instead: `command()` on a Command that declares arguments, or `argument()` on one that holds children, the root with plugin Commands included. A Command with neither children nor an action is rejected when it is attached, and the root when the graph builds. It binds when that record is accepted.
- 2026-09-25: ADR-0034 is accepted. The entry above binds as written.
- 2026-10-03: [ADR-0055](0055-an-invocation-routes-on-global-options-then-parses-the-routed-commands-words-against-one-table.md), proposed, moves the group check's rank behind a structural fault in the invocation's words. An invocation that routes to a group still fails with exit 2 and lists the children's canonical names, held and raised at the dispatch boundary, but the option word that stopped routing ranks ahead of it, because that word is the mistake the operator made: `store cache --verbose` reports the unknown option, and `store cache` the missing subcommand. It binds when that record is accepted.
- 2026-11-15: [ADR-0152](0152-routing-reads-a-groups-own-options-as-it-reads-a-parents-own-options.md), proposed, supersedes this record's rejection of groups with their own local options, for the options core already accepts on a group. Routing reads a group's own options as it reads a parent's own options, so an occurrence binds to the Command routing reaches, and a lifecycle hook's option on a group reaches its plugin's middleware, as the formatter's hidden `--format` does. An author's option on a group still reaches no action, because a group has none. Arguments and children stay exclusive, which keeps that routing unambiguous. It binds when that record is accepted.
- 2026-11-15: [ADR-0160](0160-a-command-with-an-action-may-declare-arguments-and-hold-children-and-an-exact-child-name-routes-first.md), proposed, supersedes this record's rule that a Command declares arguments or attaches children, never both, and its consequence that a root with children accepts no arguments, for a Command with an action. Its group rules stand: a group runs nothing, routing passes through it, an invocation that commits to it is the missing-subcommand error, and an unknown child is the unknown-command error on a Command that declares no argument. A group that declares an argument is the command-without-action fault. It binds when that record is accepted.
