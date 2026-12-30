/// <reference types="node" preserve="true" />
import type { Readable, Writable } from 'node:stream';

import type { ExitCode } from '../application/types.js';
import type { ReleaseFacts } from '../shipping/types.js';
import type { Background } from './background.js';

/**
 * The facts of one input stream of the run, as the process handle reports them.
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/host.md#host-facts
 * @public
 */
export interface InputTerminal {
  /** Whether the stream is attached to a terminal. A pipe or a file reads `false`. */
  isTTY: boolean;
}

/**
 * The facts of one output stream of the run: whether it is a terminal and its size.
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/host.md#host-facts
 * @public
 */
export interface OutputTerminal extends InputTerminal {
  /** The width in terminal cells, or `undefined` when the stream is no terminal or reports none. */
  columns: number | undefined;
  /** The height in terminal rows, or `undefined` when the stream is no terminal or reports none. */
  rows: number | undefined;
}

/**
 * The run's terminal facts: each stream's kind, the output streams' live width and height, and the
 * run's background, the one fact core settles rather than captures. It reads `undefined` until it
 * settles, when no source settled it, and in an invocation by name.
 *
 * @public
 */
export interface HostTerminal {
  /** The terminal facts of the run's stdin. */
  stdin: InputTerminal;
  /** The terminal facts of the run's stdout, with its live width and height. */
  stdout: OutputTerminal;
  /** The terminal facts of the run's stderr, with its live width and height. */
  stderr: OutputTerminal;
  /**
   * The run's settled terminal background, light or dark, or `undefined` when no source knew it.
   *
   * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/background.md
   */
  readonly background: Background | undefined;
}

/**
 * A signal a signal source delivers and raises.
 *
 * @public
 */
export type ProcessSignal = 'SIGHUP' | 'SIGINT' | 'SIGQUIT' | 'SIGTERM' | 'SIGTSTP' | 'SIGCONT';

/**
 * A listener for one signal source event: the `exit` event passes the exit code, a signal nothing.
 *
 * @public
 */
export type SignalListener<Event extends ProcessSignal | 'exit'> = Event extends 'exit'
  ? (code: number) => void
  : () => void;

/**
 * Where a run's signals come from and where core raises them: the real process's own, which every
 * handle `processHandle` builds shares, or a source a handle holds of its own.
 *
 * @public
 */
export interface SignalSource {
  /** The stdin of the terminal this source's process is attached to, or `undefined` for none. */
  readonly terminal: Readable | undefined;
  /** Adds a listener for a signal or for the `exit` event of this source. */
  on<Event extends ProcessSignal | 'exit'>(event: Event, listener: SignalListener<Event>): void;
  /** Removes a listener added with `on`. */
  off<Event extends ProcessSignal | 'exit'>(event: Event, listener: SignalListener<Event>): void;
  /** Delivers the signal to this source's process. */
  raise(signal: ProcessSignal): void;
}

/**
 * The terminal facts of a process handle's streams. Output `columns` and `rows` may be getters,
 * which core reads live. A stated `background` settles the run's background, with no query.
 *
 * @public
 */
export interface ProcessTerminal {
  /** The terminal facts of the handle's stdin. */
  readonly stdin: InputTerminal;
  /** The terminal facts of the handle's stdout, which may read its width live. */
  readonly stdout: OutputTerminal;
  /** The terminal facts of the handle's stderr, which may read its width live. */
  readonly stderr: OutputTerminal;
  /**
   * The terminal's background, when the handle states it; a stated one settles the run's background
   * with no query.
   */
  readonly background?: Background | undefined;
}

/**
 * Where one child program runs and what it reads and writes. `cwd` and `env` default to the run's;
 * a relative `cwd` resolves against the run's, and a supplied `env` is the child's whole
 * environment. An attached child takes at most one stdin choice: `input`, its whole stdin,
 * `stdin: 'pipe'`, written through `child.stdin` while it runs, or `stdin: 'inherit'`, the run's
 * own; each of `stdout` and `stderr` is captured when omitted. With `processGroup: true` an attached
 * child leads a session and process group of its own: `kill()` and an abort of `signal` reach the
 * whole group, and no terminal key reaches it, so pass the run's `signal` for a Ctrl-C to end it. It
 * cannot inherit the run's stdin. A detached child starts in a process group of its own with every
 * stream ignored, and nothing in the run ends it.
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/host.md#child-programs
 * @public
 */
