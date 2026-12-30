/**
 * The real process's handle, and the checks only the real process can answer. This module is the
 * one place core reads the global `process`, asks `node:os` for the user's folders, and starts a
 * child through `node:child_process`; every other module reads a run's process handle.
 */
import { execFileSync, spawn as startProcess } from 'node:child_process';
import type { ChildProcess, StdioOptions } from 'node:child_process';
import { fstatSync, readFileSync, realpathSync } from 'node:fs';
import type { BigIntStats } from 'node:fs';
import { open as openFile, stat } from 'node:fs/promises';
import { constants, userInfo } from 'node:os';
import { isAbsolute, relative, resolve as resolvePath, sep } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { isatty, ReadStream } from 'node:tty';

import type { ExitCode } from '../application/types.js';
import { absoluteVariable } from '../shipping/directory.js';
import type { InstallationLookup } from '../shipping/installation.js';
import { bakedFacts, captureRelease, isBuilt, isCompiled } from '../shipping/release.js';
import type { CapturedRelease } from '../shipping/release.js';
import { absentLane, isSharedLane, isSignalSource, SignalLane } from '../signals/signal-lane.js';
import type { SharedLane } from '../signals/signal-lane.js';
import { readSmallFile } from '../support/files.js';
import { isPlainObject } from '../support/plain.js';
import { pipesStdin, unstartedChild } from './spawn.js';
import { resolveTimeZone } from './time-zone.js';
import type {
  Child,
  ChildExit,
  ChildOutput,
  ChildStdin,
  OutputTerminal,
  ProcessFields,
  ProcessHandle,
  ProcessSignal,
  ProcessTerminal,
  SignalListener,
  SignalSource,
} from './types.js';
import { undecodedText } from './undecoded.js';
import { realWait } from './wait.js';

/** Process stream declarations assume a terminal, but pipes omit isTTY at runtime. */
function isTerminal(stream: { isTTY?: boolean }): boolean {
  return stream.isTTY === true;
}

/** One terminal dimension as a stream reports it: a zero reading is unavailable. */
function dimension(value: number | undefined): number | undefined {
  return value === 0 ? undefined : value;
}

/**
 * One process stream's terminal: `isTTY` read once, because a stream does not change kind
 * mid-run, and the width and height read from the stream each time, which Node and Bun update when
 * the window resizes. A zero reading is unavailable.
 */
function streamTerminal(stream: NodeJS.WriteStream): OutputTerminal {
  return {
    get columns() {
      return dimension(stream.columns);
    },
    isTTY: isTerminal(stream),
    get rows() {
      return dimension(stream.rows);
    },
  };
}

/** The real process's terminal facts, read when core reads them. */
function processTerminal(): ProcessTerminal {
  return {
    stderr: streamTerminal(process.stderr),
    stdin: { isTTY: isTerminal(process.stdin) },
    stdout: streamTerminal(process.stdout),
  };
}

/** The absolute path of the script the runtime ran, as the process names it. */
function scriptPath(script: string): string {
  if (isAbsolute(script)) {
    return script;
  }
  try {
    return resolvePath(script);
  } catch {
    return script;
  }
}

/**
 * The options that keep Bun from reading the `.env` files and the `bunfig.toml` of the working
 * directory, which it otherwise does before a bundle's code runs. Bun fails on a configuration file
 * that does not exist, so the option names an empty one, which Windows lacks. A run from source has
 * none, because its own package's `bunfig.toml` can say how to load it.
 */
function bunOptions(): readonly string[] {
  return process.versions.bun !== undefined && isBuilt() && process.platform !== 'win32'
    ? ['--no-env-file', '--config=/dev/null']
    : [];
}

/**
 * The words that start this application again: the compiled binary alone, else the runtime, the
 * options Bun needs for a bundle, and the absolute path of the script it ran, or the runtime alone
 * when it ran none.
 */
function processProgram(): readonly string[] {
  const [, script] = process.argv;
  return isCompiled() || script === undefined
    ? [process.execPath]
    : [process.execPath, ...bunOptions(), scriptPath(script)];
}

/**
 * The IANA name `Intl` resolves, which honours `TZ`. A zone `Intl` does not resolve, or will not
 * build a formatter for, reads as UTC, as an empty `TZ` does.
 */
function processTimeZone(): string {
  const resolved: string | undefined = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (resolved === undefined) {
    return 'UTC';
  }
  return resolveTimeZone(resolved) ?? 'UTC';
}

/**
 * The runtime's diagnostic report without its network section where the runtime can leave it out,
 * because Node resolves the name of every open socket's peer to fill it, which can take seconds.
 */
