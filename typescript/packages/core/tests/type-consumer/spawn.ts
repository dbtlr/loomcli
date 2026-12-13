import { PassThrough } from 'node:stream';

import { Application, processHandle } from '@loomcli/core';
import type { Child, ChildExit, ChildOutput, ChildStdin, Host, SpawnOptions } from '@loomcli/core';

declare const host: Host;

// One call shape starts a child the run waits for, one that streams, and one released to outlive the run.
const waited: Child = host.spawn('git', ['rev-parse', 'HEAD'], { cwd: 'notes', input: 'text' });
const streamed: Child = host.spawn('git', ['log'], {
  stderr: 'inherit',
  stdout: new PassThrough(),
});
const interactive: Child = host.spawn('vi', ['notes.md'], { stdin: 'inherit', stdout: 'inherit' });
const released: Child = host.spawn('notes', ['refresh'], { detached: true });
const bare: Child = host.spawn('true', []);

// @ts-expect-error TS2345: A child reads input or the run's stdin, never both.
host.spawn('cat', [], { input: 'text', stdin: 'inherit' });

// @ts-expect-error TS2353: A detached child takes no signal, because nothing in the run ends it.
host.spawn('notes', [], { detached: true, signal: AbortSignal.timeout(1) });

// @ts-expect-error TS2353: A detached child's streams are all ignored.
host.spawn('notes', [], { detached: true, stdout: 'capture' });

// @ts-expect-error TS2345: stdin inherits, is piped, or is omitted; there is no other stdin choice.
host.spawn('cat', [], { stdin: 'capture' });

// A child leads a process group of its own with input, with a piped stdin, or with no stdin.
const grouped: Child = host.spawn('git', ['fetch'], { input: 'text', processGroup: true });
const groupedPipe: Child = host.spawn('bc', [], { processGroup: true, stdin: 'pipe' });
const groupedBare: Child = host.spawn('git', ['fetch'], { processGroup: true, stdout: 'ignore' });

// @ts-expect-error TS2345: A child in a session of its own cannot read the run's terminal.
host.spawn('vi', [], { processGroup: true, stdin: 'inherit' });

// @ts-expect-error TS2345: A child reads input or a piped stdin, never both.
host.spawn('cat', [], { input: 'text', stdin: 'pipe' });

// @ts-expect-error TS2353: A detached child already leads a group of its own, and takes no option for it.
host.spawn('notes', [], { detached: true, processGroup: true });

// @ts-expect-error TS2353: A detached child reads no stdin.
host.spawn('notes', [], { detached: true, stdin: 'pipe' });

// A piped child's stdin may be absent on the type, and each call resolves to nothing.
const piped: ChildStdin | undefined = groupedPipe.stdin;
// @ts-expect-error TS2322: A child's stdin may be absent, as it is under any other stdin choice.
const required: ChildStdin = groupedPipe.stdin;
void required;
async function converse(stdin: ChildStdin | undefined): Promise<void> {
  const written: void | undefined = await stdin?.write('1 + 1\n');
  const bytes: void | undefined = await stdin?.write(new Uint8Array([10]));
  const ended: void | undefined = await stdin?.end();
  void [written, bytes, ended];
}
void converse(piped);
void grouped;
void groupedBare;

async function read(child: Child): Promise<string> {
  const exit: ChildExit = await child.exited;
  switch (exit.kind) {
    case 'unstarted': {
      const error: Error = exit.error;
      return error.message;
    }
    case 'exited': {
      const code: number = exit.code;
      const signal: string | undefined = exit.signal;
      // @ts-expect-error TS2322: The signal that ended the child may be none.
      const named: string = exit.signal;
      void [signal, named];
      const output: ChildOutput = exit.stdout;
      const bytes: Uint8Array = output.bytes;
      return `${code} ${output.text} ${bytes.length}`;
    }
    case 'abandoned': {
      return `${exit.stdout.text} ${exit.stderr.text}`;
    }
    default: {
      const exhaustive: never = exit;
      return exhaustive;
    }
  }
}

void read(waited);
void read(streamed);
void read(interactive);
void read(released);
bare.kill();
bare.kill('SIGINT');
bare.kill('SIGKILL');
bare.abandon();

// The host's folders are strings.
const home: string = host.home;
const scratch: string = host.tmpdir;
void home;
void scratch;

// A handle states its own folders, and takes no spawn of its own.
void new Application('folders').run({
  process: processHandle({ home: '/home/me', tmpdir: '/tmp' }),
});
void new Application('folders').run({
  process: processHandle({
    // @ts-expect-error TS2353: A supplied field cannot replace how the real process starts children.
    spawn: () => bare,
  }),
});

const options: SpawnOptions = { env: {}, stdout: 'ignore' };
void options;