export type SpawnOptions = {
  /** The run's `cwd` when omitted; a relative path resolves against it. */
  readonly cwd?: string;
  /** The run's `env` when omitted, replaced whole when given. */
  readonly env?: Readonly<Record<string, string | undefined>>;
} & (
  | ({
      readonly detached?: false;
      /** `capture` when omitted. */
      readonly stdout?: 'capture' | 'ignore' | 'inherit' | Writable;
      /** `capture` when omitted. */
      readonly stderr?: 'capture' | 'ignore' | 'inherit' | Writable;
      /** An abort ends the child, or its whole group under `processGroup`, with `SIGTERM`. */
      readonly signal?: AbortSignal;
    } & (
      | {
          /** Written to the child's stdin, which then ends; an empty stdin when omitted. */
          readonly input?: string | Uint8Array;
          readonly stdin?: never;
          /**
           * Starts the child in a session and process group of its own. `kill()` and an abort of
           * `signal` reach the whole group, and no terminal key does: pass the run's `signal` so a
           * Ctrl-C still ends it.
           */
          readonly processGroup?: boolean;
        }
      | {
          /** A pipe the caller writes through `child.stdin` while the child runs. */
          readonly stdin: 'pipe';
          readonly input?: never;
          /**
           * Starts the child in a session and process group of its own. `kill()` and an abort of
           * `signal` reach the whole group, and no terminal key does: pass the run's `signal` so a
           * Ctrl-C still ends it.
           */
          readonly processGroup?: boolean;
        }
      | {
          /** The run's own stdin. */
          readonly stdin: 'inherit';
          readonly input?: never;
          /** A child that reads the run's stdin stays in the run's process group. */
          readonly processGroup?: false;
        }
    ))
  | { readonly detached: true }
);

/**
 * What a child wrote to one captured stream: empty for a stream that was not captured.
 *
 * @public
 */
export interface ChildOutput {
  /** The bytes collected from the stream before `exited` settled. */
  readonly bytes: Uint8Array;
  /** The bytes decoded as UTF-8. */
  readonly text: string;
}

/**
 * The answer from a child's `exited` promise. `exited` carries the exit code (128 plus the
 * signal's number for a child a signal ended), the name of that signal as `signal`, or `undefined`
 * for a child that exited on its own, and captured output. `signal` names any signal, one Loom sent
 * or not, and is optional so a hand-built handle may leave it out; `processHandle` and
 * `mockProcess` always set it. `unstarted` carries the runtime's error. `abandoned` carries output
 * captured before the caller stopped waiting.
 *
 * @example
 * ```ts
 * import { Command } from '@loomcli/core';
 *
 * export const revision = new Command('revision').action(async ({ host, out }) => {
 *   const answer = await host.spawn('git', ['rev-parse', 'HEAD']).exited;
 *   if (answer.kind === 'exited' && answer.code === 0) {
 *     await out.print(answer.stdout.text.trim());
 *   }
 * });
 * ```
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/host.md#child-programs
 * @public
 */
export type ChildExit =
  | {
      readonly kind: 'exited';
      readonly code: number;
      readonly signal?: string | undefined;
      readonly stdout: ChildOutput;
      readonly stderr: ChildOutput;
    }
  | { readonly kind: 'unstarted'; readonly error: Error }
  | {
      readonly kind: 'abandoned';
      readonly stdout: ChildOutput;
      readonly stderr: ChildOutput;
    };