function networkFreeReport(): unknown {
  const { report } = process;
  if (!('excludeNetwork' in report)) {
    return report.getReport();
  }
  const excluded: unknown = Reflect.get(report, 'excludeNetwork');
  Reflect.set(report, 'excludeNetwork', true);
  try {
    return report.getReport();
  } finally {
    Reflect.set(report, 'excludeNetwork', excluded);
  }
}

/** The C library the process runs on, which cannot change during its life, once read. */
let readLibc: { value: 'glibc' | 'musl' | undefined } | undefined = undefined;

/**
 * `glibc` or `musl` on Linux, from the runtime's report of a glibc version, which a musl host
 * leaves out, and `undefined` elsewhere.
 */
function processLibc(): 'glibc' | 'musl' | undefined {
  if (readLibc === undefined) {
    if (process.platform === 'linux') {
      const report = networkFreeReport();
      const header: unknown = isPlainObject(report) ? report.header : undefined;
      const glibc = isPlainObject(header) ? header.glibcVersionRuntime : undefined;
      readLibc = { value: glibc === undefined ? 'musl' : 'glibc' };
    } else {
      readLibc = { value: undefined };
    }
  }
  return readLibc.value;
}

/**
 * The reader the real process's handle supplies: one UTF-8 file, read synchronously, whose path
 * lies under the working directory once both resolve through symbolic links. A stack can be
 * forged, so a file outside `cwd`, a link that leaves it, a path that is not a regular file, such
 * as a FIFO or a device, a file larger than 1 MiB, and any failure answer `undefined`.
 */
function readSourceFile(path: string, cwd: string): string | undefined {
  try {
    const file = realpathSync(path);
    const within = relative(realpathSync(cwd), file);
    if (within === '' || within === '..' || within.startsWith(`..${sep}`) || isAbsolute(within)) {
      return undefined;
    }
    return readSmallFile(file);
  } catch {
    return undefined;
  }
}

/**
 * The working directory a handle's `cwd()` reads: a function's answer, an absolute string as
 * given, a relative string resolved against the process's working directory at each read, or the
 * process's own. A read of the process's working directory throws once another process removed it.
 */
function workingDirectory(cwd: ProcessFields['cwd']): string {
  if (typeof cwd === 'function') {
    return cwd();
  }
  if (cwd !== undefined && isAbsolute(cwd)) {
    return cwd;
  }
  const own = process.cwd();
  return cwd === undefined ? own : resolvePath(own, cwd);
}

/** The real process's signals, which every copy of core shares. */
function processSource(): SignalSource {
  return {
    off<Event extends ProcessSignal | 'exit'>(event: Event, listener: SignalListener<Event>) {
      process.off(event, listener);
    },
    on<Event extends ProcessSignal | 'exit'>(event: Event, listener: SignalListener<Event>) {
      process.on(event, listener);
    },
    raise(signal: ProcessSignal) {
      process.kill(process.pid, signal);
    },
    get terminal() {
      return isatty(0) ? process.stdin : undefined;
    },
  };
}

/**
 * The real process's lane, which every copy of core shares, under one registered symbol: the
 * first copy to load creates it, and every later copy uses the one it finds. It holds the real
 * process's one signal source and a `WeakMap` from every other source to its lane, so every copy
 * resolves the same lane for any source and a mock's lane goes once nothing holds the mock.
 */
const laneKey = Symbol.for('loomcli.processLane');

/** What this copy resolved from the shared object: the real lane and the map of every other one. */
interface LaneRegistry {
  readonly real: SharedLane;
  readonly others: WeakMap<WeakKey, unknown>;
}

/** The shared lanes this copy found or created, read once. */
let shared: LaneRegistry | undefined = undefined;

/** The lanes this copy reads from a shared object an earlier copy stored. */
function foundLanes(found: object): LaneRegistry {
  const held: unknown = Reflect.get(found, 'lanes');
  const others = held instanceof WeakMap ? held : new WeakMap<WeakKey, unknown>();
  if (isSharedLane(found)) {
    return { others, real: found };
  }
  // An object without the lane's members still holds the real process's source.
  // This copy uses it and goes without the lane rather than creating a second one.
  const source: unknown = Reflect.get(found, 'source');
  return { others, real: absentLane(isSignalSource(source) ? source : processSource()) };
}

/** The lanes this copy creates and stores on the shared object, when no copy has stored one. */
function createdLanes(): LaneRegistry {
  const created = new SignalLane(processSource());
  const others = new WeakMap<WeakKey, unknown>();
  Reflect.set(created, 'lanes', others);
  Reflect.set(globalThis, laneKey, created);
  return { others, real: created };
}

/** The lanes every copy of core shares, read once. */
function sharedLanes(): LaneRegistry {
  if (shared === undefined) {
    const found: unknown = Reflect.get(globalThis, laneKey);
    shared = typeof found === 'object' && found !== null ? foundLanes(found) : createdLanes();
  }
  return shared;
}

