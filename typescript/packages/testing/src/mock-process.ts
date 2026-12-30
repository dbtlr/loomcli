/**
 * The sealed process handle a test runs an Application on. It reads nothing from the process the
 * test runs in: every fact has a fixed default, its streams record what a run writes, and its
 * signal source is its own.
 */
import { isAbsolute } from 'node:path';
import { PassThrough, Readable, Writable } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';
import { setImmediate } from 'node:timers';
/*
 * A real wait reads its timer through the module object at each call, so a test's fake timers,
 * which replace the module's functions, reach it under Bun as under Node. An instant wait keeps
 * the turn it captured at load, so it ends on the next real turn under any fake timers.
 */
import timers from 'node:timers/promises';

import type {
  Background,
  Child,
  ChildExit,
  ChildOutput,
  ChildStdin,
  ExitCode,
  OutputTerminal,
  ProcessFields,
  ProcessHandle,
  ProcessSignal,
  ProcessTerminal,
  SignalListener,
  SignalSource,
  SpawnOptions,
} from '@loomcli/core';

import { unscriptedProgram } from './messages.js';

/**
 * A terminal the mock's streams sit on.
 *
 * @public
 */
interface MockTerminal {
  /** The terminal's width in columns, which a run reads as its terminal width. */
  readonly columns: number;
  /** The terminal's height in rows. */
  readonly rows: number;
  /** Settles the run's background, so no query runs. */
  readonly background?: Background;
  /** The streams on the terminal; stdout and stderr when omitted. */
  readonly streams?: readonly ('stdout' | 'stderr')[];
}

/**
 * One child program a run started, as the script for its command receives it.
 *
 * @public @sealed
 */
interface ProgramCall {
  /** As the run's spawn named it. */
  readonly command: string;
  /** The arguments the spawn passed, after the command. */
  readonly args: readonly string[];
  /** The working directory the spawn started the child in. */
  readonly cwd: string;
  /** The environment the spawn gave the child. */
  readonly env: Readonly<Record<string, string | undefined>>;
  /**
   * What the spawn wrote to the child's stdin, or the mock's stdin text under `stdin: 'inherit'`,
   * decoded as UTF-8; the empty string under `stdin: 'pipe'`.
   */
  readonly input: string;
  /**
   * The bytes the child reads: under `stdin: 'pipe'`, each chunk the run writes to `child.stdin`, as
   * it is written, then the end when the run ends it; under `input` or `stdin: 'inherit'`, those
   * bytes, then the end; and an ended stream when the child reads nothing. Settling the child ends it.
   */
  readonly stdin: Readable;
  /**
   * The child's stdout, which a script writes before it answers. Each write is delivered where the
   * spawn sent the stream as it is written, a captured stream's ahead of the answer's own output,
   * and a write after the child has settled reaches no stream.
   */
  readonly stdout: Writable;
  /** The child's stderr, which a script writes before it answers, delivered as `stdout` is. */
  readonly stderr: Writable;
  /** Whether the spawn started the child detached from the run. */
  readonly detached: boolean;
  /**
   * Whether the spawn named `processGroup: true`. The script stands for the whole group, so a
   * group's kill and abort end it as they end any scripted child.
   */
  readonly processGroup: boolean;
  /**
   * Aborts when the child is ended, by the spawn's signal or a kill of an ending signal, with the
   * signal's name, such as `'SIGTERM'`, as its `reason`.
   */
  readonly signal: AbortSignal;
}

/**
 * What a script answers for the child it stands for: its output, and its exit code or the signal
 * that ended it, never both. An answer that names neither exits 0 with no signal.
 *
 * @public
 */
type ProgramAnswer = {
  /** Empty when omitted. */
  readonly stdout?: string | Uint8Array;
  /** Empty when omitted. */
  readonly stderr?: string | Uint8Array;
} & (
  | {
      /** 0 when omitted. */
      readonly code?: number;
      readonly signal?: undefined;
    }
  | {
      /** The signal that ended the child; the exit's code is 128 plus its number. */
      readonly signal: 'SIGHUP' | 'SIGINT' | 'SIGKILL' | 'SIGQUIT' | 'SIGTERM';
      readonly code?: undefined;
    }
);

/**
 * The script of one child program; a throw stands for a program that could not start.
 *
 * @public
 */
type Program = (call: ProgramCall) => ProgramAnswer | Promise<ProgramAnswer>;

/**
 * The facts a test supplies beside its stdin and terminal; each replaces its default whole.
 *
 * @public
 */