/**
 * The stdin of a child started with `stdin: 'pipe'`, which the caller writes while the child runs.
 * Neither method rejects, and neither sends a signal.
 *
 * @example
 * ```ts
 * import { Command } from '@loomcli/core';
 *
 * export const sort = new Command('sort').action(async ({ host, out }) => {
 *   const child = host.spawn('sort', [], { stdin: 'pipe' });
 *   await child.stdin?.write('pear\napple\n');
 *   await child.stdin?.end();
 *   const answer = await child.exited;
 *   if (answer.kind === 'exited') {
 *     await out.print(answer.stdout.text);
 *   }
 * });
 * ```
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/host.md#child-programs
 * @public
 */
export interface ChildStdin {
  /**
   * Writes a string as UTF-8, or bytes as they are, and resolves once the runtime has accepted the
   * chunk for the pipe, so chunks reach the child in call order. A write after the child has exited,
   * after `abandon()`, or after `end()` does nothing, and a chunk the closed pipe refuses is dropped.
   */
  write(chunk: string | Uint8Array): Promise<void>;
  /**
   * Resolves once every accepted chunk is flushed and the pipe is closed, so the child reads the end
   * of its stdin; at once on a child that has exited or been abandoned.
   */
  end(): Promise<void>;
}

/**
 * A child program a run started.
 *
 * @example
 * ```ts
 * import { Command } from '@loomcli/core';
 *
 * export const status = new Command('status').action(async ({ host, out }) => {
 *   const child = host.spawn('git', ['status', '--short']);
 *   const answer = await child.exited;
 *   if (answer.kind === 'exited') {
 *     await out.print(answer.stdout.text);
 *   }
 * });
 * ```
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/host.md#child-programs
 * @public
 */
export interface Child {
  /**
   * Resolves after the child exits and its streams close, when the runtime reports a failed
   * start, or when the caller abandons it. It never rejects.
   */
  readonly exited: Promise<ChildExit>;
  /**
   * The child's stdin, present exactly when the spawn named `stdin: 'pipe'` on an attached child, a
   * child that never started included. It is optional, so a hand-built handle's children may omit it.
   */
  readonly stdin?: ChildStdin | undefined;
  /**
   * Stops waiting and releases the host's connections to the child without sending a signal.
   * Settles `exited` with the output captured so far and the exit code if the runtime already
   * reported one. Does nothing if `exited` has already settled.
   *
   * @example
   * ```ts
   * import { Command } from '@loomcli/core';
   *
   * export const check = new Command('check').action(async ({ host, out }) => {
   *   const child = host.spawn('fsck-remote', ['--quick']);
   *   const deadline = setTimeout(() => {
   *     child.kill('SIGKILL');
   *     child.abandon();
   *   }, 30_000);
   *   const answer = await child.exited;
   *   clearTimeout(deadline);
   *   if (answer.kind === 'abandoned') {
   *     await out.warn('fsck-remote did not end; its output so far follows.');
   *     await out.print(answer.stdout.text);
   *   }
   * });
   * ```
   */
  abandon(): void;
  /**
   * Delivers a signal to the child, `SIGTERM` when omitted, or `SIGKILL`, which the child cannot
   * handle, and to its whole process group under `processGroup`; does nothing once the runtime has
   * reported the child's exit.
   */
  kill(signal?: ProcessSignal | 'SIGKILL'): void;
}

/**
 * The JavaScript runtime a process runs on: its name and its version.
 *
 * @public
 */
export interface JavaScriptRuntime {
  /** `bun` for Bun, a compiled binary included, and `node` for Node.js. */
  readonly name: 'bun' | 'node';
  /** The runtime's version, such as `1.3.2`. */
  readonly version: string;
}

/**
 * The text the JavaScript runtime could not decode. The runtime puts U+FFFD in place of a byte
 * outside UTF-8, so the text can name another file, and it reads as a literal U+FFFD does. Code that
 * writes such a path into a file, or starts a program by it, refuses it.
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/host.md#text-outside-utf-8
 * @public
 */
export interface UndecodedText {
  /**
   * The first word of `program` with each byte outside UTF-8 as `\xFF`, for a sentence that names
   * it. Absent when the word is exact.
   */
  readonly program?: string;
  /** The names of the variables in `env` whose values are outside UTF-8. */
  readonly variables: readonly string[];
}