/** The real process's one signal source, which every handle `processHandle` builds shares. */
function realSignals(): SignalSource {
  return sharedLanes().real.source;
}

/** The lane of the real process's signal source, where a handler scoped to the process lives. */
function processLane(): SharedLane {
  return sharedLanes().real;
}

/**
 * The one lane of a signal source: the real process's for its source, and for any other source the
 * one the shared map holds, created there the first time any copy of core asks.
 */
function laneOf(source: SignalSource): SharedLane {
  const { others, real } = sharedLanes();
  if (source === real.source) {
    return real;
  }
  const held: unknown = others.get(source);
  if (isSharedLane(held)) {
    return held;
  }
  const created = new SignalLane(source);
  others.set(source, created);
  return created;
}

/** The home `/etc/passwd` holds for a user, or none. */
function passwdHome(uid: number | undefined): string | undefined {
  if (uid === undefined) {
    return undefined;
  }
  const homeField = 5;
  try {
    const entry = readFileSync('/etc/passwd', 'utf8')
      .split('\n')
      .map((line) => line.split(':'))
      .find((fields) => fields[2] === String(uid));
    return entry?.[homeField];
  } catch {
    return undefined;
  }
}

/** What Node's `os.userInfo()` reads from the user database, or none when it holds no entry. */
function reportedHome(): string | undefined {
  try {
    return userInfo().homedir;
  } catch {
    return undefined;
  }
}

/** What the user database lookup reads: the runtime, the process's own HOME, and two readers. */
interface DatabaseFacts {
  readonly bun: boolean;
  readonly processHome: string | undefined;
  /** The home `os.userInfo()` reports, or none when it throws. */
  readonly reported: () => string | undefined;
  /** The home `/etc/passwd` lists for the process's user, or none. */
  readonly passwd: () => string | undefined;
}

/**
 * The home the user database holds for the process's user, which is `os.homedir()`'s fallback, or
 * the empty string when there is none. Node's `os.userInfo()` reads the database. Bun's answers
 * the `HOME` the process started with when it held one, so under Bun with a `HOME` the local
 * database, `/etc/passwd`, answers first. Where it lists no entry for the user, as on macOS or for
 * a directory-service user, the home Bun reports answers, which is the `HOME` the process started
 * with, where Node answers the empty string for a user the database does not hold.
 */
function userDatabaseHome(facts: DatabaseFacts): string {
  const answered =
    !facts.bun || facts.processHome === undefined
      ? facts.reported()
      : (facts.passwd() ?? facts.reported());
  return answered !== undefined && isAbsolute(answered) ? answered : '';
}

/** The real process's user database home. */
function databaseHome(): string {
  return userDatabaseHome({
    bun: process.versions.bun !== undefined,
    passwd: () => passwdHome(process.getuid?.()),
    processHome: process.env.HOME,
    reported: reportedHome,
  });
}

/** The runtime the process runs on: Bun, a compiled binary included, or Node.js. */
function processRuntime(): NonNullable<ProcessHandle['runtime']> {
  const { bun } = process.versions;
  return bun === undefined
    ? { name: 'node', version: process.versions.node }
    : { name: 'bun', version: bun };
}

/** The folder for temporary files when the environment names none, on Linux and macOS alike. */
const defaultTmpdir = '/tmp';

/** The options the real handle's `spawn` receives: the run's place filled in. */
type HandleSpawnOptions = Parameters<ProcessHandle['spawn']>[2];

/** One output stream's choice, as an attached child's options name it. */
type OutputChoice = 'capture' | 'ignore' | 'inherit' | Writable;

/** The streams a handle answers `inherit` with: its own, which may be the process's. */
interface HandleStreams {
  readonly stdin: Readable;
  readonly stdout: Writable;
  readonly stderr: Writable;
}

/** One child to start: its command and words, its options, and the handle's own streams. */
interface ChildStart {
  readonly command: string;
  readonly args: readonly string[];
  readonly options: HandleSpawnOptions;
  readonly own: HandleStreams;
}

/** The shell's status for a process a signal ended, 128 plus the signal's number. */
const signalBase = 128;

/** The code a child reports: its exit code, or the shell's status for the signal that ended it. */
function codeOf(code: number | null, ended: NodeJS.Signals | null): number {
  if (code !== null) {
    return code;
  }
  return ended === null ? signalBase : signalBase + constants.signals[ended];
}

/** What a stream that was not captured holds. */
function noOutput(): ChildOutput {
  return { bytes: new Uint8Array(), text: '' };
}

/** The output one captured stream collected, as bytes and as UTF-8 text. */
function outputOf(chunks: readonly Buffer[]): ChildOutput {
  const collected = Buffer.concat(chunks);
  return { bytes: new Uint8Array(collected), text: collected.toString('utf8') };
}

