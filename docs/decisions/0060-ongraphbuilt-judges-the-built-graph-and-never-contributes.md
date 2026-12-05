---
type: adr
title: ADR-0060 - onGraphBuilt judges the built graph and never contributes
description: A plugin definition gains a third lifecycle hook, onGraphBuilt, which core calls once per graph build with the frozen graph, after every onCommandAttach hook. It may reject the graph by throwing a DeclarationError, and it cannot attach, rewrite, or store anything. Any other throw or a returned value is the broken-graph-hook build fault.
status: accepted
binds: mixed
created: 2026-10-05
modified: 2026-12-05
---

# ADR-0060 - onGraphBuilt judges the built graph and never contributes

## Context

Some rules span the whole graph and belong to a plugin rather than to core. The MCP plugin serves each opted-in Command as a tool named from its path, and two Commands such as `scratch create` and `scratch_create` give one tool name. No `onCommandAttach` hook can see that, because it receives one Command at a time and an earlier Command's facts may still change under a later hook. The fault must still surface where every declaration fault surfaces: at build, where `inspect()` throws the `DeclarationError` and `run()` reports it by build, as a Developer Diagnostic in a development build and the generic defect message in a distributed one, with exit 1, and not first when an agent calls a tool.

[ADR-0028](0028-plugins-run-code-at-lifecycle-hooks-and-middleware-reads-the-request.md) named lifecycle hooks `on<Event>` and left more hooks to the plugins that need them. An earlier design carried a build-complete hook that wrote derived data into plugin storage, which brings a storage contract and a contribution order that no reader needs.

## Decision

- **The hook.** A plugin definition may carry `onGraphBuilt(graph)`, typed `GraphBuiltHook`, named under ADR-0028's rule. It is synchronous and returns `undefined`.
- **When.** Once per graph build, after every `onCommandAttach` hook and the build rules over what they returned, and after the graph is frozen: on every `run()`, every `inspect()`, and every `app.invoke()` build. An action's `invoke()` reuses its run's graph and runs no hook again. Hooks run in installation order, and each receives the same graph.
- **What it receives.** The frozen `CommandGraph` `inspect()` returns, extension values included. It is not told which call built the graph.
- **It judges and never contributes.** The hook may reject the graph by throwing a `DeclarationError`, which reports as itself, a build fault with exit 1, by build. It cannot attach a Command, rewrite a fact, or store derived data. A plugin that needs data derived from the graph derives it where it reads it.
- **A broken hook.** A hook that throws anything else, or returns a value, a promise included, is the build fault `@loomcli/core/broken-graph-hook`, which names the plugin. `plugin()` rejects an `onGraphBuilt` that is not a function.

## Considered options

- **A build-complete hook that stores derived data.** Rejected. It needs plugin-owned graph storage and an order among contributions, and no reader needs either: the MCP plugin builds its tool table in its own action.
- **Checking the collision in the plugin's action.** Rejected. The fault would surface only on `app mcp`, as a runtime failure an operator sees, while every other run of the broken application succeeds.
- **Letting `onCommandAttach` see the whole graph.** Rejected. A Command's facts are not final until every hook has run on it, so a check there reads a graph that is still changing.
- **Telling the hook which call built the graph.** Rejected. A rule about the declarations holds in every build, and a hook that branched on the caller would let `inspect()` and `run()` disagree.

## Consequences

A plugin with the hook makes every build produce the frozen graph, so each validated input's schema converter runs once per run, as it does on any run that has a middleware chain. A hook's fault is a build fault, so no `onFailure` hook runs for it. The hook is optional, so an existing plugin is unaffected. [ADR-0028](0028-plugins-run-code-at-lifecycle-hooks-and-middleware-reads-the-request.md) carries a dated entry.

## Status

Accepted in 0.9.0.

## Changelog

- 2026-10-05: Proposed with the contract.
- 2026-10-20: [ADR-0093](0093-a-value-that-bypasses-the-types-gets-no-rule.md), proposed, removes the `@loomcli/core/broken-graph-hook` fault for a hook that returns a value, a promise included, because `GraphBuiltHook`'s type rejects it. A hook that throws anything but a `DeclarationError` stays the `@loomcli/core/broken-graph-hook` build fault, which names the plugin, and as a build fault it reaches neither `onFailure` nor `onLog`. [ADR-0097](0097-one-ordinary-failure-path-where-an-authors-catch-is-final.md), proposed, does not change it: that record's hook rules apply to a broken `onFailure` or `onLog` hook during a run. Both bind when those records are accepted.
- 2026-11-18: [ADR-0188](0188-the-skills-plugin-generates-each-skills-command-references-from-the-graph-at-install.md), proposed, narrows the rule that the hook stores nothing: a plugin's `onGraphBuilt` hook may record the graph object against that plugin's own declaration, outside the graph, adding nothing to it. The skills plugin keeps a weak map from each graph to the reader of the `skills()` call that built it, so a tool given a graph finds the skills that application declares. The hook still contributes nothing to the graph, rewrites no fact, and stores nothing derived from the graph. It binds when that record is accepted.
- 2026-11-19: [ADR-0191](0191-an-application-keeps-its-built-graph-for-each-build-and-reuses-it-within-one-process.md), proposed, narrows **When**: the hook runs once per graph build, and an Application keeps the first successful graph build of each build, development or distributed, within one process, so a later `run()`, `inspect()`, or `app.invoke()` on it reuses the judged graph and calls no hook. `check()` builds anew and, after graph construction succeeds, calls every `onGraphBuilt` hook on each call. A finished-Command rule fault ends it before any judge runs. A faulting build keeps nothing, so the next call builds again. Each converter runs once per graph build rather than once per run. It binds when that record is accepted.
- 2026-12-05: **Binding scope.** Shared `onGraphBuilt` read-only validation contract binds every implementation. JavaScript function/promise return checks (removed by ADR-0093) and `WeakMap` storage notes bind TypeScript alone.
