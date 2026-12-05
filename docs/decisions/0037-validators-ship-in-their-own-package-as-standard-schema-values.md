---
type: adr
title: ADR-0037 - Validators ship in their own package as Standard Schema values
description: A new package, `@loomcli/validators`, ships a catalog of validator factories and `createValidator`. Each value is an ordinary Standard Schema value that publishes a sound input schema, so an author covers common input shapes without a schema library and core still cannot tell a catalog validator from a Zod schema.
status: accepted
binds: mixed
created: 2026-09-25
modified: 2026-12-05
---

# ADR-0037 - Validators ship in their own package as Standard Schema values

## Context

[ADR-0005](../../typescript/docs/decisions/0005-validation-delegates-to-standard-schema.md) keeps core free of any validator of its own: a value input accepts any Standard Schema value, and core calls the standard interface. That leaves every author who wants a typed port, a bounded integer, or a closed set of words to add a schema library or to write a Standard Schema object by hand. Both examples depend on Zod for exactly those cases.

[ADR-0030](0030-an-input-carries-its-json-schema-as-a-core-graph-fact.md) makes the JSON Schema a validator publishes a core graph fact, which help, the manifest, and later completion read. A validator that publishes no schema leaves the input's shape unknown to every projection.

## Decision

- **A catalog package.** `@loomcli/validators` ships validator factories. Each factory returns an ordinary Standard Schema value that validates, transforms, and publishes its input schema through `~standard.jsonSchema.input`. Core gains no validator and cannot tell a catalog validator from a schema library's value; a Zod schema stays accepted in the same `validate` slot for anything the catalog does not cover.
- **The admission rule.** A factory earns its slot by covering an input shape a command-line author would otherwise need a schema library for. The 0.5.0 catalog is `text`, `integer`, `number`, `port`, `oneOf`, `url`, `uuid`, `date`, and `path`.
- **One construction.** Every catalog factory is built with `createValidator`, which the package exports for an author's own validators. An author supplies a parse function and, optionally, the input schema to publish.
- **The soundness rule.** A published input schema is sound, not complete: every token the validator accepts satisfies it. It may be looser than the validator and never stricter, and a constraint that cannot be stated soundly is left out. Each catalog factory carries a test that fails when an accepted token breaks its published schema.
- **Messages.** A catalog message states the expectation in one plain sentence and never repeats the caller's token, because a rejected value may be a secret. Issues carry no code. A code enters only with a reader for it.
- **Faults at the call.** A factory argument that can never work, such as `min` above `max` or an empty `oneOf` list, throws a `DeclarationError` from the factory call under [ADR-0034](0034-a-declaration-fault-throws-at-the-earliest-point-that-knows-it.md).
- **The package.** The package declares `@loomcli/core` as a peer dependency and joins the synchronized release set of [ADR-0012](0012-synchronized-versions-from-manifests-and-owned-fragments.md). It is a library of values, not a plugin, so it is not a subpath of `@loomcli/plugins` under [ADR-0020](../../typescript/docs/decisions/0020-first-party-plugins-ship-in-one-package-as-subpaths.md).

The factory grammars, outputs, published schemas, and messages are the contract in the [validators reference](../libs/validators.md).

## Considered options

- **Validators in core.** Rejected. ADR-0005's reason holds: core stays free of a second validation vocabulary, and a growing catalog of values does not belong in the package every application loads.
- **A subpath of `@loomcli/plugins`.** Rejected. ADR-0020 describes that package as the plugin pack, and a validator is not a plugin.
- **A closed Loom constraint vocabulary on each validator.** Rejected under ADR-0030. The Standard JSON Schema channel already carries the shape every projection reads.
- **A combinator for multiple options and variadic arguments, and a composition utility.** Rejected. [ADR-0036](0036-each-value-passes-the-same-validator.md) runs the same validator on each of their values, so no combinator is needed, and composition waits for a use no factory option covers.

## Consequences

An application covers common input shapes with one small dependency, and help prints accepted values for a `oneOf` input with no authored line. The package must follow the soundness rule for every factory it adds, and each addition is a public contract.

The package joins the release set the way `@loomcli/plugins` did. It lands with `private: true`. The maintainer publishes a `0.0.0` placeholder to npm from a minimal manifest without `private`, since npm refuses to publish a private package, and binds the trusted publisher to it under [ADR-0016](0016-a-release-merge-publishes-through-one-idempotent-workflow.md). An ordinary pull request then removes `private` at the current synchronized version, and the next release cut publishes it with the other libraries. The release workflow reads only the versions the manifests carry, so the placeholder never enters a plan.

## Status

Accepted 2026-09-25 with the implementation. `@loomcli/validators` lands with `private: true` and ships the nine factories and `createValidator`. Each factory has a soundness test under a draft 2020-12 validator with format assertion, and textstat and jsonkit use the catalog in place of Zod.

## Changelog