interface MockFacts extends Omit<ProcessFields, 'stdin' | 'stdout' | 'stderr' | 'terminal'> {
  /** Each child program by its command; none when omitted. */
  readonly programs?: Readonly<Record<string, Program>>;
  /**
   * How each wait a run makes ends: `'instant'` on the event loop's next turn, whatever its
   * length, or `'real'` after its time on a real timer, as the real handle's wait does. A wait
   * whose signal aborts first rejects with the signal's reason either way. `'instant'` when
   * omitted.
   */
  readonly waits?: 'instant' | 'real';
}

/**
 * The facts a test supplies; each replaces its default whole. A run's stdin is piped text or bytes, or the
 * terminal's keyboard, never both.
 *
 * @public
 */
type MockFields = MockFacts &
  (
    | {
        /** Piped text or bytes, sent as given; empty when omitted. */
        readonly stdin: string | Uint8Array;
        /** No terminal when omitted. */
        readonly terminal?: MockTerminal & { readonly keys?: undefined };
      }
    | {
        /** Piped text; empty when omitted. */
        readonly stdin?: undefined;
        /**
         * No terminal when omitted. With `keys`, puts stdin on the terminal as its keyboard; each entry
         * is what the operator types while one reader holds it.
         */
        readonly terminal?: MockTerminal & {
          readonly keys?: readonly (string | readonly string[])[] | undefined;
        };
      }
  );

/**
 * A writable stream that keeps what it was given.
 *
 * @public @sealed
 */
interface RecordingStream extends Writable {
  /** Everything written to the stream, decoded as UTF-8. */
  readonly text: string;
}

/**
 * The mock's stdin: piped text, or the terminal's keyboard.
 *
 * @public @sealed
 */
interface MockStdin extends Readable {
  /** True for a keyboard. */
  readonly isTTY: boolean;
  /** Whether a reader holds the keyboard in raw mode; false for piped text. */
  readonly isRaw: boolean;
}

/**
 * One write a run made, tagged by the stream it went to.
 *
 * @public @sealed
 */
interface Write {
  /** The stream the write went to. */
  readonly stream: 'stdout' | 'stderr';
  /** What the write held, decoded as UTF-8. */
  readonly text: string;
}

/**
 * The mock handle and what a test reads from it.
 *
 * @public @sealed
 */
interface MockProcess extends ProcessHandle {
  /**
   * The directory the configuration walk never looks above: the `ceiling` the test supplied, or
   * the working directory, whether or not it is inside the mock's home. A relative working
   * directory reads as `.`, which the walk resolves against it.
   */
  readonly ceiling: string;
  /** The run's stdin: the piped text, or the terminal's keyboard. */
  readonly stdin: MockStdin;
  /** The run's stdout, which keeps everything written to it. */
  readonly stdout: RecordingStream;
  /** The run's stderr, which keeps everything written to it. */
  readonly stderr: RecordingStream;
  /** Every write to stdout and stderr, in the order the run made them. */
  readonly transcript: readonly Write[];
  /** The signal that ended the mock's process, if one did. */
  readonly endedBy: ProcessSignal | undefined;
  /** Changes the width and height the next terminal read returns. */
  resize(columns: number, rows: number): void;
  /**
   * The milliseconds of each wait the runs on this mock made, in the order they asked, whatever
   * then ended it: a wait whose signal had already aborted is recorded too.
   */
  readonly waited: readonly number[];
  /**
   * Records the wait's milliseconds in `waited`, then ends it as the mock's `waits` say: on the
   * event loop's next turn by default, or after its time under `'real'`. It rejects with the
   * signal's `reason` when `options.signal` has aborted, or aborts before the wait ends.
   */
  wait(milliseconds: number, options?: { readonly signal?: AbortSignal }): Promise<void>;
}

/** The signals whose default effect ends a process. */
const endingSignals: ReadonlySet<ProcessSignal> = new Set([
  'SIGHUP',
  'SIGINT',
  'SIGQUIT',
  'SIGTERM',
]);

/** The count of listeners at which nothing listens. */
const noListeners = 0;

/** The default user id, an ordinary account's. */
const defaultUid = 1000;
/** The default process number, which no answer of the machine's depends on. */
const defaultPid = 4242;
/** The runtime a mock reports, whichever one runs the test. */
const defaultRuntime = { name: 'node', version: '24.0.0' } as const;

/** The default `program` words: a runtime and a script that do not exist. */
const defaultProgram = ['/loom-test/runtime', '/loom-test/app.js'];

/** Whether the mock's process ended, and by which signal. */
interface Life {
  ended: ProcessSignal | undefined;
}

/** What a write's text reaches beside the recording: the keyboard, when the stream is on its terminal. */
type Hearing = (text: string) => void;

/** A writable that decodes what it receives as UTF-8 and reports each write unless the mock ended. */
class Recorder extends Writable implements RecordingStream {
  #text = '';
  readonly #decoder = new StringDecoder('utf8');
  readonly #life: Life;
  readonly #name: 'stdout' | 'stderr';
  readonly #transcript: Write[];
  readonly #hearing: Hearing | undefined;

