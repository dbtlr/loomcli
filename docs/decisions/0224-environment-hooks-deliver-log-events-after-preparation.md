---
type: adr
title: ADR-0224 - Core delivers environment hooks' log events after preparation
description: Core captures each environment hook's log events at the call and delivers them in order when preparation ends. The first event uses the same prepared environment as the rest of the run.
status: proposed
binds: all
created: 2026-12-13
modified: 2026-12-13
---

# ADR-0224 - Core delivers environment hooks' log events after preparation

## Context

With `NOTES_LOG_FILE=other.jsonl` in `.env`, the logging plugin should write the import itself to `other.jsonl` if its level admits the event. But [dotenv](../plugins/dotenv.md) logs the import before it returns the additions. At that point a log destination still sees the old environment. It can announce the default file at `-v` and put the first record there, then write the rest to `other.jsonl`.

Moving just the import message to a callback after the merge would leave the same problem for any plugin that logged before dotenv ran. [ADR-0178](0178-operators-control-log-files-and-levels-and-failures-name-the-runs-log.md) gives the operator control over every record of the run.

## Decision

During [environment preparation](../core/plugin-contract.md#environment-preparation), core captures each event when an `onEnvironment` hook calls `log`. The event keeps its original time, plugin identity and copy of the fields, with bound fields and redaction applied.

When preparation ends, core delivers those events in call order before continuing the run or reporting a failure. If a hook fails or the run is cancelled, the destination sees only the additions core has accepted. Cancellation ends the wait for delivery immediately. Core still awaits the current hook, whose later log calls now deliver synchronously. For each event, core shows the log line when verbosity calls for it, then calls the `onLog` hooks in installation order. A hook's own `out.warn` still writes at the time of the warning.

For events logged during environment preparation, this narrows **Before the hooks** and **The outermost run** in [ADR-0174](0174-v-shows-the-log-through-message-templates-and-out-keeps-what-the-operator-is-told.md). A direct warning can reach stderr before an earlier event's log line and console record. The deferred events keep their order relative to each other. Other calls, including a log destination's own calls during delivery, keep their synchronous delivery.

## Consequences

An environment hook cannot rely on an observer having run when its log call returns. Pending events occupy memory until preparation ends. If the process exits abruptly during preparation, it can lose those events. Once the logging plugin receives an event, it still appends each file record synchronously.

## Status

Proposed. The release PR that ships this behavior moves the record to accepted.
