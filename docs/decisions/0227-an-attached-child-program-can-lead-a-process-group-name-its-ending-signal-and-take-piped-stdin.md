---
type: adr
title: ADR-0227 - An attached child program can lead a process group, name its ending signal, and take piped stdin
description: Three additions to the spawn contract. processGroup true on an attached spawn starts the child in a session and process group of its own with its streams still connected, and kill() and an abort of the spawn's signal then signal the whole group; the type forbids it with stdin inherit, and terminal keys no longer reach the child. ChildExit's exited kind gains signal, the name of the signal that ended the child, or undefined, while code stays 128 plus its number. stdin pipe, exclusive with input, gives the Child a stdin with write and end, whose promises never reject. The mock's ProgramCall gains processGroup and streamed stdin and output, an ending signal is the abort reason of the call's signal, and an answer may name a signal. None of it is breaking. It extends ADR-0107's Child programs clause, narrows ADR-0215's clause that an abandoned child stays in the application's own process group and replaces its mock's empty abandoned exit, and gives the first function of Rust's ADR-0008 a second caller.
status: accepted
binds: mixed
created: 2026-12-13
modified: 2026-12-17
---

# ADR-0227 - An attached child program can lead a process group, name its ending signal, and take piped stdin

## Context

[ADR-0107](0107-a-run-reads-the-process-through-one-process-handle.md) makes `host.spawn` a run's one way to start a [child program](../glossary.md#compilation-and-invocation), and [the host reference](../core/host.md#child-programs) states its options. Three applications that run on Loom have hit the edges of that contract.

- **Signals reach the child alone.** An application runs `git fetch` through `host.spawn` with stdout and stderr captured, and at its deadline it sends `SIGTERM` and then `SIGKILL` through `child.kill`. Each signal reaches `git` alone. The helpers `git` starts, such as `git-remote-https` and `index-pack`, outlive the kill and keep the fetch's network and disk work going. Only a detached child leads a process group of its own today, and a detached child ignores every stream, so a caller cannot both capture a child's output and signal its group.
- **A signal's end reads as an exit.** `ChildExit`'s `exited` kind carries only `code`, which is the child's exit status, or 128 plus the number of the signal that ended it, as a shell reports. A child that exits with status 143 and a child that `SIGTERM` ended answer the same, so a caller that escalates to `SIGKILL` cannot tell whether its own signal ended the child.
- **Stdin is written once.** An attached child reads `input` whole and then the end of its stdin, or the run's own stdin under `stdin: 'inherit'`. A caller that speaks a per-line protocol with a child, writing a request, reading its answer from stdout, and writing the next, cannot do it through `host.spawn`. One application calls `Bun.spawn` in one file and turns off the `host-bypass` rule there, so the file starts a child that neither a mock nor the run's cancellation reaches.

