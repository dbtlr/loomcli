---
type: adr
title: ADR-0006 - Absence is decided by the declaration, and invalid input never falls back to a default
description: An omitted optional value skips its schema unless it declares validateOmitted, a collection always runs its schema, presence rules live in validation, and a rejected value fails the invocation.
status: accepted
binds: all
created: 2026-09-07
modified: 2026-10-14
---

# ADR-0006 - Absence is decided by the declaration, and invalid input never falls back to a default

## Context

Defaults, omission, and rejection interact, and each framework picks a posture. Loom's posture is that the declaration decides absence and that an operator never receives a silently substituted value.

- An omitted optional scalar with no default is `undefined` and its schema is not called.
- A declared default is stated in the schema's input type and passes through the schema like a supplied value. Defaults are validated once, before any token is parsed, and are not cached across invocations.
- An optional scalar that declares a schema and no default may set `validateOmitted: true`. Core then calls the schema with `undefined` in the invocation phase, with the full validation context, so an omission rule such as "a file or piped stdin" lives in the schema. A returned issue is an ordinary input issue with exit 2, named by the spelling an operator would type.
- A multiple option or variadic argument always runs its schema, and omission is the validated output of `[]`. An empty tail is an accurate empty collection.
- A rejected value is an input error with exit 2 and no dispatch. A default never substitutes for invalid input.

## Considered options

- **Re-validating every default at invocation time.** Rejected. It would let `default: undefined` express the omission rule, but it changes default semantics for every declaration to serve one case. `validateOmitted` is opt-in per declaration.
- **Skipping the schema for an omitted collection.** Rejected. A transforming schema's declared output type would then be a lie for the omitted case, since the action would receive `[]` where the type promised the transformed shape.
- **Presence rules inside the action.** Rejected. An action that checks the terminal exits 1 after dispatch, where the same rule in validation exits 2 before it. The action streams from whichever source validation selected and reads no terminal fact of its own. `-` is an ordinary filename, not a stdin operand.
- **Lenient invalid input that falls back to the default and records the fallback as a queryable fact.** Rejected. It was the earlier specification's posture. An operator who typed a bad value must see the rejection, not a silently different run.

## Consequences

`validateOmitted` beside `required`, a default, `multiple`, `variadic`, a Boolean type, or no schema is a compile error and a declaration error. A schema's input type must accept `undefined` when the flag is set, the same way a declared default must satisfy the input type.

## Changelog

- 2026-09-24: [ADR-0032](0032-environment-and-configuration-map-into-options-through-one-core-input-source-stage.md), proposed, reads "omitted" in this record, for an option, as unfilled by every tier: argv, the environment, and the configuration source all left it unsupplied. A filled value is supplied, so it satisfies `required`, never triggers `validateOmitted`, and keeps a declared default from applying. The rule against lenient input extends to the new tiers: a filled value its schema rejects, or a Boolean variable outside the closed grammar, fails the invocation and never falls through to a lower tier or to the default. An empty variable is unset rather than invalid, so it does fall through. It binds when that record is accepted.
- 2026-09-25: [ADR-0036](0036-each-value-passes-the-same-validator.md), proposed, supersedes the bullet above on multiple options and variadic arguments and the two considered options it rests on. Their validator checks one value, so omission is `[]` with no validator call, and the output type stays honest because it describes one value. A presence rule over the whole list, such as "file arguments or piped stdin", moves to the action until a content-stream input can express it; the action throws `InputError`, so it still exits 2, after the middleware chain. It binds when that record is accepted; the scalar rules and `validateOmitted` are unchanged.
- 2026-09-25: [ADR-0036](0036-each-value-passes-the-same-validator.md) is accepted, so the clauses it supersedes no longer bind.
- 2026-10-14: [ADR-0081](0081-content-inputs-prepare-lazy-handles-and-one-command-claims-stdin.md), proposed, narrows the ordinary-filename reading of `-` and the validator-based presence and default rules for native content inputs. Content presence follows assembled sources, and content inputs reject defaults. It binds when accepted; every other clause remains unchanged.
- 2026-10-15: [ADR-0082](0082-an-action-asks-through-the-prompts-library-and-one-interaction-decision-governs-questions-and-conditional-requiredness.md), proposed, narrows the considered option that rejects presence rules inside the action. A question linked to a local option, asked while the run's interaction decision is off, reports that option's omission from the action with core's ordinary missing-input error and exit 2, built by `missingInputError`. Conditional requiredness, `required: 'non-interactive'`, keeps the rule in validation before dispatch wherever the author declares it. Every other rule here stands. It binds when that record is accepted.
- 2026-10-28: [ADR-0117](0117-a-configuration-value-its-validator-rejects-falls-back-and-validates-against-its-files-directory.md), proposed, narrows the rule that a default never substitutes for invalid input, for the configuration tier alone: a value the configuration source filled that the option's validator rejects is dropped, the option reads as unfilled by every tier, and core names the drop in one `out.debug` line. A value from argv or the environment that its validator rejects still fails the invocation, and every other rule here stands. It binds when that record is accepted.
