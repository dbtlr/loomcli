---
description: The @loomcli/testing reference. The assembly check, assertAssembles, which a bun test or vitest test calls with the Application, assertSkillsMatch, which fails a test when a committed copy of the application's skills is stale, mockProcess, the sealed process handle a test runs an Application on in its own process and reads the run's output and exit code from, with a keyboard that answers questions from scripted keys, the six builders, actionContext, middlewareContext, failureHookContext, providerContext, viewContext, and environmentContext, that build the context one author function reads so a test calls that function with no Application, and logEvent, logDestination, and progressEvent, which build the values an onLog hook and a progress observer read. Recipes for cancelling at a named point, typed calls through invoke, checking that output fits the screen, testing a validator alone, and substituting a provider.
binds: typescript
---

# Testing reference

`@loomcli/testing` ships the test helpers for a Loom application. [ADR-0099](../../../docs/decisions/0099-an-assembly-check-from-loomcli-testing-replaces-loom-check.md) records the decision: the assembly check is a test, so the author's own test runner runs it while the author works and in CI. [ADR-0107](../../../docs/decisions/0107-a-run-reads-the-process-through-one-process-handle.md) adds `mockProcess`, the process handle a test runs the Application on, and [ADR-0109](../decisions/0109-a-test-scripts-keys-on-the-mocks-keyboard-and-measures-and-validates-with-cores-own-functions.md) its keyboard and the core functions the recipes use. [ADR-0110](../decisions/0110-a-test-calls-one-author-function-with-a-context-the-testing-package-builds.md) adds the builders a test calls one author function with, and [ADR-0146](../decisions/0146-the-testing-package-builds-the-environment-hooks-context-and-the-log-and-progress-values-a-hook-reads.md) the environment hook's builder and the builders of the values a hook reads. The package imports no test runner. Its functions only return, record, or throw, so they run under `bun test`, vitest, and `node:test` alike.

## Install

```sh
bun add -d @loomcli/testing
```

