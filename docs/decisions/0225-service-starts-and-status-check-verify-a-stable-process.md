---
type: adr
title: ADR-0225 - Service starts and status --check verify a stable process
description: The service plugin compares two manager readings three seconds apart before confirming a start or passing status --check. Ordinary status still reports immediately and exits 0 for every report.
status: accepted
binds: all
created: 2026-12-13
modified: 2026-12-17
---

# ADR-0225 - Service starts and status --check verify a stable process

## Context

A manager can accept a start even when the process exits almost immediately. With a simulated service that exits with code 1 after 200 milliseconds, both implementations printed `Started com.acme.notes.` and exited 0 without reading the unit. While the manager waited to retry, Linux reported `activating` and macOS reported `spawn scheduled`. Neither report told the operator the previous process had exited.

One reading can also catch the brief part of a crash loop when the process is running. A script needs a way to check stability, while existing callers rely on [ADR-0074](0074-the-service-plugin-supervises-one-user-unit-per-application-through-the-installation-record.md) giving exit 0 for every ordinary status report.

## Decision

- **Observe the process.** After the manager accepts an `install`, `start`, or `restart` start call, the plugin reads the unit, waits three seconds, then reads it again. A failed start can end the check early. A running process must remain running with no observed change of pid or restart count. A fresh launchd job can still be awaiting its first process when `bootstrap` returns. The [service contract](../plugins/service.md#the-start-window) specifies that case and how to compare incomplete readings.
- **Report the outcome.** On success, print `Started` or `Restarted` with the pid when known. An exit, a replacement process or an unconfirmed start fails with exit 1. Name the exit code when known and the manager command to inspect the unit. Leave the unit and its installation record in place.
- **Keep the timer in the plugin.** Each state read has the fixed five-second bound and cancellation behavior of [ADR-0126](0126-service-status-bounds-each-manager-read-at-five-seconds-and-reports-an-unknown-state-when-one-runs-out.md). This narrows the timing rules of ADR-0074 and ADR-0126 for observations after a start and the comparison under `status --check`. A check of a running service adds a three-second wait and a second bounded state read to ordinary status. Calls that change a unit, launchd's initial check for a loaded agent and its unload wait still have no deadline. The run signal cancels the wait and reads. Core and the process handle gain no timer.
- **Distinguish restart from activation.** Use systemd's `SubState`, `NRestarts`, `Result` and main process exit information, or launchd's state, run count and last exit information. Report a pending restart as `restarting` and a first activation as `activating`, both with `running` false. Expose the optional `restarts` and `lastExitCode` in the typed result and JSON, and include them in the text for a restarting service.
- **Make the check explicit.** Ordinary `status` takes one state reading and exits 0 for every report. With `--check`, a non-running first reading fails immediately. A running one must pass the same three-second comparison as a start. Report the last reading once, then fail with exit 1 if the check failed. A historical restart alone does not fail the check.

## Considered options

A one-second wait can miss a failure while an application loads its configuration. Five seconds catches more late exits but slows every successful check. Three seconds keeps the check shorter than the retry interval in the generated units. Comparing two readings catches a change of process even if the manager reports both processes as running. Polling every 250 milliseconds would add a dozen manager calls and verbose lines to each successful start.

Requiring zero restarts would reject a service that recovered long ago. launchd also counts explicit starts of a loaded agent. Comparing the two readings limits the check to what changed during the wait.

## Consequences

A successful check costs three seconds plus the manager calls. The check describes what the manager observed. It cannot establish application readiness, detect an unreported replacement, or predict an exit after the last read. A probe still supplies detail rows and does not decide the check.

## Status

Accepted in 0.21.0.

## Changelog

- 2026-12-17: [ADR-0239](0239-service-install-defers-activation-to-the-next-login-and-returns-an-extensible-result.md), proposed, narrows **Observe the process.** for `install`: an install on launchd with no login session activates nothing and runs no start window, and reports the activation `at-login`. Its successful start is reported in the typed `ServiceInstallResult` on stdout rather than as a `Started` line. It binds when ADR-0239 is accepted.
- 2026-12-17: [ADR-0237](0237-a-wait-goes-through-the-process-handle-and-a-mock-ends-it-at-once.md), proposed, narrows to deadlines **Keep the timer in the plugin.**, its sentence that core and the process handle gain no timer: the start window's three-second wait and launchd's unload poll wait through `host.wait`, so a mock ends them at once, while each state read's five-second limit stays the plugin's own timer. No setting changes the wait in a real run. Every other clause stands. It binds when that record is accepted.
