---
type: adr
title: ADR-0007 - A message module becomes phrases through an attribute, and a phrasebook implements its trait
description: Each message module carries an attribute that turns its sentences into phrase constructors and generates a trait whose methods a phrasebook implements, so the compiler checks every name and parameter type. Each crate declares its message package once, and a phrasebook is typed by that package. Out, log, failures, hints, and issues take one conversion, MessageText. Core canonicalizes the locale with a hand-written parser and captured CLDR alias tables. The voice test is a syn-based reader in an unpublished crate. This is the Rust form of the reference's ADR-0200 and ADR-0164; what an operator sees does not change.
status: proposed
created: 2026-12-01
modified: 2026-12-01
---

# ADR-0007 - A message module becomes phrases through an attribute, and a phrasebook implements its trait

## Context

The reference's [ADR-0200](../../../docs/decisions/0200-loom-says-its-own-sentences-in-the-operators-language-through-phrasebooks-the-localization-plugin-installs.md) has Loom say its own sentences in the operator's language. A sentence Loom says is a _phrase_: the sentence with its values and a lazily computed English text. A _phrasebook_ is one package's sentences in one language, and the localization plugin installs phrasebooks. [ADR-0164](../../../docs/decisions/0164-looms-operator-messages-live-in-message-modules-and-a-voice-test-per-package-reads-them.md) keeps every sentence in a message module and has a voice test per package that reads them. What an operator sees under both records binds this port: the locale rule, the fallback to English for each sentence, the run's language as the locale's first subtag, English on every surface a machine reads, and no changed byte without the plugin.

The reference's mechanisms are TypeScript's own. Its registry, `MessagePackages`, is an interface that packages extend through declaration merging. `Phrase` and `Phrasebook` are nominal classes, and a phrasebook is checked through excess-property and `strictFunctionTypes` checks. The locale is canonicalized by `Intl.getCanonicalLocales`, and the voice test is a JavaScript text scanner. [ADR-0217](../../../docs/decisions/0217-parity-between-looms-implementations-is-the-operators-experience.md) makes the author API idiomatic to each language, so the port needs its own form for each.

The port today keeps about 460 sentences in 31 `messages.rs` files, each a `fn` that returns a `String` or a `const`. `Out` takes its text through `MessageArguments`, `Log` takes `&str`, a failure holds its message as a built `String`, an `on_failure` hook returns hints through `IntoHints`, and an `Issue` holds its `message` as a `String`. Nothing carries a phrase, and no dependency reads a locale.

## Decision

### Message modules and phrases

- **The attribute.** A message module carries `#[loomcli_core::messages(module = "<key>")]`. The key is the module key ADR-0200 gives it: the name of the concept module that holds it, such as `failures`, or `common` for a crate's top-level `messages.rs`. The attribute is a proc macro in `loomcli-derive`, which `loomcli-core` re-exports.
- **Sentences keep their bodies and names.** Each sentence stays a `fn` of the values it repeats that returns `String`, or a `const` of type `&str`, with its English body unchanged. The attribute keeps each body private to the generated code, and generates a constructor of the same name, visibility, and parameters that returns a `Phrase`. So a call site `messages::unknown_command(token, candidates)` keeps its spelling and now makes a phrase, and code outside the message module cannot call the English body directly. This is the reference's `message-import` check, enforced by the compiler.
- **Shape is checked at compile time.** The attribute rejects an item in a message module that is not a sentence: a `fn` that does not return `String`, a `const` that is not `&str`, or any other item. This is the reference's `export-shape` check, enforced by the macro. Helpers that the module keeps private, or phrasing that other sentences or a Developer Diagnostic compose, go in a _wording module_, `wording.rs`, beside it, as ADR-0200 states.
- **A phrase owns its values.** `Phrase` is `Clone + Send + Sync + 'static`, so it can live in a failure and cross tasks. The constructor takes each parameter in an owned form: a `&str` parameter takes `impl Into<MessageText>`, so another phrase can stand in it, as under ADR-0200's composition; a `&[T]` parameter takes `Vec<T>`; and any other `&T` takes `T::Owned`. An owned parameter type passes as written. The attribute rejects a parameter type it cannot own.
- **Lazy English.** Making a phrase runs no sentence body. `Phrase::text()` computes the English text on its first read and keeps it in a `OnceLock`. `Phrase` does not implement `Display`, so `format!` cannot silently take the English text where the phrase should render in the run's language.
- **Identity.** A phrase knows its package, module key, and sentence name, for rendering and for `Debug`. They are not part of any output.

