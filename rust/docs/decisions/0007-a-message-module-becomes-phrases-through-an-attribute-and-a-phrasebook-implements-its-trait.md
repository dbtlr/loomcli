---
type: adr
title: ADR-0007 - A message module becomes phrases through an attribute, and a phrasebook implements its trait
description: Each message module holds its sentences in an inline module that carries an attribute. The attribute turns each sentence into a phrase constructor of the same name and generates a trait whose methods a phrasebook implements, so the compiler checks every name and parameter type. Each crate declares its message registry once, and a phrasebook is typed by its package through a generated function for each module. Out, log, failures, hints, and issues take one conversion, MessageText. Core canonicalizes the locale with a hand-written parser and captured CLDR alias data. The voice test is a syn-based reader in an unpublished crate. This is the Rust form of the reference's ADR-0200 and ADR-0164; what an operator sees does not change.
status: accepted
binds: rust
created: 2026-12-01
modified: 2026-12-01
---

# ADR-0007 - A message module becomes phrases through an attribute, and a phrasebook implements its trait

## Context

The reference's [ADR-0200](../../../docs/decisions/0200-loom-says-its-own-sentences-in-the-operators-language-through-phrasebooks-the-localization-plugin-installs.md) has Loom say its own sentences in the operator's language. A sentence Loom says is a _phrase_: the sentence with its values and a lazily computed English text. A _phrasebook_ is one package's sentences in one language, and the localization plugin installs phrasebooks. [ADR-0164](../../../docs/decisions/0164-looms-operator-messages-live-in-message-modules-and-a-voice-test-per-package-reads-them.md) keeps every sentence in a message module and has a voice test per package read them. What an operator sees under both records binds this port. That includes the locale rule, the fallback to English for each sentence, the run's language as the locale's first subtag, which surfaces stay English, the composition of phrases, fixed labels, and no changed byte without the plugin.

The reference's mechanisms are TypeScript's own:

- Its registry, `MessagePackages`, is an interface that packages extend through declaration merging.
- `Phrase` and `Phrasebook` are nominal classes. A phrasebook is checked through TypeScript's excess-property and `strictFunctionTypes` checks.
- `Intl.getCanonicalLocales` canonicalizes the locale.
- The voice test is a JavaScript text scanner.

[ADR-0217](../../../docs/decisions/0217-parity-between-looms-implementations-is-the-operators-experience.md) makes the author API idiomatic to each language, so the port needs its own form for each.

The port keeps its sentences in 30 `messages.rs` files, each declared as `mod messages;` beside the code that uses it. They hold about 300 sentence functions returning `String` and about 125 `&str` constants, alongside private helpers and some functions of other shapes. Text reaches the operator by these routes:

- `Out` takes its text through `MessageArguments`, whose `Message` borrows a `&str`.
- `Log` takes a `&str` and fields that are copied to JSON at the call.
- A failure holds its message as a built `String`.
- An `on_failure` hook returns hints through `IntoHints`.
- An `Issue` holds a public `message: String`.

Nothing carries a phrase, and no dependency reads a locale.

## Decision

### Message modules and phrases

