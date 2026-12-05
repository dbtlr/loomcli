---
type: adr
title: ADR-0047 - An operator message says what went wrong and what to do instead
description: Every operator message Loom ships names what went wrong and says what to do instead, leaves plugin-dependent pointers to hint lines, repeats no value it cannot vouch for, escapes what it repeats, bidirectional controls included, and quotes no text Loom did not write. A defect shows the operator one generic message, and an author fault that reaches a shipped application is classified as an operator message or a defect.
status: accepted
binds: all
created: 2026-09-28
modified: 2026-10-10
---

# ADR-0047 - An operator message says what went wrong and what to do instead

## Context

Most failure messages Loom ships already name what went wrong and say what to do instead: `Option "-f" can be supplied only once. Remove the repeated option.` Nothing states the rule, so the messages drift. The configuration plugin's `File "settings.json" is not valid JSON.` gives no next step, `Unknown command "nope".` loses its fix when a parent offers no candidates, and the formatter's `The value cannot be encoded as JSON: <reason>` prints whatever reason the JavaScript engine gave.

Two readers see these messages. The author sees a declaration fault while developing, under [ADR-0034](0034-a-declaration-fault-throws-at-the-earliest-point-that-knows-it.md). The operator runs the shipped application and cannot change its code. Some author faults still reach the operator: a default its validator rejects on the operator's machine, an out-of-range exit code on a failure class constructed only on a failure path, two copies of one package, and a plugin loader or `next()` fault. Today these print the author's diagnostic, which advises the operator to change code they do not own.

Some advice depends on what is installed. [ADR-0046](0046-a-failure-view-reads-where-the-run-was-and-plugins-add-hint-lines.md) gives plugins hint lines for it, so core's sentence does not have to guess whether `--help` or an `--explain` option exists.

A message can also carry text that works against the operator. A repeated value can be a secret. A repeated path can hold bidirectional controls that reorder the rest of the line on a terminal. A thrown cause can hold paths and values the operator never supplied, and it differs between Node.js and Bun.

## Decision

The rules are stated, with examples and the audit of the messages they change, in [Failure messages](../core/failures.md).

- **Two audiences.** An operator message is any message that runs after the application is built and shipped. An author message runs while the author develops: a declaration or build fault under ADR-0034. An author message never prints on a shipped application.
- **Two parts.** Every operator message Loom ships, from core, `@loomcli/plugins`, and `@loomcli/validators`, names what went wrong, with the specific input, file, position, or path, and says what to do instead, as an action or as what is accepted. For a rejected value the catalog's `Expected ...` sentence is the second part, because core prefixes the input's name.
- **Pointers are hints.** A pointer that depends on which plugins are installed, such as help, an explain option, or a suggestion, never appears in core's sentence. It arrives as an `onFailure` hint line, or, for a suggestion, in the sentence a plugin's own failure view writes. An application's own message may name its own Commands.
- **Candidates.** A routing error's candidates leave out a deprecated Command, as completion does under ADR-0043, and with no candidates the sentence still ends with its fix.
- **Repeating a value.** Core and the validator catalog never repeat an input's value, because they cannot know it is not a secret, and describe what is accepted instead. A plugin or an application may repeat a value of an input it owns when it knows the value is not a secret, such as a `--config` file path or a document path.
- **Escaping.** Everything a message repeats is escaped. Escaping for quoted diagnostic text also covers the bidirectional controls U+202A through U+202E and U+2066 through U+2069 and the marks U+200E, U+200F, and U+061C, through the public `escapeControlCharacters` and wherever a Loom failure message quotes raw text. Results output is untouched, and other format characters, such as a zero-width joiner or a soft hyphen, stay.
- **No leaks.** An operator message Loom ships never includes text Loom did not write: a thrown cause, an engine or Node.js reason, or a stack. The rule binds core, the plugins, and the catalog. An application owns its domain and decides for itself.
- **Defects.** A defect is a failure only the author can fix. The operator sees one generic, friendly message with no reason, class name, or code detail. The run exits 1, or keeps its cancellation code when the run was cancelled, under [ADR-0018](0018-one-run-signal-carries-cancellation-and-one-owner-brackets-process-signals.md). An author replaces it with `override(InternalError, view)` and adds a pointer through an `onFailure` hint. The author sees the detail in a separate author development view, whose contract, including how a run knows it is in development and the generic wording, is a later record's.
- **Leaked author faults.** An author fault that reaches a shipped application is classified: one the operator can fix becomes an operator message, and one only the author can fix is a defect. Moving a check earlier is separate work.