  constructor(
    name: 'stdout' | 'stderr',
    mock: {
      readonly life: Life;
      readonly transcript: Write[];
      readonly hearing: Hearing | undefined;
    },
  ) {
    super();
    this.#name = name;
    this.#life = mock.life;
    this.#transcript = mock.transcript;
    this.#hearing = mock.hearing;
  }

  get text(): string {
    return this.#text;
  }

  override _write(chunk: Buffer, _encoding: BufferEncoding, done: (error?: Error | null) => void) {
    if (this.#life.ended === undefined) {
      const text = this.#decoder.write(chunk);
      if (text !== '') {
        this.#text += text;
        this.#transcript.push({ stream: this.#name, text });
        this.#hearing?.(text);
      }
    }
    done();
  }

  /** Flushes a character the last write left incomplete, so `text` holds everything written. */
  override _final(done: (error?: Error | null) => void) {
    if (this.#life.ended === undefined) {
      const text = this.#decoder.end();
      if (text !== '') {
        this.#text += text;
        this.#transcript.push({ stream: this.#name, text });
      }
    }
    done();
  }
}

/** The listeners held for each event, each set typed by its own event. */
type Registry = { [Event in ProcessSignal | 'exit']: Set<SignalListener<Event>> };

/**
 * A signal source of its own, which ends the mock's life on an ending signal nobody listens for.
 * Its terminal is the keyboard when the mock has one.
 */
function mockSignals(life: Life, terminal: Readable | undefined): SignalSource {
  const registry: Registry = {
    SIGCONT: new Set(),
    SIGHUP: new Set(),
    SIGINT: new Set(),
    SIGQUIT: new Set(),
    SIGTERM: new Set(),
    SIGTSTP: new Set(),
    exit: new Set(),
  };
  return {
    off<Event extends ProcessSignal | 'exit'>(event: Event, listener: SignalListener<Event>) {
      registry[event].delete(listener);
    },
    on<Event extends ProcessSignal | 'exit'>(event: Event, listener: SignalListener<Event>) {
      registry[event].add(listener);
    },
    raise(signal: ProcessSignal) {
      if (life.ended !== undefined) {
        return;
      }
      const held = registry[signal];
      if (held.size > noListeners) {
        // A copy, so a listener added during this raise waits for the next one.
        const listeners = [...held];
        for (const listener of listeners) {
          listener();
        }
      } else if (endingSignals.has(signal)) {
        life.ended = signal;
      }
    },
    terminal,
  };
}

/** The mock's piped stdin: the text or bytes once as one chunk, unchanged, then the end. Never a terminal. */
function pipedStdin(input: string | Uint8Array): MockStdin {
  const chunk = Buffer.from(input);
  const stream = Readable.from(chunk.length > noBytes ? [chunk] : [], { objectMode: false });
  return Object.assign(stream, { isRaw: false, isTTY: false });
}

/** The opening of core's background query, OSC 11 asking for the background color. */
const backgroundQuery = '\u001b]11;?';

/** A Primary Device Attributes reply with no background before it, as a terminal that reports none sends. */
const attributesAlone = '\u001b[?1;2c';

/** The milliseconds between an array entry's reads, twice the prompts reader's lone-Escape window. */
const laterRead = 100;

/** The milliseconds between checks on whether a consumer has taken a buffered read. */
const bufferedCheck = 10;

/** The sentence a raw-mode switch with no entry left fails the keyboard with. */
const noKeysLeft = 'mockProcess has no keys left for this read. Add an entry to terminal.keys.';

/**
 * The terminal's keyboard. Each switch to raw mode hands over the next entry, once the switch has
 * returned, so a reader that switches inside its own data handler, as a resume after Ctrl-Z does,
 * receives the entry after the handler drops the keys its interrupt left unread. A switch whose
 * reader then writes the background query is answered with the attributes reply alone and uses no
 * entry. The hand-over waits one turn because both of core's raw-mode readers act in the turn they
 * switch: the prompts reader attaches its `data` and `error` listeners, and the background query
 * writes its query (`background-query.ts`, `exchange`). By the hand-over, the keyboard knows whose
 * hold it is, and the reader is listening for the entry or the error. A switch with no entry left
 * emits the error that fails the reader's pending read.
 */
class Keyboard extends Readable implements MockStdin {
  readonly isTTY = true;
  readonly #entries: (string | readonly string[])[];
  #raw = false;
  /** The current hold, which each switch to raw mode begins, so a hand-over belongs to its own. */
  #hold: object | undefined = undefined;
  /** Whether the background query was written during the current hold. */
  #asked = false;
  /** The timer that hands over an array entry's next read. */
  #later: ReturnType<typeof setTimeout> | undefined = undefined;