- **The file form.** A `messages.rs` holds its sentences in one inline module, `mod sentences { … }`, that carries `#[loomcli_core::messages(module = "<key>")]`. An attribute on `mod messages;` sees no file contents, and an inner attribute at the top of the file is unstable, so the sentences sit one level in. The attribute's output replaces the inline module and adds the generated items beside it in `messages.rs`. So `messages.rs` holds its `use` items at file level, and the attribute opens the inline module with `#[allow(unused_imports)] use super::*;`, which the author does not write: the sentences and the generated items then resolve every name in the same scope. In a crate that declares a registry, a `messages.rs` holds only `use` items and the one attributed module, so no sentence sits outside it, untranslatable. The key is the module key ADR-0200 gives: the name of the concept module that holds the file, such as `failures`, or `common` for a crate's top-level `messages.rs`. The attribute is a proc macro in `loomcli-derive`, which `loomcli-core` re-exports.
- **What a sentence is.** In the inline module, a sentence is an item with a `pub(…)` visibility: a `fn` that returns `String`, or a `const` of type `&str`. A private item is a helper the module keeps, as ADR-0200 lets a module keep an unexported helper. The attribute rejects a `pub(…)` item of any other shape inside the module, the reference's `export-shape` check made a compile error. The voice test's registry check holds the rest of the file to `use` items. A function that composes phrasing for other modules or for a Developer Diagnostic, and that no translation shows on its own, goes in a _wording module_, `wording.rs`, in the same concept module, as ADR-0200 states.
- **Constructors keep the sentence's name.** For each sentence `fn`, the attribute generates a constructor in `messages.rs` with the same name, visibility, and parameters. The constructor returns a `Phrase`. The one change is that a `&str` parameter takes `impl Into<MessageText>`, so a phrase can stand there, as ADR-0200's composition requires. For each sentence `const`, it generates a `const` of the same name whose type is `Phrase`. The English bodies stay private to the generated code. Code outside the message module therefore makes phrases and cannot call an English body directly. This is the reference's `message-import` check, made a compile error. Inside the inline module, a sentence that calls another sentence or a helper reaches its English body, as an export that calls another export does in the reference.
- **Parameter types.** A sentence's parameters are drawn from a closed list:
  - `&str` and `String`
  - `Option<&str>` and `Option<String>`
  - `&Path`, `PathBuf`, and `Option<&Path>`
  - `&[String]`, `&[&str]`, and `Vec<String>`
  - integers, floats, `bool`, and `char`, which can also be wrapped in `Option`
  - a type the package exports that is `Clone + Send + Sync + 'static`, taken by value or by reference. An `Option` of such a type is taken by value.

  The phrase stores a `&str` value as a `MessageText`, so a nested phrase stays a phrase, and every other value in owned form (`Option<String>`, `PathBuf`, `Vec<String>`, or the value itself). It lends the declared form back to the English body or a phrasebook method. `Phrase::text()` passes each nested phrase's English text. Where core renders for a person, it renders each nested phrase first in the run's language, with its own fallback, and passes the result to the outer sentence's phrasebook method, or to its English body when no phrasebook holds the outer sentence. A frame no phrasebook holds can therefore carry a localized issue, as ADR-0200's composition states. The attribute rejects any other parameter shape: a borrowed struct with a lifetime, a `&dyn` value, or a tuple slice. A package type a sentence takes is exported from the crate's public surface, so a translator outside the crate can name it. A type that lacks the bounds fails to compile in the generated code. A type that is not public raises `private_interfaces`, and one that is public but unreachable raises `unnameable_types`, which LM-662 enables in the workspace lints, so `-D warnings` fails either.
- **A phrase.** `Phrase` is `Clone + Send + Sync + 'static`, so it can live in a failure and cross tasks. It knows its package, module key, and sentence name, for rendering and for `Debug`, and they are part of no output.
  - A constant phrase is `const`-constructible. It holds its English text, a `&'static str`, and no interior mutability.
  - A phrase made by a constructor holds its values behind an `Arc` and computes its English text on its first `Phrase::text()`, keeping it in a `OnceLock` inside the `Arc`. Making one runs no sentence body.
  - `Phrase` does not implement `Display`, so `format!` cannot silently take the English text where the phrase should render in the run's language.
  - `Phrase::replace_value(&self, from, to) -> Option<Phrase>` returns a copy with the first value equal to `from`, a phrase or text, replaced by `to`, or `None` when no value is `from`, as the reference's `replaceValue` does.

### The registry and phrasebooks

- **One declaration per crate.** A crate declares its registry once, at its root:

  ```rust
  loomcli_core::message_registry!("loomcli-core", {
      failures => failures::messages,
      inputs => inputs::messages,
  });
  ```

  - The package name is the crate name.
  - Each entry names a module key and the path of its message module. An entry may carry attributes, so `#[cfg(feature = "help")] help => help::messages` follows a feature-gated module.
  - Generated `loomcli-plugins` phrasebook methods follow each sentence's Cargo feature gates, so a crate that overrides a method must enable the features that expose it.
  - The declaration generates the public marker type `crate::Messages`. It also generates a public module `crate::phrasebooks` that re-exports each entry's trait under its key in upper camel case, such as `loomcli_core::phrasebooks::Failures`, and its module function under the key, such as `loomcli_core::phrasebooks::failures`.
  - A key that differs from the attribute's names nothing and fails to compile.
  - Each listed message module is `pub(crate)`, so the root can re-export from it.
  - `message_registry!` is a proc macro in `loomcli-derive`, as the attribute is.

  This is how a community crate joins: it uses the same attribute and the same declaration in its own crate. `loomcli-core`, `loomcli-validators`, `loomcli-prompts`, and `loomcli-plugins` declare one. `loomcli-mcp` declares none, because its sentences are protocol text, which stays English under ADR-0200. `loomcli-testing` declares none either, because its sentences address the author in a test. A crate that declares no registry keeps its message modules as plain sentences, without the attribute.
