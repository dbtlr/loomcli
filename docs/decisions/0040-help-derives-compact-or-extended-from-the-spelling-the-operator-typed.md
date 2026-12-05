---
type: adr
title: ADR-0040 - Help derives compact or extended from the spelling the operator typed
description: A middleware reads the spelling that supplied each of its own plugin's typed options, and help derives its variant from it, so -h prints a compact page and --help an extended page that adds details and examples. Core supplies no variant fact. This narrows the ADR-0032 clause that nothing publishes where a value came from.
status: accepted
binds: all
created: 2026-09-26
modified: 2026-10-30
---

# ADR-0040 - Help derives compact or extended from the spelling the operator typed

## Context

Help declares one Boolean option, `help`, with the short spelling `h`, and prints one page for both spellings, with the details and examples always present. Common command-line tools answer the two spellings differently: `-h` orients a reader who needs the syntax, and `--help` teaches. Loom's earlier help design made the same split and derived the variant in the help plugin from the spelling that selected the option, with core supplying no variant fact.

Core cannot support that today. The parser resolves each token to a spelling only to find the option, stores the option's value, and discards the spelling. [ADR-0032](0032-environment-and-configuration-map-into-options-through-one-core-input-source-stage.md) also holds that where a value came from is internal to core's failure messages and that nothing publishes it, and it defers the question of an environment binding on the help page to the contract that defines extended help.

## Decision

- **Spellings reach a middleware.** The middleware context gains `spellings`: for each of the plugin's own options that the invocation supplied as a token, the spelling that supplied it, such as `-h`, `--help`, or `--no-total`, without any attached value. A repeated option other than a multiple string option is already a usage error, so it has one spelling, and a multiple string option records its last. An option filled by the environment or the configuration source, or left to its default, has no entry. A plugin reads the spellings of its own options alone, as it reads their values under `options`.
- **The context, not the request.** `spellings` sits beside `options` because help renders while `request` is `null` under a held local fault, as `jsonkit select --bogus --help` does.
- **Help derives the variant.** `-h` selects the compact page, and every other case selects the extended page: `--help`, and an option supplied without a spelling. Core supplies no variant fact and knows nothing of help.
- **One view.** `HelpPage` gains `variant: 'compact' | 'extended'`, and `helpPage` stays the one declared view, so a replacement reads the variant and never reads spellings.
- **Compact orients.** The compact page is the extended page without the details and EXAMPLES blocks. It ends with a pointer to `--help` when the extended page holds something the compact page omits, and its hint to the children spells `-h`.
- **Extended teaches.** The extended page is the page help prints today.
- **Help teaches syntax.** Help prints no environment binding and no configuration binding on either page. A variable or a configuration file belongs to the documentation, such as a man page, and `inspect()` and the manifest already publish `env`.

## Considered options

- **Two options, a long-only `help` and a short-only `h`.** Rejected. It needs no core change, but it prints two rows for one request, puts a parser detail into the graph and the manifest as two options, and departs from the tools operators already know.
- **Spellings on `Request`.** Rejected. `request` is `null` under a held local fault, which is where help must still render.
- **Core resolves a variant fact for help.** Rejected. Core would carry a help concept, and a replacement help plugin could not choose its own mapping.
- **Spellings for every option in scope.** Rejected. A plugin has no need to read how the operator typed the application's options, and the narrower grant keeps the ADR-0032 principle for everything a plugin does not own.
- **Two declared views, one per variant.** Rejected. They would share nearly all of their layout, and an application that replaces help would replace both.
- **An ENVIRONMENT block on the extended page.** Rejected. It turns help into documentation, and a row for a Boolean that can only be switched off needs a sentence per polarity to stay true.
- **Configuration bindings on the extended page.** Rejected for the same reason.
- **A description on the help option that advertises both spellings.** Rejected as not worth the change to every page.

## Consequences

`MiddlewareContext` gains one read-only member and `HelpPage` gains one, so an existing middleware and an existing help replacement compile unchanged. `-h` prints fewer lines, and `--help` prints what it printed before. That is an output change, not a breaking change.

The ADR-0032 clause that nothing publishes provenance now reads as: nothing publishes which tier supplied a value, except that a middleware sees the spellings of its own plugin's typed options, which a fill never has. A fill stays an alternative to giving the option: help treats a fill as `--help`. The action, the request, and the graph still cannot tell which tier supplied a value.