  constructor(keys: readonly (string | readonly string[])[]) {
    super();
    this.#entries = [...keys];
  }

  get isRaw(): boolean {
    return this.#raw;
  }

  override _read() {
    // Keys arrive only when a reader switches to raw mode.
  }

  setRawMode(mode: boolean): this {
    const switched = mode && !this.#raw;
    this.#raw = mode;
    if (!mode || switched) {
      // A switch ends the entry in hand, so its reads not yet handed over are never read.
      clearTimeout(this.#later);
      this.#later = undefined;
    }
    if (switched) {
      this.#begin();
    }
    return this;
  }

  /** Begins a hold, whose entry is handed over once the switch has returned. */
  #begin(): void {
    const hold = {};
    this.#hold = hold;
    this.#asked = false;
    setImmediate(() => {
      this.#handOver(hold);
    });
  }

  /** Hears text the run wrote to the terminal, and notes the background query. */
  hear(text: string): void {
    if (this.#raw && text.includes(backgroundQuery)) {
      this.#asked = true;
    }
  }

  /** Hands the hold its entry, unless the reader let go of the keyboard first. */
  #handOver(hold: object): void {
    if (hold !== this.#hold || !this.#raw) {
      return;
    }
    if (this.#asked) {
      this.push(attributesAlone);
      return;
    }
    const entry = this.#entries.shift();
    if (entry === undefined) {
      this.emit('error', new Error(noKeysLeft));
      return;
    }
    this.#send(hold, typeof entry === 'string' ? [entry] : [...entry]);
  }

  /**
   * Pushes an entry's first read, and each later one once stdin has emitted the read before it and
   * `laterRead` milliseconds have passed, so an ESC that ends a read is past the reader's lone-Escape
   * window when the next read arrives. The timers are unref'd, and a raw-mode switch clears them.
   */
  #send(hold: object, reads: string[]): void {
    const read = reads.shift();
    if (read === undefined || hold !== this.#hold || !this.#raw) {
      return;
    }
    this.push(Buffer.from(read));
    if (reads.length) {
      this.#sendAfter(laterRead, hold, reads);
    }
  }

  /**
   * Sends the next read `delay` milliseconds from now, or, while the read before is still
   * buffered, once a consumer has taken it. It checks `readableLength` on a short timer rather than
   * waiting for `data`, because a `data` listener would resume a stream no consumer reads yet and
   * take the buffered reads from the consumer that attaches later.
   */
  #sendAfter(delay: number, hold: object, reads: string[]): void {
    this.#later = setTimeout(() => {
      this.#later = undefined;
      // A destroyed or ended stdin hands over nothing more, so its entry's remaining reads stop.
      if (this.destroyed || this.readableEnded) {
        return;
      }
      if (this.readableLength) {
        this.#sendAfter(bufferedCheck, hold, reads);
      } else {
        this.#send(hold, reads);
      }
    }, delay);
    this.#later.unref();
  }
}

/** The live width and height a resize changes. */
interface Size {
  columns: number | undefined;
  rows: number | undefined;
}

/** One output stream's terminal facts: on the terminal reads the live size, off it reads none. */
function outputTerminal(on: boolean, size: Size): OutputTerminal {
  return {
    get columns() {
      return on ? size.columns : undefined;
    },
    isTTY: on,
    get rows() {
      return on ? size.rows : undefined;
    },
  };
}

/** The output streams a stated terminal puts on it: stdout and stderr when it names none. */
function onTerminal(terminal: MockTerminal | undefined): readonly ('stdout' | 'stderr')[] {
  return terminal === undefined ? [] : (terminal.streams ?? ['stdout', 'stderr']);
}

/** The terminal facts over the mock's streams, from the terminal a test stated or none. */
function mockTerminal(
  terminal: MockTerminal | undefined,
  size: Size,
  keyboard: boolean,
): ProcessTerminal {
  const named = onTerminal(terminal);
  return {
    stderr: outputTerminal(named.includes('stderr'), size),
    stdin: { isTTY: keyboard },
    stdout: outputTerminal(named.includes('stdout'), size),
    ...(terminal?.background === undefined ? {} : { background: terminal.background }),
  };
}

/** The working directory a mock's `cwd` field names: a function's answer, or the string itself. */
function workingDirectory(cwd: string | (() => string)): string {
  return typeof cwd === 'function' ? cwd() : cwd;
}

/**
 * The ceiling that names a working directory: the directory itself, or `.` for a relative one,
 * because the walk resolves a relative ceiling against the working directory.
 */
function ceilingAt(directory: string): string {
  return isAbsolute(directory) ? directory : '.';
}

/** The folders a mock names by default, neither of which exists. */
const defaultHome = '/loom-test/home';
const defaultTmpdir = '/loom-test/tmp';