- **The phrasebook trait.** For each message module, the attribute generates a trait, `Send + Sync + 'static`, with one method per sentence, named for the sentence in snake case. A `const` sentence `RUN_CANCELLED` is the method `run_cancelled`. Each method takes `&self` and the sentence's declared parameters, a constant taking none, and returns `Option<String>`, defaulting to `None`.
  - A translator implements the trait and overrides the sentences they translate. A misspelled sentence name fails to compile (E0407), and so does a wrong parameter type (E0053). The reference leaves a misspelled extra name unchecked when the sentences are declared apart; Rust has no such gap.
  - A `&str` parameter receives any nested phrase already rendered in the run's language.
  - A method receives its other values unescaped, as the English sentence does. It escapes each value exactly as the English body does, with its own language's quotation marks. For a path or URL the English body frames with `nowrap`, use `nowrap(&escape(&escape_control_characters(value)))` with the public functions from `loomcli_core`. Repeat as written what the English body repeats as written, such as an issue's sentence.
  - The trait is object-safe, so core holds it type-erased.
- **Why `Option<String>`.** Core needs to know whether a phrasebook holds a sentence. Under ADR-0200, the first phrasebook that holds a sentence renders it, and a sentence that no installed phrasebook holds falls back to English on its own. Rust cannot tell whether a default method was overridden, so `None` says "not held".
- **A phrasebook is typed by its package.** For each module, the attribute generates a module function: `phrasebooks::failures(impl Failures) -> PhrasebookModule<Messages>`, with `Messages` being the declaring crate's marker. `Phrasebook<P>` is one package's sentences in one language, as the glossary defines the term, and `.module()` takes only a `PhrasebookModule<P>`. A module of another package therefore fails to compile, and the package is inferred from the first module:

  ```rust
  let de_core = Phrasebook::new()
      .module(phrasebooks::failures(German))
      .module(phrasebooks::inputs(German));
  ```

  One translator type may implement several module traits, because each module function names its trait. No associated type or blanket impl is involved, so the form works in every crate under the orphan rule.
- **Breaking changes.** A sentence's name and parameter types are a public trait method. Renaming a sentence, or changing its parameters, changes a public trait, which semver treats as breaking, as ADR-0200 records for the reference. A module key names its trait and module function in `crate::phrasebooks`, so renaming a key, or moving a sentence to another module, is breaking too. Rewording the English body alone is not breaking.

### What takes text

- **One conversion.** `MessageText` is the text of a message: plain text, a phrase, or several lines.
  - It converts from `String`, any `&T` where `T: AsRef<str>` (what `Message` accepts today), `Phrase`, and `&Phrase`. `Message::new` takes `impl Into<MessageText>`.
  - `MessageText::lines(…)` takes one entry per line for a failure of several lines, as ADR-0200's list form does.
  - It is owned, so a borrowed write copies its text once. The name `Text` is not used, because `loomcli_validators::Text` is the text validator.
- **Where it is taken.** Every place that takes words a person reads takes `impl Into<MessageText>`:
  - `Out`'s lanes, through `Message`, which holds a `MessageText` and converts from any `T: Into<MessageText>`, so `out.info(&messages::saved(n))` keeps compiling.
  - `Log`'s levels, and `LogFields::phrase(name, phrase)` for a field the `-v` line renders in the run's language, while the event holds its English text.
  - The message parameter of core's failure classes.
  - Hints, through `IntoHints`.
  - `Issue::new`.
- **Issue codes.** `issue_code` takes `fn(&P) -> MessageText` in place of `fn(&P) -> String`, so a community validator crate localizes its issues with a phrase, as the reference's LM-592 allows. Existing declarations, the validators' catalog macro included, convert their result with `.into()`. The port is unpublished, so the break is internal.
- **What a plugin reads.** A hook or view that rebuilds Loom's text reads phrases on public surface, as ADR-0200 lists them:
  - `FailureFacts::lines() -> Option<&[MessageText]>` returns a failure's lines. It returns `None` when the failure keeps none, or when its message no longer reads their joined English text.
  - `Issue::phrase() -> Option<&Phrase>` returns an issue's phrase while its public `message` equals the phrase's English text.
  - `Phrase::replace_value` makes the replacement.

  `Issue` keeps its phrase in a private field that its equality ignores, so an issue with a phrase equals the same issue without one, as in the reference.
