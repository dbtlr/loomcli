---
type: adr
title: ADR-0237 - A wait goes through the process handle, and a mock ends it at once
description: The process handle gains an optional wait and the host a wait that runs through it, cancelled by a signal the caller passes. The real handle waits on a timer; a mock ends each wait on the next turn by default, records it, and takes an option for real waits. The service plugin's start window and launchd unload poll wait through the host, so a test of a service costs no real time. Deadlines stay on timers. It supersedes in part ADR-0107's clause that timers stay outside the handle, and narrows the no-timer sentences of ADR-0126, ADR-0225, and ADR-0227 to deadlines.
status: proposed
binds: mixed
created: 2026-12-17
modified: 2026-12-17
---

# ADR-0237 - A wait goes through the process handle, and a mock ends it at once

## Context

[ADR-0225](0225-service-starts-and-status-check-verify-a-stable-process.md) has the service plugin read a started unit, wait three seconds, and read it again. The wait is the plugin's own timer, and [ADR-0107](0107-a-run-reads-the-process-through-one-process-handle.md) keeps timers outside the process handle, so a mock does not seal it. Under `mockProcess` every `service install`, `start`, and `restart` therefore takes three real seconds, and launchd's unload wait polls every 250 real milliseconds. An author's test that installs a service twice runs past Vitest's default five-second timeout, and one consumer's suite spent about 18 extra seconds in one file.

A test runner's fake timers can skip the wait, and Loom's own service tests do. They fake every timer in the test process, not only the plugin's wait: the five-second read limit, the application's own timers, and, under Bun's runner, the clock. Under an automatic advance, a fake manager that does real asynchronous work can lose the race with the read limit and fail as a false timeout. Bun's runner has no automatic advance, so a test loops by hand, and each author has to find and keep the runner's options.

## Decision

- **A wait is a process effect.** A wait pauses the run's own work for a length of time, as the service plugin's start window and unload poll do. A deadline, a time limit that races other work, such as the read limit or a `SIGKILL` escalation, is not a wait. The process handle receives each wait a run makes through the host, as it receives each child program, and a mock decides how a wait ends, as it scripts each child program.
- **The host's wait.** The host gains a wait, which runs through the run's handle, or through a real timer when the handle has none, so a handle built without one compiles and runs unchanged. It is cancelled by a signal the caller passes, normally the run's; without one it runs its full length. A wait the signal cancels before its time has passed ends with the signal's cancellation, and so does a wait whose signal is already cancelled. The handle receives the wait either way, so a mock records it.
- **The real handle.** It waits on a real timer, which a cancellation clears, so a cancelled wait holds the process open no longer.
- **A mock ends a wait at once.** By default a mock ends each wait on the next turn of its runtime's scheduler, after the work already pending, whatever the wait's length, and records each wait's length, in the order the runs on it asked, so a test asserts that install waited three seconds once. A signal that cancels before that turn cancels the wait. An option makes the mock wait as the real handle does, for a test that needs real time to pass, and the mock records those waits too.
- **What waits through the host.** The service plugin's start window and launchd's unload poll wait through the host. Each state read's five-second limit stays on the plugin's own timer, because a deadline that ended at once would end every read. A first-party library that adds a wait uses the host's wait. No setting changes the length of a wait in a real run.
- **What stays outside.** Clocks, deadlines, randomness, the network, and the file system stay outside the handle as ADR-0107 states, except where a record already moved one onto an implementation's handle.
- **The TypeScript form.** `ProcessHandle` gains an optional `wait(milliseconds, options?)`, and `Host` an optional `wait(milliseconds, options?)` that core sets on every run's host. Both are optional because each is an input type a test may state whole, under [ADR-0137](../../typescript/docs/decisions/0137-a-published-export-is-public-and-its-tag-says-whether-it-is-an-input-type-or-an-output-type.md), as `runtime` and `locale` are. Code calls `host.wait?.(ms, { signal })`, which under a test's stated host without `wait` waits not at all. `options.signal` is an `AbortSignal`, and a cancelled wait rejects with its `reason`. `processHandle` takes no `wait`. `mockProcess` ends a wait at the turn `setImmediate` ends, takes `waits: 'instant' | 'real'`, `'instant'` when omitted, and records each wait's milliseconds in `waited`.
- **The Rust form.** The `ProcessHandle` trait gains `wait(&self, duration: Duration)`, a future with a default that sleeps on Tokio's timer, which dropping it cancels. `Host::wait(&self, duration, signal: Option<&RunSignal>)` calls the handle's wait and returns `Result<(), Error>`: `Err` with the cancellation echo, as `RunSignal::throw_if_cancelled` returns, when the signal is cancelled first or already. The mock's default wait yields once to the Tokio scheduler, then ends. `MockFields::waits(Waits::Real)` makes it wait on Tokio's timer, as the trait's default does, and `MockProcess::waited()` returns each wait's `Duration`. The Rust handle keeps the clock it already has.

