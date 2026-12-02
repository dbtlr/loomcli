---
type: adr
title: ADR-0008 - unsafe is forbidden outside one audited module of core
description: Every crate of the Rust workspace forbids unsafe code, except one private, Unix-only module of loomcli-core. That module holds a system call only when the operator contract needs it, no workspace dependency reaches it safely, and one comment states its soundness in full. It holds two: setsid in a detached child before exec, and giving SIGTSTP its default disposition for the moment the process stops. The home folder is read through nix, and the process environment is never written.
status: proposed
created: 2026-12-02
modified: 2026-12-02
---

# ADR-0008 - unsafe is forbidden outside one audited module of core

## Context

The workspace forbade `unsafe` with a lint and reached terminal and signal facilities through dependencies. No record stated the rule or its reason.

Four differences from the reference that an operator can see cited the ban as their reason:

- With `HOME` unset or relative, the home folder came from `/etc/passwd` alone, so a user from a directory service, and every ordinary macOS account, had none.
- A detached child stayed in the run's session and kept its controlling terminal.
- Once core had listened for `SIGTSTP`, every `SIGTSTP` stopped the process with `SIGSTOP`, so a shell reported the job as stopped by a signal.
- A published environment variable never reached the process environment.

Under [ADR-0217](../../../docs/decisions/0217-parity-between-looms-implementations-is-the-operators-experience.md), a ban the port chose is no reason for an operator to get something different. A Rust author expects the first three to work as the reference's do, so each is a defect.

A probe on the pinned toolchain, with `unsafe_code` forbidden, measured what reaches each call:

- `nix`, already a workspace dependency, reads the system's user database through a safe function.
- The standard library's `CommandExt::setsid` is unstable. The `process-wrap` crate, which the workspace does not use, wraps `setsid` safely.
- No safe function gives a signal back its default disposition: `signal-hook` keeps a registered handler and emulates a stop with `SIGSTOP`, and `nix` and `rustix` mark the call `unsafe`. One `sigaction` call that saves the handler and one that restores it stop the process with `SIGTSTP`, and the restored handler hears the next signal.
- `std::env::set_var` is `unsafe` because a write while another thread reads the environment is undefined behavior. No wrapper makes it sound in a threaded process.

## Decision

- **Every crate forbids `unsafe`, except one module.** A private, Unix-only module of `loomcli-core`, `host::sys`, is the only place in the workspace where `unsafe` code is allowed.
- **A call enters the module only when three things hold.** The operator contract needs it. No dependency already in the workspace reaches it safely. It is a system call whose soundness one comment above the block states in full.
- **The module holds two calls.** The first makes a detached child lead a new session: `setsid` runs in the child between fork and exec, and `setsid` is safe to call there. The second stops the process with a stop signal's own default action: it gives `SIGTSTP` its default disposition, raises the signal, and restores the saved handler when the process continues.
- **A third call amends this record.** Adding a call to the module is a decision, made here, not a change a task makes on its own.
- **A dependency comes first.** Where a workspace dependency reaches a call safely, the port uses it. The home folder is read through `nix`.
- **The process environment is never written.** Its soundness cannot be stated, so it fails the third condition. The difference stays a deviation in [docs/deviations.md](../deviations.md), and an author hands `host.env` to a library that reads the environment itself.
- **Lints hold the rule.** The workspace lint is `unsafe_code = "deny"`. Every crate root except `loomcli-core`'s carries `#![forbid(unsafe_code)]`, and core allows the lint on `host::sys` alone. `clippy::undocumented_unsafe_blocks` is denied, so every block carries its `SAFETY` comment.

## Considered options

- **Dependencies only, with the ban absolute.** Rejected. It adds `process-wrap` for one call and leaves the `SIGTSTP` difference, the one of the three an operator meets most often, with no fix.
- **The ban with no exception and no fix.** Rejected. Three defects would stay for a rule that no record gave a reason for.
- **A crate of its own for the calls.** Rejected. Two functions do not earn a crate that every release would publish, and a module under a crate-level `deny` is as easy to audit.

## Consequences

Loom's crates are no longer free of `unsafe`: an audit reads one module of two functions. When the standard library's `setsid` becomes stable, the first call leaves the module. A system facility that a later change needs follows the same order: a workspace dependency, then a call that meets the three conditions and amends this record, then a recorded deviation.

## Status

Proposed on 2026-12-02, ahead of the module. Until the module lands, the workspace lint still forbids `unsafe` everywhere, and the three differences are listed under "Defects owed a fix" in [docs/deviations.md](../deviations.md). The record is accepted with the change that adds the module.

## Changelog

- 2026-12-02: Proposed.