- **English stays English where a machine reads it.** These stay English, computed from each phrase's English text:
  - a failure's `message()` and an issue's `message`
  - a log event's message and fields
  - the failure form and failure codes
  - records and the manifest
  - the MCP protocol's own error text, and a tool result's `structuredContent`

  A failure and an issue keep their phrases beside the English text, and core renders them where it renders text for a person. A failed MCP tool call's `content` and `invoke`'s captured `messages` are rendered for a person, in the run's language, as ADR-0200 states.
- **Views and fixed labels.** `ViewContext::localize(&Phrase) -> String` renders a phrase in the run's language for a view. A failure view's context gives the failure's message rendered the same way. A fixed label, such as help's `USAGE`, a table or record label, or a key hint, is a `const` sentence in its package's message module, said through `localize` in the view that composes it, as ADR-0200 moves the reference's labels. A declared description is no label and stays as declared. In `loomcli-testing`, `ViewValues` gains a `localize` that a test may state; unstated, it returns the phrase's English text.
- **A phrasebook that panics.** A phrasebook method is the author's code. A panic in it propagates as any author callback's panic does in the port, under the Failures row of [the deviations](../deviations.md): core catches no panic in an action, a hook, or a view, so it catches none in a phrasebook either. ADR-0200 adds no guard for a throw, and the port adds none for a panic.

### The locale

- **The host.** `Host` gains `locale: String`, the canonical BCP 47 tag core resolves once per run, before environment preparation, as ADR-0200 states. The `ProcessHandle` trait gains `fn locale(&self) -> Option<&str>`, defaulting to `None`, so an embedding host supplies one and an existing handle compiles unchanged. `ProcessFields` and `MockFields` gain `locale`. A supplied locale goes through the same rule, and an empty one defers to the environment, as in the reference.
- **The resolver.** `loomcli_core::resolve_locale(&Env) -> String` reads the first of `LC_ALL`, `LC_MESSAGES`, and `LANG` that is set and not empty. It applies the reference's rules for `C` and `POSIX`, for the script and `@valencia` modifiers, and for codesets, then canonicalizes the tag.
- **Canonicalizing.** A hand-written parser reads the tag as a Unicode BCP 47 locale identifier, normalizes case, and orders variants. It then applies CLDR's alias data, so `iw_IL` reads `he-IL`, `deu` reads `de`, `tl` reads `fil`, and `sh_BA` reads `sr-Latn-BA`. That data covers language aliases, including those keyed by language and variant; script, region, and variant aliases, including a variant that becomes an extension; and the `-u-` and `-t-` key and value aliases. Where CLDR picks a region alias by the language and script, the captured data holds the result for each pair. A tag the parser refuses reads `en`, as a tag `Intl` refuses does.
- **The captured data.** The alias data is captured into `rust/` from the CLDR version the reference's runtime uses, CLDR 48 under Node 24, and names that version. A captured case file pins `Intl.getCanonicalLocales` output for every alias input and for POSIX-style values, and the reference resolver's tests are ported as cases. A divergence on a value a POSIX variable plausibly holds is a defect. No dependency is added.
- **Matching.** The run's language is the canonical tag's first subtag, as in the reference. A phrasebook key must be two or three lowercase letters that canonicalize to themselves. Any other key is the `@loomcli/core/phrasebook-language` declaration fault, whose sentence names the canonical language when the key has one, so `iw` is written `he`.

### Installing phrasebooks

- **The plugin contract.** `Plugin::phrasebooks(language, books)` adds phrasebooks for one language. `books` is one phrasebook or a tuple of them, as a plugin list is under [ADR-0005](0005-a-plugin-is-a-value-any-crate-exports.md). A second call for the same language appends. Within one language, the first phrasebook that holds a sentence wins. Across plugins, installation order wins, as in the reference.
- **The localization plugin.** `loomcli_plugins::localization::localization()`, behind the `localization` feature, takes `.language("de", (de_core, de_plugins))` for each language and contributes nothing else. Without it, no output byte changes.

### The voice test