/** A variable of the mock's environment when it holds an absolute path. */
function absoluteOf(env: ProcessHandle['env'], name: string): string | undefined {
  const value = env[name];
  return value !== undefined && isAbsolute(value) ? value : undefined;
}

/** A signal a child's `kill` delivers. */
type KillSignal = ProcessSignal | 'SIGKILL';

/** The shell's status for a child a signal ended: 128 plus the number of each ending signal. */
const endedCodes: Readonly<Partial<Record<KillSignal, number>>> = {
  SIGHUP: 129,
  SIGINT: 130,
  SIGKILL: 137,
  SIGQUIT: 131,
  SIGTERM: 143,
};

/** The options the handle's spawn receives, with the run's place filled in. */
type SpawnCall = SpawnOptions & {
  readonly cwd: string;
  readonly env: Readonly<Record<string, string | undefined>>;
};

/** One output stream's choice, as an attached child's options name it. */
type OutputChoice = 'capture' | 'ignore' | 'inherit' | Writable;

/** The length of an answer that holds nothing, which no stream is written. */
const noBytes = 0;

/** The code of an answer that omits its own. */
const succeeded = 0;

/** What a stream that was not captured holds. */
function noOutput(): ChildOutput {
  return { bytes: new Uint8Array(), text: '' };
}

/** A script's answer for one stream as bytes. */
function bytesOf(answer: string | Uint8Array | undefined): Uint8Array {
  if (answer === undefined) {
    return new Uint8Array();
  }
  return typeof answer === 'string' ? new TextEncoder().encode(answer) : new Uint8Array(answer);
}

/** The text a piped input stands for, bytes decoded as UTF-8. */
function textOf(input: string | Uint8Array): string {
  return typeof input === 'string' ? input : new TextDecoder().decode(input);
}

/** The text a spawn's input stands for, decoded as UTF-8. */
function inputOf(options: SpawnCall, stdin: string): string {
  if (options.detached === true || options.stdin === 'pipe') {
    return '';
  }
  if (options.stdin === 'inherit') {
    return stdin;
  }
  const { input } = options;
  return textOf(input ?? new Uint8Array());
}

/** Each output stream's choice: both ignored for a detached child, and captured when omitted. */
function outputChoices(options: SpawnCall): { stdout: OutputChoice; stderr: OutputChoice } {
  if (options.detached === true) {
    return { stderr: 'ignore', stdout: 'ignore' };
  }
  return { stderr: options.stderr ?? 'capture', stdout: options.stdout ?? 'capture' };
}

/** Whether the spawn named a process group of its own on an attached child. */
function leadsGroup(options: SpawnCall): boolean {
  return options.detached !== true && options.stdin !== 'inherit' && options.processGroup === true;
}

/**
 * What a scripted child reads beside its call: its script, the mock's stdin as text and as bytes,
 * and the mock's output streams.
 */
interface Scripted {
  readonly program: Program;
  readonly stdinText: string;
  readonly stdinBytes: Uint8Array;
  readonly stdout: Writable;
  readonly stderr: Writable;
}

/** One child a spawn names: its command, its words, and its options with the place filled in. */
interface SpawnRequest {
  readonly command: string;
  readonly args: readonly string[];
  readonly options: SpawnCall;
}

/**
 * One output stream of a scripted child: each write delivered where the spawn sent the stream, a
 * captured stream's collected for the exit, until the child settles.
 */
class ChildOutputStream {
  readonly #chunks: Buffer[] = [];
  readonly #choice: OutputChoice;
  readonly #own: Writable;
  readonly #open: () => boolean;
  /** The `Writable` a script writes to before it answers. */
  readonly writable: Writable;

  constructor(choice: OutputChoice, own: Writable, open: () => boolean) {
    this.#choice = choice;
    this.#own = own;
    this.#open = open;
    this.writable = new Writable({
      write: (chunk: Buffer, _encoding, done) => {
        if (this.#open()) {
          this.deliver(chunk);
        }
        done();
      },
    });
  }

