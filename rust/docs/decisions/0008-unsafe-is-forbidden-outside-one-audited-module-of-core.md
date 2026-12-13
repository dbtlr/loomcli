---
type: adr
title: ADR-0008 - unsafe is forbidden outside one audited module of core
description: Every crate of the Rust workspace forbids unsafe code, except one private, Unix-only module of loomcli-core. That module holds a function only when the operator contract needs a system facility, no workspace dependency reaches it safely, and one comment states the block's soundness in full. It holds two - one makes a detached child lead a new session, and one stops the process with SIGTSTP's own default action. The home folder is read through nix, and the process environment is never written. For SIGTSTP it supersedes ADR-0003's statement that signal-hook's emulation stops the process as the reference does.
status: accepted
binds: rust
created: 2026-12-02
modified: 2026-12-13
---

# ADR-0008 - unsafe is forbidden outside one audited module of core

## Context

The workspace forbids `unsafe` with a lint and reaches terminal and signal facilities through dependencies. No record stated the rule.

Six rows of [docs/deviations.md](../deviations.md) cited the ban as their reason. Two are reached only by a probe and stay as they are: a process started with descriptor 0 closed, and two incompatible copies of core in one binary. Four are differences from the reference that an operator can see:

- With `HOME` unset or not absolute, the home folder comes from `/etc/passwd` alone, so a user from a directory service, and every ordinary macOS account, has none.
- A detached child stays in the run's session and keeps its controlling terminal.
- Once core has listened for `SIGTSTP`, every `SIGTSTP` stops the process with `SIGSTOP`. A shell reports the job as stopped by a signal, and a process in an orphaned process group, which `SIGTSTP` does not stop, is stopped.
- A published environment variable never reaches the process environment.

Under [ADR-0217](../../../docs/decisions/0217-parity-between-looms-implementations-is-the-operators-experience.md), a ban the port chose is no reason for an operator to get something different. A Rust author expects the first three to work as the reference's do, so each is a defect. The fourth is different: a Rust author does not expect a framework to write the process environment while other threads may read it, so it passes ADR-0217's test for a deviation.

A probe on the pinned toolchain, with `unsafe_code` forbidden, measured what reaches each facility:

- `nix`, already a workspace dependency, reads the system's user database through a safe function.
- `rustix` offers `setsid` as a safe function, but it must run in the child between fork and exec, and the only stable way to run code there is `CommandExt::pre_exec`, which is `unsafe`. The standard library's `CommandExt::setsid` is unstable. The `process-wrap` crate, which the workspace does not use, wraps the pair safely.
- No safe function gives a signal back its default disposition: `signal-hook` keeps a registered handler and emulates a stop with `SIGSTOP`, and `nix` and `rustix` mark `sigaction` `unsafe`. One `sigaction` call that saves the handler and one that restores it stop the process with `SIGTSTP`, and the restored handler hears the next signal.
- `std::env::set_var` is `unsafe` because a write while another thread reads the environment is undefined behavior. No wrapper makes it sound in a process with other threads.

## Decision

- **Every crate forbids `unsafe`, except one module.** A private, Unix-only module of `loomcli-core`, `host::sys`, is the only place in the workspace where `unsafe` code is allowed.
- **A function enters the module only when three things hold.** The operator contract needs a system facility. No dependency already in the workspace reaches it through safe functions alone. One comment above each `unsafe` block states its soundness in full.
- **The module holds two functions.** The first makes a detached child lead a new session: it registers `setsid` to run in the child between fork and exec, where `setsid` is safe to call. The second stops the process with a stop signal's own default action: it gives `SIGTSTP` its default disposition, raises the signal, and restores the saved handler when the raise returns. One stop runs at a time, from the save through the restore, so an overlapping stop never saves the default disposition as the handler to put back.
- **A third function amends this record.** Adding to the module is a decision made here, not a change a task makes on its own.
- **A dependency comes first.** Where a workspace dependency reaches a facility through safe functions, the port uses it. The home folder is read through `nix`.
- **The process environment is never written.** The difference is a deviation under ADR-0217, recorded in [docs/deviations.md](../deviations.md), and an author hands `host.env` to a library that reads the environment itself. The write could not enter the module in any case: its soundness cannot be stated.
- **Lints and review hold the rule.** The workspace lint is `unsafe_code = "deny"`, so `unsafe` fails every build target unless an attribute allows it. Each library crate's root except `loomcli-core`'s carries `#![forbid(unsafe_code)]`, which no attribute can lift. In core, `host::sys` carries the one `allow`, and review refuses any other. `clippy::undocumented_unsafe_blocks` is denied, so every block carries its `SAFETY` comment.

This record supersedes one statement of [ADR-0003](0003-a-run-is-asynchronous-on-tokio.md): that `signal-hook`'s default-action emulation stops the process "as the reference's re-raise does". For an ending signal the statement stands. For `SIGTSTP` the emulation differs from the reference, and the second function replaces it. The real process handle still registers its signals through `signal-hook`.

## Considered options

- **Dependencies only, with the ban absolute.** Rejected. It adds `process-wrap` for one facility and leaves the `SIGTSTP` difference, the one of the three an operator meets most often, with no fix.
- **The ban with no exception and no fix.** Rejected. Three defects would stay.
- **A crate of its own for the functions.** Rejected. Two functions do not earn a crate that every release would publish, and a module under a crate-level `deny` is as easy to audit.

## Consequences

Loom's crates are no longer free of `unsafe`: an audit reads one module of two functions. When the standard library's `setsid` becomes stable, the first function leaves the module.

A system facility that a later change needs follows the same order: a workspace dependency first, then a function that meets the three conditions and amends this record. A facility that neither reaches leaves a difference, and ADR-0217 judges it like any other. It stays a deviation where an operator gets the same experience, where the reference's way would surprise a Rust author, or where only a probe reaches it. Otherwise it is a defect. In either case, a difference that changes what an operator, an agent, or an author gets is brought to the project's maintainers. A missing safe function is never itself the reason for a deviation.

## Status

Accepted on 2026-12-02 with the change that adds the module, `crates/loomcli-core/src/host/sys.rs`. That change sets the lints, and removes the detached-session and `SIGTSTP` differences from "Defects owed a fix" in [docs/deviations.md](../deviations.md); the home folder difference went earlier, through `nix`, with no function in the module.

## Changelog

- 2026-12-02: Proposed.
- 2026-12-02: Accepted with the module.
- 2026-12-13: [ADR-0227](../../../docs/decisions/0227-an-attached-child-program-can-lead-a-process-group-name-its-ending-signal-and-take-piped-stdin.md), proposed, gives the first function, `lead_new_session`, a second caller: an attached child started with `SpawnOptions::process_group()`. No function enters the module, and its soundness comment is unchanged. The group is signalled through `rustix::process::kill_process_group`, a safe function. It binds when that record is accepted.
