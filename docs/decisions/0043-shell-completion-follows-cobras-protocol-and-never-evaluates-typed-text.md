---
type: adr
title: ADR-0043 - Shell completion follows Cobra's protocol and never evaluates typed text
description: The completion plugin prints Bash, Zsh, and Fish scripts ported from Cobra, and a hidden __complete Command answers them in Cobra's line protocol. Every eval is removed, so pressing Tab never runs typed text; an offered word is exact or omitted; the application name enters a script as data; and aliases, hidden members, and deprecated members are never offered.
status: accepted
binds: all
created: 2026-09-26
modified: 2026-10-13
---

# ADR-0043 - Shell completion follows Cobra's protocol and never evaluates typed text

## Context

Completion is the one place Loom writes code another program executes: a script the operator sources into an interactive shell. The script runs on every Tab, reads what the operator typed, calls the application, and inserts what the application answers. A mistake in that path runs code the operator never meant to run.

Loom's earlier design required a Loom-specific bridge that was lossless for newlines and control characters. The command-line ecosystem already has a standard for this job. Cobra, the Go framework behind kubectl, gh, docker, and helm, prints Bash, Zsh, and Fish scripts that call a hidden `__complete` command with the typed words. That command answers one word per line, with an optional tab and a description, and ends with a `:<n>` line. `<n>` is a bit-flag directive: `1` error, `2` no space, `4` no file completion, `8` filter by file extension, `16` directories only, and `32` keep order, with `0` meaning the shell's default, file completion included. Cobra's scripts have handled years of shell edge cases, such as Bash 3.2 on macOS with or without the bash-completion package. Cobra's Bash script builds its request as a string and runs it with `eval`, so a pasted line holding `$(...)` runs when the operator presses Tab.

## Decision

- **Cobra's protocol.** The plugin speaks Cobra's `__complete` line protocol and its directive numbers, and it invents no framing of its own.
- **Cobra's scripts, ported.** The Bash, Zsh, and Fish scripts are ported from Cobra, with Cobra's Apache-2.0 notice kept and the changes stated.
- **No evaluation.** Every `eval` is removed, and so is every construct that expands an operand, such as Bash's `compgen -W`, through which Cobra's Bash script filters words without descriptions. A script filters offered words by string comparison. A script calls the program with an argument array, so a typed word reaches the application as text and pressing Tab never runs it. Quoting is removed without evaluation, and no expansion is performed, so `~`, `$HOME`, and `$(…)` reach the application as the characters typed. The script offers nothing when it cannot read the word under the cursor without evaluating it.
- **Exact or omitted.** An offered word that holds a newline, a tab, or another control character is left out rather than cut, so completion never inserts a value other than the one the graph holds. This replaces the earlier corpus's lossless-framing requirement.
- **The name as data.** The application name enters a script only as a single-quoted string in its shell's own quoting rules, which differ in Fish, as a function identifier that encodes every character outside `A-Z`, `a-z`, and `0-9` by its code point, so two names never share one identifier, and in the Zsh `#compdef` comment as it is, since every accepted name is a portable name. Any accepted name therefore yields a safe script.
- **What is offered.** Canonical Command names, option spellings, and the values of a closed set in an input's schema. An alias is never offered and never rewritten, because an alias is unadvertised and resolving it is the router's job. A hidden or deprecated Command or option is never offered, and one typed in full still routes.
- **Print only.** The plugin prints scripts. Installing and uninstalling them, and PowerShell, are out of scope.

## Considered options

- **A NUL-terminated Loom bridge.** Rejected. It is lossless, but it is a protocol Loom would own alone, and the values it would preserve, a newline inside a closed-set value, cannot be typed at a prompt anyway.
- **Cobra's scripts unchanged.** Rejected. Pressing Tab would run a pasted `$(...)` in Bash, `compgen -W` would expand an offered value such as `$(touch f)`, and the scripts would put the application name into shell source as it is.
- **Cobra's truncation of a word at its first newline.** Rejected. It inserts a value the validator may reject; leaving the word out inserts nothing wrong.
- **Offering aliases, or offering an alias when no canonical name matches.** Rejected. The menu would advertise a synonym as a name.
- **Scripts written from scratch.** Rejected. Loom would own every shell edge case Cobra has already fixed.

## Consequences

The conformance tests drive the printed scripts in real Bash, Zsh, and Fish shells and hold command-injection sentinels in offered values, in typed words, and in an application name. They pin the removed `eval`, so a later sync from Cobra cannot bring it back without a failing test.

This record supersedes the clause of [ADR-0002](0002-command-graph-is-a-tree-with-hidden-aliases.md) that a completion consumer reads aliases, which ADR-0002 carries as a dated entry. No projection reads `aliases` now.

