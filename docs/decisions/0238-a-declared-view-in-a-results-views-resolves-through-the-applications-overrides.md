---
type: adr
title: ADR-0238 - A declared view in a result's views resolves through the Application's overrides
description: When the view a result renders through is a declared view, core resolves it through the run's registry, the Application's overrides first, then each plugin's in installation order, then its default, as out.render resolves it. A bare view, every pack view and json() included, still resolves to its own function. So a plugin that declares a result with a declared view lets an application replace that presentation with override(), without reaching the plugin's Command. It supersedes in part ADR-0023's rule and ADR-0021's 2026-09-14 clause that the override list never reaches a result's presentation.
status: proposed
binds: all
created: 2026-12-17
modified: 2026-12-17
---

# ADR-0238 - A declared view in a result's views resolves through the Application's overrides

## Context

[ADR-0021](0021-every-rendered-byte-passes-through-one-registry-of-replaceable-views.md) puts every rendered byte through one registry of declared views, which an application replaces by reference with `override()`. [ADR-0023](0023-a-command-declares-its-result-and-core-resolves-its-presentation.md) and ADR-0021's 2026-09-14 entry carve results out of it: a result's views are reached by view name, the Application's override list never reaches them, and a result's presentation is replaced by name through `views()` on the declaration. The reason was the pack views. Each call to a factory such as `table()` or `json()` returns a new object with no identity, so an override has nothing to name, and two objects under one identity are a build error.

That reason covers bare views alone. A plugin that declares a result on its own Command, such as the service plugin's `install`, can put a declared view in the result's views. Today that view still renders through its default, because core resolves a result's view through an empty registry. The application cannot reach the declaration either, because the plugin owns the Command. Its only path is a lifecycle hook that finds the plugin's Command and calls `views()` on it by name, which is more machinery than the one call that replaces any other plugin view.

## Decision

- **Results resolve declared views.** When the view a result renders through is a declared view, core resolves it through the run's registry: the Application's overrides, then each installed plugin's overrides in installation order, then the view's default. This is the resolution `out.render` already uses. It applies to the selected view of a value result, to a whole view and a row view of a rows result, to the piped view, and to the view an MCP tool call renders under [ADR-0233](0233-an-mcp-tool-call-renders-what-its-command-prints-and-a-command-may-name-another-view-for-mcp.md). A result transform under [ADR-0183](0183-a-middleware-may-set-one-result-transform-that-reshapes-a-result-before-its-view.md) still runs before the view, and the replacement receives the transformed value.
- **Bare views stay as they are.** A bare view, every pack view and the formatter's `json()` and `jsonl()` included, has no identity, so the resolution finds no override and calls the view's own function. A result that names only bare views prints the same bytes as before. An application whose own result names a declared view, such as `lanes.print`, and that also overrides that view now prints its override there.
- **Names still select views.** A result's views stay keyed by view name, and `views()` still replaces a view by name. A name that `views()` replaces with a bare view drops the declared view from that result, so an override of the declared view no longer reaches it. Selection by `--format` and by a middleware is unchanged, and the replacement keeps the declared view's media type, because the result publishes the media type `result()` stored.
- **A plugin lists what it declares.** A plugin that puts a declared view in a result's views lists the view under its own `views`, as it lists any view it declares, so the identity checks of ADR-0021 cover it. A declared view used by two Commands' results is one view, and one override reaches both.

## Considered options

- **Keep results outside the registry, and replace a plugin's result view through a lifecycle hook.** Rejected. It works today, but the author must find the plugin's Command in the graph and know its view name. That is the coupling to a plugin's internals that `override()` exists to remove.
- **A separate override list for results, keyed by Command path and view name.** Rejected. It adds a second override surface beside the one ADR-0021 made single, and an author would spell a path and a name where a reference already exists.
- **Resolve every result view, bare ones included, through an identity derived from the Command path and view name.** Rejected. A pack view has no identity of its own, and a derived one would turn every result of every Command into a public override key.

## Consequences

A plugin can declare a result whose text an application rewords or rebrands with `override()`, and its JSON stays the plugin's. The service plugin's `install` is the first, under [ADR-0239](0239-service-install-defers-activation-to-the-next-login-and-returns-an-extensible-result.md). A view the application overrides renders the application's function wherever the result renders, in a terminal, in a pipe, and in an MCP tool call.

[Results](../core/results.md) and [Views](../core/views.md) state the rule. This record supersedes in part ADR-0023's considered option that a result's presentation is replaced by name through `views()` and never through the Application's override list, and the clause of ADR-0021's 2026-09-14 entry that the override list never reaches a result's presentation. Both now hold for bare views alone. The rest of both records stands. Each carries a dated entry.

## Status

Proposed. It moves to accepted in the release PR of the release that ships it.

## Changelog

- 2026-12-17: Proposed for the service plugin's install view (LM-784). It supersedes in part ADR-0023's rule and ADR-0021's 2026-09-14 clause that the Application's override list never reaches a result's presentation. ADR-0021 and ADR-0023 carry dated entries.