This answers one part of the question [ADR-0028](0028-plugins-run-code-at-lifecycle-hooks-and-middleware-reads-the-request.md) left open, how facts about the request beyond the parsed values reach a middleware, for one fact. How request facts reach actions stays open.

## Status

Accepted 2026-09-26 with the implementation. Core records the spelling of each option it parses and hands each middleware the frozen spellings of its own plugin's options alone, and help's acceptance proves the compact and extended pages under Node and Bun.

## Changelog

- 2026-09-26: Proposed with the help variants contract.
- 2026-09-26: Accepted with the implementation.
- 2026-10-03: [ADR-0055](0055-an-invocation-routes-on-global-options-then-parses-the-routed-commands-words-against-one-table.md), proposed, makes a plugin's options global options whose values reach every middleware's `options`. `spellings` keeps this record's scope: the spellings of the plugin's own declared options alone, whatever its activation, and the rejected option of spellings for every option in scope keeps its ruling. A value letter whose value is attached records its spelling alone, so `-n5` records `-n`, and an occurrence that faulted records none. It binds when that record is accepted.
- 2026-10-05: The existing action facts left open above are settled in the dated addendum to [ADR-0028](0028-plugins-run-code-at-lifecycle-hooks-and-middleware-reads-the-request.md). Actions read typed input values, the graph, and the routed Command without input-source or token-spelling metadata. Middleware retains the spellings of its own plugin options alone. Derived context contributions remain a separate deferred capability, and the source-transparency rule above stands.
- 2026-10-05: [ADR-0059](0059-a-command-runs-by-name-through-invoke.md), proposed, adds the invocation by name, which types no spelling. A value it lowers is recorded in a middleware's `spellings` under the option's reported spelling, so help renders the extended page for `help: true`. This record's rule is unchanged for every run that argv spells. It binds when ADR-0059 is accepted.
- 2026-10-06: [ADR-0064](0064-a-failure-class-declares-a-failure-code-and-a-plugin-encodes-the-failure-form-by-media-type.md), proposed, widens what a middleware reads of its own plugin. The middleware context gains `ownOptions`: the validated value of each option the plugin declared, the local options its `onCommandAttach` hook declared included, whenever that option validated, even while core holds a fault for another input, a structural fault included, because core still validates a plugin's own options whose tokens parsed. The formatter reads `--format` there, so a held fault still knows the selection. `spellings` keeps this record's scope, and a middleware still reads nothing of another plugin's options beyond `options`. It binds when ADR-0064 is accepted.
- 2026-10-30: [ADR-0124](0124-help-prints-each-options-bound-variables-and-configuration-key-on-both-pages.md), proposed, supersedes "Help teaches syntax" and reverses the rejection of configuration bindings on the extended page: both pages print an option's bound variables as `env:` and its configuration key as `config:` in the option's fact parenthesis, names alone and never a value, so no sentence per polarity is needed, and `helpInput({ hideBindings: true })` removes both. The rejection of an ENVIRONMENT block stands, and every other rule here stands. It binds when that record is accepted.
- 2026-11-09: [ADR-0140](0140-the-help-plugin-attaches-a-help-command-on-opt-in.md), proposed, adds the help Command under `help({ command: true })`, a second request for a page that types no help option. It prints the extended page, the answer this record gives a request that names no variant, so this record's rule for the help option is unchanged. It binds when ADR-0140 is accepted.
- 2026-11-09: [ADR-0143](0143-a-help-page-ends-with-the-epilogs-of-the-routed-command-and-its-ancestors.md), proposed, narrows the clause that the compact page ends with its pointer to `--help`: the pointer is the compact page's last hint, and the epilogs, which both variants print, follow it. An epilog never causes the pointer, and the variant rule is unchanged. It binds when that record is accepted.
- 2026-11-16: [ADR-0162](0162-a-scalar-string-option-may-declare-that-its-last-occurrence-wins.md), proposed, narrows the clause that a repeated option other than a multiple string option is already a usage error, so it has one spelling: a plugin's option that declares `lastWins: true` may occur more than once, and `spellings` records the spelling of its last occurrence, the one that supplied the value.