- 2026-09-25: Proposed with the contract in the validators reference.
- 2026-09-25: Accepted with the implementation. The `url` protocols pattern leaves `-` unescaped, because `\-` outside a character class is a syntax error under the `u` flag a draft 2020-12 `pattern` is read with. `url` also rejects an absolute URI with an empty path, such as `mailto:`, because the published `format: 'uri'` refuses it and the soundness rule binds.
- 2026-09-25: The maintainer published the `0.0.0` placeholder and bound the trusted publisher. An ordinary pull request removes `private` at 0.4.0 and merges immediately before the 0.5.0 cut, as `@loomcli/plugins` did before 0.2.0. The release run on that merge fails its plan, because 0.4.0 is absent from the registry for the new library and its files changed after the 0.4.0 cut commit; nothing is published, and the cut's run publishes the library.
- 2026-09-28: [ADR-0048](0048-a-validator-package-declares-one-issue-code-per-sentence.md), proposed, supersedes the Messages clause that issues carry no code, with the reader that clause waited for. `@loomcli/validators` exports `issueCode`, each catalog sentence carries one namespaced code and the rule's settings as parameters, and an author reads them through `code.read(issue)` in an `InputError` override. `text()` requires `message` beside `pattern`, so the catalog prints no default pattern sentence. The rest of the clause stands: a catalog message states the expectation in one plain sentence and never repeats the caller's token, which [ADR-0047](0047-an-operator-message-says-what-went-wrong-and-what-to-do-instead.md) generalizes to core. It binds when ADR-0048 is accepted.
- 2026-09-28: ADR-0048 is accepted. The entry above binds as written.
- 2026-10-13: The catalog gains `dateTime()` and `duration()`, the two factories the 0.5.0 list left out, and the Host gains `timeZone`. `dateTime` reads an ISO 8601 or RFC 3339 date and time into a `Date`, an offset naming the instant and a zone-less token read in the `timeZone` setting or else `host.timeZone`, which process capture takes from `Intl` and so honours `TZ`; a time in a clock gap moves forward and one in an overlap takes the earlier instant, computed with `Intl.DateTimeFormat` because `Temporal` is not on every supported runtime. `duration` reads the span spellings of systemd.time(7), such as `90s`, `2 hours`, and `1 hour 30 min`, with whitespace allowed between a number and its unit and between parts, a bare number counting seconds, into milliseconds, with `min` and `max` in the same grammar. Units stay case-sensitive, a capital `M` is rejected under its own code because systemd reads it as months, and months and years are rejected because they have no fixed length. Both publish a `pattern`, since `format: 'date-time'` requires an offset the validator does not. `dateTime` accepts RFC 3339's `+05:00` and `Z` plus the hour-only `+05` that PostgreSQL prints and the compact `+0500`, each the same instant as its colon form, and its published pattern widens to admit exactly those spellings so it stays never stricter than the validator. No pipe or composition factory joins them: a use no factory option covers waits, and an author composes in their own `createValidator`. No clock field joins the Host, because nothing reads the current time. Each factory's failure sentences carry their own codes under ADR-0048.
- 2026-10-21: [ADR-0093](0093-a-value-that-bypasses-the-types-gets-no-rule.md), proposed, narrows Faults at the call to what a type cannot express. An empty `oneOf` list, this record's example, is a compile error under the tuple type, so it gets no rule, and neither do options that are not an object, a `oneOf` value that is empty or not a string, an empty or non-array `url` protocols list, or a bound that is not a number. A numeric bound stays finite, a `text()` length stays a whole number of 0 or more, and a validator value, its `~standard` props, and its published input schema are no longer copied or frozen.
- 2026-11-09: [ADR-0141](0141-a-validator-pipe-runs-a-first-validator-then-steps-that-read-its-output-and-publishes-the-first-validators-input-schema.md), proposed, narrows the considered option that rejects a combinator for multiple options and variadic arguments, and a composition utility: `pipe` composes a first validator with steps that read its output, and the combinator stays rejected under ADR-0036. It supersedes the 2026-10-13 sentence that no pipe or composition factory joins `dateTime` and `duration`. Each binds when ADR-0141 is accepted.
- 2026-11-09: [ADR-0142](0142-the-catalog-reads-byte-sizes-host-names-ip-addresses-cidr-blocks-key-value-pairs-and-email-addresses.md), proposed, adds six factories under the admission rule: `bytes`, `host`, `ip`, `cidr`, `keyValue`, and `email`, so the catalog holds seventeen. It binds when accepted.
- 2026-11-09: [ADR-0144](0144-date-and-time-validators-read-strftime-layouts-and-time-reads-a-time-of-day-as-milliseconds-since-midnight.md), proposed, adds `time()` under the admission rule and `layouts` to `date` and `dateTime`, so the catalog holds eighteen. It binds when accepted.
- 2026-12-05: **Binding scope.** Shared validator catalog admission criteria, grammars (including RFC 3339 and `systemd.time(7)`), JSON Schema soundness, and message rules bind every implementation. `@loomcli/validators` npm packaging, Standard Schema v1 (`createValidator`), and `Intl.DateTimeFormat`/`Temporal` runtime notes bind TypeScript alone.