/** Each output stream's choice: both ignored for a detached child, and captured when omitted. */
function outputChoices(options: HandleSpawnOptions): {
  stdout: OutputChoice;
  stderr: OutputChoice;
} {
  if (options.detached === true) {
    return { stderr: 'ignore', stdout: 'ignore' };
  }
  return { stderr: options.stderr ?? 'capture', stdout: options.stdout ?? 'capture' };
}

/**
 * The descriptor setting one output stream starts with: none for an ignored stream, the process's
 * own descriptor for an inherited stream that is the process's, and a pipe for any other.
 */
function outputStdio(
  choice: OutputChoice,
  own: Writable,
  processStream: Writable,
): 'ignore' | 'inherit' | 'pipe' {
  if (choice === 'ignore') {
    return 'ignore';
  }
  return choice === 'inherit' && own === processStream ? 'inherit' : 'pipe';
}

/** The descriptor setting the child's stdin starts with: an ended one when it reads nothing. */
function inputStdio(options: HandleSpawnOptions, own: Readable): 'ignore' | 'inherit' | 'pipe' {
  if (options.detached === true) {
    return 'ignore';
  }
  if (options.stdin === 'inherit') {
    return own === process.stdin ? 'inherit' : 'pipe';
  }
  if (options.stdin === 'pipe') {
    return 'pipe';
  }
  return options.input === undefined ? 'ignore' : 'pipe';
}

/** Whether the options start an attached child in a process group of its own. */
function leadsGroup(options: HandleSpawnOptions): boolean {
  return options.detached !== true && options.stdin !== 'inherit' && options.processGroup === true;
}

/** A child output pipe and its captured output, if any. */
interface OutputPipe {
  readonly read: () => ChildOutput;
  readonly release: () => void;
}

/** Drains an abandoned pipe while the host runs without keeping the host alive. */
function drainUnreferenced(piped: Readable): void {
  piped.on('data', () => undefined);
  piped.resume();
  if ('unref' in piped && typeof piped.unref === 'function') {
    piped.unref();
  }
}

/** Collects the output of one captured stream until settlement. */
function captureOutput(piped: Readable): OutputPipe {
  const chunks: Buffer[] = [];
  const collect = (chunk: Buffer) => chunks.push(chunk);
  piped.on('data', collect);
  return {
    read() {
      const output = outputOf(chunks);
      chunks.length = 0;
      return output;
    },
    release() {
      piped.off('data', collect);
      drainUnreferenced(piped);
    },
  };
}

/** Connects one piped output stream for capture or forwarding. */
function connectOutput(
  piped: Readable | null,
  choice: OutputChoice,
  own: Writable,
): OutputPipe | undefined {
  if (piped === null || choice === 'ignore') {
    return undefined;
  }
  // A read error on the child's pipe ends its output early, which exited still reports.
  piped.on('error', () => undefined);
  if (choice === 'capture') {
    return captureOutput(piped);
  }
  const target = choice === 'inherit' ? own : choice;
  piped.pipe(target, { end: false });
  return {
    read: noOutput,
    release() {
      piped.unpipe(target);
      drainUnreferenced(piped);
    },
  };
}

/** A piped stdin the caller writes, and how the host closes it, which resolves every pending call. */
interface PipedStdin {
  readonly stdin: ChildStdin;
  readonly close: () => void;
}

/**
 * The caller's side of a child's piped stdin. A write resolves once the runtime accepts the chunk,
 * and `end()` once the pipe is flushed and closed. Each call resolves at once when the pipe is
 * closed, and a call still pending resolves when the host closes the pipe, at the child's reported
 * exit, its failed start, or `abandon()`, or when the pipe closes on its own because the child
 * closed its stdin. Nothing rejects.
 */
function pipedStdin(pipe: Writable): PipedStdin {
  let open = true;
  let ending: Promise<void> | undefined = undefined;
  const pending = new Set<() => void>();
  const settleAll = () => {
    open = false;
    // Each call deletes its own entry, which a Set's iteration allows.
    for (const done of pending) {
      done();
    }
  };
  const awaiting = (start: (done: () => void) => void): Promise<void> =>
    new Promise<void>((resolve) => {
      const done = () => {
        pending.delete(done);
        resolve();
      };
      pending.add(done);
      try {
        start(done);
      } catch {
        // A pipe the runtime has already torn down refuses the call, which drops the chunk.
        done();
      }
    });
  pipe.once('close', settleAll);
  return {
    close() {
      if (open) {
        // Destroy drops queued input on Node.js. Bun may still finish writes its runtime queued.
        pipe.destroy();
      }
      settleAll();
    },
    stdin: {
      end() {
        if (ending === undefined) {
          if (!open) {
            return Promise.resolve();
          }
          ending = awaiting((done) => {
            pipe.once('finish', done);
            pipe.end();
          });
        }
        return ending;
      },
      write(chunk) {
        if (!open || ending !== undefined) {
          return Promise.resolve();
        }
        return awaiting((done) => {
          pipe.write(chunk, () => done());
        });
      },
    },
  };
}