- **The reader.** `loomcli-voice` is an unpublished crate (`publish = false`) at `rust/tools/voice`. It parses a crate's `src` with `syn`, reading the format strings of `format!`-family macros itself. It runs the reference's checks that the compiler does not already hold. The table gives each check's Rust site, under ADR-0164's rules. Inside the attributed module, export shape and message import are compile errors.

  | Check | Runs on | A site |
  | --- | --- | --- |
  | Banned words | every crate | A string literal, raw strings included, in a message or wording module. |
  | Escaping | every crate | A `{…}` placeholder in a format string in a message or wording module, whether an inline capture or a named or positional argument. It passes when its value is one of three things. The first is a call to an escaping helper: `quoted`, `escape_control_characters`, or a local binding of one that the crate's test names. The second is a call to a sentence, helper, or wording function of the crate. The third is a parameter of an integer or float type. |
  | Outside text | every crate | A call of a method named `message`, `source`, or `cause`, or a read of a field named `message`. In a message module, any such site fails. Elsewhere, a site is pinned with its reason. The `Display` of an error value has no syntactic site and is judged in review. |
  | Gathering | every crate | Outside a message or wording module, a string literal containing a space passed directly to a failure constructor, an `Out` call, a `Log` call, or a hint return. A failure constructor is an associated function of a type whose name ends in `Error`. An `Out` call is a method named `print`, `info`, `success`, `warn`, `error`, or `fatal` on a receiver other than a style or the log. A literal inside a nested call or an object-style builder argument does not count. A crate's test may name its own routes, as the reference's `VoiceSinks` does. |
  | Registry | a crate that declares one | Every `messages.rs` under `src` is listed in the declaration, holds the one attributed module, and holds nothing else but `use` items. |
- **Each crate's test.** Each crate's `tests/message_voice.rs` calls the reader. It pins each known exception for a check, a file, and a site's source text, with a reason and a count. A pin that matches no site fails, as in the reference.
- **The reader's own tests.** The 48 ordinary reader cases from the reference that apply to Rust are ported as tests of the reader, adapted to Rust source.

## Considered options

- **An attribute on `mod messages;`, or an inner attribute in the file.** Rejected. The first sees no file contents. The second is unstable.
- **A function-like macro wrapping each file's body.** Rejected. rustfmt does not format inside a macro invocation's braces.
- **An enum per message module, and a phrasebook as a `match`.** Rejected. A translator never writes the parameter types, and a wildcard arm silently swallows a sentence added later.
- **A phrasebook as a map of sentence names, checked by a test.** Rejected. It moves to a test what the types can check, against principle 7's order.
- **Trait methods that return `String`, defaulting to English.** Rejected. Core cannot tell an overridden method from a default, so it could not apply ADR-0200's rule that the first phrasebook holding a sentence wins.
- **The package as an associated type of each module trait.** Rejected. Associated type defaults are unstable, so every translator would state the package, and a wrong one compiles and silently leaves the module in English. A blanket impl that sets it fails the orphan rule outside core.
- **A phrasebook of any modules, with no package.** Rejected. The glossary's phrasebook is one package's sentences, and typing it by package turns a module from the wrong package into a compile error.
- **Constructors that take owned parameters.** Rejected. Every call site passing a `&Path` or a slice would change. Taking the declared forms and owning them inside keeps most call sites as they are.
- **Two methods for each text-taking call, one for text and one for a phrase.** Rejected. Principle 5 makes one job one operation.
- **`icu_locale` for canonicalizing.** Rejected. It adds several crates and baked data, and its CLDR version follows the crate's releases rather than the reference's runtime.
- **Syntax-only canonicalizing.** Rejected. An operator whose `LANG` uses an aliased code, such as `iw_IL`, would see English with a phrasebook for their language installed.
- **A port of the reference's text scanner, or a dylint lint.** Rejected. A text scanner must relex Rust's raw strings, lifetimes, and macros, and dylint needs a nightly toolchain beside the pinned one.

## Consequences

Localization (LM-662) and the voice tests (LM-663) build against this record. LM-662 is a large change. A probe of the record's first draft counted about 340 call sites of a sentence function and 128 uses of a sentence constant.

- **Call sites.** Taking the declared parameter forms keeps most constructor calls as written. A site that uses a sentence's result as a `String` (formatting it into a larger string, comparing it, or storing it in a `&'static str` field) changes. It either becomes a sentence of its own, or reads `Phrase::text()` where the result is English by contract.
- **Sentence moves**, as ADR-0200 lists the reference's:
  - About 40 sentences take a parameter outside the closed list (`&Names<'_>`, `&dyn Failure`, a borrowed builder, or a crate-private type). Each is rewritten to take plain values or a public type.
  - The 16 log templates that return a template and its fields become `const` sentences, and the call site builds the fields.
  - The six sentences that return `Option<String>` leave the choice to their caller.
  - A public function of any other shape moves to the code that uses it or to a wording module. So does a public helper that other modules call.
- **Compile-time checks.** Two of the reference's seven voice checks become compile errors in Rust, inside the attributed module, and the registry check holds the rest of each `messages.rs`.

## Status

Accepted on 2026-12-01 with LM-662, LM-689, and LM-663.