  /** Delivers bytes where the spawn sent the stream: collected, written to a stream, or dropped. */
  deliver(bytes: Uint8Array): void {
    if (this.#choice === 'ignore' || bytes.length === noBytes) {
      return;
    }
    if (this.#choice === 'capture') {
      this.#chunks.push(Buffer.from(bytes));
      return;
    }
    (this.#choice === 'inherit' ? this.#own : this.#choice).write(Buffer.from(bytes));
  }

  /** What the stream collected so far, for a captured stream, and nothing for any other. */
  collected(): ChildOutput {
    if (this.#choice !== 'capture') {
      return noOutput();
    }
    const bytes = new Uint8Array(Buffer.concat(this.#chunks));
    return { bytes, text: new TextDecoder().decode(bytes) };
  }
}

/**
 * One scripted child's answer. Abandoning settles the answer while the script can still run
 * and receive an ending signal. Settling ends the call's stdin and closes its output streams.
 */
class ChildEnd {
  readonly exited: Promise<ChildExit>;
  readonly #ending = new AbortController();
  #settled = false;
  #answered = false;
  #resolve: (exit: ChildExit) => void = () => undefined;
  readonly #stdin = new PassThrough();
  #stdinEnded = false;
  readonly stdout: ChildOutputStream;
  readonly stderr: ChildOutputStream;

  constructor(choices: { stdout: OutputChoice; stderr: OutputChoice }, scripted: Scripted) {
    this.exited = new Promise<ChildExit>((resolve) => {
      this.#resolve = resolve;
    });
    const open = () => !this.#settled;
    this.stdout = new ChildOutputStream(choices.stdout, scripted.stdout, open);
    this.stderr = new ChildOutputStream(choices.stderr, scripted.stderr, open);
  }

  /** The signal a script's call receives, which aborts when the child is ended. */
  get signal(): AbortSignal {
    return this.#ending.signal;
  }

  /** The stream the script reads as the child's stdin. */
  get stdin(): Readable {
    return this.#stdin;
  }

  get settled(): boolean {
    return this.#settled;
  }

  answered(): void {
    this.#answered = true;
  }

  /** Pushes bytes into the call's stdin, unless the child has settled or its stdin has ended. */
  feed(bytes: Uint8Array): void {
    if (!this.#settled && !this.#stdinEnded && bytes.length > noBytes) {
      this.#stdin.write(Buffer.from(bytes));
    }
  }

  /** Ends the call's stdin, once. */
  endStdin(): void {
    if (!this.#stdinEnded) {
      this.#stdinEnded = true;
      this.#stdin.end();
    }
  }

  abandon(): void {
    if (!this.#settled && !this.#answered) {
      this.settle({
        kind: 'abandoned',
        stderr: this.stderr.collected(),
        stdout: this.stdout.collected(),
      });
    }
  }

  settle(exit: ChildExit): void {
    if (!this.#settled) {
      this.#settled = true;
      this.endStdin();
      this.#resolve(exit);
    }
  }

  /** Ends the child for an ending signal; `SIGTSTP` and `SIGCONT` end nothing. */
  end(signal: KillSignal): void {
    const code = endedCodes[signal];
    if (this.#answered || code === undefined) {
      return;
    }
    this.settle({
      code,
      kind: 'exited',
      signal,
      stderr: this.stderr.collected(),
      stdout: this.stdout.collected(),
    });
    this.#ending.abort(signal);
  }
}

/**
 * The scripted child's stdin under `stdin: 'pipe'`: a write pushes its chunk into the call's stdin
 * and resolves, and `end()` ends that stream and resolves. After settlement or `end()` each call
 * does nothing and resolves.
 */
function scriptedStdin(end: ChildEnd): ChildStdin {
  return {
    end() {
      end.endStdin();
      return Promise.resolve();
    },
    write(chunk) {
      end.feed(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk);
      return Promise.resolve();
    },
  };
}

/** The bytes a scripted child reads before its stdin ends, or none for a piped or empty stdin. */
function stdinBytesOf(options: SpawnCall, scripted: Scripted): Uint8Array | undefined {
  if (options.detached === true) {
    return undefined;
  }
  if (options.stdin === 'inherit') {
    return scripted.stdinBytes;
  }
  return options.input === undefined ? undefined : bytesOf(options.input);
}

/**
 * Fills the call's stdin with the bytes the child reads and ends it, unless the spawn named a piped
 * stdin, which the caller writes and ends; answers whether it did.
 */
function openStdin(end: ChildEnd, options: SpawnCall, scripted: Scripted): boolean {
  if (options.detached !== true && options.stdin === 'pipe') {
    return true;
  }
  const bytes = stdinBytesOf(options, scripted);
  if (bytes !== undefined) {
    end.feed(bytes);
  }
  end.endStdin();
  return false;
}

/** The call a script receives for one spawn. */
function callOf(request: SpawnRequest, scripted: Scripted, end: ChildEnd): ProgramCall {
  const { args, command, options } = request;
  return {
    args: [...args],
    command,
    cwd: options.cwd,
    detached: options.detached === true,
    env: options.env,
    input: inputOf(options, scripted.stdinText),
    processGroup: leadsGroup(options),
    signal: end.signal,
    stderr: end.stderr.writable,
    stdin: end.stdin,
    stdout: end.stdout.writable,
  };
}

/** What a script answered, or what it threw, which stands for a program that could not start. */
async function answerOf(program: Program, call: ProgramCall): Promise<ProgramAnswer | Error> {
  try {
    return await program(call);
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error));
  }
}

/**
 * The exit a script's answer stands for: its code, or 128 plus the number of the signal it names,
 * and each stream's answer delivered after what the script wrote before it answered.
 */
function exitFrom(answer: ProgramAnswer, end: ChildEnd): ChildExit {
  end.stdout.deliver(bytesOf(answer.stdout));
  end.stderr.deliver(bytesOf(answer.stderr));
  const { signal } = answer;
  return {
    code: signal === undefined ? (answer.code ?? succeeded) : (endedCodes[signal] ?? succeeded),
    kind: 'exited',
    signal,
    stderr: end.stderr.collected(),
    stdout: end.stdout.collected(),
  };
}

/** Runs the script after `spawn` returned, as a real child starts after the call, and settles the end. */
async function runScript(request: SpawnRequest, scripted: Scripted, end: ChildEnd): Promise<void> {
  await Promise.resolve();
  const { options } = request;
  if (options.detached !== true && options.signal?.aborted === true) {
    end.end('SIGTERM');
  }
  const answer = await answerOf(scripted.program, callOf(request, scripted, end));
  end.answered();
  if (!end.settled) {
    end.settle(
      answer instanceof Error ? { error: answer, kind: 'unstarted' } : exitFrom(answer, end),
    );
  }
}

/**
 * The child a script stands for. Its script runs after `spawn` returns. An abort of the spawn's
 * signal or a kill of an ending signal ends it at once with 128 plus the signal's number, the
 * signal's name, and the output its captured streams collected, whatever the script answers later;
 * a script that throws is a child that never started. Under `stdin: 'pipe'` it has a stdin whose
 * writes reach the call's `stdin`.
 */
function scriptedChild(request: SpawnRequest, scripted: Scripted): Child {
  const { options } = request;
  const end = new ChildEnd(outputChoices(options), scripted);
  const piped = openStdin(end, options, scripted);
  const signal = options.detached === true ? undefined : options.signal;
  const abort = () => end.end('SIGTERM');
  signal?.addEventListener('abort', abort, { once: true });
  void runScript(request, scripted, end).finally(() => signal?.removeEventListener('abort', abort));
  return {
    abandon: () => end.abandon(),
    exited: end.exited,
    kill: (sent = 'SIGTERM') => end.end(sent),
    ...(piped ? { stdin: scriptedStdin(end) } : {}),
  };
}

/** The sentence a spawn of a command with no script throws. */
function unscripted(command: string): Error {
  return new Error(unscriptedProgram(command));
}

/**
 * The mock's stdin and the streams that record a run's writes: the terminal's keyboard when it has
 * `keys`, which hears what the run writes to the streams on its terminal, and piped text otherwise.
 */
function mockStreams(
  fields: MockFields,
  mock: { readonly life: Life; readonly transcript: Write[] },
) {
  const { terminal } = fields;
  const keyboard = terminal?.keys === undefined ? undefined : new Keyboard(terminal.keys);
  const named = onTerminal(terminal);
  const hearing = (name: 'stdout' | 'stderr'): Hearing | undefined =>
    keyboard !== undefined && named.includes(name) ? (text) => keyboard.hear(text) : undefined;
  return {
    keyboard,
    stderr: new Recorder('stderr', { ...mock, hearing: hearing('stderr') }),
    stdin: keyboard ?? pipedStdin(fields.stdin ?? ''),
    stdout: new Recorder('stdout', { ...mock, hearing: hearing('stdout') }),
  };
}

/** The event loop's next real turn, captured before a test can fake the module's timers. */
const nextTurn = timers.setImmediate;

/**
 * Ends a wait as the mock's `waits` say, and rejects with the signal's reason, not the timer's
 * `AbortError`, when the signal has aborted or aborts first. `'real'` is the real handle's wait:
 * a real timer the abort clears. `'instant'` ends on the event loop's next real turn, whatever the
 * length, even under a test's fake timers.
 */
function endsAt(waits: 'instant' | 'real' | undefined) {
  return async (milliseconds: number, signal: AbortSignal | undefined): Promise<void> => {
    const options = signal === undefined ? undefined : { signal };
    try {
      await (waits === 'real'
        ? timers.setTimeout(milliseconds, undefined, options)
        : nextTurn(undefined, options));
    } catch (error) {
      if (signal?.aborted === true) {
        // The reason is whatever the aborter passed, so it is rethrown as it is.
        // eslint-disable-next-line @typescript-eslint/only-throw-error
        throw signal.reason;
      }
      throw error;
    }
  };
}

/** The mock's process number and its answer to whether a process runs, which only its own does. */
function mockNumber(fields: MockFields): Required<Pick<ProcessHandle, 'isRunning' | 'pid'>> {
  const pid = 'pid' in fields ? fields.pid : defaultPid;
  return { isRunning: fields.isRunning ?? ((asked) => asked === pid), pid };
}

/** The mock's `wait`, which records each wait's milliseconds in `waited` before it ends it. */
function mockWaits(waits: 'instant' | 'real' | undefined): {
  readonly wait: MockProcess['wait'];
  readonly waited: number[];
} {
  const waited: number[] = [];
  const ending = endsAt(waits);
  return {
    wait(milliseconds, options) {
      waited.push(milliseconds);
      return ending(milliseconds, options?.signal);
    },
    waited,
  };
}

/** `glibc` on Linux, and no C library elsewhere. */
function defaultLibc(platform: string): 'glibc' | undefined {
  return platform === 'linux' ? 'glibc' : undefined;
}

/**
 * A process handle that reads nothing from the process the test runs in. Supplied fields replace
 * their defaults whole, and `home` and `tmpdir` follow an absolute `HOME` and `TMPDIR` in `env`.
 * The streams record what a run writes, `exitCode` records what `run()` writes, the signal source
 * is the mock's own, and each child program a run starts is answered by its script in `programs`,
 * with no program run. A terminal with `keys` puts stdin on it as its keyboard, which is also the
 * signal source's terminal. The handle has no `publishEnv`.
 *
 * @example
 * ```ts
 * import { mockProcess } from '@loomcli/testing';
 * import { expect } from 'vitest';
 *
 * import { application } from './application.js';
 *
 * const mock = mockProcess({ argv: ['keys', '--file', 'doc.json'], cwd: '/repo' });
 * expect(await application.run({ process: mock })).toBe(0);
 * expect(mock.stdout.text).toBe('name\nversion\n');
 * ```
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/typescript/docs/reference/testing.md#mockprocess
 * @public
 */
function mockProcess(fields: MockFields = {}): MockProcess {
  const { cwd = '/loom-test', env = {}, platform = 'linux', programs = {}, terminal } = fields;
  const life: Life = { ended: undefined };
  const transcript: Write[] = [];
  const size: Size = { columns: terminal?.columns, rows: terminal?.rows };
  const libc = 'libc' in fields ? fields.libc : defaultLibc(platform);
  const uid = 'uid' in fields ? fields.uid : defaultUid;
  const stdinText = textOf(fields.stdin ?? '');
  const streams = mockStreams(fields, { life, transcript });
  let written: ExitCode | undefined = undefined;
  return {
    arch: fields.arch ?? 'x64',
    argv: fields.argv ?? [],
    /**
     * The ceiling is the working directory unless the test names one. With a `cwd` function, the
     * ceiling calls it again when core reads the ceiling, right after the `cwd()` read.
     */
    get ceiling() {
      return fields.ceiling ?? ceilingAt(workingDirectory(cwd));
    },
    cwd: () => workingDirectory(cwd),
    get endedBy() {
      return life.ended;
    },
    env,
    get exitCode() {
      return written;
    },
    set exitCode(code: ExitCode | undefined) {
      if (life.ended === undefined) {
        written = code;
      }
    },
    home: fields.home ?? absoluteOf(env, 'HOME') ?? defaultHome,
    libc,
    platform,
    program: fields.program ?? defaultProgram,
    release: fields.release ?? { build: 'source' },
    resize(columns: number, rows: number) {
      size.columns = columns;
      size.rows = rows;
    },
    runtime: 'runtime' in fields ? fields.runtime : defaultRuntime,
    signals: mockSignals(life, streams.keyboard),
    spawn(command, args, options) {
      const program = Object.hasOwn(programs, command) ? programs[command] : undefined;
      if (program === undefined) {
        throw unscripted(command);
      }
      const { stderr, stdout } = streams;
      return scriptedChild(
        { args, command, options },
        { program, stderr, stdinBytes: bytesOf(fields.stdin), stdinText, stdout },
      );
    },
    stderr: streams.stderr,
    stdin: streams.stdin,
    stdout: streams.stdout,
    terminal: mockTerminal(terminal, size, streams.keyboard !== undefined),
    timeZone: fields.timeZone ?? 'UTC',
    tmpdir: fields.tmpdir ?? absoluteOf(env, 'TMPDIR') ?? defaultTmpdir,
    transcript,
    uid,
    undecoded: fields.undecoded,
    ...mockNumber(fields),
    ...mockWaits(fields.waits),
    ...(fields.readSource === undefined ? {} : { readSource: fields.readSource }),
    ...(fields.locale === undefined ? {} : { locale: fields.locale }),
  };
}

export { mockProcess };
export type {
  MockFacts,
  MockFields,
  MockProcess,
  MockStdin,
  MockTerminal,
  Program,
  ProgramAnswer,
  ProgramCall,
  RecordingStream,
  Write,
};
