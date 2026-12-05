---
type: adr
title: ADR-0157 - Core writes every queued write at the process's exit and a shutdown's end
description: At the process's exit event and at a shutdown's end, SIGQUIT's included, core writes each live run's queued writes to the run's stdout and stderr synchronously, once per run, in the order they were queued, where it wrote only region frames before, so a message queued just before process.exit prints, with the patch-console plugin or without it. The flush uses the lane's existing flush seam and adds no host surface. A run that ends normally is unchanged, and a run with nothing queued at an end writes what it wrote there before.
status: accepted
binds: mixed
created: 2026-11-15
modified: 2026-12-05
---

# ADR-0157 - Core writes every queued write at the process's exit and a shutdown's end

## Context

A write through `out` is queued: the call returns before its bytes reach the stream, and core writes it once every write queued before it has been written. A run that ends normally waits for its queue. [ADR-0106](0106-a-signal-ends-the-process-within-one-bounded-shutdown.md) has core write the region frames still queued straight to the terminal at a shutdown's end, and core does the same at the process's own `exit` event, through the `flush` each run hands its signal lane. Neither end wrote any other queued write, so `out.error(message)` followed by `process.exit(1)` printed nothing.

The patch-console plugin of [ADR-0151](../../typescript/docs/decisions/0151-the-patch-console-plugin-routes-console-writes-above-the-live-regions-while-one-is-drawn.md) routes a dependency's console writes onto `out` while a region is drawn, so each joins that queue. Without a flush at the end, the plugin would turn a `console.error(message)` followed by `process.exit(1)`, which prints without the plugin, into a message that never prints, at the point an operator most needs it.

## Decision

- **Every queued write, at two ends.** At the process's `exit` event, from a `process.exit()` an action, a middleware, a hook, or a dependency calls, an uncaught exception, or the process's normal end, and at a shutdown's end, `SIGQUIT`'s included, core writes each live run's queued writes to the run's stdout and stderr synchronously, once per run, in the step that writes the queued region frames under ADR-0106, before the `onLiveRegions` hooks' `'closed'` call and the `onShutdown` handlers.
- **What is queued.** The rule covers every write core queues for the run, whatever issued it: a message, a rendered value, a result's rows already rendered, an `out.draw` frame, a region's frame, a failure report, a failure encoder's text, the console text the patch-console plugin routes, and an `onLog` hook's stderr when that stderr is the run's terminal stderr, which is when core carries it through the run's queue. An `onLog` hook's write to any other stderr goes straight to that stream, as a write that bypasses core does. So an author's `out.error(message)` followed by `process.exit(1)` prints without the plugin.
- **Where and in what order.** Each write goes to the stream it was queued for, in the order the writes were queued, on each stream and across both while they share one order. Each is written as its turn would have written it, so a message lands above the regions and the last frame stays below it.
- **No hook opens a span at the end.** The step calls no `onLiveRegions` hook while it writes. A frame it writes while no span is open, such as a region's first frame queued just before the end, opens none, and a span already open stays open until the step's last bytes, after which core calls `'closed'` once. A hook acquires nothing while the process ends.
- **What does not change.** A run that ends normally is unchanged, and a run with nothing queued at an end writes, byte for byte, what it wrote there before.
- **What is not promised.** A write the stream refuses is dropped, a write queued after the step is not part of it, and a write the step wrote sends nothing when its turn comes. A write that bypasses core keeps no order against the queued ones, and an end that is neither an `exit` event nor a shutdown's end writes nothing.
- **No new host surface.** The seam is the one region frames already use: the signal lane calls each live run's `flush` at a shutdown's end and at the `exit` event, before the hooks and the handlers, and a stream's `write` hands bytes to it in the call. The flush writes more of the run's queue through that member, so `LaneRun`, `ProcessHandle`, and `SignalSource` keep their shapes.

[At the process's end](../core/output.md#at-the-processs-end) carries the contract.

## Considered options

- **Accept the loss at an early end and state it.** Rejected. The patch-console plugin would print less than the unpatched console at the point an operator most needs the message, an error a dependency reports just before it exits, and the same loss already cut off a message an author queued through `out` without the plugin.
- **A flush of the plugin's own.** Rejected. The plugin has no synchronous path for a text that sits in core's queue, and writing its text straight to the stream would skip the rendering policy and the order among the run's writes. The flush belongs to the queue's owner, and it serves every write, not the plugin's alone.
- **Write only the stderr messages, or only the routed ones.** Rejected. A stdout message that shares stderr's order, or an author's own message, would still be cut off, and the order among the queued writes and the last frame would no longer be the order they were queued in.
- **Call `'drawn'` for a first frame the step writes.** Rejected. The process is ending, so nothing a hook starts at that call could protect the frame, and a hook would acquire something only for `'closed'` to release it in the same step.
- **A synchronous write member on the process handle.** Not needed. A stream's `write` already takes the bytes in the call, which is what the frames' flush relies on, so the handle gains nothing.

## Consequences

- An application, with the patch-console plugin or without it, prints a message it queued just before the process ends, where it printed nothing before.
- The bytes the step hands to a stream are still the runtime's to deliver, so the patched console matches the unpatched one at `process.exit()` on Node alone. On Node a `console.log` larger than a pipe's buffer, followed at once by `process.exit()`, is cut short on a stdout pipe with the plugin and without it. On Bun, with stdout a pipe, a write still queued at `process.exit()` that is larger than the pipe's buffer is cut short, where Bun's own console writes the pipe in full, so there a long routed text can print less than the unpatched console prints.
- ADR-0106's terminal users clause writes only the region frames still queued at a shutdown's end; this record widens it to every queued write and has the process's `exit` event write the same. ADR-0106 carries a dated entry.
- A `mockProcess` never calls its `exit` listeners, so a test of the exit event in its own process calls the listener core adds to the mock's signal source, as core's shutdown tests read the listeners it adds; `@loomcli/testing` gains nothing.

## Status

Accepted in 0.19.0.

## Changelog

- 2026-11-15: Proposed with the patch-console plugin's contract (LM-390), whose routed console writes join core's write queue. It widens ADR-0106's terminal users clause, which carries a dated entry.
- 2026-11-16: [ADR-0163](0163-a-semantic-method-takes-a-stream-of-text-and-shows-each-chunk-as-it-arrives.md), proposed, lets each semantic method take an async iterable of its message's text and adds to what is queued: the text an open streamed message has received and core has not yet written, which an end writes in its step, at the place the message's last write took, as the iterable's end would write it, with the one closing line break. Text the iterable has not yielded is not queued. It binds when that record is accepted.
- 2026-11-19: [ADR-0190](0190-a-log-events-writes-to-the-runs-stderr-keep-call-order-and-reach-the-stream-at-once-when-nothing-waits-ahead.md), proposed, supersedes the **What is queued** clause's rule that core carries an `onLog` hook's stderr through the run's queue only when it is the run's terminal stderr: a hook's write to the run's stderr joins the run's stderr order on a terminal and off one, as core's log line at `-v` does. Each reaches the stream in the call when nothing waits ahead of it, and waits behind the earlier writes otherwise. Once an end has written the run's queue, each goes straight to the stream after whatever was queued since, so a shutdown handler's record prints. A hook's write to any other stderr still goes straight to that stream. It binds when that record is accepted.
- 2026-12-05: **Binding scope.** Shared flushing of queued writes on process exit and shutdown end binds every implementation. Node's `process` `exit` event, `mockProcess` exit listeners, and Node-vs-Bun pipe-buffer truncation notes bind TypeScript alone.