/** The child's piped stdin as the host holds it: how to release it, and the caller's side if piped. */
interface ChildInput {
  readonly release: () => void;
  readonly piped: PipedStdin | undefined;
}

/** Feeds the child's stdin the run's own stdin or its input, and answers how to disconnect it. */
function feedInput(
  child: ChildProcess,
  stdin: Writable,
  start: { readonly options: HandleSpawnOptions; readonly own: Readable },
): ChildInput {
  const { options, own } = start;
  const inherits = options.detached !== true && options.stdin === 'inherit';
  if (inherits) {
    own.pipe(stdin);
    child.once('close', () => own.unpipe(stdin));
  } else {
    stdin.end(options.detached === true ? undefined : options.input);
  }
  return {
    piped: undefined,
    release() {
      if (inherits) {
        own.unpipe(stdin);
      }
      // Destroy drops queued input on Node.js. Bun may still finish writes its runtime queued.
      stdin.destroy();
    },
  };
}

/** Connects the child's piped stdin and returns how to disconnect and close it. */
function connectInput(
  child: ChildProcess,
  options: HandleSpawnOptions,
  own: Readable,
): ChildInput | undefined {
  const { stdin } = child;
  if (stdin === null || options.detached === true) {
    return undefined;
  }
  // A child that exits before it reads its input closes the pipe, which is no failure of the run.
  stdin.on('error', () => undefined);
  if (options.stdin === 'pipe') {
    const piped = pipedStdin(stdin);
    return { piped, release: piped.close };
  }
  return feedInput(child, stdin, { options, own });
}

/**
 * Delivers a signal to a child the runtime still holds, or to the whole process group it leads,
 * as `kill(-pid, signal)` does; a child or group that is already gone takes none.
 */
function signalChild(child: ChildProcess, signal: NodeJS.Signals, group: boolean): void {
  try {
    if (group && child.pid !== undefined) {
      process.kill(-child.pid, signal);
    } else {
      child.kill(signal);
    }
  } catch {
    // The child ended between the check and the delivery.
  }
}

/** The pipes a started child's host holds, if any. */
interface ChildPipes {
  readonly stdin: ChildInput | undefined;
  readonly stdout: OutputPipe | undefined;
  readonly stderr: OutputPipe | undefined;
}

/** How the runtime reported a child's exit: the code a shell reports, and the signal, if any. */
interface ReportedExit {
  readonly code: number;
  readonly signal: string | undefined;
}

/** The exit a runtime's report stands for: the shell's code and the signal's name, if one ended it. */
function reportedExit(code: number | null, sent: NodeJS.Signals | null): ReportedExit {
  return { code: codeOf(code, sent), signal: sent ?? undefined };
}

/** The runtime events that end signalling, even if the child still holds pipes open. */
interface ChildEnd {
  readonly exited: (exit: ReportedExit) => void;
  readonly unstarted: (error: Error) => void;
}

/**
 * Delivers signals until the runtime reports the child exited or failed to start, to the child's
 * whole process group when it leads one.
 */
function trackSignals(
  child: ChildProcess,
  watch: { readonly signal: AbortSignal | undefined; readonly group: boolean },
  end: ChildEnd,
): Child['kill'] {
  let ended = false;
  const kill = (sent: NodeJS.Signals = 'SIGTERM') => {
    if (!ended) {
      signalChild(child, sent, watch.group);
    }
  };
  const abort = () => kill('SIGTERM');
  const stop = () => {
    ended = true;
    watch.signal?.removeEventListener('abort', abort);
  };

  child.once('exit', (code, sent) => {
    stop();
    end.exited(reportedExit(code, sent));
  });
  child.on('error', (error) => {
    // An error after the runtime assigns a PID can come from failed signal delivery.
    if (child.pid === undefined) {
      stop();
      end.unstarted(error);
    }
  });
  watch.signal?.addEventListener('abort', abort, { once: true });
  if (watch.signal?.aborted === true) {
    abort();
  }
  return kill;
}