### The registry and phrasebooks

- **One declaration per crate.** A crate declares its message package once, at its root: `loomcli_core::message_package!("<package>", { <key> => <path>, … })`. The package name is the crate name, such as `loomcli-core`. The declaration lists every message module by key and path, and generates the public `crate::MessagePackage` marker type and a public `messages` module that re-exports each module's phrasebook trait under its key in upper camel case, such as `loomcli_core::messages::Failures`. This is the registry, and it is how a community crate joins: it uses the same attribute and the same declaration in its own crate.
- **The phrasebook trait.** For each message module, the attribute generates a trait with one method per sentence. Each method takes `&self` and the sentence's parameters as the English `fn` declares them, a constant taking none, and returns `Option<String>`. Every method has a default that returns `None`. A translator implements the trait and overrides the sentences they translate. A misspelt sentence name fails to compile (E0407), and so does a wrong parameter type (E0053). A `&str` parameter receives the nested phrase already rendered in the run's language. The reference's checks leave a misspelt extra name unchecked when the sentences are declared apart; Rust has no such gap.
- **Why `Option<String>`.** Core needs to know whether a phrasebook holds a sentence: ADR-0200 has the first phrasebook that holds it render it, and a sentence that no installed phrasebook holds falls back to English on its own. Rust cannot tell whether a default method was overridden, so `None` says "not held".
- **A phrasebook is typed by its package.** `Phrasebook<P>` is one package's sentences in one language, as the glossary defines the term. `Phrasebook::<loomcli_core::MessagePackage>::new()` takes `.module(impl)` for each module trait the translator implements, and a module trait of another package fails to compile, because each trait names its package's marker as an associated type. A translator implements each module trait on a type of their own, one type or several.
- **Breaking changes.** A sentence's name and parameter types are a public trait method. Renaming a sentence, or changing its parameters, changes a public trait, which semver treats as breaking, as ADR-0200 records for the reference. Rewording the English body alone is not breaking.

### What takes text