`@loomcli/core` is a peer dependency. The package needs the same core version as the application. `@loomcli/plugins` is an optional peer dependency, which only [`assertSkillsMatch`](#assertskillsmatch) loads, at the same version.

## assertAssembles

```ts sketch
function assertAssembles(application: Pick<Application, 'check'>): void;
```

`assertAssembles` calls `application.check()`. It returns when the list of faults is empty. Otherwise it throws one `Error` whose message holds a lead line, then the Developer Diagnostic of each fault in the order `check()` returns them, each after a blank line. The test runner prints the message and fails the test.

```text
The application does not assemble: 2 faults.

-- SHARED NAME -------------------------------------- @fixture/probe/shared-name

The first hook rejects the graph.

Each Command answers to a name of its own.

-- SHARED NAME -------------------------------------- @fixture/probe/shared-name

The second hook rejects the graph.

Each Command answers to a name of its own.
```

The error's `cause` is the list of `DeclarationError` values, so a test that wants one fault reads its `rule` or `sentence` from there.

The parameter accepts an application in any authoring state, because `check()` is published in every state. The test passes the application as the module exports it.

### A test under bun test

Place the test beside the application module, as `src/application.test.ts`, which is where `loom init` writes it.

```ts
// src/application.test.ts
/// <reference types="bun" />
import { test } from 'bun:test';
import { assertAssembles } from '@loomcli/testing';

import { application } from './application.js';

// Keep this test. It fails CI for a fault that only the assembled application reveals, which
// the operator would otherwise meet on the first run.
test('the application assembles', () => {
  assertAssembles(application);
});

// src/application.ts
import { Application } from '@loomcli/core';

export const application = new Application('notes').action(({ out }) => out.print('Ready.'));
```

### A test under vitest

```ts
// src/application.test.ts
import { assertAssembles } from '@loomcli/testing';
import { test } from 'vitest';

import { application } from './application.js';

test('the application assembles', () => {
  assertAssembles(application);
});

// src/application.ts
import { Application } from '@loomcli/core';

export const application = new Application('notes').action(({ out }) => out.print('Ready.'));
```

## What it covers

`assertAssembles` covers what `Application.check()` covers, and builds no rule of its own:

- Every build rule `inspect()` applies. A build-rule fault ends the build, so it is the one fault in the list.
- The input-schema converter check, whatever the release facts read, and every `onGraphBuilt` hook. Past a built graph, each failing converter and each rejecting or broken hook is its own fault, and the build goes on.

It does not pass a declared default or an implied value through its validator. A validator may answer asynchronously and read the run's host, so a bad default surfaces on the application's first run, which reports it.

## mockProcess

```ts sketch
import type { Readable, Writable } from 'node:stream';

import type { Background, ProcessFields, ProcessHandle, ProcessSignal } from '@loomcli/core';

interface MockTerminal {
  readonly columns: number;
  readonly rows: number;
  readonly background?: Background; // settles the run's background, so no query runs
  readonly streams?: readonly ('stdout' | 'stderr')[]; // the output streams on the terminal; stdout and stderr when omitted
}
interface ProgramCall {
  readonly command: string; // as the run's spawn named it
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly input: string; // what the spawn wrote to the child's stdin, or the mock's stdin under stdin: 'inherit', decoded as UTF-8; empty under stdin: 'pipe'
  readonly stdin: Readable; // the bytes the child reads, each piped write as it is written, then the end
  readonly stdout: Writable; // output the script writes before it answers, delivered as it is written
  readonly stderr: Writable;
  readonly detached: boolean;
  readonly processGroup: boolean; // true when the spawn named processGroup: true
  readonly signal: AbortSignal; // aborts when the child is ended, by the spawn's signal or a kill of an ending signal, with the signal's name as its reason
}
type ProgramAnswer = {
  readonly stdout?: string | Uint8Array; // empty when omitted
  readonly stderr?: string | Uint8Array; // empty when omitted
} & (
  | { readonly code?: number; readonly signal?: undefined } // 0 when omitted
  | { readonly signal: 'SIGHUP' | 'SIGINT' | 'SIGKILL' | 'SIGQUIT' | 'SIGTERM'; readonly code?: undefined } // ended by the signal: code is 128 plus its number
);
type Program = (call: ProgramCall) => ProgramAnswer | Promise<ProgramAnswer>;
interface MockFacts extends Omit<ProcessFields, 'stdin' | 'stdout' | 'stderr' | 'terminal'> {
  readonly programs?: Readonly<Record<string, Program>>; // each child program by its command; none when omitted
  readonly waits?: 'instant' | 'real'; // how each wait ends: on the next turn, or after its time as the real handle's; 'instant' when omitted
}
type MockFields = MockFacts &
  (
    | {
        readonly stdin: string | Uint8Array; // piped text or bytes, sent as given; empty when omitted
        readonly terminal?: MockTerminal & { readonly keys?: undefined }; // no terminal when omitted
      }
    | {
        readonly stdin?: undefined; // piped text or bytes, sent as given; empty when omitted
        readonly terminal?: MockTerminal & { readonly keys?: readonly (string | readonly string[])[] | undefined }; // no terminal when omitted; with keys, puts stdin on the terminal as its keyboard; each entry is what the operator types while one reader holds it, one read or several
      }
  );
interface RecordingStream extends Writable {
  readonly text: string; // everything written to the stream, decoded as UTF-8
}
interface MockStdin extends Readable {
  readonly isTTY: boolean; // true for a keyboard
  readonly isRaw: boolean; // whether a reader holds the keyboard in raw mode; false for piped text
}
interface Write {
  readonly stream: 'stdout' | 'stderr';
  readonly text: string;
}
interface MockProcess extends ProcessHandle {
  readonly ceiling: string; // the directory the configuration walk never looks above: cwd, or `.` for a relative cwd, unless ceiling names another
  readonly stdin: MockStdin;
  readonly stdout: RecordingStream;
  readonly stderr: RecordingStream;
  readonly transcript: readonly Write[];
  readonly endedBy: ProcessSignal | undefined; // the signal that ended the mock's process, if one did
  readonly waited: readonly number[]; // each wait's milliseconds, in the order the runs asked
  wait(milliseconds: number, options?: { readonly signal?: AbortSignal }): Promise<void>; // under Waits
  resize(columns: number, rows: number): void;
}

function mockProcess(fields?: MockFields): MockProcess;
```

```ts sketch
import { createInterface } from 'node:readline';

import { mockProcess } from '@loomcli/testing';
import { expect, test } from 'vitest';

import { application } from './application.js';

const fixture = new URL('./fixtures/doc', import.meta.url).pathname;

test('keys prints each top-level key of the file', async () => {
  const mock = mockProcess({ argv: ['keys', '--file', 'doc.json'], cwd: fixture });
  const code = await application.run({ process: mock });
  expect(code).toBe(0);
  expect(mock.exitCode).toBe(0);
  expect(mock.stdout.text).toBe('name\nversion\n');
  expect(mock.stderr.text).toBe('');
});

test('the usage error fits an 80-column terminal', async () => {
  const mock = mockProcess({ argv: ['kyes'], terminal: { columns: 80, rows: 24 } });
  await application.run({ process: mock });
  expect(mock.exitCode).toBe(2);
});

test('revision prints the commit git reports, with no git run', async () => {
  const calls: (readonly string[])[] = [];
  const mock = mockProcess({
    argv: ['revision'],
    programs: {
      git: ({ args }) => {
        calls.push(args);
        return { stdout: '3f2a9c1\n' };
      },
    },
  });
  await application.run({ process: mock });
  expect(calls).toEqual([['rev-parse', 'HEAD']]);
  expect(mock.stdout.text).toBe('3f2a9c1\n');
});

test('sum writes each question once the answer before it is read', async () => {
  const mock = mockProcess({
    argv: ['sum'],
    programs: {
      bc: async ({ stdin, stdout }) => {
        for await (const line of createInterface({ input: stdin })) {
          const [left = 0, right = 0] = line.split(' + ').map(Number);
          stdout.write(`${left + right}\n`);
        }
        return {};
      },
    },
  });
  await application.run({ process: mock });
  expect(mock.stdout.text).toBe('2\n5\n');
});
```

`mockProcess(fields)` builds a [process handle](../../../docs/core/host.md#the-process-handle) that reads nothing from the process the test runs in. A test passes it to `run({ process })`, then reads what the run wrote and the exit code it set from the mock. A test may pass it to `app.invoke(path, values, { process })` too, for its facts, its child programs, and its waits: an invocation by name writes to none of the handle's streams and sets no exit code, so the test reads the outcome's `output` and `messages`. The run is core's own `run()`, so the package adds no second way to run an Application.

- **Sealed defaults.** A field the test does not supply holds a fixed value, so a test's result is the same on every machine and under either runtime:

  | Field       | Default                                                         |
  | ----------- | --------------------------------------------------------------- |
  | `argv`      | `[]`, which runs the root                                        |
  | `env`       | `{}`                                                             |
  | `cwd`       | `/loom-test`, a path that does not exist, so no file is found by accident |
  | `home`      | `env.HOME` when it is absolute, else `/loom-test/home`, a path that does not exist |
  | `tmpdir`    | `env.TMPDIR` when it is absolute, else `/loom-test/tmp`, a path that does not exist |
  | `ceiling`   | `cwd`, or `.` when `cwd` is relative, so the configuration walk reads from the working directory and nowhere above it |
  | `platform`  | `linux`                                                          |
  | `arch`      | `x64`                                                            |
  | `libc`      | `glibc` when `platform` is `linux`, and `undefined` otherwise    |
  | `runtime`   | `{ name: 'node', version: '24.0.0' }`, whichever runtime runs the test; a supplied `runtime: undefined` leaves the handle with none |
  | `uid`       | `1000`                                                           |
  | `timeZone`  | `UTC`                                                            |
  | `locale`    | none, so the run reads its locale from `env` through [`resolveLocale`](../../../docs/core/localization.md#the-locale): `en` unless `env` sets `LC_ALL`, `LC_MESSAGES`, or `LANG`. A supplied `locale` is normalized by the same rule, and the empty string reads as none |
  | `program`   | `['/loom-test/runtime', '/loom-test/app.js']`                    |
  | `release`   | `{ build: 'source' }`                                            |
  | `readSource`| none, so a defect's Developer Diagnostic quotes no source line   |
  | `stdin`     | empty and already ended, not a terminal                          |
  | `stdout`, `stderr` | recording streams, not terminals                          |
  | `programs`  | none, so a run that starts a child program fails                 |
  | `waits`     | `'instant'`, so each wait ends on the next turn                  |
  | `exitCode`  | `undefined` until a run writes it                                |

- **Supplied fields.** A supplied field replaces its default whole, as `processHandle`'s fields replace the process's, so `env: { HOME: home }` is the run's entire environment, and its home is that `HOME`, as the real handle's is. A supplied `home` or `tmpdir` wins over the environment. A `cwd` function stands in for the read, so `cwd: () => { throw new Error('ENOENT'); }` fails the run with the unreadable working directory. A test that wants the machine's environment passes `env: process.env` itself. Give `cwd` as an absolute path: a relative one reaches the file system relative to the test process's own working directory, as any relative path does.
- **Folders.** By default `home` and `tmpdir` name folders that do not exist, so a run that reads its home finds nothing and a run that writes a scratch file fails. A test whose run writes files supplies real ones, such as `env: { HOME: mkdtempSync(join(tmpdir(), 'notes-home-')) }`, and removes them itself.
- **The ceiling.** The mock's [`ceiling`](../../../docs/core/host.md#the-process-handle) is its `cwd` unless the test supplies `ceiling`, whether or not the `cwd` is inside `home`, so the [configuration plugin](../../../docs/plugins/config.md#lookup)'s walk looks for its file in the working directory and never in a directory above it, whatever sits above the test's sandbox, such as a checkout under the developer's home that holds the developer's own configuration file. With a `cwd` function and no `ceiling`, the mock calls the function again, once, for its ceiling when core reads it, right after the `cwd()` read succeeded, so a function that counts its calls sees two per run, and a throw on that second call fails the run with `WorkingDirectoryError`, as a throw on the first does. A test whose file sits in a parent of its `cwd` names a higher ceiling, the highest directory its walk may look in, and keeps it inside the test's temporary directory: `mockProcess({ ceiling: root, cwd: join(root, 'packages', 'cli') })` looks in `packages/cli`, then in `packages`, then in `root`, and never above `root`. A start directory that the plugin's directory option names outside the ceiling, being neither the ceiling, inside it, nor an ancestor of it, is looked in alone: the walk reads no ancestor of it. A start directory that is an ancestor of the ceiling, such as a directory option of `..` on a mock whose ceiling is its `cwd`, looks nowhere. `ceiling: '/'` lets the walk reach the filesystem root, as a real run's walk does. A relative `ceiling` resolves against the mock's `cwd`, under [ADR-0220](../../../docs/decisions/0220-a-relative-ceiling-resolves-against-the-runs-working-directory.md), so `mockProcess({ ceiling: '../..', cwd: join(root, 'packages', 'cli') })` bounds the same walk at `root`. For that reason a mock whose `cwd` is a relative path names the ceiling `.`, its working directory, in place of the `cwd` string. The ceiling bounds that walk and `loom init`'s skill-root walk alone, under [The ceiling](../../../docs/plugins/config.md#lookup): the home file and the XDG user file are read under the mock's `home` and `env`, which the test supplies, so a test that writes a home file still reads it, and `--config` and the author's variable name a file the test chose. `mock.ceiling` reads the ceiling the mock names. A built context's `host`, under [Testing one function alone](#testing-one-function-alone), is the test's own, and holds a ceiling only when the test states one.
- **Piped stdin.** `stdin` is text or bytes the run reads as piped input: the stream yields them as one chunk, unchanged, then ends, once over the mock's life, so a second run on the mock reads an ended stdin. Piped stdin is not a terminal, so the run's [interaction decision](../../../docs/core/interaction.md) is off. A mock whose terminal has `keys` has a keyboard in its place, below.
- **The terminal.** The mock's `terminal` is a `ProcessTerminal` over its own streams, in which no stream is a terminal, no width or height is reported, and no background is stated unless `terminal` says otherwise. `terminal` puts the output streams it names, stdout and stderr when `streams` is omitted, on a terminal `columns` wide and `rows` high, so a stream it leaves out reads as piped, as `app | less` pipes stdout. The width and height are live: `resize(columns, rows)` changes what the next read returns, as a window resize does. A stated `background` settles the run's background, so no query runs. Color follows the run's own rules, so a test sets it as an operator does, through `FORCE_COLOR`, `NO_COLOR`, or a `--color` spelling.
- **The keyboard.** `terminal.keys` puts stdin on the terminal as its keyboard: stdin is a terminal, accepts raw mode, and is the mock's signal source's own terminal, so the run's [interaction decision](../../../docs/core/interaction.md) is on when stderr is on the terminal too, as `streams` omitted puts it, unless the application's intent turns it off or the mock's `env` sets `CI`. A run under CI is not interactive, so a keyboard test that passes `env: process.env` on a CI runner, which sets `CI=true`, asks nothing; it states `CI: 'false'` or leaves `CI` out. `keys: []` is a keyboard with nothing typed. The types make `keys` and piped `stdin` exclusive, because a run's stdin is one or the other. `stdin.isRaw` reads whether a reader holds the keyboard in raw mode.
- **When keys arrive.** The keyboard hands over its next entry each time a reader other than core's background query switches stdin to raw mode: when a [question](../../../docs/libs/prompts.md) opens, when an [editor question](../../../docs/libs/prompts.md#lending-the-terminal-to-the-editor) enters raw mode again after its editor exits, and when a run resumes after Ctrl-Z, because the resume enters raw mode again. A resume while an editor question's editor runs enters no raw mode, so it takes no entry. One entry is what the operator types while one reader holds the keyboard, so it holds every key for one question, an answer the question rejects and the answer typed after it included: `'bad\r\u007f\u007f\u007f8080\r'`, or `'bad' + key.enter + key.ctrl('u') + '8080' + key.enter` with [the key table](#the-key-table), types `bad`, submits it, erases it, and submits `8080`. Two questions open at once share one hold and one entry. When a secret's answer is accepted, the reader discards the keys left in the read that held its Enter, under [Pasting](../../../docs/libs/prompts.md#pasting), so the keys typed after a secret's Enter go in a later read: the next entry when the secret's question closes before the next one opens, or the next read of an [array entry](#mockprocess) when the two are open at once.
- **Several reads in one entry.** A string entry is one read, as a terminal sends one chunk. An array entry is several reads in order: the keyboard hands over its first string at the switch, as it hands over a string entry, and each later string once stdin has emitted the one before it and 100 milliseconds, twice the reader's [lone-Escape window](../../../docs/libs/prompts.md#a-lone-escape), have passed, so an ESC that ends one read reads as the Escape key: `['abc' + key.escape, 'def' + key.enter]` types `abc`, presses Escape, and types on. A switch out of raw mode ends the entry and clears its timer, and its strings not yet handed over are never read. Apart from an array entry's later reads, no key arrives on a timer or in answer to printed text, and those reads keep their order, so a test's keys reach the same reads on every run.
- **Interrupt keys.** An entry may hold Ctrl-C (`'\u0003'`, or `key.ctrl('c')`), Ctrl-\ (`'\u001c'`), and Ctrl-Z (`'\u001a'`, or `key.ctrl('z')`). A reader raises the signal a key stands for on the mock's signal source, as it does at a real terminal, under [Raw-mode readers](../../../docs/core/signals.md#raw-mode-readers): Ctrl-C starts the run's shutdown, so `run()` resolves 130, `exitCode` reads 130, and `endedBy` reads `'SIGINT'` once the shutdown re-raises it; Ctrl-Z runs the suspend handlers, then the resume handlers, and the resume takes the next entry. A raised interrupt drops the keys of its read that were still unread, as a cooked terminal flushes its input, and Ctrl-C and Ctrl-\ drop the entry's later reads too, while Ctrl-Z's suspend leaves raw mode, which ends the entry, so a test that answers a question and then presses Ctrl-C at the next one puts each in an entry of its own: `keys: ['8080\r', '\u0003']`.
- **The background query.** A keyboard mock answers core's [background query](../../../docs/core/background.md) at once with the DA1 reply alone, as a terminal that reports no background does, so the query has no answer and settlement continues at `COLORFGBG`, no entry is used, and nothing waits on the query's deadline. Core writes the query only when the test's `env` sets `TERM`. A test that wants a background states `terminal.background`, and then no query runs.
- **Running out of keys.** A switch to raw mode with no entry left fails the keyboard with the error `mockProcess has no keys left for this read. Add an entry to terminal.keys.`: once the switch returns, stdin emits it as an `error`, so the reader's pending read rejects with it, whether the switch opens a question or resumes one after Ctrl-Z. The run fails through the ordinary failure path, with exit code 1 and the sentence in its Developer Diagnostic on stderr, as a child program with no script does. Entries left over when the run ends are never read.
- **What it records.** `stdout.text` and `stderr.text` hold everything written to each stream, decoded as UTF-8, and `transcript` holds each write in the order the run made it, tagged by stream. `exitCode` holds the code `run()` wrote; `app.invoke` writes none. `waited` holds each wait the runs on the mock made, an invocation by name's and an action's `invoke`'s included, under Waits below. Recording reads no clock and adds no timeout, so a run that never resolves leaves the test to its runner's own timeout.
- **Child programs.** No child program runs. A run's [`host.spawn`](../../../docs/core/host.md#child-programs) calls the script `programs` holds under the exact command the run named, with no `PATH` lookup, so `git` and `/usr/bin/git` are two scripts. The script receives the call, with the `cwd` and `env` core filled in, and answers the child's exit code and output: a `capture` stream holds it in the exit, an `inherit` stream writes it to the mock's own stream, so `transcript` holds it, a `Writable` receives it, and `ignore` drops it. An invocation by name writes to none of the handle's streams, so under `app.invoke` core passes the call's capture sink as a `Writable` in place of `inherit`, and the output reaches the outcome. Under `stdin: 'inherit'` the call's `input` is the mock's `stdin`, bytes decoded as UTF-8, and the empty string for a keyboard, whose keys reach the run's own readers alone, so a script that stands for an interactive child, such as the [editor question](../../../docs/libs/prompts.md#testing-an-editor-question)'s editor, does its work in the script rather than reading keys. `exited` resolves after the script answers unless a signal or `abandon()` settles it first. A script that throws stands for a program that could not start, and the exit is `unstarted` with what it threw as its `error`. An answer that names `signal`, one of the ending signals below, in place of `code` stands for a child that signal ended: the exit is `exited` with that `signal` and code 128 plus its number. An answer that names neither exits 0, and an answer with a `code` has `signal` `undefined`. The call's `signal` aborts when the child is ended: by the spawn's `signal`, which ends it with `SIGTERM`, or by a `kill` of an ending signal, `SIGHUP`, `SIGINT`, `SIGKILL`, `SIGQUIT`, or `SIGTERM`, and its `reason` is that signal's name. The child then ends at once with code 128 plus that signal's number, the signal's name as `signal`, and the output its captured streams collected before then, whatever the script answers later. A `kill` of `SIGTSTP` or `SIGCONT` aborts nothing and does not end the child. A call to `abandon()` before settlement resolves `exited` as `abandoned` with the output its captured streams collected before the call. The call leaves the script's signal untouched and discards any later answer, including its output. An ending `kill` or an abort of the spawn's signal still aborts the script's signal until the script answers. A command with no script throws from `spawn`, `mockProcess has no program for "git". Add a "git" entry to programs.`, naming the command, so the run fails with it.
- **Waits.** A run's [`host.wait`](../../../docs/core/host.md#waits) reaches the mock's `wait`, which records the wait's milliseconds in `waited`, in the order the runs on the mock asked, whatever then ends it. By default it ends the wait on the event loop's next turn, after pending input and output callbacks, as `setImmediate` does, whatever its length, so the [service plugin](../../../docs/plugins/service.md#the-start-window)'s three-second start window costs a test no real time, and `waited` reads `[3000]` after an install. A wait whose `signal` has already aborted, or aborts before that turn, rejects with the signal's `reason`. Under `waits: 'real'` the mock waits as the real handle does, on a real timer the signal clears, for a test that needs real time to pass, and still records each wait. [ADR-0237](../../../docs/decisions/0237-a-wait-goes-through-the-process-handle-and-a-mock-ends-it-at-once.md) records the decision.
- **What it does not seal.** A mock seals the process, not the machine. Clocks, timers other than [`host.wait`](../../../docs/core/host.md#waits), deadlines included, randomness, the network, and the file system stay real, so a run reads the real time, a time limit such as the service plugin's five-second read limit runs on a real timer, and a test that compares output holding a timestamp or an elapsed time masks it before comparing. The ceiling bounds where the configuration walk looks, not what a run's code reads, so a run still reads any file it names.
- **Signals.** The mock's `signals` is a source of its own, and its `terminal` is the keyboard when the mock has one, and `undefined` otherwise. `mock.signals.raise(signal)` delivers the signal to the runs that hold the mock and reaches no other run and no real process. An ending signal, `SIGHUP`, `SIGINT`, `SIGQUIT`, or `SIGTERM`, raised while nothing listens for it, as the re-raise that ends a shutdown is, ends the mock's process: `endedBy` records the signal, and the mock delivers no later signal and records no later write or exit status, as an ended process writes nothing. `run()` still resolves when its run ends, so a test of a run that ignores its signal reads `endedBy` and does not await the run. A `SIGTSTP` or `SIGCONT` raised while nothing listens does nothing, so core's re-raise of `SIGTSTP` stops nothing and returns at once, and a `SIGTSTP` a test raises runs the suspend handlers and then the resume handlers back to back. A `run()` listens on the mock's source from the moment it is called, so a signal raised right after the call reaches the run. The mock accepts `exit` listeners and never calls them, because its process never ends except by a signal no listener heard. The mock has no `publishEnv`, so environment preparation changes no environment outside the run.
- **One run or several.** A mock records every run given it, in order, so a test that runs twice reads both runs' writes. A test that wants each run apart builds a mock per run.
- **Streamed stdin and output.** A script's call reads the child's stdin from `stdin`, a `Readable`: under `stdin: 'pipe'`, each chunk the run writes to `child.stdin`, as it is written, then the end when the run calls `end()`; under `input` or `stdin: 'inherit'`, the bytes of the spawn's `input`, or of the mock's `stdin` under `stdin: 'inherit'`, undecoded, then the end; and an ended stream when the child reads nothing or is detached. A write to `child.stdin` resolves once the chunk is in the script's `stdin`, `end()` resolves once that stream has ended, and a write after the child has settled does nothing. Settling the scripted child, by `abandon()` or an ending signal, ends the call's `stdin`, as the real handle closes the pipe, and `end()` after settlement resolves at once. A script writes output before it answers to `stdout` and `stderr`, two `Writable`s. Each write is delivered where the spawn sent that stream as it is written: an `inherit` stream and a `Writable` receive it at once, and a `capture` stream collects it into the exit, ahead of the answer's own output. A write after the child has settled, by an ending signal or `abandon()`, reaches no stream, and neither does a detached child's. So a script that reads a line from `stdin` and writes its answer to `stdout` before it reads the next serves a per-line protocol, and the run reads each answer through the `Writable` it gave the spawn.
- **A process group.** The call's `processGroup` is `true` when the spawn named `processGroup: true`. The script stands for the whole group, so a group's `kill()` and abort end it as they end any scripted child, and nothing else changes.
- **Names.** `mockProcess` and [`key`](#the-key-table) are exported from `@loomcli/testing`, and so are the types `MockFields`, `MockFacts`, `MockTerminal`, `MockProcess`, `MockStdin`, `RecordingStream`, `Write`, `Program`, `ProgramCall`, `ProgramAnswer`, and `KeyLetter`. `MockFacts` names the facts beside stdin and the terminal, so a test file can share a base, such as `const base: MockFacts = { cwd: '/repo' }`, and spread it into each `mockProcess({ ...base, stdin: 'x' })`. `Write` names one entry of `transcript`.

### The key table

```ts
import { key, mockProcess } from '@loomcli/testing';

const mock = mockProcess({
  argv: ['setup'],
  terminal: { columns: 80, keys: [key.down + key.enter, 'localhost' + key.home + 'db.' + key.enter], rows: 24 },
});
```

`key` holds the bytes a terminal sends for the keys a [question](../../../docs/libs/prompts.md#reading-keys) reads, so an entry of `terminal.keys` reads as the keys it presses rather than as escape codes. Each member is a string, and the two functions return one, so members join with `+` into one read.

```ts sketch
type KeyLetter = 'a' | 'b' | 'c' | 'd' | 'e' | 'f' | 'g' | 'h' | 'i' | 'j' | 'k' | 'l' | 'm'
  | 'n' | 'o' | 'p' | 'q' | 'r' | 's' | 't' | 'u' | 'v' | 'w' | 'x' | 'y' | 'z';
declare const key: {
  readonly up: string;
  readonly down: string;
  readonly left: string;
  readonly right: string;
  readonly home: string;
  readonly end: string;
  readonly space: string;
  readonly tab: string;
  readonly enter: string;
  readonly backspace: string;
  readonly delete: string;
  readonly escape: string;
  ctrl(letter: KeyLetter): string;
  alt(letter: KeyLetter): string;
};
```

| Member                     | Bytes                               | Encoding                                                     |
| -------------------------- | ----------------------------------- | ------------------------------------------------------------ |
| `up`, `down`, `right`, `left` | `'\u001b[A'`, `'\u001b[B'`, `'\u001b[C'`, `'\u001b[D'` | CSI, as a terminal in normal cursor mode sends them |
| `home`, `end`              | `'\u001b[H'`, `'\u001b[F'`          | CSI                                                          |
| `delete`                   | `'\u001b[3~'`                       | CSI                                                          |
| `space`                    | `' '`                               | The character                                                |
| `tab`                      | `'\t'`                              | The control byte                                             |
| `enter`                    | `'\r'`                              | The byte a terminal in raw mode sends for Enter              |
| `backspace`                | `'\u007f'`                          | DEL, as xterm-compatible terminals send Backspace            |
| `escape`                   | `'\u001b'`                          | A lone ESC, what terminals send for Escape                   |
| `ctrl(letter)`             | `'\u0001'` for `'a'` through `'\u001a'` for `'z'` | The letter's code with its upper three bits cleared |
| `alt(letter)`              | `'\u001b'` followed by the letter   | ESC first, as a terminal that sends Meta as ESC writes it    |

- **Escape ends its read.** A lone ESC is the Escape key only when it ends a read and the reader's 50-millisecond window passes with no next read, under [A lone Escape](../../../docs/libs/prompts.md#a-lone-escape), so `key.escape` followed in the same read by a printable character the key table reads as Alt joins it as an Alt key, as it does when a terminal sends them in one read: `key.escape + 'b'` is Alt-B. A test that presses Escape and types on ends a read with `key.escape` and types on in the next read of an [array entry](#mockprocess). The reader also reads CSI `27u` as Escape, the kitty keyboard protocol's form, but no terminal sends it to Loom, because Loom never enables the protocol, so `key` does not hold it. The prompts package's own pseudo-terminal test proves the window against a real terminal's timing.
- **What a member stands for.** Each member is the bytes, and the reader decides the key: `key.ctrl('h')` is Backspace, `key.ctrl('i')` is Tab, and `key.ctrl('m')` is Enter, because a terminal sends those bytes for those keys too, and `key.ctrl('c')`, `key.ctrl('z')`, and `key.ctrl('d')` are the interrupt and end-of-input keys of [The keyboard](#mockprocess). The types take a lowercase letter alone.
- **Other keys.** A key the table does not hold is written as its bytes, such as Ctrl-Left, `'\u001b[1;5D'`, which [Reading keys](../../../docs/libs/prompts.md#reading-keys) lists, or a bracketed paste, `'\u001b[200~' + 'one line' + '\u001b[201~'`, under [Pasting](../../../docs/libs/prompts.md#pasting).
- **A plain value.** `key` is frozen, and its functions read nothing but their argument.

## Testing one function alone

```ts sketch
/** The members a test may state beside the inputs: out and log member by member, every other member whole. */
type OptionalMembers<Context> = {
  readonly [Key in keyof Context]?: Key extends 'out' | 'log'
    ? Partial<Context[Key]>
    : Context[Key];
};
```

```ts sketch
import { actionContext } from '@loomcli/testing';
import { expect, test, vi } from 'vitest';

import { getValue } from './actions/get-value.js';

test('get prints the path it reads', async () => {
  const print = vi.fn(async (_message: string) => {});
  const context = actionContext(getValue, {
    args: { path: 'name' },
    options: { verbose: 0 },
    out: { print },
    provided: {},
  });
  await getValue(context);
  expect(print).toHaveBeenCalledWith('name');
});
```

A unit test calls one author function with a context that `@loomcli/testing` builds for it, and no Application is assembled or run. An action is a function, and the test calls it with an input. The package has six builders, one for each kind of function: [`actionContext`](#actioncontext) for an extracted action handler, [`middlewareContext`](#middlewarecontext) for a middleware, [`failureHookContext`](#failurehookcontext) for an `onFailure` hook, [`providerContext`](#providercontext) for a provider's opener, [`viewContext`](#viewcontext) for a view, and [`environmentContext`](#environmentcontext) for an `onEnvironment` hook. An `onLog` hook and a progress observer take plain values, which [Building the values a hook reads](#building-the-values-a-hook-reads) covers. `getValue` above is the extracted handler of [Modular authoring](../../../docs/core/commands.md#modular-authoring). A built context carries nothing from core: the test states what the function reads, and every member it does not state is inert or asks to be stated.

- **Typed from the function.** A builder takes the function under test and infers its type parameters from the function's context parameter, so `actionContext(getValue, values)` for a handler typed `ActionHandler<typeof get>` checks the values against the context `getValue` takes and returns that context. Each builder returns its concrete core context type, built with no type assertion apart from the one an unstated `style` needs, under [ADR-0110](../decisions/0110-a-test-calls-one-author-function-with-a-context-the-testing-package-builds.md). The builder never calls the function; the test does.
- **The inputs are stated whole.** The test states each of the function's input records whole, typed exactly as the context types it, such as an action's `args`, `options`, and `provided`. The builder fills no record and no key: a key the context types with `undefined` is written out, as `token: undefined`, and an empty record is written `{}`. Because `options` is stated as the context types it, an action's options include every registered global option. No default, validator, input source, or environment preparation runs, and the builder copies, checks, and freezes nothing, so each input holds the value the test stated.
- **Every other member is optional.** A member the test states replaces the builder's whole, except `out` and `log`, which are stated member by member, so `out: { print }` keeps the builder's other `out` methods inert.
- **A function that returns nothing does nothing.** `out`'s semantic lanes, `print`, `info`, `success`, `warn`, and `error`, and `out.render` and `out.results`, resolve and write nothing, and call no view. A lane handed a [streamed message](../../../docs/core/output.md#a-streamed-message) first reads it to its end, as a call the verbosity hides does, so it resolves when the iterable ends and rejects when it throws, and the action's streamed message runs in its test. A test that states a lane writes its parameter types out: `(message: string)`, as `vi.fn(async (_message: string) => {})` below does, for an action that passes strings, or `(...call: MessageArguments)` for one that streams. A stated lane whose parameter is typed from the context alone and used as a string, such as `warn: async (message) => { lines.push(message); }`, no longer compiles, because the context types the parameter as either form. The type checker reports every such site, and annotating the parameter, `(message: string)`, fixes it. A lane or a `log` level also takes a [phrase](../../../docs/core/localization.md#phrases), the form Loom's own code says its sentences in, so a stated member that may receive one types its parameter `string | Phrase` and narrows with `message instanceof Phrase` to read `message.text`, because the builder hands the argument through unchanged and a double annotated `(message: string)` compiles yet fails when a phrase reaches it; a stated `log` level typed from the context and used as a string no longer compiles either, and the same annotation fixes it. `log`'s levels do nothing, and its `with(fields)` returns a `log` whose levels call the builder's, the ones the test stated included, with the bound fields beside the call's own, the call's winning a shared name, so a test that states `info` sees what `log.with({ requestId }).info(message)` logs. `cancel` does nothing. `onShutdown`, `onSuspend`, and `onResume` keep no handler and return a remover that does nothing.
- **Inert answers.** `out.draw` resolves `0`. `out.region()` returns a region whose `draw`, `end`, and `report` do nothing, whose `live` is `false`, whose `closedBy` stays `undefined`, and whose `signal` never aborts. `out.lendTerminal(work)` calls `work` and returns what it returns, as a run with no live region does. The context's `signal` never aborts, so a test that wants `cancel` to abort it states both from one `AbortController`: `signal: controller.signal, cancel: () => controller.abort()`.
- **`out.fatal`.** `out.fatal(message)` throws core's `FatalError` with the message, because its type is `never`, so the test expects the rejection: `await expect(Promise.resolve().then(() => handler(context))).rejects.toThrow(FatalError)`, which holds for a sync or async handler under `bun test` and vitest.
- **A function whose answer the unit reads asks to be stated.** `next`, `invoke`, `out.text`, and a view context's `width`, `plain`, `wrap`, and `expandTabs` return information the function goes on to read, so the builder invents none. Called unstated, each throws, or for `next` and `invoke` rejects with, a sentence that tells the test to state its own, below.
- **Any other member asks to be stated.** A read of any other member the test did not state throws a sentence that tells the test to state it: `host`, `graph`, `command`, `interactive`, `supplied`, `columns`, and `background`, wherever the context has them. `host` is stated whole, except in `environmentContext`, which takes it member by member and throws for an unstated `host.cwd` or `host.env` rather than for `host`; the builder has no default for any of its fields. A test that spreads a built context or compares it whole reads every member, so it reads the members it means instead.
- **An unstated `style` answers every name.** A built context's `style` asks for style names and does nothing with them. `@loomcli/testing` builds it as a proxy that answers any name: every color, modifier, reset, and theme token, `escape`, and each chained name, such as `style.bold.accent`, answers a style that returns its text unchanged, so `style.bold.accent('3 files')` is `'3 files'`. `hex`, `rgb`, `ansi256`, `bgHex`, `bgRgb`, and `bgAnsi256` take a color, as core's do, and answer such a style whatever the color. Each path answers the same function on every read, so a test spies on the names its function asks for: after `vi.spyOn(context.style, 'accent')`, the function's `style.accent('3 files')` reaches the spy, and `expect(context.style.accent).toHaveBeenCalledWith('3 files')` holds. A chained path is its own function, stable on every read, so `context.style.bold.accent` is spied on through `vi.spyOn(context.style.bold, 'accent')`, apart from `context.style.accent`. A color helper's answer is one path whatever the color, so `context.style.hex('#c97b36')` and `context.style.hex('#123')` are the same function. A name a test assigns or spies on keeps what was put there. A function's own members, such as `call`, `apply`, `bind`, `name`, and `length`, stay the function's, and `then` and `_isMockFunction` stay unanswered, so the style is neither a thenable nor read as a test runner's mock. A spy replaces the function at its path, so the names chained below that path are gone: spy on the leaf the function calls, `vi.spyOn(context.style.bold, 'accent')`, not on `bold` when the function calls `style.bold.accent`. Under `bun test`, `spyOn` installs nothing on a proxy, so a test there assigns its own mock to a style name: `Object.assign(context.style, { accent: mock((text: string) => text) })`; vitest's `vi.spyOn` works under Node and under vitest on Bun. A test that wants a style of its own states it, which replaces the proxy whole, and an application with no theme tokens may state core's exported `style`, because core's `style` does not satisfy the context's style type in an application that registers a theme.
- **Nothing from core.** No Application, Command, or plugin is the subject, and nothing comes from core's run machinery or its defaults: no host, style, measure, view registry, theme, settle step, dispatch boundary, activation, or close.
- **Names.** `actionContext`, `middlewareContext`, `failureHookContext`, `providerContext`, `viewContext`, and `environmentContext` are exported from `@loomcli/testing`, and so are the types `ActionValues`, `MiddlewareValues`, `FailureHookValues`, `ProviderValues`, `ViewValues`, and `EnvironmentValues`.

Each sentence is the message of an `Error`, and it opens with the builder that built the context and names the member:

| Member | Message |
| --- | --- |
| `next()` | `middlewareContext has no next for this middleware to call. Add next to its values, such as next: async () => 'dispatched'.` |
| `invoke(path, …)` | `actionContext has no invoke for "sync". Add invoke to its values, such as invoke: async () => ({ status: 'completed', output: '', messages: '' }).`, naming the path's words joined by spaces |
| `out.text(data, view)` | `middlewareContext has no out.text for this middleware to read. Add text to its out values, such as out: { text: () => 'page\n' }.`, naming the builder and the function |
| `width`, `plain`, `wrap`, or `expandTabs`, called | `viewContext has no width for this view to call. Add width to its values.`, naming the member called |
| any other member, read | `actionContext has no host. Add host to its values.`, naming the member read, and for an `environmentContext`'s host member, `environmentContext has no host.cwd. Add host.cwd to its values.` |

### actionContext

```ts sketch
import type { Action, ActionContext, StdinContext } from '@loomcli/core';

type ActionValues<Args, Options, Result, Stdin extends StdinContext, Provided> = Pick<
  ActionContext<Args, Options, Result, Provided>,
  'args' | 'options' | 'provided'
> &
  Stdin &
  OptionalMembers<
    Omit<ActionContext<Args, Options, Result, Provided>, 'args' | 'options' | 'provided' | 'stdin'>
  >;

function actionContext<Args, Options, Result, Stdin extends StdinContext, Provided>(
  handler: Action<Args, Options, Result, Stdin, Provided>,
  values: NoInfer<ActionValues<Args, Options, Result, Stdin, Provided>>,
): Omit<ActionContext<Args, Options, Result, Provided>, 'stdin'> & Stdin;
```

```ts sketch
import { actionContext } from '@loomcli/testing';
import { expect, test, vi } from 'vitest';

import { listNotes } from './actions/list-notes.js';

test('list prints each title the pool returns', async () => {
  const print = vi.fn(async (_message: string) => {});
  // The test's own pool, of the type the handler's provided pool has.
  const pool = { query: async () => [{ title: 'Groceries' }, { title: 'Taxes' }] };
  const context = actionContext(listNotes, {
    args: {},
    options: { verbose: 0 },
    out: { print },
    provided: { pool },
  });
  await listNotes(context);
  expect(print.mock.calls).toEqual([['Groceries'], ['Taxes']]);
});
```

- **The handler.** An extracted handler, typed `ActionHandler<typeof declaration>` as [Modular authoring](../../../docs/core/commands.md#modular-authoring) writes it. An inline `.action()` handler has no public way to reach it, under [Functions with no builder](#functions-with-no-builder).
- **`args` and `options`.** The values the handler reads after validation: its own arguments, and its options with every registered global option's value included.
- **`provided`.** The test's own values, under each provider's name, typed from the handler's context, and `{}` for a Command that opts in to no provider. No opener loads and no value is closed. A run still takes no provided value, under [Substituting a provider](#substituting-a-provider).
- **`stdin`.** Typed as the handler's context types it: required, as a `Content`, when the Command declares a required stdin, and an optional key otherwise. The test writes the `Content` itself, such as `{ kind: 'stdin', name: 'stdin', path: undefined, stream: () => Readable.from(['{}']), text: async () => '{}' }`.
- **`host` and `passthrough`.** `host` throws its sentence when read unstated, and an unstated `passthrough` reads `[]`, the tail of a run that typed none. The context types both as assignable, so a handler that assigns one reads back the value it assigned. `passthrough` is a member only for a handler whose Command declares the [passthrough mode](../../../docs/core/options.md#passthrough). The context type of any other handler has no `passthrough`, so a test that states or reads one fails to compile. The builder receives the handler alone, and the mode lives only in the handler's type, so the runtime context carries the member either way, and core's own readers, such as `questionValidationOptions`, which read `passthrough` from any action context, read `[]`.
- **`out.results`.** It resolves and keeps nothing, so a test that reads the result states `out: { results }` with its own function.
- **`invoke`.** A stated `invoke` may answer a `completed` or a `cancelled` outcome. Its type is generic over the failure handler's `Mapped`, so a function that answers `failed` does not compile. Give a mock its return type, as `vi.fn(async (): Promise<{ readonly status: 'completed'; readonly output: string; readonly messages: string }> => ({ status: 'completed', output: '', messages: '' }))` does. A `completed` outcome's `exitCode` is optional, so a double that leaves it out answers a run that exited 0, and one that stands for a takeover with its own code states it, as `{ status: 'completed', exitCode: 3, output: '', messages: '' }`.

### middlewareContext

```ts sketch
import type { MiddlewareContext, PluginOptions } from '@loomcli/core';

type MiddlewareValues<Options extends PluginOptions> = Pick<
  MiddlewareContext<Options>,
  'options' | 'ownOptions' | 'spellings' | 'request' | 'view'
> &
  OptionalMembers<
    Omit<MiddlewareContext<Options>, 'options' | 'ownOptions' | 'spellings' | 'request' | 'view'>
  >;

function middlewareContext<Options extends PluginOptions>(
  middleware: (context: MiddlewareContext<Options>) => Promise<void> | void,
  values: MiddlewareValues<Options>,
): MiddlewareContext<Options>;
```

```ts
// tests/case.test.ts
import type { ChainOutcome } from '@loomcli/core';
import { middlewareContext } from '@loomcli/testing';
import { expect, test, vi } from 'vitest';

import middleware from '../src/middleware.js';

test('--dry-run takes over before the action', async () => {
  const info = vi.fn(async (_message: string) => {});
  const next = vi.fn(async (): Promise<ChainOutcome> => 'dispatched');
  const context = middlewareContext(middleware, {
    next,
    options: { dryRun: true },
    out: { info },
    ownOptions: { dryRun: true },
    request: { args: {}, options: {}, passthrough: [] },
    spellings: { dryRun: '--dry-run' },
    view: null,
  });
  await middleware(context);
  expect(next).not.toHaveBeenCalled();
  expect(info).toHaveBeenCalledWith('Dry run: nothing was changed.');
});

// src/middleware.ts
import type { Middleware, Plugin } from '@loomcli/core';

type Options = { dryRun: { type: 'boolean' } };

const middleware: Middleware<Plugin<Options>> = async ({ next, out, ownOptions }) => {
  if (ownOptions.dryRun === true) {
    await out.info('Dry run: nothing was changed.');
    return;
  }
  await next();
};

export default middleware;
```

- **The middleware.** The default export of the module its plugin's `middleware.load` imports. The test imports that module itself, so no loader runs and no activation is checked.
- **The inputs.** `options`, `ownOptions`, `spellings`, `request`, and `view`, each typed as the middleware reads it. `null` states the case core hands it in: `options` while a global option has a structural fault or was rejected, `request` while core holds a fault or on a group, and `view` on a Command that declares no view.
- **An assigned view.** The context keeps the last view the middleware assigns, and a read of `view` returns it, so a test reads `context.view` after the call. No check runs on it, because no dispatch boundary follows.
- **`mediaType`.** An optional value: unstated, it reads `undefined`, the value core hands a middleware on a Command that declares no result before any assignment. The builder derives nothing from `view`, because it holds no graph, so a test of a middleware that reads the media type on a Command that declares a result states it, such as `mediaType: 'application/json'` beside `view: 'json'`. The context keeps the last media type the middleware assigns, and a read returns it, so a test of the formatter on a group reads `context.mediaType` after the call. No check runs on it, as none runs on `view`.
- **`transform`.** An optional value: unstated, it reads `undefined`, as core's does before any assignment. The context keeps the last [result transform](../../../docs/core/middleware.md) the middleware assigns, and a read returns it, so a test of the formatter's `--fields` calls `context.transform` on a value after the call. No check runs on it.
- **`next`.** Unstated, it rejects with its sentence. Give a mock its return type, as `vi.fn(async (): Promise<ChainOutcome> => 'dispatched')` does, because inside `vi.fn` a bare `async () => 'dispatched'` widens to `Promise<string>`.
- **`host`, `graph`, and `command`.** Each throws its sentence when read unstated.
- **`unknownCommand`, `invokedBy`, and `exitCode`.** Optional values: unstated, `unknownCommand` reads `null` and `invokedBy` reads `'argv'`, a routed run on a command line, and `exitCode` reads `undefined`. State `unknownCommand` as `{ word: 'sync', rest: ['--all'] }` to call a middleware as core calls it on a run that holds an unknown command. The context keeps the last exit code the middleware assigns, so a test reads `context.exitCode` after the call.

### failureHookContext

`received` accepts an optional reader for tests of hooks that inspect rejected inputs. Its default returns `undefined` for every problem.

```ts sketch
import type { FailureHook, FailureHookContext } from '@loomcli/core';

type FailureHookValues = Pick<
  FailureHookContext,
  'application' | 'path' | 'invokedBy' | 'view' | 'mediaType'
> &
  OptionalMembers<
    Pick<FailureHookContext, 'style' | 'log' | 'graph' | 'command' | 'run' | 'received'>
  >;

function failureHookContext(hook: FailureHook, values: FailureHookValues): FailureHookContext;
```

```ts
// tests/case.test.ts
import { UnknownCommandError } from '@loomcli/core';
import { failureHookContext } from '@loomcli/testing';
import { expect, test } from 'vitest';

import { hints } from '../src/hints.js';

test('an unknown command at the command line points at help', () => {
  const context = failureHookContext(hints, {
    application: 'notes',
    invokedBy: 'argv',
    mediaType: undefined,
    path: [],
    view: undefined,
  });
  expect(hints(new UnknownCommandError('lsit', ['list']), context)).toBe(
    'Run notes --help to list the commands.',
  );
});

// src/hints.ts
import { UnknownCommandError } from '@loomcli/core';
import type { FailureHook } from '@loomcli/core';

export const hints: FailureHook = (failure, { application, invokedBy }) =>
  failure instanceof UnknownCommandError && invokedBy === 'argv'
    ? `Run ${application} --help to list the commands.`
    : undefined;
```

- **The hook.** An `onFailure` hook takes the failure and its context, so the builder returns the context, the second argument, and the test calls `hook(failure, context)` with a failure it constructs.
- **The facts.** `application`, `path`, `invokedBy`, `view`, and `mediaType`, each typed as the hook reads it, so `view` and `mediaType` are written out, as `undefined` for a run that reached no Command's result.
- **The rest.** `log` is inert unless stated, `style` answers every name with its text unchanged, and `graph`, `command`, and `run` each throw their sentence when read unstated.

### providerContext

```ts sketch
import type { ProviderContext } from '@loomcli/core';

type ProviderValues<Globals, Provided> = Pick<
  ProviderContext<Globals, Provided>,
  'options' | 'provided'
> &
  OptionalMembers<Omit<ProviderContext<Globals, Provided>, 'options' | 'provided'>>;

function providerContext<Globals, Provided>(
  opener: (context: ProviderContext<Globals, Provided>) => unknown,
  values: NoInfer<ProviderValues<Globals, Provided>>,
): ProviderContext<Globals, Provided>;
```

```ts sketch
import { providerContext } from '@loomcli/testing';
import { expect, test } from 'vitest';

import open from '../src/open-session.js';
import { testPool } from './test-pool.js';

test('the session starts with the token option', async () => {
  const context = providerContext(open, {
    options: { token: 't0k3n' },
    provided: { pool: testPool() },
  });
  const session = await open(context);
  expect(session.token).toBe('t0k3n');
});
```

- **The opener.** The default export of the module its provider's `load` imports, typed `Opener<typeof declaration>` as [The opener](../../../docs/core/providers.md#the-opener) writes it. The test imports that module itself, so no `load` runs. The builder calls no `close`, so a test closes what the opener built when that matters.
- **The inputs.** `options`, the global option values the provider reads, and `provided`, the values of the providers it uses, each typed as the opener reads it. A run freezes `options` to every depth; the builder holds what the test stated.
- **The rest.** `out`, `log`, `signal`, and `onShutdown` are inert unless stated, `style` answers every name, and `host`, `graph`, and `invokedBy` throw their sentences when read unstated, under the rules above.

### viewContext

```ts sketch
import type { RowView, View, ViewContext } from '@loomcli/core';

type ViewValues = OptionalMembers<ViewContext>;

function viewContext(view: View<never> | RowView<never>, values: ViewValues): ViewContext;
```

```ts
import type { View } from '@loomcli/core';
import { viewContext } from '@loomcli/testing';
import { expect, test } from 'vitest';

const heading: View<string> = {
  render: (title, { columns, width }) =>
    `${title} ${'-'.repeat(Math.max(0, (columns ?? 40) - width(title) - 1))}\n`,
};

test('the heading rule fills a 20-column terminal', () => {
  const context = viewContext(heading, { columns: 20, width: (text) => text.length });
  expect(heading.render('Notes', context)).toBe(`Notes ${'-'.repeat(14)}\n`);
});
```

- **Either shape.** A view over any data type, and a whole view and a row view alike, because the builder never reads the data: the test calls `render`, or `head`, `row`, and `tail`, with the context. A declared view's own function runs, because no view registry is read.
- **What the view reads.** The test states every member its view reads: `columns`, `background`, and the measures `width`, `plain`, `wrap`, and `expandTabs`. The builder has no measure of its own, so an unstated `columns` or `background` throws its sentence when read, and an unstated measure throws when called. An unstated `style` answers every name with its text unchanged, so a view's styled text reads as its plain text, and a test spies on the names the view asks for. A stated `columns: undefined` is a destination that is not a terminal.
- **Its labels.** An unstated `localize` returns the [phrase](../../../docs/core/localization.md#phrases)'s English text, the answer a run with no phrasebook gives, so a view that says a label as a phrase renders English unless the test states its own, such as `localize: (phrase) => phrase.text.toUpperCase()`. Like an unstated `style`, it answers rather than asking to be stated, under [ADR-0200](../../../docs/decisions/0200-loom-says-its-own-sentences-in-the-operators-language-through-phrasebooks-the-localization-plugin-installs.md).

### environmentContext

```ts sketch
import type { EnvironmentContext, EnvironmentHook } from '@loomcli/core';

interface EnvironmentValues {
  readonly host?: Partial<EnvironmentContext['host']>;
  readonly log?: Partial<EnvironmentContext['log']>;
  readonly out?: Partial<EnvironmentContext['out']>;
}

function environmentContext(hook: EnvironmentHook, values: EnvironmentValues): EnvironmentContext;
```

```ts
// tests/case.test.ts
import { environmentContext } from '@loomcli/testing';
import { expect, test, vi } from 'vitest';

import { regionDefault } from '../src/on-environment.js';

test('an unset region defaults to us-east-1', async () => {
  const warn = vi.fn(async (_message: string) => {});
  const context = environmentContext(regionDefault, { host: { env: {} }, out: { warn } });
  expect(await regionDefault(context)).toEqual({ REGION: 'us-east-1' });
  expect(warn).not.toHaveBeenCalled();
});

// src/on-environment.ts
import type { EnvironmentHook } from '@loomcli/core';

export const regionDefault: EnvironmentHook = ({ host }) =>
  host.env.REGION === undefined ? { REGION: 'us-east-1' } : undefined;
```

- **The hook.** An `onEnvironment` hook takes its context alone, and the test calls `hook(context)` and reads the additions it returns.
- **The host.** `host` is stated member by member, so `host: { env: {} }` states the environment and leaves `cwd` unstated. An unstated `host.cwd` or `host.env` throws its sentence when the hook reads it. A run hands the hook a frozen copy of the environment; the builder holds the `env` the test stated.
- **The rest.** `log`'s levels do nothing, and `out.warn` resolves and writes nothing, unless stated, under the rules above.

### Functions with no builder

- **An inline `.action()` handler.** It has no public way to reach it, so no builder takes it. To unit-test a handler, extract it, as [Modular authoring](authoring.md#modular-authoring) does, and call it with `actionContext`.
- **A failure view.** It reads a `FailureViewContext`, which `viewContext` does not build.
- **A configuration source.** Its resolver reads a `SourceContext`, which no builder builds.
- **`onCommandAttach` and `onGraphBuilt`.** They read the graph an Application builds, so a test installs the plugin on a small Application and reads `application.inspect()`, or checks that it assembles with [`assertAssembles`](#assertassembles).
- **`onLiveRegions`.** Core calls it at the writes of a run's live regions, and its `out` is the run's own, so a test installs the plugin on a small Application, runs it on a `mockProcess` whose stderr is on its terminal, and reads the mock's streams, as the [patch-console plugin](patch-console.md#testing)'s tests do.

## Building the values a hook reads

```ts sketch
import type { LogDestination, LogEvent, ProgressEvent } from '@loomcli/core';

type LogEventValues = Partial<LogEvent>;
type LogDestinationValues = Partial<Omit<LogDestination, 'log'>> & { readonly log?: Partial<Log> };
type ProgressEventValues = Partial<ProgressEvent>;

function logEvent(values?: LogEventValues): LogEvent;
function logDestination(values?: LogDestinationValues): LogDestination;
function progressEvent(values?: ProgressEventValues): ProgressEvent;
```

```ts
// tests/case.test.ts
import { Writable } from 'node:stream';

import { logDestination, logEvent } from '@loomcli/testing';
import { expect, test } from 'vitest';

import { writeEvent } from '../src/on-log.js';

test('an error event writes one line to stderr', () => {
  let written = '';
  const stderr = new Writable({
    write: (chunk, _encoding, done) => {
      written += String(chunk);
      done();
    },
  });
  writeEvent(logEvent({ level: 'error', message: 'Sync failed.' }), logDestination({ stderr }));
  expect(written).toBe('error: Sync failed.\n');
});

// src/on-log.ts
import type { LogHook } from '@loomcli/core';

export const writeEvent: LogHook = (event, { stderr }) => {
  stderr?.write(`${event.level}: ${event.message}\n`);
  return undefined;
};
```

An `onLog` hook takes a log event and a log destination, and a progress observer, the `onProgress` function a caller hands to [`invoke`](../../../docs/core/invocation.md), takes a progress event. Each is plain data, which a hook often reads whole, such as writing an event as one JSON record. `logEvent`, `logDestination`, and `progressEvent` build them from the members a test states, so a test states only what it checks, and a top-level member a later release adds to one of these types leaves the test compiling. A test that compares a whole value with a fixed one, such as a serialized event, sees the new member's default. A member the test states is written whole, as core types it: a test that states a log event's `application`, `failure`, or `defect` stops compiling when a release adds a required member inside it. A destination's `log` is the exception: it is stated level by level, as a builder's `log` is, so a test that states `debug` keeps the other levels inert and a `with` that binds fields.

- **Fixed defaults.** Each member the test does not state takes the default below. A stated member replaces it whole. A test that checks a member, such as the time a hook writes, states it rather than reading the default.

  | Builder | Member | Default |
  | --- | --- | --- |
  | `logEvent` | `time` | `'2026-01-01T00:00:00.000Z'` |
  | | `level` | `'info'` |
  | | `message` | `''` |
  | | `fields` | `{}` |
  | | `application` | `{ name: 'app', version: '0.0.0' }` |
  | | `run` | `'0'.repeat(32)` |
  | | `path` | `[]` |
  | | `plugin` | `null` |
  | | `failure`, `defect` | absent |
  | `logDestination` | `env` | `{}` |
  | | `home` | `'/loom-test/home'` |
  | | `platform` | `'linux'` |
  | | `stderr` | `null`, as under an invocation by name |
  | | `log` | a `log` whose every level does nothing, stated level by level as a builder's `log` is |
  | | `out` | an `out` whose `warn` does nothing |
  | `progressEvent` | `id` | `1` |
  | | `label` | `''` |
  | | `state` | `'updated'` |
  | | `completed`, `total` | absent |

- **Every state core builds.** A stated progress event `state` is any state core types, `skipped` and `warned` included, so a test of an observer states a skipped or a warned end as it states an ended one: `progressEvent({ label: 'Fetched 118 of 120 records', state: 'warned' })`.
- **Frozen as core freezes them.** Each builder returns a frozen copy: a log event with everything it holds, and a destination and a progress event at their top level, as a run hands them to a hook. The values the test stated stay as they were.
- **Nothing is checked.** The builder takes the values as their types allow and checks nothing, so a `run` of any length or a `time` in any form is the test's own.
- **Names.** `logEvent`, `logDestination`, and `progressEvent` are exported from `@loomcli/testing`, and so are the types `LogEventValues`, `LogDestinationValues`, and `ProgressEventValues`.

## Recipes

Each recipe uses core's own entry points with a mock, so none of them needs an API of its own.

### Answering questions

```ts sketch
import { mockProcess } from '@loomcli/testing';
import { expect, test } from 'vitest';

import { application } from './application.js';

test('setup saves the port the operator types', async () => {
  const mock = mockProcess({
    argv: ['setup'],
    terminal: { columns: 80, keys: ['8080\r', 'y\r'], rows: 24 },
  });
  await application.run({ process: mock });
  expect(mock.exitCode).toBe(0);
  expect(mock.stdout.text).toBe('Saved port 8080.\n');
});

test('Ctrl-C at the second question ends the run with 130', async () => {
  const mock = mockProcess({
    argv: ['setup'],
    terminal: { columns: 80, keys: ['8080\r', '\u0003'], rows: 24 },
  });
  await expect(application.run({ process: mock })).resolves.toBe(130);
});
```

The question frames land on `stderr`, a live region on the mock's terminal, so `mock.stderr.text` holds every redraw with its control sequences. A test asserts the answer's effect, the exit code, and the final screen text rather than each frame. With `ACCESSIBLE` set and not empty in `env`, or the [plain switch](../../../docs/core/output.md#the-plain-switch)'s spelling in `argv`, a question [asks line by line](../../../docs/libs/prompts.md#asking-line-by-line) instead: it still reads the keyboard in raw mode, so the keyboard hands it entries as it hands them to a question that redraws, and `mock.stderr.text` holds each piece it printed once and its own echo of what was typed, the secret's excepted, with no escape sequence, so a test may compare it whole.

### Cancelling at a named point

A signal raised on the mock reaches the runs that hold it, so a test cancels where it chooses:

- **Before dispatch.** Raise right after calling `run()`: `const running = application.run({ process: mock }); mock.signals.raise('SIGINT');`. The run listens from the moment it is called, so it resolves 130 and its action never runs.
- **When a child program starts.** Raise from inside its script in `programs`, such as `git: () => { mock.signals.raise('SIGTERM'); return {}; }`, and the run resolves 143.
- **After an answer.** Put Ctrl-C in the entry after it, as above.
- **When a progress event arrives, in an invocation by name.** `app.invoke` never listens on the mock's signal source, so it cancels through its `signal` instead: abort a controller from `onProgress`, and the outcome is `{ status: 'cancelled', exitCode: 130 }`.

### Typed calls through invoke

`app.invoke(path, values, { process: mock, onProgress })` runs one Command with typed values on the mock's facts and returns the [invocation outcome](../../../docs/core/invocation.md#invocation-by-name), with the run's output and messages as text. `onProgress` receives each [progress event](../../../docs/core/output.md#progress-events) in order, so a test collects them in an array and compares it.

```ts sketch
import type { ProgressEvent } from '@loomcli/core';
import { mockProcess } from '@loomcli/testing';
import { expect, test } from 'vitest';

import { application } from './application.js';

test('sync reports its progress to the end', async () => {
  const events: ProgressEvent[] = [];
  const outcome = await application.invoke(['sync'], { options: { all: true } }, {
    onProgress: (event) => events.push(event),
    process: mockProcess(),
  });
  expect(outcome.status).toBe('completed');
  expect(events.at(-1)?.state).toBe('ended');
});
```

### Checking that output fits the screen

A test reads the bytes the run wrote, so it measures them with core's [`width`](../../../docs/core/styles.md#measuring-written-text), the measure core renders with, and strips styles with the runtime's own `stripVTControlCharacters` from `node:util`:

```ts sketch
import { stripVTControlCharacters } from 'node:util';

import { width } from '@loomcli/core';
import { mockProcess } from '@loomcli/testing';
import { expect, test } from 'vitest';

import { application } from './application.js';

test('the colored list fits a 60-column terminal', async () => {
  const mock = mockProcess({
    argv: ['list'],
    env: { FORCE_COLOR: '1' },
    terminal: { columns: 60, rows: 24 },
  });
  await application.run({ process: mock });
  for (const line of mock.stdout.text.split('\n')) {
    expect(width(line)).toBeLessThanOrEqual(60);
  }
  expect(stripVTControlCharacters(mock.stdout.text)).toContain('NAME');
});
```

### Testing a validator alone

A validator that reads its [validation context](../../../docs/core/validation.md#validation-context), such as `path()` reading the working directory or `dateTime()` the time zone, is tested with no Application through core's [`validationOptions`](../../../docs/core/validation.md#validation-options-outside-a-run), which builds the options a run passes, over a mock's facts:

```ts
import { validationOptions } from '@loomcli/core';
import { mockProcess } from '@loomcli/testing';
import { path } from '@loomcli/validators';
import { expect, test } from 'vitest';

const fixture = new URL('./fixtures/doc', import.meta.url).pathname;

test('path rejects a file the working directory does not hold', async () => {
  const options = validationOptions(mockProcess({ cwd: fixture }), {
    input: { global: false, kind: 'option', name: 'file' },
    phase: 'invocation',
  });
  const result = await path({ access: 'read' })['~standard'].validate('missing.json', options);
  expect(result.issues?.[0]?.message).toBe('Expected a readable file that exists.');
});
```

### Substituting a provider

A provider's opener loads through `import()`, so the test runner's module mocking substitutes it, under [Testing a Command that uses a provider](../../../docs/core/providers.md#testing-a-command-that-uses-a-provider). Core has no member that supplies a provided value to a run. A test that calls one extracted handler states its provided values through [`actionContext`](#actioncontext) instead, and no opener loads.

## assertSkillsMatch

```ts sketch
function assertSkillsMatch(
  application: Pick<Application, 'inspect'>,
  directory: string,
  options?: { skills?: readonly string[]; moduleDirectory?: string },
): Promise<void>;
```

`assertSkillsMatch` calls `inspect()` and the skills plugin's public `skillFolders()` in the test's process. It compares each declared skill folder with the committed copy: file bytes and executable bits, missing files, and extra files within that skill folder. A link or a file where a skill's folder belongs differs, and so does a link where one of its files belongs. It ignores sibling folders, and it ignores an entry of the committed copy whose name starts with `.`, at every depth, unless the skill itself supplies a file at that path. The first difference, in the order an install writes the skills, the folder's skills by name and then the listed ones, and then in sorted file-path order, throws an `Error` naming the file and asking for a fresh export. An empty `options.skills` list checks no skill. That includes stale files under the plugin's owned generated names.

```ts
// src/application.test.ts
import { test } from 'vitest';
import { assertSkillsMatch } from '@loomcli/testing';

import { application } from './application.js';

test('committed skills match the application', async () => {
  await assertSkillsMatch(application, 'committed-skills', { moduleDirectory: import.meta.dirname });
});

// src/application.ts
import { Application } from '@loomcli/core';

export const application = new Application('notes').action(({ out }) => out.print('Ready.'));
```

Refresh the copy with [`loom skills export`](../../../docs/toolchain/skills.md), then commit it. The committed-copy directory resolves against the test's working directory. Pass `options.moduleDirectory` to resolve a relative skills `folder` against the application module's directory. `options.skills` selects declared skill names; omitting it checks every declared skill. An undeclared name fails with a correction.

`@loomcli/plugins` is an optional companion, loaded only when this assertion runs. Install it alongside `@loomcli/testing`. Without it, the assertion throws a sentence asking to install it; other testing helpers remain usable. An application with no recorded skills plugin or no declared skills fails with a correction. Loader and assembly errors propagate to the test runner.

## Testing a Command that uses a provider

```ts
import { vi } from 'vitest';

// Every run that builds the pool in this test file reads the fake.
vi.mock('../src/open-pool.js', () => ({
  default: () => ({ end: async () => {}, query: async () => [] }),
}));
```

In TypeScript, a provider's opener loads through `import()`, so the test runner's module mocking substitutes it: `vi.mock` in Vitest or `mock.module` in Bun, on the opener's module or on the driver beneath it. Core has no member that supplies a provided value to `run()` or `invoke`.

A unit test of an extracted handler states its provided values through [`actionContext`](#actioncontext), which builds the handler's context with no run, so no opener loads. The rule for a run is unchanged: `run()` and `invoke` still take no provided value.