Each is a gap in what Loom ships: `host.spawn` is the one way, and under [principle 1](../principles.md#1-loom-owns-what-it-ships-the-author-owns-what-they-write) an author who must reach past it to `node:child_process` has been given no lane.

Before writing this record, a probe on Linux 6.12 ran `node:child_process` `spawn` with `detached: true`, no `unref()`, and stdin, stdout, and stderr all piped, under Bun 1.4.5 and Node.js 24.24.0. On both runtimes:

- The child's process id was its process group id and its session id, so the child led a new session and a new process group.
- Its stdout and stderr were captured, and a line written to its stdin was read and answered.
- `process.kill(-pid, 'SIGTERM')` ended a grandchild the child had started in the background, and the child's `exit` event reported `code` `null` and `signal` `'SIGTERM'`.
- A child that ran `exit 130` reported `code` 130 and `signal` `null`.
- `SIGTSTP` sent to the new group left it running, with the state `Ss`: the group has no parent in its session, so it is an orphaned process group, and the kernel discards a stop signal with the default disposition sent to one; a child that handles `SIGTSTP` still receives it.

## Decision

### A process group of its own

- **The option.** An attached spawn takes `processGroup: true`. The child starts in a session and a process group of its own, as `setsid` makes it, with no controlling terminal. Its streams connect as any attached child's do: captured, ignored, piped to a `Writable`, or inherited, and the process waits for it. The real TypeScript handle starts it through `node:child_process` with `detached: true` and keeps its reference, so the child keeps the process alive as an attached child does. The Rust handle starts it through the first function of the audited `host::sys` module of [Rust's ADR-0008](../../rust/docs/decisions/0008-unsafe-is-forbidden-outside-one-audited-module-of-core.md), which a detached child already uses, so both implementations start the same session.
- **Signals reach the group.** On an attached child started with `processGroup: true`, `kill(signal)` and an abort of the spawn's `signal` always deliver the signal to the whole group, as `kill(-pid, signal)` does. There is no call that reaches the child alone. A child without `processGroup` takes each signal alone, as it does today.
- **When delivery stops.** Signal delivery stops when the runtime reports the child's own exit, the same moment that ends signalling for any attached child today. A member of the group that outlives the child takes no later `kill()` or abort. Once the runtime has reaped the child, its process id can name another process group when the last member ends, so Loom sends nothing more.
- **Not with `stdin: 'inherit'`.** A child in another session could read an inherited terminal descriptor, but no terminal key would reach it and it cannot open `/dev/tty`, so the type forbids `processGroup: true` together with `stdin: 'inherit'`. It allows `processGroup` with `input`, with `stdin: 'pipe'`, and with an omitted stdin, and with any output choice.
- **What the operator sees.** The terminal sends its keys' signals to its foreground process group, and the child is in another session:
  - Ctrl-C and Ctrl-\ at the terminal no longer reach the child. They reach the run, whose [shutdown](../core/signals.md#the-shutdown) aborts the run's `signal`. A caller that passes the run's `signal` to the spawn, as the reference's examples do, ends the group with `SIGTERM` when the operator presses Ctrl-C. A child spawned without the run's `signal` and never killed outlives a Ctrl-C.
  - A terminal hangup does not reach the child. The run's `SIGHUP` shutdown aborts the run's `signal` the same way.
  - Ctrl-Z stops the run and not the child. The group is orphaned, so the kernel discards a `SIGTSTP` with the default disposition sent to it, and `kill('SIGTSTP')` on the child does not stop it either; a child that handles `SIGTSTP` still receives it.
  - The child cannot open `/dev/tty`. A program that asks the operator there, such as `git` or `ssh` asking for a password, fails its question with its own error. A caller that needs such a question answered supplies the credential another way, or leaves `processGroup` off.
- **Abandoning a group child.** [ADR-0215](0215-a-caller-abandons-a-spawned-child-so-the-process-can-exit-without-it.md)'s `abandon()` releases a group child as it releases any attached child. Its clause that an abandoned child stays in the application's own process group, so a terminal Ctrl-C still reaches it, holds only for a child without `processGroup`: an abandoned group child stays in its own group, and no terminal key reaches it.

### The signal that ended the child

- **`signal` on `exited`.** `ChildExit`'s `exited` kind gains `signal`: the name of the signal that ended the child, such as `'SIGTERM'`, as the runtime reports it, or `undefined` for a child that exited on its own. It names any signal, one the child received from Loom, from another process, or from itself, so its type is `string`.
- **`code` stays.** `code` is still 128 plus the signal's number for a child a signal ended, as a shell reports, so code that reads `code` reads what it read before. A child that `SIGTERM` ended answers `{ kind: 'exited', code: 143, signal: 'SIGTERM' }`, and a child that exited with status 143 answers `{ kind: 'exited', code: 143, signal: undefined }`.
- **Every `exited` answer carries it.** It is set on an `exited` answer that `abandon()` settles because the runtime had already reported the child's exit. For a group child it names the signal that ended the child, not a member of its group.
- **Optional on the type.** `signal` is an optional member, `signal?: string | undefined`, so a hand-built process handle whose children answer without it compiles unchanged, as `runtime` and `locale` are optional on `ProcessHandle`. `processHandle()` and `mockProcess()` always set it on an `exited` answer.

### Piped stdin

- **The option.** An attached spawn takes `stdin: 'pipe'`. The child reads from a pipe the caller writes to while the child runs. The type allows `input`, `stdin: 'pipe'`, or `stdin: 'inherit'`, at most one. Core passes `stdin: 'pipe'` to the handle unchanged, under every door, because it involves none of the run's streams.
- **The handle.** A child started with `stdin: 'pipe'` has `child.stdin`, a `ChildStdin`:

  ```ts sketch
  interface ChildStdin {
    write(chunk: string | Uint8Array): Promise<void>; // a string is written as UTF-8
    end(): Promise<void>;
  }
  interface Child {
    readonly exited: Promise<ChildExit>;
    readonly stdin?: ChildStdin | undefined; // present when the spawn named stdin: 'pipe'
    abandon(): void;
    kill(signal?: ProcessSignal | 'SIGKILL'): void;
  }
  ```

  `child.stdin` is present exactly when the spawn named `stdin: 'pipe'` and the child is attached, a child that never started included. It is optional on `Child`, so a hand-built handle's children compile unchanged.
- **`write(chunk)`.** It resolves once the runtime has accepted the chunk for the pipe, so a caller that awaits each write never has more than one chunk queued, and chunks reach the child in call order. A write after the child has exited, after `abandon()`, or after `end()` does nothing and resolves. A write the child's pipe refuses because the child closed its stdin resolves too, and the chunk is dropped: a child that stops reading its stdin is no failure, as a child that exits before it reads all of its `input` is none. The promise never rejects.
- **`end()`.** It resolves once every accepted chunk is flushed and the pipe is closed, so the child reads the end of its stdin. On a child that has exited or been abandoned it resolves at once, and a second call resolves once the first has closed the pipe. It never rejects.
- **A call still pending.** A `write()` or `end()` still pending when the runtime reports the child's exit or its failed start, or when the caller calls `abandon()`, resolves then and drops its unaccepted bytes. On a child that never started, `write()` and `end()` do nothing and resolve at once.
- **Its own meaning.** Ending stdin sends no signal, and `kill()` and an abort of the spawn's `signal` neither write to nor end stdin. When the runtime reports the child's exit, the host closes its end of the pipe, and `abandon()` closes it as ADR-0215 closes any stdin pipe. `exited` does not wait for stdin to end: it settles after the child exits and its output streams close.

### Settled by precedent

- **Names.** The thing a run starts stays a child program, as the glossary names it, and the group it leads is its [process group](../glossary.md#compilation-and-invocation).
- **No Windows branch.** A process group is a POSIX facility. [ADR-0100](0100-acceptance-plans-live-beside-the-tests.md) removed every win32 branch, so the contract states none.
- **No process id.** `Child` exposes no `pid`. A caller signals the child or its group through `kill()`, so no caller signals a process id that may already name another process.
- **No timers.** ADR-0107 keeps timers out of the process handle. A caller that escalates from `SIGTERM` to `SIGKILL` calls `kill('SIGKILL')` on its own timer, and a caller that bounds a child's run passes `AbortSignal.timeout(ms)` as it does today.

### The mock

`mockProcess`'s scripted child changes with each addition, so a per-line protocol and a group signal are testable without a real program:

- **`processGroup` on the call.** `ProgramCall` gains `processGroup: boolean`, `true` when the spawn named `processGroup: true`. The scripted child stands for the whole group, so a group's `kill()` and abort end it as they end any scripted child.
- **Streamed stdin.** `ProgramCall` gains `stdin`, a `Readable` that carries the bytes the child reads: under `stdin: 'pipe'`, each chunk the caller writes, as it is written, ending when the caller ends stdin; under `input` or `stdin: 'inherit'`, the bytes of the spawn's `input`, or of the mock's `stdin` under `stdin: 'inherit'`, undecoded, then its end; and an ended stream when the child reads nothing or is detached. `input` keeps its meaning and is the empty string under `stdin: 'pipe'`. A write resolves once the chunk is in the script's `stdin`, and `end()` once that stream has ended. A write after the child has settled does nothing. Settling the scripted child, by `abandon()` or an ending signal, ends the call's `stdin`, as the real handle closes the pipe, and `end()` after settlement resolves at once.
- **Output before the answer.** `ProgramCall` gains `stdout` and `stderr`, `Writable` streams a script writes to before it answers. Each write is delivered where the spawn sent the stream when it is written: a `Writable` or an inherited stream receives it at once, and a captured stream collects it into the exit ahead of the answer's own output. An exit that an ending signal or `abandon()` settles holds what each captured stream collected before settlement, as the real handle's does. A write after the child has settled, by an ending signal or by `abandon()`, reaches no stream, and neither does a detached child's.
- **The abort reason names the signal.** When an ending signal ends the scripted child, the call's `signal` aborts with the signal's name as its `reason`: `'SIGTERM'` for an abort of the spawn's signal, and the name `kill()` sent otherwise. The exit carries the same name in `signal`.
- **An answer may name a signal.** `ProgramAnswer` takes `signal`, one of the ending signals the mock already numbers, `SIGHUP`, `SIGINT`, `SIGKILL`, `SIGQUIT`, and `SIGTERM`, in place of `code`: the exit is `exited` with that `signal` and `code` 128 plus its number. The type allows `code` or `signal`, not both. An answer that names neither exits 0 with no signal.

### The Rust form

The Rust API follows the port's builder and trait patterns, under [ADR-0217](0217-parity-between-looms-implementations-is-the-operators-experience.md), with the same behavior as above:

- **`SpawnOptions::process_group()`.** It sets the group on attached options, and `SpawnOptions::leads_process_group()` reads it. `process_group()` and `inherit_stdin()` replace each other, as `input()` and `inherit_stdin()` already do, so the last call wins and no options carry both. `DetachedSpawnOptions` offers neither. The real handle starts the child through `host::sys::lead_new_session`, which ADR-0008 already holds, and signals the group through `rustix::process::kill_process_group`, a safe function, so no function enters the audited module.
- **`signal` on `ChildExit::Exited`.** The variant gains `signal: Option<String>`, the signal's name, such as `"SIGTERM"`, read from the exit status's signal number, and `code` stays 128 plus that number. The crates are unpublished, so a pattern that names every field without `..` and a hand-built handle that builds the variant change with it; neither is a published break.
- **`SpawnOptions::pipe_stdin()`.** It sets a piped stdin, and `SpawnOptions::pipes_stdin()` reads it. `input()`, `inherit_stdin()`, and `pipe_stdin()` replace each other, the last call winning. `Child::stdin(&self) -> Option<&ChildStdin>` answers `Some` exactly when an attached spawn named `pipe_stdin()`, a child that never started included: `ChildProcess` gains `has_stdin(&self) -> bool`, defaulting to `false`, and `Child::stdin()` answers `Some` when it returns `true`. The real handle and `loomcli-testing`'s mock return `true` for a piped stdin, and a hand-built `ChildProcess` compiles unchanged. `ChildStdin::write(&self, chunk: impl AsRef<[u8]>)` and `ChildStdin::end(&self)` are `async` and return `()`, with the TypeScript rules for when each resolves; neither returns a `Result`, because neither fails. `ChildProcess` gains `write_stdin(&self, chunk: Vec<u8>) -> BoxFuture<'_, ()>` and `end_stdin(&self) -> BoxFuture<'_, ()>`, each with a default body that does nothing, so a hand-built `ChildProcess` compiles unchanged.
- **The mock.** `ProgramCall` gains `process_group: bool`, `stdin`, a reader that implements `tokio::io::AsyncRead`, and `stdout` and `stderr`, writers that implement `tokio::io::AsyncWrite`, with the delivery rules above. `ProgramCall` stays `Clone`, and its clones share one stdin and one pair of writers. A `CancellationToken` carries no reason, so `ProgramCall::ended_by(&self) -> Option<KillSignal>` answers the signal that ended the child, set before `signal` is cancelled. `ProgramAnswer::signal(KillSignal)` names the signal, and `code()` and `signal()` replace each other. An answer that names `SIGTSTP` or `SIGCONT`, which end no process, is a test's mistake the type cannot rule out, and the mock panics with a sentence that names the signal when it settles the answer, as it panics for a command with no script.

### Binding scope

The behavior of each addition, the type rules that forbid `processGroup` with an inherited stdin and allow one stdin choice, when signalling stops, the operator-visible effects of a group child, the `ChildStdin` resolution rules, and the mock's behavior bind every implementation. The TypeScript types, `node:child_process`'s `detached` and the Bun probe bind TypeScript alone, and the Rust form binds Rust alone.

### The documents

The host reference's **Child programs** section and its `SpawnOptions`, `ChildExit`, and `Child` sketches, the `Child` and `ChildExit` doc comments, the testing reference's `mockProcess` sketch and its **Child programs** rule, and the shutdown and suspend rules of the signals reference change with this record. The host and mock lines of the Rust design page, `rust/docs/design/core-api.md`, change with LM-736's Rust form.

## Acceptance

LM-736 implements this record in both hosts and both testing APIs. It passes these tests, in TypeScript and in Rust. Under [ADR-0103](0103-process-acceptance-comes-from-looms-own-pipeline-and-the-packed-consumer.md), a test that needs a real process group, a real signal, or a real pipe runs a real child through the real handle, as the existing real-handle spawn tests do; each other test runs on the mock.

Real handle:

1. A child started with `processGroup: true` and stdout captured reports a process id equal to its process group id and session id, and the captured stdout holds what it printed.
2. A group child that starts a background grandchild and prints its id: after `kill('SIGTERM')`, the grandchild is gone, and `exited` answers `code` 143 and `signal` `'SIGTERM'`.
3. An abort of the spawn's `signal` on a group child ends its grandchild the same way.
4. Without `processGroup`, `kill('SIGTERM')` ends the child and leaves the grandchild running, and the test ends the grandchild itself.
5. A child that `kill('SIGKILL')` ends answers `code` 137 and `signal` `'SIGKILL'`, and a child that runs `exit 130` answers `code` 130 and `signal` `undefined`.
6. A child that sends itself `SIGTERM` answers `signal` `'SIGTERM'`, a signal Loom did not send.
7. A child started with `stdin: 'pipe'` and stdout piped to a `Writable` answers each line it reads with one line. The test writes one line, reads its answer from the `Writable`, then writes a second line at a later time and reads its answer, and only then calls `end()`. The child then exits, and `exited` answers `code` 0.
8. `write()` and `end()` after the child has exited, and `write()` after `abandon()`, resolve and write nothing, and neither rejects. A `write()` pending on a full pipe resolves when `abandon()` is called, and `write()` and `end()` on a child that never started resolve at once.
9. A child that exits without reading its stdin: an awaited `write()` resolves, and `exited` answers the child's code.

Types:

10. `processGroup: true` with `stdin: 'inherit'` does not compile, and neither does `stdin: 'pipe'` with `input`, nor `processGroup` or `stdin: 'pipe'` on a detached spawn. `processGroup: true` with `input`, with `stdin: 'pipe'`, and with no stdin compiles. `child.stdin` is `ChildStdin | undefined`, and `exit.signal` on the `exited` kind is `string | undefined`. In Rust, `process_group()` after `inherit_stdin()` leaves the options without an inherited stdin, and `inherit_stdin()` after `process_group()` leaves them without a group.

Mock:

11. `ProgramCall.processGroup` is `true` for a spawn that named `processGroup: true`, and `false` otherwise.
12. A script that reads `call.stdin` a line at a time and writes each answer to `call.stdout` before it answers serves the two-line exchange of test 7, with no real program.
13. `kill('SIGKILL')` on a scripted child settles `code` 137 and `signal` `'SIGKILL'` and aborts the call's `signal` with the reason `'SIGKILL'`; an abort of the spawn's signal aborts it with `'SIGTERM'`.
14. An answer `{ signal: 'SIGTERM' }` settles `code` 143 and `signal` `'SIGTERM'`, and an answer `{ code: 143 }` settles `code` 143 and `signal` `undefined`.
15. Bytes a script writes to `call.stdout` before it answers come ahead of its answer's stdout in a captured exit, and a script's writes after an ending `kill()` or after `abandon()` reach no stream. Bytes written to `call.stdout` before an ending `kill()` or `abandon()` appear in the settled exit.

## Considered options

- **A process group without a new session (`setpgid`).** Rejected. The child would stay in the run's session, so a terminal could still stop it with `SIGTTIN` when it reads, and the two implementations would diverge from the one function Rust already audits for a new session. `setsid` gives both the same child.
- **A `kill` that chooses the child or the group.** Rejected. The option states what the child is, and every signal the caller sends means the same target. A caller that wants to reach the child alone leaves `processGroup` off.
- **Signal the group until `exited` settles.** Rejected. A member that holds the child's pipes keeps `exited` pending after the child is reaped, and if that member has left the group, the group can be empty while the pipes stay open, so its id can name another process's group. Delivery stops at the child's own exit, as it does today.
- **A new `signaled` kind of `ChildExit`.** Rejected. A new kind breaks every exhaustive `switch` on `kind` and every read of `code` after ruling out `unstarted`, as ADR-0215's `abandoned` did, and the child did exit. A member on the `exited` kind tells a caller what it lacks and breaks nothing.
- **`signal` as `ProcessSignal | 'SIGKILL'`.** Rejected. A child can end by a signal Loom never sends, such as `SIGSEGV`, `SIGPIPE`, or `SIGABRT`, so the name is a string.
- **`code` as `null` for a signal's end, as Node.js reports.** Rejected. Callers read `code` as a shell's status today, so a `null` would break every one of them, while a separate `signal` adds what they lack.
- **`Child.stdin` as a Node.js `Writable`.** Rejected. A `Writable` carries error events and backpressure flags a caller must handle, and its write after the child exits throws. The two methods carry the whole contract, never reject, and have the same shape in a mock and in Rust.
- **`Child.stdin` always present, doing nothing on a child without a pipe.** Rejected. A write that silently goes nowhere hides a caller's mistake, and a required member breaks a hand-built handle. The optional member tells the caller, through its type, to name `stdin: 'pipe'`.
- **An overload of `spawn` that returns a child whose `stdin` is required under `stdin: 'pipe'`.** Rejected. `Host` is an input type a test may state whole, and a hand-stated `spawn` would have to implement every overload.
- **A typestate in Rust that rules out `process_group()` with `inherit_stdin()` at compile time.** Rejected. Either order of calls would need its own options type, doubling every setter. The replacing setters are the pattern the stdin choices already follow.

## Consequences

None of the additions is breaking. `processGroup` and `stdin: 'pipe'` are new options, `signal` is an optional member of an answer core builds, `stdin` is an optional member of `Child`, and `ProgramCall`'s new members are core's to build. `ProgramAnswer` becomes a union of a `code` answer and a `signal` answer, which every answer an existing script returns satisfies. LM-736 ships the changelog fragments for `@loomcli/core` and `@loomcli/testing` as additions.

An application that sets `processGroup` on a child gives up terminal keys for it: the operator's Ctrl-C reaches the child only through the run's cancellation, Ctrl-Z leaves it running, and a password question on `/dev/tty` fails. An application that sets it on every `git` call passes the run's `signal` to each call so that Ctrl-C still ends the fetch.

A per-line exchange is now the caller's to pace. A caller that writes without awaiting can queue chunks without bound, and a caller that never calls `end()` leaves a child that reads to the end of its stdin waiting, until `kill()`, an abort, or `abandon()`.

## Status

Accepted in 0.21.0.

## Changelog

- 2026-12-13: Proposed with the contract for LM-678.
- 2026-12-17: [ADR-0237](0237-a-wait-goes-through-the-process-handle-and-a-mock-ends-it-at-once.md), proposed, narrows **No timers.** to deadlines: a `SIGKILL` escalation and a bound on a child's run stay the caller's own timers, while a wait goes through `host.wait` and the process handle. Every other clause stands. It binds when that record is accepted.