A word the shell cannot represent is not offered, and a value holding a line break is not completable. Expansions in earlier words are not performed, so a path written with `~` reaches the application unexpanded; completion reads it as structure alone, and the shell completes paths itself under directive `0`.

## Status

Accepted 2026-09-27 with the implementation. The completion plugin ships, and its conformance tests pass in real Bash, Zsh, and Fish shells under Node and Bun.

## Changelog

- 2026-09-26: Proposed with the shell completion contract.
- 2026-09-27: The application name, every Command name, and every alias are portable names, which `new Application()`, `new Command()`, and `alias()` enforce, so the Zsh `#compdef` comment always carries the name and the conditional this record and the contract stated is retired. The quoting, the identifier encoding, and the sentinel tests stay as defense in depth.
- 2026-09-27: Cobra registers its Bash script with `-o default` when `compopt` is missing, as on Bash 3.2, so an error there still falls through to file names. The ported script registers without it on such a Bash and completes file names itself with `compgen -f`, only when the directive allows files and no word was offered, so an error, a failed call, or an unclosed quote offers nothing on every Bash. With `compopt` the registration is Cobra's.
- 2026-09-27: The Fish script removes the quoting from the word under the cursor with `string unescape --style=script`, because Fish 3 reads no current token through `commandline -oct`. It still expands nothing, and the words before the cursor still come from `commandline -opc`.
- 2026-09-27: The answer's words under `value` carry the lead, such as `--format=`, so the scripts add no flag prefix of their own.
- 2026-09-27: Accepted with the implementation.
- 2026-09-27: A word whose first character is `~` is left out of the answer, because Bash 3.2 and Fish insert it unescaped and it would expand when the line runs. The Bash script also escapes a leading `~` in every word it inserts.
- 2026-09-27: Zsh's default Tab widget, `expand-or-complete`, expands a typed `$(…)` before any completion function runs, so in Zsh pressing Tab runs it whether or not the script is installed. The guarantee covers what the script does. Binding Tab to `complete-word`, with `bindkey '^I' complete-word`, avoids the expansion.
- 2026-09-27: The Bash script calls no `compgen -f` or `compgen -d`, because in a completion Bash 3.2 expands the directory part of their word, so a typed `$((x[$(…)]))/` ran. It lists file names by pathname expansion of the dequoted word with only a trailing `*` unquoted, and it never rewrites a typed `$HOME` or `~`. With several matches, each entry holds its word escaped, so the common prefix readline inserts is escaped text.
- 2026-09-27: The Zsh completion function is `_loom_<identifier>`, so no application name shadows a completion system function such as `_describe`. Each script generator throws a `DeclarationError` for a name outside the portable set, so a newline never reaches the `#compdef` line.
- 2026-09-27: The Bash script escapes every `~` in a word it inserts, not only a leading one, because Bash expands a `~` after `=` or `:` in a word shaped like an assignment when the line runs.
- 2026-10-13: [ADR-0078](0078-the-completion-plugin-installs-a-script-and-one-startup-line-per-shell.md), proposed, withdraws the print-only clause. The plugin adds `install`, `update`, and `uninstall`, which write each shell's script to a file and a startup line that loads it, and a PowerShell script ported from Cobra's with its `Invoke-Expression` removed, under every other rule of this record.
- 2026-11-16: [ADR-0168](0168-a-command-or-an-option-may-declare-a-visible-alias-that-every-listing-shows-beside-its-canonical-name.md), proposed, supersedes in part the clause that an alias is never offered, and the rejection of offering an alias when no canonical name matches, for a visible alias: a Command's or an option's visible alias is offered exactly when its member's canonical name does not match the prefix, with its member's description, in its member's place. An alias that is not visible is never offered, and no alias is ever rewritten. It binds when that record is accepted.
- 2026-11-18: [ADR-0180](0180-an-author-hints-an-inputs-completion-with-one-static-value-hint.md), proposed, narrows the **What is offered** clause and the consequence that the shell completes paths itself under directive `0`. An option or an argument may carry one static value hint: the answer then offers a hint's extensions under directive `8`, nothing under `16` or `4`, or, for an argument, the Commands its earlier words have reached, and, under `8` and `16`, the lead of a value attached to its option as the first word. Under `8` and `16` each script lists the paths the hint accepts itself, without evaluating anything, rather than leaving the shell its own file completion. It binds when that record is accepted.
- 2026-11-18: [ADR-0187](0187-an-author-supplies-an-inputs-completion-values-from-a-named-completer.md), proposed, narrows the **What is offered** clause: the offered words also include the values an author's named completer returns, under the same exact-or-omitted rule. The no-evaluation rule is unchanged, because a completer runs in the application's process.
