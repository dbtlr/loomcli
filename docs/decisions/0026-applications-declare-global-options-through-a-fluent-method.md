---
type: adr
title: ADR-0026 - Applications declare global options through a fluent method
description: Application.globalOption declares shared inputs directly and closes before Command attachment or action registration, preserving automatic global type propagation.
status: accepted
binds: mixed
supersedes: ADR-0024
created: 2026-09-13
modified: 2026-12-05
---

# ADR-0026 - Applications declare global options through a fluent method

## Context

Application ownership needs one place to declare shared options. A separate `GlobalOptions` object adds a declaration container and constructor wiring without adding a capability. The Application already supports immutable, typed option declarations.

## Decision

`Application.globalOption(name, config)` declares a global option directly. It takes the same option configuration as `option()`, including spelling, defaults, validation, repeated values, core facts, and option-targeted extensions. Each call returns a new Application and adds the schema output type to its globals. The receiver stays unchanged.

The SDK exports no `GlobalOptions` class or type. Application and Command constructor options carry no `globals` property. Constructor type parameters cannot declare global output types. Application constructor inference retains plugin tuples; `ApplicationOptions` takes only its optional plugin tuple type parameter.

Declare globals before the first `command()` or `action()` call on the Application. Both calls remove `globalOption()` from the returned type. Graph build rejects late global declarations for JavaScript callers. `extend()` preserves this restriction. Root-local options and globals cannot share a key in either declaration order; attachment checks imported Command local keys against the completed global types. This order avoids retaining every attached child's input types just to check later globals.

Register `EnvironmentOf<typeof configured>` once, after the global declarations and before Command attachment or action registration. Standalone Commands and extracted actions receive the global output types automatically. The Application's own action derives those types directly from the fluent declarations. Its private input list and typed binder supply global values during invocation; no separately authored public container is involved.

This decision supersedes ADR-0024 only for global declaration syntax, constructor globals inference, and the runtime declaration container. All other provisions of ADR-0024, including its incorporation of ADR-0003's invocation and collision rules, remain in force. The environment registration boundary, library isolation, plugin tuple propagation, and immutable Command extension behavior are unchanged.

## Verification

The declaration harness checks automatic types across modules and packed library boundaries, schema outputs, immutable derivation, literal names, collisions, and method closure. Runtime tests check globals at detached actions, unchanged receivers, both late declaration cases through `inspect()` and `run()`, and unchanged parser and help behavior under Node and Bun.

## Changelog

- 2026-09-25: [ADR-0034](0034-a-declaration-fault-throws-at-the-earliest-point-that-knows-it.md), proposed, supersedes the clause that graph build rejects late global declarations for JavaScript callers. `globalOption()` after `command()` or `action()` throws from that call, and a global that collides with a root-local option throws from whichever of the two calls comes second. It also supersedes the timing of the ADR-0024 clause this record carries, that graph build retains the key and spelling collision checks: each check throws at the call or the attach that first brings the two declarations together. It binds when that record is accepted.
- 2026-09-25: ADR-0034 is accepted. The entry above binds as written.
- 2026-09-26: [ADR-0044](0044-a-global-option-declares-no-presence-rule.md) supersedes the clause that `globalOption()` takes the same option configuration as `option()`, for `required` and `validateOmitted` alone. A global option declares neither, and `globalOption()` rejects both at compile time and throws for either at the call.
- 2026-10-03: [ADR-0055](0055-an-invocation-routes-on-global-options-then-parses-the-routed-commands-words-against-one-table.md), proposed, supersedes the ADR-0003 provisions this record carries through ADR-0024 for the global pre-scan before routing, the commit of routing at the first hyphen token, the mixed-scope short group fault and its `'mixed-scope'` reason, and the rejection of copying the globals into every Command's spelling table. Routing reads option words against the global options alone, an option word no global option declares stops routing, and each Command's table references every global option's one declaration. A plugin's options are global options, so inspection lists them in `globals` with no `scope`. One Application-owned declaration of each global option, no inheritance, no local option on a group, values winning over route names, and the key and spelling collision rules stand. It binds when that record is accepted.
- 2026-11-15: [ADR-0152](0152-routing-reads-a-groups-own-options-as-it-reads-a-parents-own-options.md), proposed, supersedes the provision this record carries from ADR-0003 through ADR-0024 that a group declares no local option, for the options core already accepts on a group, the author's and a lifecycle hook's. Routing reads them as a parent's own options, and a hook's reaches its plugin's middleware; an author's still reaches no action. One Application-owned declaration of each global option, no inheritance, and the collision rules stand. It binds when that record is accepted.
- 2026-12-05: **Binding scope.** The shared global-option rules carried forward from ADR-0003 (one Application-owned global table, no inheritance, collision rules) bind every implementation. The TypeScript fluent `globalOption()` signature, plugin-tuple typing, and `Register` `EnvironmentOf` bind TypeScript alone.