/**
 * Every process fact a run reads and every process effect it makes. A run binds one at entry and
 * never replaces it, and core copies its facts into the run's host.
 *
 * @public
 */
export interface ProcessHandle {
  /** The command-line words after the program, as the operator typed them. */
  readonly argv: readonly string[];
  /**
   * The words that start the application again, before `argv`: a compiled binary, or the runtime and
   * the script, with two options between them when Bun runs a bundle on any platform but Windows.
   */
  readonly program: readonly string[];
  /** The process's environment variables. */
  readonly env: Readonly<Record<string, string | undefined>>;
  /**
   * What the runtime could not decode of `program` and `env`, or `undefined` when both are exact.
   * The real process's handle finds it on Linux. A handle that holds none may omit it, and one that
   * wraps another and passes on its `program` and `env` passes this on too.
   */
  readonly undecoded?: UndecodedText | undefined;
  /** The working directory, which throws when it cannot be read. */
  cwd(): string;
  /**
   * A directory above which the configuration plugin's project walk never looks, or none. The real
   * process's handle names none, and a mock names its working directory. A relative one resolves
   * against the working directory.
   */
  readonly ceiling?: string;
  /** The operator's home folder. */
  readonly home: string;
  /** The folder for temporary files. */
  readonly tmpdir: string;
  /**
   * The process's operating system, as `process.platform` names it, such as `linux` or `darwin`.
   */
  readonly platform: string;
  /** The process's CPU architecture, such as `x64` or `arm64`. */
  readonly arch: string;
  /** `glibc` or `musl` on Linux, and `undefined` elsewhere. */
  readonly libc: 'glibc' | 'musl' | undefined;
  /**
   * The JavaScript runtime the process runs on, such as `{ name: 'bun', version: '1.3.2' }`. A
   * hand-built handle may omit it.
   */
  readonly runtime?: JavaScriptRuntime | undefined;
  /** The process's user ID, or `undefined` on a runtime with none. */
  readonly uid: number | undefined;
  /**
   * The process's own number, such as `48213`. Optional, so a hand-built handle may omit it.
   */
  readonly pid?: number | undefined;
  /**
   * Whether the process with this number is running on this computer, whoever owns it. It sends no
   * signal. `processHandle` asks the operating system, which answers for whichever process holds
   * the number now. Optional, so a hand-built handle may omit it.
   *
   * @example
   * ```ts
   * import { processHandle } from '@loomcli/core';
   *
   * const handle = processHandle();
   * export const alive = handle.isRunning?.(48213) === true;
   * ```
   */
  isRunning?(pid: number): boolean;
  /** The operator's IANA time zone, such as `America/New_York`. */
  readonly timeZone: string;
  /**
   * The operator's locale, read as an `LC_ALL` value and normalized through `resolveLocale`. A
   * handle that holds none, or the empty string, gives its run the locale its `env` names. A
   * hand-built handle may omit it.
   */
  readonly locale?: string | undefined;
  /** The release facts of the running build, which tell a source run from a shipped binary. */
  readonly release: ReleaseFacts;
  /** Reads one source file for a defect report, or answers `undefined`. */
  readonly readSource?: (path: string, cwd: string) => string | undefined;
  /** The stream the run reads its stdin from. */
  readonly stdin: Readable;
  /** The stream the run writes its results to. */
  readonly stdout: Writable;
  /** The stream the run writes diagnostics and progress to. */
  readonly stderr: Writable;
  /** The terminal facts of the handle's three streams. */
  readonly terminal: ProcessTerminal;
  /** Where the run's signals come from and where core raises them. */
  readonly signals: SignalSource;
  /**
   * Starts one child program. Core fills `cwd` and `env` from the run before it calls the handle,
   * and passes `inherit` only for a stream that is the handle's own.
   */
  spawn(
    command: string,
    args: readonly string[],
    options: SpawnOptions & {
      readonly cwd: string;
      readonly env: Readonly<Record<string, string | undefined>>;
    },
  ): Child;
  /**
   * Pauses the run's work for `milliseconds`, then resolves with no value. Core passes each wait
   * a run makes through `host.wait` here with the same arguments, a wait whose signal has already
   * aborted included. `processHandle` waits on a real timer, and rejects with the signal's
   * `reason` when `options.signal` aborts, which clears the timer. A handle that has none gives
   * its runs waits on the real timer. A hand-built handle may omit it.
   *
   * @example
   * ```ts
   * import { processHandle } from '@loomcli/core';
   *
   * const handle = processHandle();
   * await handle.wait?.(250, { signal: AbortSignal.timeout(5000) });
   * ```
   */
  readonly wait?: (
    milliseconds: number,
    options?: { readonly signal?: AbortSignal },
  ) => Promise<void>;
  /** The one member core writes: `run()` writes the run's code once it is final. */
  exitCode: ExitCode | undefined;
  /** Receives each variable an argv run's environment preparation copies out. */
  readonly publishEnv?: (name: string, value: string) => void;
}

