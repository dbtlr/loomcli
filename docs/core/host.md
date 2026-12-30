---
description: "The process handle a run reads its facts from and sends its effects to, the facts core copies into the host for each run, the child programs a run starts through it, and the run that fails when the working directory cannot be read."
binds: mixed
---

# Host

## The process handle

```ts sketch
import type { Readable, Writable } from 'node:stream';

import type {
  Background,
  Child,
  ExitCode,
  InputTerminal,
  OutputTerminal,
  ReleaseFacts,
  RenderingPolicy,
  SpawnOptions,
} from '@loomcli/core';

type ProcessSignal = 'SIGHUP' | 'SIGINT' | 'SIGQUIT' | 'SIGTERM' | 'SIGTSTP' | 'SIGCONT';
type SignalListener<Event extends ProcessSignal | 'exit'> = Event extends 'exit' ? (code: number) => void : () => void;

interface SignalSource {
  readonly terminal: Readable | undefined; // the stdin of the terminal this source's process is attached to
  on<Event extends ProcessSignal | 'exit'>(event: Event, listener: SignalListener<Event>): void;
  off<Event extends ProcessSignal | 'exit'>(event: Event, listener: SignalListener<Event>): void;
  raise(signal: ProcessSignal): void; // delivers the signal to this source's process
}
interface ProcessTerminal {
  readonly stdin: InputTerminal;
  readonly stdout: OutputTerminal; // columns and rows may be getters, read live
  readonly stderr: OutputTerminal;
  readonly background?: Background | undefined; // a stated background settles the run's, with no query
}
interface ProcessHandle {
  readonly argv: readonly string[];
  readonly program: readonly string[];
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly undecoded?: UndecodedText | undefined; // what the runtime could not decode, under Text outside UTF-8
  cwd(): string; // throws when the working directory cannot be read
  readonly home: string; // the operator's home folder
  readonly tmpdir: string; // the folder for temporary files
  readonly ceiling?: string; // a directory the configuration walk never looks above; none on the real process
  readonly platform: string;
  readonly arch: string;
  readonly libc: 'glibc' | 'musl' | undefined;
  readonly runtime?: { readonly name: 'bun' | 'node'; readonly version: string } | undefined; // the JavaScript runtime
  readonly uid: number | undefined;
  readonly pid?: number | undefined; // the process's own number
  isRunning?(pid: number): boolean; // whether the process with that number is running
  readonly timeZone: string;
  readonly locale?: string | undefined; // normalized as an LC_ALL value; read from env when omitted or empty
  readonly release: ReleaseFacts;
  readonly readSource?: (path: string, cwd: string) => string | undefined;
  readonly stdin: Readable;
  readonly stdout: Writable;
  readonly stderr: Writable;
  readonly terminal: ProcessTerminal;
  readonly signals: SignalSource;
  // starts a child program, under Child programs; core fills cwd and env from the run when the caller left them out
  spawn(
    command: string,
    args: readonly string[],
    options: SpawnOptions & { readonly cwd: string; readonly env: Readonly<Record<string, string | undefined>> },
  ): Child;
  // pauses the run's work for a length of time, under Waits; optional, and core waits on a real timer when a handle has none
  wait?(milliseconds: number, options?: { readonly signal?: AbortSignal }): Promise<void>;
  exitCode: ExitCode | undefined; // the one member core writes
  readonly publishEnv?: (name: string, value: string) => void;
}
type ProcessFields = Partial<Omit<ProcessHandle, 'cwd' | 'exitCode' | 'publishEnv' | 'signals' | 'spawn' | 'wait'>> & {
  readonly cwd?: string | (() => string);
};

function processHandle(fields?: ProcessFields): ProcessHandle; // the real process, each supplied field replacing its own

interface RunOptions {
  rendering?: RenderingPolicy;
  process?: ProcessHandle;
  signal?: AbortSignal;
}
```

```ts sketch
import { processHandle } from '@loomcli/core';
import { mockProcess } from '@loomcli/testing';

import { jsonkit } from './application.js';
import { panel } from './panel.js';

const fixture = new URL('./fixtures/doc', import.meta.url).pathname;

// An embedding host runs jsonkit on its own process, with stdout sent to one of its streams.
await jsonkit.run({ process: processHandle({ argv: ['keys', 'user'], stdout: panel }) });

// A test runs it with nothing taken from the machine, then reads what the run wrote.
const mock = mockProcess({ argv: ['keys', 'user'], cwd: fixture });
await jsonkit.run({ process: mock });
// mock.exitCode is 0, and mock.stdout.text holds the keys.
```

A process handle holds every process fact a run reads and receives every process effect it makes.