## Considered options

- **A lint or a runtime check on message text.** Rejected. No check can tell whether a sentence states a fix, and an application's messages are its own. The rule binds what Loom ships, and the examples model it for authors.
- **Advice in core's sentence, such as `Run with --help.`** Rejected. Core cannot know the help plugin is installed, and a pointer to an absent option is a wrong fix. Hints carry advice that depends on installation.
- **Repeat the rejected value, as many CLIs do.** Rejected for core and the catalog. A value can be a secret, and core cannot tell which inputs hold one. The owner of an input knows, so a plugin or an application may.
- **Pass an engine's reason through.** Rejected for Loom's own messages. The reason changes between runtimes and versions, can hold data the operator never supplied, and gives no step to take. An application may still pass a parser's reason when it locates the fault in the operator's own document.
- **Show a defect's detail to the operator.** Rejected. The operator cannot act on a stack or a class name, and the detail can expose the application's internals. The author needs it, so it moves to the author's development view.
- **Escape every format character.** Rejected. A zero-width joiner inside an emoji and a soft hyphen are ordinary text, and escaping them garbles names an operator typed.

## Consequences

The configuration plugin's four `--config` sentences and its warnings gain a next step, core's routing errors keep a fix with no candidates and stop listing a deprecated Command, the formatter drops the engine's reason, and the catalog's vague `path()` sentence and `text()` default pattern sentence go. A text change is not breaking, so these land as ordinary change fragments. The `text()` change is breaking under [ADR-0048](0048-a-validator-package-declares-one-issue-code-per-sentence.md), because it makes `message` required.

`escapeControlCharacters` escapes more characters, so a diagnostic that quotes a path with a right-to-left mark shows the mark's escape instead of reordering the line.

Core's `InternalError` default text keeps its current form until the author development view lands, and then becomes the generic defect message. [ADR-0007](0007-failures-are-public-classes-with-class-keyed-renderers.md) and [ADR-0046](0046-a-failure-view-reads-where-the-run-was-and-plugins-add-hint-lines.md) carry dated entries.

## Status