/**
 * The fields `processHandle` takes, each replacing its whole field. An absolute `cwd` string never
 * throws; a relative one resolves against the process's working directory at each read, so it
 * throws when that directory cannot be read; and a `cwd` function throws as it chooses.
 *
 * @public
 */
export type ProcessFields = Partial<
  Omit<ProcessHandle, 'cwd' | 'exitCode' | 'publishEnv' | 'signals' | 'spawn' | 'wait'>
> & {
  readonly cwd?: string | (() => string);
};

/**
 * The facts of the process a run reads, copied from its process handle at entry: the platform,
 * `argv`, the working directory, the environment, the terminal, and the streams. An action reads
 * them as `host`; core never reads the process behind its back.
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/host.md#host-facts
 * @public
 */
export interface Host {
  /** The operating system, as `process.platform` names it, such as `linux` or `darwin`. */
  platform: string;
  /** The process's CPU architecture, such as `x64` or `arm64`. */
  arch: string;
  /**
   * `glibc` or `musl` on Linux, and `undefined` elsewhere. Core copies it from the handle on the
   * run's first read, because the real process's answer comes from a costly runtime report.
   */
  readonly libc: 'glibc' | 'musl' | undefined;
  /**
   * The JavaScript runtime the process runs on, copied from the handle at entry and frozen, or
   * `undefined` when the handle holds none. Core always sets it on a run's host; it is optional,
   * as `ceiling` is, so a host a test states whole compiles without it.
   */
  readonly runtime?: JavaScriptRuntime | undefined;
  /** The process's user ID, or `undefined` on a runtime with none. */
  uid: number | undefined;
  /** The process's own number, such as `48213`, or `undefined` when the handle has none. */
  readonly pid?: number | undefined;
  /**
   * Whether the process with this number is running on this computer, whoever owns it, asked
   * through the run's handle. It sends no signal. `undefined` when the handle has none.
   *
   * @example
   * ```ts
   * import { Command } from '@loomcli/core';
   *
   * export const holder = new Command('holder')
   *   .argument('pid', { type: 'string' })
   *   .action(async ({ args, host, out }) => {
   *     await out.print(host.isRunning?.(Number(args.pid)) === true ? 'running' : 'ended');
   *   });
   * ```
   */
  readonly isRunning?: ((pid: number) => boolean) | undefined;
  /** The command-line words after the program, as the operator typed them. */
  argv: string[];
  /**
   * The words that start this application again, so `[...program, ...argv]` reruns it. A compiled
   * binary reads its own path alone, and any other run reads the runtime's path and the absolute
   * path of the script it ran. When Bun runs a bundle on any platform but Windows, two options
   * stand between them, which keep Bun from reading the `bunfig.toml` and the `.env` files of the
   * folder the application is started in. So the script is the last word of a list of more than one.
   * Frozen; a supplied `program` replaces the whole list, and an action's `invoke` keeps its run's.
   */
  program: readonly string[];
  /**
   * What the runtime could not decode of `program` and `env`, copied from the handle at entry, or
   * `undefined` when both are exact. A variable environment preparation adds is exact.
   */
  readonly undecoded?: UndecodedText | undefined;
  /** The working directory, read when the run captured its host. */
  cwd: string;
  /**
   * A directory above which the configuration plugin's project walk never looks, copied from the
   * handle at entry as the handle named it. Present only when the handle names one; the real
   * process's names none. A relative one resolves against `cwd`.
   */
  ceiling?: string;
  /**
   * The operator's home folder, copied from the handle at entry: its absolute `HOME` unless a
   * `home` was supplied. Environment preparation never moves it.
   */
  home: string;
  /**
   * The folder for temporary files, copied from the handle at entry: its absolute `TMPDIR`, else
   * `/tmp`, unless a `tmpdir` was supplied. It names a folder and creates nothing.
   */
  tmpdir: string;
  /**
   * The operator's IANA time zone, such as `America/New_York`, which a validator reads to place a
   * local time. The real process's handle reads the zone `Intl` resolves, which honours `TZ`; a
   * supplied `timeZone` replaces it. An invocation by name may set its own resolved zone, which
   * nested invocations inherit unless they supply another. Core copies the handle's zone on the
   * run's first read, including a nested call's declared-value reuse comparison for an explicit zone.
   */
  readonly timeZone: string;
  /**
   * The operator's locale as a canonical BCP 47 tag, such as `de-AT`, resolved once at entry from
   * the handle's `locale` or from `LC_ALL`, `LC_MESSAGES`, and `LANG` in its `env`, before
   * environment preparation, so a variable a hook adds never changes it. Core always sets it on a
   * run's host; it is optional, as `runtime` is, so a host a test states whole compiles without it.
   */
  readonly locale?: string | undefined;
  /** The run's environment variables, which environment preparation may add to. */
  env: Record<string, string | undefined>;
  /** The run's terminal facts. */
  terminal: HostTerminal;
  /** The stream the run reads its stdin from. */
  stdin: Readable;
  /** The stream the run writes its results to. */
  stdout: Writable;
  /** The stream the run writes diagnostics and progress to. */
  stderr: Writable;
  /**
   * Reads one source file for a defect's Developer Diagnostic, or answers `undefined`. Core calls
   * it only in a development build, only while it reports a defect, and only for a path under the
   * working directory. The real process's handle supplies a reader that refuses a file outside
   * `cwd` after resolving symbolic links, and answers `undefined` for a path that is not a regular
   * file or that exceeds 1 MiB.
   */
  readSource?: (path: string, cwd: string) => string | undefined;
  /**
   * The release facts the build baked in, or `{ build: 'source' }` when it baked none, frozen when
   * core read them. A supplied `release` is taken as given, neither validated nor frozen.
   */
  release: ReleaseFacts;
  /**
   * Raises the signal a key read in raw mode stands for on the run's signal source and answers
   * `true` when `stdin` is that source's own terminal; otherwise it raises nothing and answers
   * `false`, and the reader cancels the run itself.
   */
  raise: (signal: 'SIGINT' | 'SIGQUIT' | 'SIGTSTP') => boolean;
  /**
   * Starts a child program through the run's process handle, with no shell, in the run's `cwd` and
   * with its `env` unless the options name others. It returns the child at once.
   */
  spawn: (command: string, args: readonly string[], options?: SpawnOptions) => Child;
  /**
   * Pauses the run's own work for `milliseconds`, then resolves with no value, through the run's
   * process handle, or on a real timer when the handle has none. Core sets it on every run's host,
   * an invocation by name's and an action's `invoke`'s included, and a host a test states whole may
   * leave it out, so code calls `host.wait?.(ms, { signal })`. It rejects with the signal's
   * `reason` when `options.signal` aborts before the time has passed, and when it has already
   * aborted; the handle receives the wait either way, so a mock records it. Without a signal the
   * wait runs its full length. A deadline that races other work is not a wait.
   *
   * @example
   * ```ts
   * import { Command } from '@loomcli/core';
   *
   * export const settle = new Command('settle').action(async ({ host, out, signal }) => {
   *   await host.wait?.(2000, { signal });
   *   await out.success('The cache has settled.');
   * });
   * ```
   */
  wait?: (milliseconds: number, options?: { readonly signal?: AbortSignal }) => Promise<void>;
}