/** Waits for closed pipes unless the caller abandons the child first. */
function trackedChild(
  child: ChildProcess,
  pipes: ChildPipes,
  watch: { readonly signal: AbortSignal | undefined; readonly group: boolean },
): Child {
  let resolveExit: ((exit: ChildExit) => void) | undefined = undefined;
  let reported: ReportedExit | undefined = undefined;
  const exited = new Promise<ChildExit>((resolve) => {
    resolveExit = resolve;
  });
  const settle = (exit: ChildExit) => {
    const resolve = resolveExit;
    resolveExit = undefined;
    resolve?.(exit);
  };
  const output = () => ({
    stderr: pipes.stderr?.read() ?? noOutput(),
    stdout: pipes.stdout?.read() ?? noOutput(),
  });
  const piped = pipes.stdin?.piped;
  const kill = trackSignals(child, watch, {
    exited: (exit) => {
      reported = exit;
      // The host closes its end of a piped stdin once the child has exited.
      piped?.close();
    },
    unstarted: (error) => {
      piped?.close();
      settle({ error, kind: 'unstarted' });
    },
  });
  child.once('close', (code, sent) => {
    if (resolveExit !== undefined) {
      settle({ ...reportedExit(code, sent), kind: 'exited', ...output() });
    }
  });

  return {
    abandon() {
      if (resolveExit === undefined) {
        return;
      }
      settle(
        reported === undefined
          ? { kind: 'abandoned', ...output() }
          : { ...reported, kind: 'exited', ...output() },
      );
      child.unref();
      pipes.stdout?.release();
      pipes.stderr?.release();
      pipes.stdin?.release();
    },
    exited,
    kill,
    ...(piped === undefined ? {} : { stdin: piped.stdin }),
  };
}

/** Starts the process with no shell, or answers the runtime's synchronous refusal. */
function startProcessOf(
  start: ChildStart,
  choices: ReturnType<typeof outputChoices>,
): ChildProcess | Error {
  const { args, command, options, own } = start;
  const stdio: StdioOptions = [
    inputStdio(options, own.stdin),
    outputStdio(choices.stdout, own.stdout, process.stdout),
    outputStdio(choices.stderr, own.stderr, process.stderr),
  ];
  try {
    return startProcess(command, [...args], {
      cwd: options.cwd,
      // A child that leads a process group starts in a session of its own, as a detached one does,
      // And the handle keeps its reference, so the process waits for it as for any attached child.
      detached: options.detached === true || leadsGroup(options),
      env: { ...options.env },
      shell: false,
      stdio,
    });
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error));
  }
}

/**
 * Starts one real child program, with no shell. A detached child runs in a process group of its own
 * with every stream ignored, and the process does not wait for it. An attached child under
 * `processGroup` leads a session and process group of its own with its streams connected, and the
 * process waits for it. It never throws: a child the runtime refuses arrives through `exited` as
 * `unstarted`.
 */
function startChild(start: ChildStart): Child {
  const { options, own } = start;
  const choices = outputChoices(options);
  const child = startProcessOf(start, choices);
  if (child instanceof Error) {
    return unstartedChild(child, pipesStdin(options));
  }
  const pipes = {
    stderr: connectOutput(child.stderr, choices.stderr, own.stderr),
    stdin: connectInput(child, options, own.stdin),
    stdout: connectOutput(child.stdout, choices.stdout, own.stdout),
  };
  if (options.detached === true) {
    child.unref();
  }
  // Nothing in the run ends a detached child, so it takes no signal.
  return trackedChild(child, pipes, {
    group: leadsGroup(options),
    signal: 'signal' in options ? options.signal : undefined,
  });
}

/** The handles `processHandle` built that read their release facts from the build. */
const readsBuild = new WeakSet<ProcessHandle>();

/**
 * Copies one environment addition into the real process's environment, unless the process already
 * holds the variable, an empty one included.
 */
function publishToProcess(name: string, value: string): void {
  if (!Object.hasOwn(process.env, name) || process.env[name] === undefined) {
    process.env[name] = value;
  }
}

/**
 * The fields of a Linux process's `/proc` status line after its command name, which may hold spaces
 * and parentheses, or none where the line cannot be read.
 */
function statusFields(of: number | 'self'): readonly string[] {
  try {
    const line = readFileSync(`/proc/${of}/stat`, 'utf8');
    return line.slice(line.lastIndexOf(')') + 2).split(' ');
  } catch {
    return [];
  }
}

/** The states of a process that has ended and whose parent has yet to collect it. */
const endedStates = new Set(['X', 'Z']);

/**
 * Whether a process with this number is running. Signal 0 delivers nothing and only asks, and the
 * system refuses it with `EPERM` for a running process of another user's. It accepts the signal for
 * a process that has ended until its parent collects it, which Linux tells apart in `/proc`.
 */
function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    const [state = ''] = process.platform === 'linux' ? statusFields(pid) : [];
    return !endedStates.has(state);
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'EPERM';
  }
}