- **One handle per run.** `run({ process })` and `app.invoke(path, values, { process })` bind the handle when the run enters, and core never replaces it during the run. A run given none binds `processHandle()`, and an action's [`invoke`](invocation.md#invocation-by-name) binds its own run's handle.
- **The real process.** `processHandle(fields)` builds a handle over the process it runs in. Each fact it has not been given reads the process at the moment core reads it: `argv` is `process.argv` without the runtime and script prefix, `cwd()` is `process.cwd()`, `arch` is `process.arch`, `libc` is `glibc` or `musl` on Linux, from the runtime's report of a glibc version, and `undefined` elsewhere, `runtime` is `{ name: 'bun', version: process.versions.bun }` when Bun runs the process, a compiled binary included, because it runs on the Bun it embeds, and `{ name: 'node', version: process.versions.node }` otherwise, `uid` is `process.getuid()`, or `undefined` on a runtime with none, `pid` is `process.pid`, `isRunning(pid)` tests the process with signal 0, which delivers nothing, and answers `true` for a process that exists and belongs to another user, and `false` on Linux for one of this user's that has ended and that its parent has yet to collect, `home` is the handle's `env.HOME` when it is set and absolute, and otherwise the home the user database holds for the process's user, which is `os.homedir()`'s fallback, or the empty string when there is none; under Bun, for a user the local database does not list, the `HOME` the process started with, and `tmpdir` is the handle's `env.TMPDIR` when it is set and absolute, and otherwise `/tmp`, on Linux and macOS alike, so the machine's `TMP` and `TEMP` never reach a run whose `env` was supplied. A supplied `runtime: undefined` gives a handle with no runtime, as a supplied `libc: undefined` gives one with no C library. A supplied field replaces its whole field, so an environment map replaces the process's map rather than merging into it, and `home` and `tmpdir` follow the supplied map, so `processHandle({ env: { HOME: '/srv/notes' } })` has the home `/srv/notes`. A supplied `home` or `tmpdir` wins over the environment. It holds no `locale` unless one is supplied, so the run reads its locale from the handle's `env`; a supplied `locale` is normalized by the same rule, and the empty string reads as none, under [The locale](localization.md#the-locale). An absolute `cwd` string is the working directory, read with no failure. A relative one resolves against the process's working directory each time core reads it, so a process whose own working directory cannot be read fails the run with `WorkingDirectoryError`, as `cwd()` does. It takes no `signals`, no `spawn`, no `wait`, and no `publishEnv`, which it decides itself. Its `exitCode` writes `process.exitCode`, its `spawn` starts a real child program, its `wait` waits on a real timer, and its signal source is the real process's, which every handle `processHandle` builds shares.
- **A mock.** `mockProcess(fields)` from [`@loomcli/testing`](../../typescript/docs/reference/testing.md#mockprocess) builds a handle that reads nothing from the process. Every fact has a fixed default, its streams record what the run writes, and its signal source is its own, so a signal raised on it reaches only the runs that hold it. A mock given `terminal.keys` has a keyboard for stdin, the terminal of its own signal source, which answers a question's reads from the test's scripted keys.
- **Facts become the host.** Core copies the handle's facts into the run's [host](#host-facts) at entry, once, apart from the live width and height, `libc`, and `timeZone`, and resolves `locale` there from the handle's `locale` or its `env`. Core copies `libc` the first time the run's code reads `host.libc`, once per run, because the real process reads it from the runtime's report, and `timeZone` the first time the run's code reads `host.timeZone`, once per run, because the real process resolves it through `Intl`. A run that never reads either never asks the handle for it, except that an action's invocation with an explicit `timeZone` reads the parent's zone to decide whether to reuse its validated declared values. An invocation by name may supply its own `timeZone`, as [Host facts](#host-facts) states, with the resolved spelling returned by core's `resolveTimeZone`. Code reads the host, never the handle.
- **The ceiling.** `ceiling` is an optional directory that the [configuration plugin](../plugins/config.md#lookup)'s project walk never looks above: the walk looks in the ceiling directory itself and in no ancestor of it, so a test's walk stays inside its sandbox. The real process's handle names none, so a real run walks as it does without one, and `processHandle({ ceiling })` names one, as any supplied field replaces its own. A [mock](../../typescript/docs/reference/testing.md#mockprocess) names its working directory unless the test names another. Core copies the ceiling into `host.ceiling` at entry, once, right after it reads the working directory, so a run whose working directory cannot be read fails before core reads the ceiling, and a handle with no ceiling gives a host with no `ceiling` member. An invocation by name copies it the same way, and an action's `invoke` binds its run's handle and reads the same ceiling. A relative ceiling resolves against the run's working directory, `host.cwd`, lexically, as the directory option's value does, so a handle that names a working directory and a relative ceiling bounds the walk under its own working directory. Core copies the ceiling as the handle named it, and the walk resolves it. The ceiling bounds where that walk, and `loom init`'s walk for the [skill root](../toolchain/init.md#the-skill-root), look, and nothing else. No other code in Loom reads it, and it seals no file: the file system stays outside the handle, under **What the handle leaves out**.
- **Effects.** `run()` writes the handle's `exitCode` once the run's code is final, and `app.invoke` never writes it. Core listens and re-raises on the handle's `signals`, under [Listening](signals.md#listening), calls `publishEnv` for the variables [environment preparation](plugin-contract.md#environment-preparation) copies out, calls `spawn` for each [child program](#child-programs) code starts through `host.spawn`, and calls `wait` for each [wait](#waits) code makes through `host.wait`. A handle `processHandle` builds supplies `publishEnv`, which writes `process.env`, only when it was given neither `env` nor `cwd`; a mock supplies none.
- **Only the handle.** Core reads the global `process`, calls `os.homedir()`, `os.userInfo()`, and `os.tmpdir()`, and imports `node:child_process` only where it builds the real handle. The libraries that run inside a run, `@loomcli/plugins`, `@loomcli/prompts`, and `@loomcli/validators`, [`@loomcli/testing`](../../typescript/docs/reference/testing.md#mockprocess), and the [`loom` toolchain](../toolchain/README.md) use the same boundary. [Repository lint rules](../../typescript/vite.config.ts) isolate exceptions for the YAML reader’s debug settings, loading built-in modules, and toolchain readers that run in their own processes. A plugin reads its run's host. An application's own source is held to the same rule by the [`host-bypass`](../../typescript/docs/reference/eslint-plugin.md#host-bypass) lint rule. Two checks only the real process can answer stay with the real handle. The [background](background.md) query's foreground check applies when stdin is a real terminal stream, a terminal device of the process such as `process.stdin` or a stream opened on `/dev/tty`, and for any other stdin, such as a mock's, core skips it and the query runs whenever its skips allow. The check that a [content input](validation.md#content-inputs)'s path in an invocation by name does not resolve to the process's own stdin applies to every such call, whatever its handle, because a path reaches the real file system.
- **What the handle leaves out.** The handle owns a process's facts, its effects, the child programs it starts, and the waits a run makes. Clocks, timers other than a wait through the host, deadlines included, randomness, the network, and the file system stay outside it, so a run reads the time, bounds a call, sets its own timers, and touches files as any code does, and a mock seals none of them. A wait pauses the run's own work; a deadline races other work, and stays on a timer under [Waits](#waits). `tmpdir` names a folder and creates nothing.
- **A hand-built handle.** A caller may implement `ProcessHandle` itself. It implements every member, and a required member a later release adds is a breaking change for it, so `processHandle` and `mockProcess` are the ways to build one. `runtime`, `locale`, `undecoded`, `pid`, `isRunning`, and `wait` are optional on the handle for that reason, so a hand-built handle compiles unchanged, one that omits `locale` gives its run the locale `resolveLocale` reads from its `env`, and one that omits `wait` gives its run waits on a real timer. `runtime` and `locale` are optional on the host type too, as `ceiling` is, because the host is an input type a test may state whole. Core always sets both members on a run's host: `runtime` to `undefined` when the handle holds none, and `locale` to a tag in every run. `wait` is optional on the handle and on the host type for the same reason, and core sets it on every run's host, through the handle's `wait` or a real timer when the handle has none, so code calls `host.wait?.(…)`, which under a test's stated host without `wait` waits not at all.
- **Names.** `processHandle` and `resolveLocale` are exported from `@loomcli/core`, and so are the types `ProcessHandle`, `ProcessFields`, `JavaScriptRuntime`, `UndecodedText`, `ProcessTerminal`, `SignalSource`, `SignalListener`, `ProcessSignal`, and `RunOptions`.

## Host facts

`run({ signal })` supplies a caller-owned `AbortSignal` that cancels the run, as [Signals, cancellation, and shutdown](signals.md) describes; it is the path for an embedding host or a test, and a [shutdown](signals.md#the-shutdown) aborts the run as well. The run's host holds these facts, copied from its process handle at invocation entry, before graph build, except that terminal width and height are read live, and `libc` and an inherited `timeZone` are copied on the run's first read of each. An invocation by name may instead supply its time zone.

| Field              | Value                                                         |
| ------------------ | ------------------------------------------------------------- |
| `argv`             | Application tokens without the runtime and script prefix      |
| `program`          | The words that start this application again, before `argv`: a compiled binary, or the runtime and the script, with [two options](#how-bun-starts-a-bundle) between them when Bun runs a bundle; frozen |
| `undecoded`        | What the runtime could not decode of `program` and `env`, or `undefined`, under [Text outside UTF-8](#text-outside-utf-8) |
| `platform`         | The process's platform string, such as `linux` or `darwin`    |
| `arch`             | The process's CPU architecture, such as `x64` or `arm64`      |
| `libc`             | `glibc` or `musl` on Linux, and `undefined` elsewhere          |
| `runtime`          | The JavaScript runtime the process runs on: its `name`, `bun` or `node`, and its `version`, such as `{ name: 'bun', version: '1.3.2' }`; frozen. `undefined` when the handle holds none: a hand-built handle that omits it, or one `processHandle` or `mockProcess` builds from `runtime: undefined` |
| `uid`              | The process's user ID, or `undefined` on a runtime with none   |
| `pid`              | The process's own number, such as `48213`. Optional on the type, and `undefined` when the handle has none |
| `isRunning`        | `(pid) => boolean`: whether a process with that number is running on this computer, whoever owns it. It sends no signal. A number the system has given to another program answers `true` for that program, and a number from another process namespace, such as a container's, is looked up in this process's own. A process that has ended and that its parent has yet to collect answers `false` on Linux when it is this user's, and `true` otherwise. Optional on the type, and `undefined` when the handle has none. The [installed-files module](installation-record.md#installed-files) asks it whether the command that holds a lock was killed |
| `cwd`              | Working directory; a `cwd()` read that throws fails the run, under [An unreadable working directory](#an-unreadable-working-directory) |
| `home`             | The operator's home folder, such as `/home/me`, under [The home and temporary folders](#the-home-and-temporary-folders) |
| `tmpdir`           | The folder for temporary files, such as `/tmp`                 |
| `ceiling`          | Optional: the directory the configuration walk never looks above, present only when the handle names one, under [The process handle](#the-process-handle) |
| `timeZone`         | The effective IANA time zone, such as `America/New_York`, in the spelling `Intl.DateTimeFormat` resolves, which a validator reads to place a local time; an invocation by name may supply it through `timeZone` |
| `locale`           | The operator's locale as a canonical BCP 47 tag, such as `de-AT`, read from `LC_ALL`, `LC_MESSAGES`, and `LANG`, or from the handle's own `locale`, under [The locale](localization.md#the-locale); a run's phrasebooks match its first subtag. Optional on the type, as `runtime` is; core sets it on every run's host |
| `env`              | Map of environment names to strings or `undefined`            |
| `stdin`            | Node `Readable` connection                                    |
| `stdout`, `stderr` | Node `Writable` connections                                   |
| `terminal`         | Each stream's `isTTY` value, captured once, plus output `columns` and `rows`, which are live readings, and the run's settled [`background`](background.md) |
| `readSource`       | Optional `(path, cwd) => string \| undefined`, one source file for a [Developer Diagnostic](declaration-faults.md#developer-diagnostics) |
| `raise`            | `(signal: 'SIGINT' \| 'SIGQUIT' \| 'SIGTSTP') => boolean`: raises the signal a key read in raw mode stands for on the run's signal source when `stdin` is that source's own terminal and answers `true`, and otherwise raises nothing and answers `false`, under [Raw-mode readers](signals.md#raw-mode-readers) |
| `spawn`            | `(command, args, options?) => Child`: starts a child program through the run's handle, under [Child programs](#child-programs) |
| `wait`             | `(milliseconds, options?) => Promise<void>`: pauses the run's work through the run's handle, cancelled by `options.signal`, under [Waits](#waits). Optional on the type, as `runtime` is; core sets it on every run's host |
| `release`          | The [release facts](release-facts.md) the build baked in, or `{ build: 'source' }` when it baked none, with the installation core [reads or derives](installation-record.md#reading-the-installation). Core freezes the facts. |

Each fact comes from the run's handle, apart from an invocation by name's optional per-call time zone. The real process's handle reads `timeZone` from the zone `Intl.DateTimeFormat` resolves, which honours `TZ`, and core copies it once per run, the first time the run's code reads it; no field holds the current time. Without a per-call `timeZone`, an invocation by name copies it the same way, and an action's `invoke` keeps its immediate parent's effective zone, read from the parent only when the call's code reads it. A supplied `env` replaces the process's map. Terminal facts remain independent of supplied streams. Core copies each stream's `isTTY` once, because a stream does not change kind mid-run. The real process's handle backs `host.terminal.stdout.columns`, `host.terminal.stdout.rows`, `host.terminal.stderr.columns`, and `host.terminal.stderr.rows` with a live read of the stream each time they are read, and Node and Bun both update those values when the window resizes. The type stays `number | undefined`, and a missing or zero reading is `undefined`. A supplied `terminal` holds plain numbers, which stay fixed, or its own getters, which are as live as the getters. Core keeps a handle's getter rather than copying its value.

An [invocation by name](invocation.md#invocation-by-name) may supply `timeZone`, an IANA name that core's public `resolveTimeZone(timeZone: string): string | undefined` accepts. It constructs `new Intl.DateTimeFormat('en-US', { timeZone })` and returns `resolvedOptions().timeZone`, or `undefined` when construction fails or that resolved name starts with `+` or `-`. It therefore refuses numeric offsets even when the supplied string uses a Unicode minus. `host.timeZone` holds the resolved name before validation, following the same spelling rule as the real process handle's `processTimeZone`. The check neither trims the input nor reads a `process` global or inherited zone. Nested invocations inherit their immediate parent's zone and may supply their own. The bound process handle, the parent, and concurrent invocations keep their zones, and no other host fact has a per-call override. Invalid names resolve an `InputError` with exit 2 under [Invocation by name](invocation.md#invocation-by-name).

`host.terminal` always holds the handle's reading. The POSIX `COLUMNS` variable in `host.env` never changes it. `COLUMNS` only narrows the `columns` that a view context reports for a destination that is a terminal, as [Width, padding, and multiline lanes](styles.md#width-padding-and-multiline-lanes) states.

Installed [environment preparation](plugin-contract.md#environment-preparation) hooks may add variables after capture and before declared values or inputs validate. Core preserves defined values, including empty strings. An argv run passes each accepted addition to its handle's `publishEnv`, when the handle has one; named invocations never do. A handle `processHandle` builds has one, which writes `process.env`, only when it was given neither `env` nor `cwd`. Other captured facts, including `timeZone`, `locale`, and release facts, remain unchanged, so a `LANG` a hook adds never changes the run's locale.

The environment snapshot is a plain, case-sensitive map on every operating system. Keys retain their original spelling; `Path` and `PATH` are distinct lookups.

The real process's handle reads `program` from the process and the build: a compiled binary reads `[process.execPath]`, because the binary is the whole program, and any other run reads `process.execPath` followed by the absolute path of `process.argv[1]`, the script the runtime ran, with [two options](#how-bun-starts-a-bundle) between them when Bun runs a bundle, or `[process.execPath]` alone when there is none. A run is a compiled binary when the build baked `compiled: true`, which `loom build` bakes for a compile target alone; the release facts do not repeat it. So `[...host.program, ...host.argv]` starts the same application again, without the options the runtime was started with, `process.execArgv`, and a [service unit](../plugins/service.md) runs `host.program`. A supplied `program` replaces the whole list, and an `invoke` keeps the outer run's.

The real process's handle captures the baked [release facts](release-facts.md) and the [installation](installation-record.md#reading-the-installation) core reads or derives for the running application. A supplied `release` replaces the facts whole. An action reads the build, release, and installation from `host.release`.

Core copies argv, environment values, and each stream's `isTTY` value, and it reads terminal width and height live. It settles `host.terminal.background` once per run rather than copying it, under [Background](background.md), and a handle's `terminal` may state a background or omit it. It retains the handle's stream connections. Parsing does not modify `host.argv`. Application code owns when content is read. Core probes declared [content inputs](validation.md#content-inputs) and supplies their lazy read methods. Apart from those declared sources, core reads only these: a source file for a defect's findings in a development build, through `readSource`, under the guards [Developer Diagnostics](declaration-faults.md#developer-diagnostics) states; the installation record's `install.json`, under the rules of [Reading the installation](installation-record.md#reading-the-installation); and, for the [background](background.md) query's foreground check only, `/proc/self/stat`, or the output of `ps` for its own process where `/proc` is missing, only when it is about to query a real terminal; that `ps` is the real handle's own child, run inside its module and outside `host.spawn`. Core writes none. The real process's handle supplies `readSource(path, cwd)` as a synchronous read of a UTF-8 file that resolves both paths through symbolic links and answers `undefined` for a file outside `cwd`, for a path that is not a regular file, such as a FIFO or a device, for a file larger than 1 MiB, and for any failure. A supplied `readSource` replaces it like any other field, so a test supplies its own reader, and a reader that always answers `undefined` leaves the findings at the stack location.

The public declarations include Node stream types. The package supplies their type dependency and an explicit declaration reference. Core exports the `Host` and `Out` types, so a helper extracted out of an action, such as a reader that opens a file or `host.stdin`, states its own parameters without reading them back off the action context.

### How Bun starts a bundle

Before any code of a program runs, Bun reads the `bunfig.toml` and the `.env` files of the working directory. An application is started in folders that belong to other projects, so a project's `preload` would run inside it, a `preload` Bun cannot find or a `bunfig.toml` it cannot parse would end it with exit 1, and the project's `.env` values would reach it as its own environment. A [compiled binary](../toolchain/build.md#loom-build) reads neither file. A bundle has no say in how it is started, so `host.program` holds two options that turn both off:

```text
/opt/bun --no-env-file --config=/dev/null /srv/notes/main.js
```

- **When.** The real process's handle adds them when Bun runs a script that baked [release facts](release-facts.md), whichever target bundled it, on any platform but Windows, which has no `/dev/null`. A run from source holds none, because its own package's `bunfig.toml` can say how to load it. Neither does a run on Node, which reads neither file.
- **What they reach.** Every program that starts the application from `host.program`: an [agent hook](../plugins/agent-hooks.md), an [MCP registration](../plugins/mcp.md), a [service unit](../plugins/service.md), the [update refresh](../plugins/self-update.md#update-notices), and an author's own `host.spawn`. A command an earlier version wrote without them keeps running without them until its `install` runs again.
- **What they do not reach.** A bundle an operator starts as `bun main.js` still reads both files, because Bun has read them before Loom runs. So does one a [completion script](../plugins/completion.md) starts, because the script calls the application by the name the operator typed.
- **Finding the script.** When `host.program` holds more than one word, the script is the last. It is at no fixed place from the front. A list of one word, a compiled binary or a runtime that ran no script, holds none.
- **Reading `.env` on purpose.** An application that reads the working directory's `.env` files installs the [dotenv plugin](../plugins/dotenv.md), which reads them itself.

## Text outside UTF-8

A Unix path can hold bytes that are not UTF-8. The JavaScript runtime puts U+FFFD in place of such bytes before any code runs, so `host.program` and `host.env` can hold text that names another file, and that text reads as a literal U+FFFD does. `host.undecoded` tells the two apart:

```ts sketch
interface UndecodedText {
  readonly program?: string; // the first word of host.program with each byte outside UTF-8 as \xFF; absent when the word is exact
  readonly variables: readonly string[]; // the names of the variables in host.env whose values are outside UTF-8
}
```

It is `undefined` when both are exact, and a literal U+FFFD is exact. An `onEnvironment` hook reads it as `context.host.undecoded`. Code that writes the program's path or a variable into a file, or builds a path from one, should refuse text the runtime could not decode. The [agent hooks](../plugins/agent-hooks.md#checks-first), [MCP](../plugins/mcp.md#checks-first), and [service](../plugins/service.md#the-unit) plugins refuse such a program path, and the service and [dotenv](../plugins/dotenv.md#references) plugins refuse such a variable's value.

- **Where it is found.** The real process's handle reads the bytes from `/proc/self` on Linux, and only when the text holds U+FFFD. Without a readable `/proc`, `undecoded` is `undefined`. macOS refuses a file name outside UTF-8. A variable counts while it holds what the process's own bytes decode to, so one the application has set since is exact.
- **What it leaves out.** Node and Bun look for a script by the text of its path, so a script never starts by a path outside UTF-8, and the script's word in `host.program` is exact. So `program` concerns the runtime's own path, or a compiled binary's. `host.cwd` and `host.argv` have no such fact. When `HOME` or `TMPDIR` supplies `host.home` or `host.tmpdir`, `variables` names it.
- **A supplied fact.** `processHandle` says nothing of a `program` or an `env` it was given, because the text is the caller's own. A test supplies `undecoded` to a mock.
- **In Rust.** The host keeps the bytes, so `Host::program_os()` and `Host::env_os(name)` answer them, and a word or value whose `to_str()` is `None` has no text that names it.

## The home and temporary folders

```ts
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { applicationDirectory, Command } from '@loomcli/core';

export const archive = (
  writeArchive: (scratch: string, cache: string | undefined) => Promise<void>,
) => new Command('archive', { description: 'Write every note to one archive.' }).action(
  async ({ host }) => {
    // With home `/home/me` and no XDG_CACHE_HOME: { path: '/home/me/.cache/notes' }.
    // With XDG_CACHE_HOME `/srv/cache` in host.env: { path: '/srv/cache/notes' }.
    const cache = applicationDirectory('cache', 'notes', host);
    const scratch = mkdtempSync(join(host.tmpdir, 'notes-export-'));
    try {
      await writeArchive(scratch, 'path' in cache ? cache.path : undefined);
    } finally {
      rmSync(scratch, { force: true, recursive: true });
    }
  },
);
```

`host.home` is the one way Loom reads the operator's home folder, and `host.tmpdir` the one way it reads the folder for temporary files. Core's [`applicationDirectory`](installation-record.md), the configuration, completion, logging, manpage, service, and skills plugins, and the `loom` toolchain read them there, never from `HOME` or `TMPDIR` in `host.env`, so a mock's run reads the mock's folders.

- **They follow the handle's environment.** A handle's `home` is its absolute `env.HOME`, and its `tmpdir` its absolute `env.TMPDIR`, unless `home` or `tmpdir` is supplied, so an absolute `HOME` in the handle's environment and `host.home` never disagree unless `home` is supplied.
- **Copied once, before environment preparation.** Core copies both at entry, from the handle, as it copies the other facts. Environment preparation adds variables after that, so a `HOME` or `TMPDIR` that a `.env` file adds reaches `host.env` and moves no folder Loom reads.
- **XDG variables still win.** The XDG base-directory variables, such as `XDG_STATE_HOME`, `XDG_CACHE_HOME`, `XDG_CONFIG_HOME`, and `XDG_DATA_HOME`, and zsh's `ZDOTDIR`, are environment facts, so Loom reads them from `host.env`. An absolute one wins over the folder under `host.home` wherever it wins today, and an unset, empty, or relative one falls back to `host.home`.
- **A home that is not absolute.** A relative `HOME` is passed over for the user database's home, so the real process's `home` is empty only when `HOME` is unset, empty, or relative and the user database holds no home for the user, and a supplied `home` is what the caller gave. Code that places a folder under it treats a `home` that is not an absolute path as unresolved and names `HOME`, the variable an operator sets to fix it, as `applicationDirectory`'s `{ variable: 'HOME' }` answer does.
- **Who the operator is.** `host.uid` is the user's identity, and `host.env.USER` is the name to show for them, so no code calls `os.userInfo()`.

## Child programs

```ts sketch
import type { Writable } from 'node:stream';

import type { ProcessSignal } from '@loomcli/core';

type SpawnOptions = {
  readonly cwd?: string; // host.cwd when omitted; a relative path resolves against it
  readonly env?: Readonly<Record<string, string | undefined>>; // host.env when omitted, replaced whole when given
} & (
  | ({
      readonly detached?: false;
      readonly stdout?: 'capture' | 'ignore' | 'inherit' | Writable; // 'capture' when omitted
      readonly stderr?: 'capture' | 'ignore' | 'inherit' | Writable; // 'capture' when omitted
      readonly signal?: AbortSignal; // an abort ends the child, or its process group, with SIGTERM
    } & (
      | { readonly input?: string | Uint8Array; readonly stdin?: never; readonly processGroup?: boolean } // written to the child's stdin, which then ends; an empty stdin when omitted
      | { readonly stdin: 'pipe'; readonly input?: never; readonly processGroup?: boolean } // written through child.stdin while the child runs
      | { readonly stdin: 'inherit'; readonly input?: never; readonly processGroup?: false } // the run's own stdin
    ))
  | { readonly detached: true } // its own process group, every stream ignored, and the process never waits for it
);
interface ChildOutput {
  readonly bytes: Uint8Array; // the bytes collected from a captured stream before settlement
  readonly text: string; // the bytes decoded as UTF-8
}
type ChildExit =
  | {
      readonly kind: 'exited';
      readonly code: number; // the exit status, or 128 plus the number of the signal that ended the child
      readonly signal?: string | undefined; // the name of the signal that ended the child, such as 'SIGTERM'
      readonly stdout: ChildOutput;
      readonly stderr: ChildOutput;
    }
  | { readonly kind: 'unstarted'; readonly error: Error }
  | { readonly kind: 'abandoned'; readonly stdout: ChildOutput; readonly stderr: ChildOutput };
interface ChildStdin {
  write(chunk: string | Uint8Array): Promise<void>; // resolves once the chunk is accepted; never rejects
  end(): Promise<void>; // resolves once stdin is flushed and closed; never rejects
}
interface Child {
  readonly exited: Promise<ChildExit>; // never rejects
  readonly stdin?: ChildStdin | undefined; // present when the spawn named stdin: 'pipe'
  abandon(): void; // releases the host’s connections without signalling the child
  kill(signal?: ProcessSignal | 'SIGKILL'): void; // SIGTERM when omitted; the whole group under processGroup; does nothing once the child has exited
}
```

```ts
import { Command, FatalError } from '@loomcli/core';

export const revision = new Command('revision', { description: 'Print the commit the notes folder is at.' }).action(
  async ({ host, out, signal }) => {
    const exit = await host.spawn('git', ['rev-parse', 'HEAD'], { cwd: 'notes', signal }).exited;
    if (exit.kind === 'unstarted') {
      throw new FatalError('notes cannot find git. Install git, then run the command again.');
    }
    if (exit.kind !== 'exited' || exit.code !== 0) {
      throw new FatalError(`git could not read the notes folder: ${exit.stderr.text.trim()}`);
    }
    await out.print(exit.stdout.text.trim());
  },
);
```

```ts sketch
import { createInterface } from 'node:readline';
import { PassThrough } from 'node:stream';

import { Command, FatalError } from '@loomcli/core';

// git and every helper it starts end together, at the deadline or when the run is cancelled.
export const fetch = new Command('fetch', { description: 'Fetch the notes remote.' }).action(
  async ({ host, signal }) => {
    const child = host.spawn('git', ['fetch', 'origin'], { cwd: 'notes', processGroup: true, signal });
    const deadline = setTimeout(() => child.kill('SIGTERM'), 60_000);
    const exit = await child.exited;
    clearTimeout(deadline);
    if (exit.kind === 'exited' && exit.signal === 'SIGTERM' && !signal.aborted) {
      throw new FatalError('git fetch ran past one minute. Check the network, then run the command again.');
    }
  },
);

// Each question is written once the answer to the one before it has been read.
export const sum = new Command('sum', { description: 'Add each pair of numbers.' }).action(
  async ({ host, out, signal }) => {
    const answers = new PassThrough();
    const lines = createInterface({ input: answers })[Symbol.asyncIterator]();
    const child = host.spawn('bc', [], { signal, stdin: 'pipe', stdout: answers });
    void child.exited.then(() => answers.end());
    for (const question of ['1 + 1', '2 + 3']) {
      await child.stdin?.write(`${question}\n`);
      const answer = await lines.next();
      if (answer.done) throw new FatalError('bc ended before it answered. Install bc, then run the command again.');
      await out.print(answer.value);
    }
    await child.stdin?.end();
    await child.exited;
  },
);
```

`host.spawn(command, args, options)` starts a child program through the run's process handle. It is the one way a run starts another program, a [child program](../glossary.md#compilation-and-invocation): Loom's own children start this way, the service plugin's `systemctl`, `loginctl`, and `launchctl`, with `getent` and `runuser` on Linux or `dscl` and `sudo` on macOS for a system install, the MCP plugin's `claude` and `codex`, the completion plugin's profile query, the skills, completion, and manpage refreshes, the update notices' refresh, and the toolchain's `git`, `pnpm`, and `bun`, the help plugin's pager, and the prompts library's editor, so a [mock](../../typescript/docs/reference/testing.md#mockprocess)'s run starts no real program. The one child core starts outside it is the [background](background.md) query's `ps`, which the foreground check runs where `/proc` is missing: it is the real handle's own child, run inside the real handle's module, and a mock's run never reaches it.

- **No shell.** `command` is a path, or a name the `PATH` of the child's environment resolves, and each word of `args` reaches the child as it is. No shell runs, so no word is evaluated or split. A caller that needs one names it as the program, as [help paging](../plugins/help.md#help-paging) runs `/bin/sh -c` for the operator's `PAGER` and the [editor question](../libs/prompts.md#which-editor) for the operator's `VISUAL` or `EDITOR`, the two children Loom ships that run through a shell, because each command line is the operator's own.
- **Where it runs.** The child runs in `host.cwd` and with `host.env`, which holds what environment preparation added, unless the options name others. A relative `cwd` resolves against `host.cwd`, and a supplied `env` is the child's entire environment, as a supplied field is everywhere else. Core fills both before it calls the handle's `spawn`, so the handle always receives an absolute `cwd` and a whole `env`.
- **Its stdin.** The child reads `input` and then the end of its stdin, or an ended stdin when there is no `input`, so it reads the run's stdin only under `stdin: 'inherit'`, and what the caller writes while it runs only under `stdin: 'pipe'`. A child that exits before it reads all of its `input` closes the pipe early, which is no failure: the rest of the input is dropped, and the exit reports the child's code. `stdin: 'inherit'` gives the child the run's own stdin, the descriptor itself when that is the real process's own, so an interactive child such as `$EDITOR`, `git commit` without `-m`, or `ssh` reads the operator's keys. `host.spawn` does not lend the terminal. When live regions are open, the caller starts such a child inside [`out.lendTerminal`](output.md#lending-the-terminal), as the editor question does, so no frame draws over the child's screen. A type allows `input`, `stdin: 'pipe'`, or `stdin: 'inherit'`, at most one.
- **A piped stdin.** Under `stdin: 'pipe'`, `child.stdin` is the child's stdin, which the caller writes while the child runs and then ends; `child.stdin` is present exactly then, a child that never started included, and absent on any other child. Core passes `stdin: 'pipe'` to the handle unchanged under every door, because it involves none of the run's streams.
  - **`write(chunk)`** writes a string as UTF-8, or bytes as they are, and resolves once the runtime has accepted the chunk for the pipe, so a caller that awaits each write never has more than one chunk queued, and chunks reach the child in call order. A write after the child has exited, after `abandon()`, or after `end()` does nothing and resolves. A write the pipe refuses, because the child closed its stdin, resolves and drops the chunk: a child that stops reading is no failure, as one that exits before it reads all of its `input` is none.
  - **`end()`** resolves once every accepted chunk is flushed and the pipe is closed, so the child reads the end of its stdin. On a child that has exited or been abandoned it resolves at once, and a second call resolves once the first has closed the pipe.
  - **A call still pending.** A `write()` or `end()` still pending when the runtime reports the child's exit or its failed start, or when the caller calls `abandon()`, resolves then and drops its unaccepted bytes. On a child that never started, `write()` and `end()` do nothing and resolve at once.
  - **Neither rejects, and neither signals.** Neither promise rejects. Ending stdin sends no signal, and `kill()` and an abort of the spawn's `signal` neither write to nor end stdin. When the runtime reports the child's exit, the host closes its end of the pipe. `exited` does not wait for stdin to end.
- **Its streams.** A `capture` stream collects bytes the child writes to it until settlement, with no size limit, into the exit's `stdout` or `stderr`. Streams that were not captured have empty output. An `ignore` stream discards them. An `inherit` stream is the run's own stream of the same name, `host.stdout` or `host.stderr`. A `Writable` receives the bytes through a pipe as the child writes them, so the child never sees a terminal there. Neither stream is ended, so the run writes after the child.
- **What the handle receives.** Core passes `inherit`, for stdin, stdout, or stderr, to the handle's `spawn` only when the run's stream is the handle's own stream. Otherwise, under `app.invoke`, an action's `invoke`, an MCP tool call, or any run whose stream is a capture sink, core passes the run's stream as a `Writable`, and for stdin, which an invocation by name does not have, no `input`, so the child reads an ended stdin. The handle answers `inherit` with its own stream: the real process's handle passes the descriptor when the stream is `process.stdin`, `process.stdout`, or `process.stderr`, so the child sees a terminal there as the run does, and pipes any other stream; a mock answers it from its own streams.
- **Waiting for it.** `spawn` returns the child at once, and the real handle's `spawn` never throws: a child that cannot start arrives through `exited`. A [mock](../../typescript/docs/reference/testing.md#mockprocess)'s `spawn` throws for a command it has no script for, so a test learns of the missing script at once instead of through an `unstarted` exit that code may pass over; code that must survive any handle catches a throw from `spawn` as it handles `unstarted`. `exited` resolves after the child exits and its streams close, when the runtime reports a failed start, or when the caller calls `abandon()`. It never rejects. `code` is the child's exit code, or 128 plus the number of the signal that ended it, as a shell reports, and `signal` is that signal's name as the runtime reports it, such as `'SIGTERM'`, or `undefined` for a child that exited on its own, so a child that `SIGTERM` ended answers `code` 143 and `signal` `'SIGTERM'`, and one that exited with status 143 answers `code` 143 and `signal` `undefined`. `signal` names any signal, one the child received from Loom, from another process, or from itself. It is optional on the type, so a hand-built handle's children compile without it, and `processHandle` and `mockProcess` set it on every `exited` answer. `unstarted` means no child ran: no program answered to the command, or the runtime refused to start it, and `error` is the runtime's error, whose `code`, such as `ENOENT`, says which. An attached child and its open pipes keep the process alive until the child ends and the pipes close, or until the caller abandons it.
- **Signalling it.** An abort of `signal` sends `SIGTERM` to the child, or to its whole group under `processGroup`, and a signal already aborted sends it as soon as the child starts. Pass the run's `signal` to signal the child when the run is cancelled, a [shutdown](signals.md#the-shutdown) included. `kill(signal)` delivers a signal to the child, such as one the run forwards, or `SIGKILL`, which no child can handle, for an [`onShutdown`](signals.md#onshutdown) handler that must end the child before the process ends. `spawn` sets no time limit; a caller that wants one passes `AbortSignal.timeout(ms)`, or combines it with the run's signal through `AbortSignal.any`, and a caller that escalates from `SIGTERM` to `SIGKILL` calls `kill('SIGKILL')` on its own timer. `Child` exposes no process id, so no caller signals an id that may already name another process.
- **Abandoning it.** Call `abandon()` to stop waiting and allow the host process to exit. The call sends no signal. To signal and then stop waiting, call `kill()` first. Both `kill()` and an abort of the spawn's `signal` still deliver signals until the runtime reports the child's own exit.
  - **The answer.** `exited` settles at once as `abandoned`, with the output captured so far and no `code`. If the runtime already reported the child's exit and its pipes are still open, for example because a descendant holds them, the answer is `exited` with the reported code and the output captured so far. Once settled, the answer stays the same on later calls to `abandon()` or later events from the child. Abandoning a detached child settles `abandoned` with empty output.
  - **Output pipes.** The handle unreferences the child and its piped stdout and stderr. It stops capturing output and unpipes each destination while continuing to drain the pipes while the host runs. This includes `Writable` destinations and inherited streams that the handle pipes. Bytes already written to a destination remain its responsibility and can still keep the process alive. After the host exits, writing to an abandoned pipe can end a child with the default `SIGPIPE` disposition.
  - **Stdin pipe.** The handle unpipes the stdin source, if any, and closes the child's pipe. The source stays open. The child reads the bytes already in the pipe, then receives EOF. Node.js drops queued input. Bun can still deliver input that its runtime already queued. That write can keep the host alive until the child reads the input or ends.
  - **Directly inherited descriptors.** A child can keep reading or writing the process's own descriptors, including the terminal. An abandoned child without `processGroup` stays in the application's own process group, so terminal Ctrl-C still reaches it while the group is in the foreground. An abandoned group child stays in its own group, and no terminal key reaches it.
- **A process group of its own.** With `processGroup: true` an attached child starts in a session and process group of its own, as `setsid` makes it, with no controlling terminal, while its streams connect as any attached child's do and the process waits for it. `kill(signal)` and an abort of the spawn's `signal` always deliver the signal to the whole group, the child and every process it started that stayed in its group, so a `git fetch` and the helpers it starts end together. Delivery stops when the runtime reports the child's own exit, as it does for any attached child: a member that outlives the child takes no later signal. A type forbids `processGroup: true` with `stdin: 'inherit'`, because the child would read the terminal while no terminal key reaches it. The terminal sends its keys' signals to its own foreground group, so:
  - **Ctrl-C and Ctrl-\\** no longer reach the child. They start the run's [shutdown](signals.md#the-shutdown), which aborts the run's `signal`, so a caller that passes the run's `signal` to the spawn ends the group with `SIGTERM`. A group child spawned without it, and never killed, outlives a Ctrl-C. A terminal hangup reaches the child the same way, through the run's `SIGHUP` shutdown.
  - **Ctrl-Z** stops the run and not the child. The group has no parent in its session, so the kernel discards a `SIGTSTP` with the default disposition sent to it, and `kill('SIGTSTP')` does not stop it either; a child that handles `SIGTSTP` still receives it.
  - **`/dev/tty`** cannot be opened in the child, so a program that asks the operator there, such as `git` or `ssh` asking for a password, fails its question with its own error.
- **Detached.** With `detached: true` the child starts in a session and process group of its own, with no controlling terminal, every stream ignored, and no input, and the process never waits for it, so it outlives the run and a Ctrl-C at the terminal does not reach it. It takes no `signal`, because nothing in the run ends it, which is what the update notices' refresh needs.
- **Names.** The types `SpawnOptions`, `Child`, `ChildExit`, `ChildOutput`, and `ChildStdin` are exported from `@loomcli/core`.

## Waits

```ts
import { Command } from '@loomcli/core';

export const settle = new Command('settle', { description: 'Wait for the cache to settle, then report.' }).action(
  async ({ host, out, signal }) => {
    // Under mockProcess this ends on the next turn, and the mock records 2000 in `waited`.
    await host.wait?.(2000, { signal });
    await out.success('The cache has settled.');
  },
);
```

`host.wait(milliseconds, options?)` pauses the run's own work for `milliseconds` and resolves with no value. It is optional on the `Host` type, because a test may state a host whole, and core sets it on every run's host, so code calls `host.wait?.(…)`.

- **Through the handle.** Core passes each wait to the run's handle's `wait`, with the same `milliseconds` and `options`, and returns its promise, so the handle receives a wait whose signal has already aborted too. A handle with no `wait`, such as one a caller built by hand, gets the wait on a real timer, as the real handle's own.
- **The real handle.** It waits on a real timer, as `setTimeout` does, so a length that is not a whole number of milliseconds of at least 1 waits as `setTimeout` waits for it. An abort clears the timer, so a cancelled wait holds the process open no longer.
- **Cancelling.** `options.signal` cancels the wait: the promise rejects with the signal's `reason` when the signal aborts before the time has passed, and at once when it has already aborted. Pass the run's `signal` so a cancelled run, a [shutdown](signals.md#the-shutdown) included, ends the wait. Without a signal the wait runs its full length.
- **A mock.** [`mockProcess`](../../typescript/docs/reference/testing.md#mockprocess) ends each wait on the event loop's next turn, whatever its length, and records it, unless the test gives it `waits: 'real'`.
- **A wait, not a deadline.** A wait is time the run's own work stands still, such as the [service plugin](../plugins/service.md#the-start-window)'s start window and launchd's unload poll, which wait through `host.wait`. A deadline is a limit that races other work, such as a child program's time limit, which a caller builds with `AbortSignal.timeout(ms)` under [Child programs](#child-programs). A deadline stays on a timer, because a mock that ended it at once would end the work it bounds. The service plugin's waits go through `host.wait`, and a first-party library that adds a wait uses it.

## An unreadable working directory

```ts sketch
class WorkingDirectoryError extends LoomError {
  static override readonly code: string; // 'working-directory-unreadable'; the exit code is LoomError's 1
  constructor(options?: ErrorOptions); // the message is fixed
}
```

```ts
import { WorkingDirectoryError, type Application } from '@loomcli/core';

export async function readKeys(jsonkit: Pick<Application, 'invoke'>) {
  // The process sits in a directory another process removed, such as a deleted git worktree.
  // run() writes `jsonkit: The current working directory cannot be read. Change to a directory that
  // exists and run the command again.` to stderr and resolves 1; invoke() resolves failed.
  const outcome = await jsonkit.invoke(['keys'], { options: { file: '/srv/doc.json' } });
  if (outcome.status === 'failed' && outcome.failure instanceof WorkingDirectoryError) {
    // outcome.form.code is 'working-directory-unreadable', and outcome.exitCode is 1.
  }
}
```

A process whose working directory was removed cannot read it, and the platform's `process.cwd()` throws, so the real process's `cwd()` throws. Core reads the working directory for every run, so the run fails cleanly under one rule, as git does, and neither door rejects with the platform's error.

- **Read once.** `run()` and `app.invoke` call the handle's `cwd()` through one shared step, once per run. When it throws, the run fails with `WorkingDirectoryError` before the graph builds. An absolute `cwd` string given to `processHandle` and any `cwd` string given to `mockProcess` never throw, a relative one given to `processHandle` throws when the process's own working directory cannot be read, a `cwd` function given to either throws as it chooses, a `cwd` function given to `mockProcess` with no `ceiling` also answers the [ceiling](#the-process-handle), so core calls it a second time, once, right after the first read succeeded, and a throw on that call fails the run with the same error, so a test reaches the failure in-process, and an action's `invoke` reads its run's `cwd` and calls nothing.
- **The failure.** `WorkingDirectoryError` exits 1, and its [failure code](failures.md#failure-codes) is `working-directory-unreadable`. Its `message` is `The current working directory cannot be read. Change to a directory that exists and run the command again.`, and core's default text opens it with the application name, as it opens a usage error's line. It is an operator failure, not a defect, so both builds print the same bytes. Its `cause` is the value the capture threw.
- **Where it reports.** It is raised before the graph builds, so its `path` is `[]`, no `onFailure` hook runs, and no view override applies, because overrides register at build: core's default text writes it. The [failure view context](failure-views.md#failure-view-context) reads `view` and `mediaType` as `undefined`, so no [failure encoder](failure-views.md#failure-encoders) answers it.
- **No second read.** The failure path writes through the streams and terminal facts the run copied from its handle and reads no fact from the handle again, apart from the live width and height behind `host.terminal`. `run()` resolves 1 and writes 1 to the handle's `exitCode`. `app.invoke` resolves `failed` with exit 1, the failure, its [failure form](failures.md#the-failure-form), and the line in `messages`.
- **Names.** `WorkingDirectoryError` is exported from `@loomcli/core`.
