---
type: adr
title: ADR-0070 - The logging plugin writes one JSON record per event to a size-rotated file or stderr
description: The first-party logging plugin, @loomcli/plugins/logging, is an onLog hook that writes each log event as one JSON line, appended synchronously to a per-application file in the platform's state or log directory that rotates by size with numbered copies and no timer, or written to stderr for a system that captures logs. A failure to write the file goes to the author's onError, and is ignored without one.
status: accepted
binds: all
created: 2026-10-10
modified: 2026-11-19
---

# ADR-0070 - The logging plugin writes one JSON record per event to a size-rotated file or stderr

## Context

[ADR-0069](0069-core-hands-log-events-to-onlog-hooks-and-writes-no-log-record.md) makes core deliver log events and write nothing, so a record needs a plugin. The applications that asked for it run as supervised daemons and today keep a timestamped text log beside a rotation timer, because their supervisor held the file open and they could not rename it. Some deployments capture a process's stderr themselves, as journald, Docker, and log shippers do, and want records there instead of in a file. The record must also be readable by a machine, so that a later exporter to an OpenTelemetry collector translates it rather than parses prose.

## Decision

- **One plugin, one hook.** `logging(settings?)` at `@loomcli/plugins/logging` is an `onLog` hook and nothing else: no option, middleware, view, or slot. The author installs it and chooses, at the call, where records go and the lowest level written. A `fatal` event is never filtered by level.
- **One record format.** Each event is one line, the event as `JSON.stringify` writes it in a fixed key order, followed by a newline. The file and the console write the same bytes. A human-readable rendering is not part of logging.
- **The file by default.** Records go to `<app>.jsonl` in the platform's directory, read from the destination's `env` and `platform`: `$XDG_STATE_HOME/<app>/`, or `$HOME/.local/state/<app>/`, on Linux and other Unix systems, `$HOME/Library/Logs/<app>/` on macOS, and `%LOCALAPPDATA%\<app>\Logs\` on Windows, unverified under [ADR-0011](../../typescript/docs/decisions/0011-bun-first-workflow-with-a-portable-core.md). A `file` setting names another file inside that directory, an absolute path, or a path under `~/`, and never resolves against the working directory.
- **Synchronous appends.** Each record is appended with one write before the hook returns, so the record of a crash survives whatever follows it, and order needs no queue.
- **Rotation by size, with no timer.** Before a write that would pass `maxBytes`, 10 MB by default, the file becomes its first numbered copy, older copies shift up, the copy past `keep`, 5 by default, is deleted, and a new file starts. The process owns its file, so it renames rather than copying and truncating. The plugin takes no lock. Rotations that follow one another keep every record in the file or a copy, but two processes rotating one file at the same instant may each rotate it, and a rename of one can replace a copy the other just moved, so records in the copies can be lost early. Every line still lands whole.
- **The console as the author's choice.** `to: 'console'` writes records to the destination's stderr, never stdout, and writes nothing under `app.invoke`, whose stderr is `null`. It writes the full record, defect detail included, beside any failure encoder's line; the author who chose it chose that.
- **A failed write goes to the author.** When the directory cannot be resolved or created, or an append or a rename fails, the plugin calls the author's `onError` with a typed `LoggingError` naming the step, the path, the unset variable, and the runtime's cause, once for each failure, and the next record tries again. With no `onError` the failure is ignored and the run continues. Whether a process may continue unlogged has no single answer, so the author decides: ignore, count, alert, or end the process. An `onError` that throws throws from the plugin's hook, which [ADR-0069](0069-core-hands-log-events-to-onlog-hooks-and-writes-no-log-record.md) reports as a broken `onLog` hook.

## Considered options

- **Copy-and-truncate rotation on a daily timer.** Rejected. It exists for a file a supervisor holds open, which the plugin's own file is not, and core sets no timers.
- **Age-based rotation.** Deferred. Size bounds disk use, and a quiet daemon whose file never fills needs no rotation.
- **Asynchronous writes.** Deferred. They can lose the last records before a crash, which are the ones that matter; an asynchronous mode can come as a setting for a high-volume application.
- **A readable line on the console.** Rejected for logging. Log-capturing systems parse JSON lines, and one format keeps one rule; a readable rendering belongs to whatever a verbose mode becomes.
- **Withholding defect detail or failure events from the console.** Rejected. The console destination exists for the deployments where that detail is read, and the author chooses it.
- **A lock file around rotation.** Rejected. Many processes of one application share its file, a daemon beside its own commands included, but two of them rarely reach `maxBytes` within the same few system calls at a useful size, the loss stays in the copies, and a lock brings a rule for the lock a crashed process leaves behind.
- **Failing the run, or warning on stderr, on a failed write.** Rejected. Whether a process may continue unlogged depends on the application, so neither is a default; a warning per run also has no natural scope in a long-lived process.

## Consequences

`@loomcli/plugins` gains a subpath. A daemon's log file is the plugin's, so a service unit that supervises the daemon redirects nothing into a log file. [ADR-0021](0021-every-rendered-byte-passes-through-one-registry-of-replaceable-views.md) and [ADR-0064](0064-a-failure-class-declares-a-failure-code-and-a-plugin-encodes-the-failure-form-by-media-type.md) carry dated entries for the console's records, which are not rendered bytes and not failure text, and [ADR-0063](0063-the-mcp-plugin-serves-opted-in-commands-as-tools.md) for MCP's stderr.

## Status

Accepted in 0.11.0.

## Changelog

- 2026-10-10: Proposed with the contract.
- 2026-10-10: Narrowed rotation's promise: two processes rotating one file at the same instant may lose records from the copies, and every line still lands whole. A lock file was rejected.
- 2026-10-12: [ADR-0071](0071-an-installation-record-per-application-says-how-it-was-installed-and-what-its-installers-wrote.md), proposed, moves the default directory onto core's `applicationDirectory`, which computes the same table. A `HOME`, `XDG_STATE_HOME`, or `LOCALAPPDATA` that is empty or not an absolute path counts as unset, so a relative `HOME` is `unresolved-directory` instead of resolving against the working directory, and a `file` under `~/` follows the same rule for `HOME` and `USERPROFILE`.
- 2026-10-19: [ADR-0090](0090-an-operators-v-or-q-settles-the-runs-verbosity-right-after-graph-build.md), proposed, settles the verbose mode this record defers to: `out.debug` and `out.trace` write for the operator and never render a log event, so a readable console rendering of log events has no home there. The console destination stays JSON lines. It binds when accepted.
- 2026-10-20: [ADR-0100](0100-acceptance-plans-live-beside-the-tests.md), proposed, removes the `%LOCALAPPDATA%\<app>\Logs\` default directory and the `USERPROFILE` home for a `~/` file, because no CI job runs Windows. Windows resolves the directory from `XDG_STATE_HOME` and `HOME` as other platforms do. It binds when that record is accepted.
- 2026-10-21: [ADR-0093](0093-a-value-that-bypasses-the-types-gets-no-rule.md), proposed, removes the plugin's settings checks, and `keep: 0` now means no copies: before a write that would pass `maxBytes`, the plugin deletes the file and a new one starts, as logrotate's `rotate 0` does, in place of renaming it to a first copy. A negative or fractional `keep` gets no rule.
- 2026-10-24: [ADR-0107](0107-a-run-reads-the-process-through-one-process-handle.md), proposed, reads the home from the destination's `home`, the outermost run's `host.home`, in place of `HOME` in its `env`, for the default directory through `applicationDirectory` and for a `~/` file. `XDG_STATE_HOME` is still read from `env` and still wins when it is absolute, and an unresolved home is still `unresolved-directory` with the variable `HOME`. It binds when that record is accepted.
- 2026-11-16: [ADR-0165](0165-first-party-plugins-say-what-they-did-at-v-and-record-each-change-they-make-as-a-log-event.md), proposed, has the logging plugin write `Logging to <file>.` at `-v`, once per outermost run after the first record it appends to the file, and `Rotated <file>.` at `-vv` after each rotation, through the destination's new `out`, and neither with `to: 'console'`. The plugin records no log event of its own, and still writes nothing to the destination's `stderr` but records. It binds when that record is accepted.
- 2026-11-17: [ADR-0174](0174-v-shows-the-log-through-message-templates-and-out-keeps-what-the-operator-is-told.md), proposed, supersedes the rejection of a readable line on the console: core shows each log event as a readable log line at `-v`, and the plugin's console destination stays JSON lines with its record bytes unchanged. The plugin logs `Logging to {path}.` and `Rotated {path}.` through the destination's new `log`, whose events reach every other hook and never the plugin's own, so its file never holds them. It binds when that record is accepted.
- 2026-11-18: [ADR-0177](0177-one-logging-installation-writes-to-several-destinations.md), proposed, narrows the choice of one file or console per installation: one hook accepts an ordered list of destinations, each with its own level and each file with its own path, rotation, and `onError`. The existing single-destination settings remain a shorthand. Every eligible destination writes the same record bytes, and the hook's own log events reach none of them. It binds when accepted.
- 2026-11-18: [ADR-0178](0178-operators-control-log-files-and-levels-and-failures-name-the-runs-log.md), proposed, adds two variables named after the application that set the files' level and redirect the first file, a configurable failure hint that names the file and the run, and the plugin's own extension fact on the root Command with a resolver beside its descriptor. It binds when that record is accepted.
- 2026-11-18: [ADR-0179](0179-the-logging-plugin-emits-opentelemetry-records-through-the-authors-logger.md), proposed, narrows the rule that a failed write goes to `onError` to file destinations: an OpenTelemetry logging destination's `emit` that throws takes the ordinary failure path. The JSONL bytes are unchanged. It binds when that record is accepted.
- 2026-11-19: [ADR-0190](0190-a-log-events-writes-to-the-runs-stderr-keep-call-order-and-reach-the-stream-at-once-when-nothing-waits-ahead.md), proposed, narrows **Synchronous appends** for the console destination. Core carries the record through the run's stderr order, so it keeps call order with the run's log lines, warnings, and progress lines, and writes it in the hook's call only when nothing waits ahead of it on the run's stderr. Such a record still survives a crash that follows it. A record that waits behind earlier writes is lost with them to an abort, `SIGKILL`, or an out-of-memory crash, because those emit no `exit` event. The file destination is unchanged. It binds when that record is accepted.
