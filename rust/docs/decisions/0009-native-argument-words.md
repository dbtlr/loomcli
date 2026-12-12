---
type: adr
title: ADR-0009 - Keep OS argument words until the input declares their meaning
description: The Rust host and parser carry OsString values. Path validators and content inputs use the original bytes. Text inputs require UTF-8.
status: accepted
binds: rust
created: 2026-12-12
modified: 2026-12-13
---

# ADR-0009 - Keep OS argument words until the input declares their meaning

## Context

On Unix, the byte sequences `62 61 64 FF` and `62 61 64 FE` can name different files.
Decoding either with replacement produces `bad�`, which can itself be a third file.
By the time a validator sees that string, it cannot recover which file the operator named.

## Decision

The real process reads `args_os`. The process handle, mock, host and supplied values retain
native words. The [one parser](0001-core-owns-its-parser-and-does-not-build-on-clap.md)
recognizes the usual spellings and splits attached values at their original byte boundaries.
An option's name says nothing about the type of its value.

This narrows the “one string” wording in [ADR-0003](0003-a-run-is-asynchronous-on-tokio.md). Validators remain synchronous.

The input declaration decides when to decode. `Validator::validate_os` accepts an `&OsStr`.
Its default requires UTF-8 and calls the text validator. An unvalidated string input
requires UTF-8 too. Invalid text gives an input error before dispatch. A literal U+FFFD
is valid. Help retains its usual precedence over held input errors.

The existing `path()` validator accepts a native word and returns a `PathBuf` with its usual
resolution and normalization. A validator pipe passes the original word to its first stage.
Content inputs open the native path, independently of how the action reads file contents.
A display spelling must never select a file. A text-only passthrough or external command
cannot forward a non-Unicode word and reports a usage error.

The completion command opts into native passthrough so an earlier filename cannot prevent completion of a later flag. The shell handles a non-Unicode prefix at the cursor. Unknown-command middleware receives the original words, even when the error message needs an escaped spelling.

## Alternatives

Rejecting every non-UTF-8 word at capture would exclude valid Unix paths. Dedicated
path builders would duplicate the choice already expressed by the validator. Retaining
a second, lossy argv would let an application accidentally read a different file.

## Consequences

A process handle implements `argv() -> Vec<OsString>`. Mock and real argument setters accept
text or native words. Raw supplied values carry `OsString` while validated text remains
`String`. Calls by name, JSON schemas and the hyphen grammar stay unchanged. See the
[application guide](../guide/application.md#native-paths).

## Changelog

- 2026-12-12. Accepted for the Rust implementation under its [input principle](../principles.md#2-preserve-the-operators-input).
- 2026-12-13. Clarified the native passthrough and unknown-command boundaries.