Proposed 2026-09-28. Accepted 2026-09-28 with the implementation: the audited messages in [Failure messages](../core/failures.md#failure-message-voice) ship with the rewritten text, core's default text opens every `UsageError` with the application name, `escapeControlCharacters` and core's quoted tokens escape the listed format characters, core's routing candidates leave out deprecated Commands, and the example applications' `fatal`, `warn`, and `FatalError` sentences end with their fix, under Node.js and Bun.

## Changelog

- 2026-09-28: Proposed with the failure message rules.
- 2026-09-28: The suggestions contract in [Suggestions](../plugins/suggestions.md) narrows the Pointers clause, edited above while this record is proposed: core's sentence still never names a suggestion, and a plugin's own override of the failure's view may state one as the fix, as the suggestions plugin does. The same contract adds an audit row: core's default text opens every `UsageError` with the application name and a colon in place of `Invalid input: `, the form operator-facing tools such as docker, heroku, and terraform use; `Invalid declaration: ` stays. Both bind when this record is accepted.
- 2026-09-28: Accepted; the audited messages ship with the rewritten text under Node.js and Bun, so the Pointers clause and the prefix row above bind. The text changes ship in the same change fragment as the breaking `text()` change, because a pull request carries one fragment; they stay non-breaking as the Consequences state. [ADR-0038](0038-a-configuration-source-warns-and-reports-input-problems-through-the-ordinary-channels.md), [ADR-0045](0045-a-failure-class-declares-its-exit-code.md), and [ADR-0048](0048-a-validator-package-declares-one-issue-code-per-sentence.md) also carry dated entries.
- 2026-09-29: The prefix row reaches every problem line. Core's default text opens each line of a `UsageError`'s message with the application name and a colon, so an `InputError` that reports two problems prints two prefixed lines; the hint lines an `onFailure` hook adds under them carry no prefix. The failure's `message` is unchanged, so an override reads the problems without the name.
- 2026-09-29: [ADR-0050](0050-a-packet-built-into-the-application-says-whether-it-is-in-development.md) and [ADR-0051](0051-a-developer-diagnostic-teaches-the-author-what-broke-and-how-to-fix-it.md), proposed, write the later record the Defects clause names. The generic wording is `<application>: Something went wrong.`, the status-phrase form web frameworks use for a 500, with no claim on the author's behalf. It is the one operator message with no next step, because a defect has none Loom can name. A packet built into the application decides whether a run is in development, where the author sees a Developer Diagnostic in place of the generic message. A `DeclarationError` that `run()` reports is a defect too, so the `Invalid declaration: ` prefix the 2026-09-28 entry kept goes. Both bind when accepted.
- 2026-09-30: [ADR-0050](0050-a-packet-built-into-the-application-says-whether-it-is-in-development.md) is accepted, so the entry above binds with ADR-0051.
- 2026-10-10: [ADR-0069](0069-core-hands-log-events-to-onlog-hooks-and-writes-no-log-record.md) and [ADR-0070](0070-the-logging-plugin-writes-one-json-record-per-event-to-a-size-rotated-file-or-stderr.md), proposed, carve log records out of operator messages. A defect's name, message, and stack reach a log event in both builds, and the logging plugin writes them to the file or the console its author chose. A log record is a record the author chose to keep, not a message Loom ships to the operator, so this record's No leaks rule and its rejection of a defect's detail bind every operator message as before, core's own stderr text included; a log record a logging plugin writes to stderr is not an operator message. Both bind when accepted.
- 2026-11-16: [ADR-0164](0164-looms-operator-messages-live-in-message-modules-and-a-voice-test-per-package-reads-them.md), proposed, gathers Loom's operator messages into internal message modules and adds a voice test per package that holds them to the banned words, the escaping rule, the No leaks rule, and gathering. It narrows the rejection of a check on message text above: a test of Loom's own repository checks Loom's own sentences for the rules a test can judge, while a lint rule or a runtime check stays rejected and the Two parts rule stays with review. It widens the binding of the Two parts clause and of the No leaks clause, each of which names core, the plugins, and the catalog, to `@loomcli/prompts` and the `loom` bin. It binds when accepted.
- 2026-11-16: [ADR-0164](0164-looms-operator-messages-live-in-message-modules-and-a-voice-test-per-package-reads-them.md), amended on the owner's ruling of 2026-11-16 (LM-534), qualifies the widening of the No leaks clause to the `loom` bin that the entry above states. The bin is a toolchain that runs other programs and the author's code, so it may relay what they said, such as git's report, Bun's build output, pnpm's output, a GitHub or registry response, a YAML parser's report, the plugin pack's judging of a skills folder, and the error the author's application module threw, each site pinned in the bin's voice test with its reason. Its own sentences never quote a Node.js or engine reason. It binds when ADR-0164 is accepted.

- 2026-11-17: [ADR-0174](0174-v-shows-the-log-through-message-templates-and-out-keeps-what-the-operator-is-told.md) narrows the No leaks clause for log lines: they are the record the operator asked for at `-v`, so an Error-shaped field may show its name and message, escaped onto one line, never its stack or cause. The log record keeps the full copy. It binds when ADR-0174 is accepted.