## Considered options

- **A documented fake-timer recipe.** Rejected. It changes no contract, but it fakes every timer in the test, including the read limit and the application's own timers, so a fake manager can lose the race with the read limit. Bun's runner needs a hand-written loop, and every author repeats the setup.
- **A fake-timer helper in `@loomcli/testing`, one per runner.** Rejected. It keeps the read-limit race, and it ties a runner-neutral package to each runner's timer API.
- **A start-window setting on the mock.** Rejected. It couples the process handle to one plugin and does nothing for the unload poll or a later wait.
- **The clock in the handle**, which ADR-0107 rejected. Still rejected. A wait does not need the time, and a mock that ended deadlines at once would end every bounded read. Only the wait moves onto the handle.
- **A required `wait` on the TypeScript handle or host.** Rejected. Both are input types, so a required member would break every hand-built handle and every unit test that states a host whole. A wait has an honest default, the real timer, and a stated host can sensibly lack one.

## Consequences

A test that installs, starts, or restarts a service through a mock spends no real time in the start window or the unload poll, under any runner, with no setup, and its fake managers race no read limit. The mock's record of waits lets a test assert each one. A test that relied on three real seconds passing asks the mock for real waits.

The handle, the host, and both testing packages gain a member in each implementation, each a feature. The [host reference](../core/host.md#waits), the [testing reference](../../typescript/docs/reference/testing.md#mockprocess), the [Rust guide](../../rust/docs/guide/application.md), and the [service contract](../plugins/service.md#the-start-window) document them.

This record supersedes in part ADR-0107's **What the handle leaves out.** clause, its words that timers stay outside the handle, and its considered option **The clock in the handle**, as it applies to a wait: a wait goes through the handle, and clocks and deadlines stay outside it. It narrows to deadlines ADR-0225's **Keep the timer in the plugin.** sentence that core and the process handle gain no timer, ADR-0126's **The timer is the plugin's.** sentence that core, the process handle, and `host.spawn` gain no timer, and ADR-0227's **No timers.** clause: a read limit and a `SIGKILL` escalation stay the caller's own timers, and a wait goes through the handle. The rest of each record stands. ADR-0107, ADR-0126, ADR-0225, and ADR-0227 carry dated entries.

## Status

Proposed. It moves to accepted in the release PR of the release that ships it.

## Changelog

- 2026-12-17: Proposed for waits through the process handle (LM-808). It supersedes in part ADR-0107's clause that timers stay outside the handle, and narrows to deadlines the no-timer sentences of ADR-0126, ADR-0225, and ADR-0227. ADR-0107, ADR-0126, ADR-0225, and ADR-0227 carry dated entries.
- 2026-12-17: **Binding scope.** A wait as a process effect through the handle and the host, a mock that ends each wait on the next turn and records it with an option for real waits, the line between a wait and a deadline, and the service plugin's waits bind every implementation. **The TypeScript form.** binds TypeScript alone, and **The Rust form.** binds Rust alone.