/**
 * A handle over the process it runs in. Each supplied field replaces its whole field, and each
 * fact it was not given reads the process at the moment core reads it. `home` and `tmpdir` follow
 * the handle's own environment, a supplied one included: its absolute `HOME`, else the user
 * database's home, and its absolute `TMPDIR`, else `/tmp`. Every handle shares the real process's
 * signal source, writes `exitCode` to `process.exitCode`, starts real children, and has
 * `publishEnv` only when it was given neither `env` nor `cwd`.
 *
 * @example
 * ```ts
 * import { processHandle } from '@loomcli/core';
 *
 * import { app } from './app.js';
 *
 * const handle = processHandle({ argv: ['--help'], env: { NO_COLOR: '1' } });
 * const code = await app.run({ process: handle });
 * ```
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/host.md#the-process-handle
 * @public
 */
function processHandle(fields: ProcessFields = {}): ProcessHandle {
  const {
    arch,
    argv,
    ceiling,
    cwd,
    env,
    home,
    locale,
    platform,
    program,
    readSource,
    release,
    stderr,
    stdin,
    stdout,
    terminal,
    timeZone,
    tmpdir,
  } = fields;
  const uid = 'uid' in fields ? { value: fields.uid } : undefined;
  const pid = 'pid' in fields ? { value: fields.pid } : undefined;
  const libc = 'libc' in fields ? { value: fields.libc } : undefined;
  const runtime = 'runtime' in fields ? { value: fields.runtime } : undefined;
  let written: ExitCode | undefined = undefined;
  const handle: ProcessHandle = {
    get arch() {
      return arch ?? process.arch;
    },
    get argv() {
      return argv ?? process.argv.slice(2);
    },
    ...(ceiling === undefined ? {} : { ceiling }),
    cwd: () => workingDirectory(cwd),
    get env() {
      return env ?? process.env;
    },
    get exitCode() {
      return written;
    },
    set exitCode(code: ExitCode | undefined) {
      written = code;
      process.exitCode = code;
    },
    get home() {
      return home ?? absoluteVariable(handle.env, 'HOME') ?? databaseHome();
    },
    isRunning: fields.isRunning ?? isRunning,
    get libc() {
      return libc === undefined ? processLibc() : libc.value;
    },
    ...(locale === undefined ? {} : { locale }),
    get pid() {
      return pid === undefined ? process.pid : pid.value;
    },
    get platform() {
      return platform ?? process.platform;
    },
    get program() {
      return program ?? processProgram();
    },
    readSource: readSource ?? readSourceFile,
    get release() {
      return release ?? bakedFacts();
    },
    get runtime() {
      return runtime === undefined ? processRuntime() : runtime.value;
    },
    signals: realSignals(),
    spawn: (command, args, options) => startChild({ args, command, options, own: handle }),
    get stderr() {
      return stderr ?? process.stderr;
    },
    get stdin() {
      return stdin ?? process.stdin;
    },
    get stdout() {
      return stdout ?? process.stdout;
    },
    get terminal() {
      return terminal ?? processTerminal();
    },
    get timeZone() {
      return timeZone ?? processTimeZone();
    },
    get tmpdir() {
      return tmpdir ?? absoluteVariable(handle.env, 'TMPDIR') ?? defaultTmpdir;
    },
    get uid() {
      return uid === undefined ? process.getuid?.() : uid.value;
    },
    get undecoded() {
      return 'undecoded' in fields
        ? fields.undecoded
        : undecodedText({
            env: env === undefined ? process.env : undefined,
            program: program === undefined ? process.execPath : undefined,
          });
    },
    wait: realWait,
    ...(env === undefined && cwd === undefined ? { publishEnv: publishToProcess } : {}),
  };
  if (release === undefined) {
    readsBuild.add(handle);
  }
  return handle;
}

/**
 * One run's release facts from its handle: for a handle that reads them from the build, the baked
 * facts with the installation core reads or derives for the running application, or the defect a
 * malformed baked value is; for any other handle, its `release`, taken as given.
 */
function handleRelease(
  handle: ProcessHandle,
  lookup: InstallationLookup,
  script: string | undefined,
): CapturedRelease {
  return readsBuild.has(handle)
    ? captureRelease(lookup, { executable: process.execPath, script })
    : { facts: handle.release };
}

/** The process and terminal process groups a job-control check compares. */
interface JobIds {
  readonly group: number;
  readonly foreground: number;
}

/** Two process group ids, when both are positive integers. */
function jobIds(group: unknown, foreground: unknown): JobIds | undefined {
  const ids = { foreground: Number(foreground), group: Number(group) };
  return Number.isSafeInteger(ids.group) && ids.group > 0 && Number.isSafeInteger(ids.foreground)
    ? ids
    : undefined;
}

/** Where `/proc/self/stat` holds the process group and the terminal's foreground group. */
const groupField = 2;
const foregroundField = 5;