- **One conversion.** `MessageText` is the text of a message: plain text or a phrase. It converts from `&str`, `String`, `&String`, and `Phrase`, and it is owned, so `From<&str>` copies. Every place that takes words a person reads takes `impl Into<MessageText>`:
  - `Out`'s lanes, through `Message::new`, which `MessageArguments` already wraps;
  - `Log`'s levels, and a log field whose value is a phrase;
  - the constructors of core's failure classes, and the failure derive's message;
  - hints, through `IntoHints`;
  - `Issue::new`, and the message closure of `issue_code`, which may return a phrase so a community validator crate localizes its issues ([LM-592](../../../docs/decisions/0200-loom-says-its-own-sentences-in-the-operators-language-through-phrasebooks-the-localization-plugin-installs.md#changelog) in the reference).

  Existing calls that pass `&str` or `String` compile unchanged. The name `Text` is not used, because `loomcli_validators::Text` is the text validator.
- **English stays English where a machine reads it.** A failure's `message()`, an issue's `message`, a log event's message and fields, the failure form, failure codes, records, the manifest, and MCP text stay English, computed from each phrase's English text. A failure and an issue keep their phrases beside the English text, and core renders them where it renders text for a person.
- **Views.** `ViewContext::localize(&Phrase) -> String` renders a phrase in the run's language for a view, and a failure view's context gives the failure's message rendered the same way, as ADR-0200's `localize` and failure view context do.

### The locale

- **The host.** `Host` gains `locale: String`, the canonical BCP 47 tag core resolves once per run, before environment preparation, as ADR-0200 states. `MockFields` gains `.locale(tag)`, which goes through the same rule, and `ProcessFields` gains `locale`.
- **The resolver.** `loomcli_core::resolve_locale(&Env) -> String` reads the first of `LC_ALL`, `LC_MESSAGES`, and `LANG` that is set and not empty. It applies the reference's rules for `C` and `POSIX`, script and `@valencia` modifiers, and codesets, then canonicalizes the tag.
- **Canonicalizing.** A hand-written parser reads the tag as a Unicode BCP 47 locale identifier and normalizes case and subtag order. It then applies CLDR's language, script, region, and variant aliases, so `iw_IL` reads `he-IL`, `deu` reads `de`, `tl` reads `fil`, and `sh_BA` reads `sr-Latn-BA`. A tag the parser refuses reads `en`, as a tag `Intl` refuses does. The alias tables are captured into `rust/` from the CLDR version the reference's runtime uses, CLDR 48 under Node 24, and name that version. Where CLDR picks a region alias by the language, the captured table holds the result for each language. A captured case file pins `Intl.getCanonicalLocales` output for every alias the tables hold, and the reference resolver's tests are ported as cases. No dependency is added.
- **Matching.** The run's language is the canonical tag's first subtag, as in the reference. A phrasebook key that is not two or three lowercase letters is the `@loomcli/core/phrasebook-language` declaration fault.

### Installing phrasebooks

- **The plugin contract.** `Plugin::phrasebooks(language, books)` adds phrasebooks for one language, where `books` is one phrasebook or a tuple of them, as a plugin list is under [ADR-0005](0005-a-plugin-is-a-value-any-crate-exports.md). Within one call, the first phrasebook that holds a sentence wins. Across plugins, installation order wins, as in the reference.
- **The localization plugin.** `loomcli_plugins::localization::localization()`, behind the `localization` feature, takes `.language("de", (de_core, de_plugins))` once for each language and contributes nothing else. Without it, no output byte changes.

### The voice test

- **The reader.** `loomcli-voice`, an unpublished crate (`publish = false`) at `rust/tools/voice`, parses a crate's `src` with `syn` and runs the reference's checks that the compiler does not already hold: banned words, escaping, outside text, and gathering on every crate, and registry on a crate that declares a message package, which fails when a `messages.rs` under its `src` is missing from the declaration. Export shape and message import are enforced by the attribute. The reader reads string literals and `format!`-family macro arguments in message and wording modules, and failure constructors, `Out` and `Log` calls, and hint returns elsewhere.
- **Each crate's test.** Each crate's `tests/message_voice.rs` calls the reader and pins each known exception for a check, a file, and a site's source text, with a reason and a count. A pin that matches no site fails, as in the reference.
- **The reader's own tests.** The reference's reader cases, about 55, are ported as tests of the reader, adapted to Rust source.

## Considered options

- **An enum per message module, and a phrasebook as a `match`.** Rejected. A translator never writes the parameter types, and a wildcard arm silently swallows a sentence added later.
- **A phrasebook as a map of sentence names, checked by a test.** Rejected. It moves to a test what the types can check, against principle 7's order.
- **Trait methods that return `String`, defaulting to English.** Rejected. Core cannot tell an overridden method from a default, so it could not apply ADR-0200's rule that the first phrasebook holding a sentence wins.
- **A phrasebook of any modules, with no package.** Rejected. The glossary's phrasebook is one package's sentences, and typing it by package turns a module from the wrong package into a compile error.
- **Two methods for each text-taking call, one for text and one for a phrase.** Rejected. Principle 5 makes one job one operation.
- **`icu_locale` for canonicalizing.** Rejected. It adds several crates and baked data, and its CLDR version follows the crate's releases rather than the reference's runtime.
- **Syntax-only canonicalizing.** Rejected. An operator whose `LANG` uses an aliased code, such as `iw_IL`, would see English with a phrasebook for their language installed.
- **A port of the reference's text scanner, or a dylint lint.** Rejected. A text scanner must relex Rust's raw strings, lifetimes, and macros, and dylint needs a nightly toolchain beside the pinned one.

## Consequences

Localization (LM-662) and the voice tests (LM-663) build against this record. Most call sites of a sentence keep their spelling, because a constructor has the sentence's name and every text-taking call accepts a phrase. A call site that formats a sentence into a larger string becomes a sentence of its own or reads `Phrase::text()` where the result is English by contract. Two of the reference's seven voice checks become compile errors in Rust.

## Status

Proposed on 2026-12-01. It is accepted when LM-662 and LM-663 land the attribute, the registry, `MessageText`, the resolver, the plugin, and the reader.