/**
 * The ids `/proc/self/stat` holds on Linux: after the command name, the fields run state, parent,
 * process group, session, terminal, and the terminal's foreground process group.
 */
function procIds(): JobIds | undefined {
  const fields = statusFields('self');
  return jobIds(fields[groupField], fields[foregroundField]);
}

/** The ids `ps` reports where there is no `/proc`, such as macOS and the BSDs. */
function psIds(): JobIds | undefined {
  try {
    const reported = execFileSync('ps', ['-o', 'tpgid=,pgid=', '-p', String(process.pid)], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const [foreground, group] = reported.trim().split(/\s+/u);
    return jobIds(group, foreground);
  } catch {
    return undefined;
  }
}

/**
 * Whether a run reading `stdin` must skip the background query because the process is a
 * background job of its terminal: a background job that switches the terminal to raw mode or
 * reads it is stopped by SIGTTOU or SIGTTIN, and a check that cannot tell counts as background.
 * The check applies when `stdin` is a real terminal stream, a terminal device of the process such
 * as `process.stdin` or a stream opened on `/dev/tty`, whatever the handle, and to no other stdin.
 */
function inBackgroundJob(stdin: Readable): boolean {
  if (!(stdin instanceof ReadStream)) {
    return false;
  }
  const ids = procIds() ?? psIds();
  return ids === undefined || ids.group !== ids.foreground;
}

/** The low bits of a pipe's inode, the part Darwin's descriptor path and `fstat` both report. */
const pipeInodeBits = 32;

/** Whether a stat found a type a path can have by itself: a file, a directory, a pipe, or a device. */
function isOrdinary(found: BigIntStats): boolean {
  return (
    found.isFile() ||
    found.isDirectory() ||
    found.isFIFO() ||
    found.isCharacterDevice() ||
    found.isBlockDevice()
  );
}

/** The metadata of the file a path opens, or `undefined` for a path that does not open. */
async function openedStats(path: string): Promise<BigIntStats | undefined> {
  try {
    const file = await openFile(path, 'r');
    try {
      return await file.stat({ bigint: true });
    } finally {
      await file.close();
    }
  } catch {
    return undefined;
  }
}

/**
 * A path's metadata, read through the open file where a concurrent lookup disturbed the path's own.
 *
 * Darwin keeps one vnode for each descriptor number under `/dev/fd`, shared by every process, and
 * each lookup clears the file type that a `stat` in progress reads back from it. That `stat` then
 * fails with `EBADF`, or mixes in the type of another process's descriptor, although the path names
 * an open descriptor. Mixing takes the bitwise or of the two types: a pipe or a device never becomes
 * a file that way, but a file can become a link, a socket, or a type with no name. Only a path under
 * `/dev/fd` answers so, and opening one duplicates its descriptor, which neither waits nor reads and
 * whose metadata no other process can disturb. A path that does not open, such as a closed
 * descriptor or a real socket, keeps its first answer.
 */
async function sourceStats(path: string): Promise<BigIntStats> {
  try {
    const found = await stat(path, { bigint: true });
    return process.platform !== 'darwin' || isOrdinary(found)
      ? found
      : ((await openedStats(path)) ?? found);
  } catch (error) {
    const disturbed =
      process.platform === 'darwin' &&
      error instanceof Error &&
      'code' in error &&
      error.code === 'EBADF';
    const own = disturbed ? await openedStats(path) : undefined;
    if (own === undefined) {
      throw error;
    }
    return own;
  }
}

/**
 * Whether two sources are the same: one device and inode, or, for two pipes on Darwin, whose
 * descriptor path reports another device, the same low bits of the inode.
 */
function sameSource(source: BigIntStats, own: BigIntStats): boolean {
  if (source.dev === own.dev && source.ino === own.ino) {
    return true;
  }
  return (
    process.platform === 'darwin' &&
    source.isFIFO() &&
    own.isFIFO() &&
    BigInt.asUintN(pipeInodeBits, source.ino) === BigInt.asUintN(pipeInodeBits, own.ino)
  );
}

/**
 * Whether a source a named call's content input names is the real process's own stdin, reached
 * through a filesystem alias, so the call cannot reopen the process stream. The answer comes from
 * descriptor 0 alone, which no other process's lookup disturbs, and takes no descriptor of its own.
 * A process with no descriptor 0 has no stdin to alias.
 */
function aliasesProcessStdin(source: BigIntStats): boolean {
  try {
    return sameSource(source, fstatSync(0, { bigint: true }));
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'EBADF') {
      return false;
    }
    throw error;
  }
}

export {
  aliasesProcessStdin,
  handleRelease,
  inBackgroundJob,
  laneOf,
  processHandle,
  processLane,
  sourceStats,
  userDatabaseHome,
};
