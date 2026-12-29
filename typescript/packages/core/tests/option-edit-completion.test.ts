/*
 * The keys an editor completes inside a plugin's `withOptions()`
 * (docs/core/plugin-contract.md#editing-a-plugins-options).
 *
 * The TypeScript language server answers for a file held in memory beside the type consumer, so each
 * case reads the list an author sees after an opening brace. Every name a type states is offered:
 * a plugin's global options, its `localOptions`, the names its hook attached, and the names a
 * factory states, also where any other key is accepted.
 */
import { spawn } from 'node:child_process';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';

import { afterAll, beforeAll, expect, test } from 'vite-plus/test';

// oxlint-disable-next-line import/no-relative-packages
import getExePath from '../../../node_modules/typescript/lib/getExePath.js';

const project = new URL('type-consumer/', import.meta.url);
const uri = new URL('completed.ts', project).href;

const source = `import { Command, optionSet, plugin } from '@loomcli/core';
import { help } from '@loomcli/plugins/help';
import { mcp } from '@loomcli/plugins/mcp';
import { selfUpdate } from '@loomcli/plugins/self-update';

const set = optionSet({ stamp: { type: 'string' } });
const commanded = plugin('@acme/commanded', {
  commands: [new Command('report').action(() => undefined)],
  options: { audit: { type: 'boolean' } },
});
const hooked = plugin('@acme/hooked', {
  localOptions: set,
  onCommandAttach: (command) => command.option('tag', { type: 'string' }),
  options: { level: { type: 'string' } },
});
help().withOptions({ /*help*/ });
mcp().withOptions({ /*mcp*/ });
selfUpdate().withOptions({ /*self-update*/ });
commanded.withOptions({ /*commanded*/ });
hooked.withOptions({ /*hooked*/ });
`;

/** The parts of a language server message this test reads. */
interface Message {
  readonly id?: number;
  readonly method?: string;
  readonly result?: { readonly items?: readonly { readonly label: string }[] };
}

/** One language server over its standard streams. */
class LanguageServer {
  readonly #child: ChildProcessWithoutNullStreams;
  readonly #waiting = new Map<number, (message: Message) => void>();
  #buffer = Buffer.alloc(0);
  #sequence = 0;

  constructor() {
    this.#child = spawn(getExePath(), ['--lsp', '-stdio'], { timeout: 60_000 });
    this.#child.stdout.on('data', (chunk: Buffer) => {
      this.#buffer = Buffer.concat([this.#buffer, chunk]);
      this.#read();
    });
  }

  request(method: string, params: unknown): Promise<Message> {
    this.#sequence += 1;
    const id = this.#sequence;
    return new Promise((resolve) => {
      this.#waiting.set(id, resolve);
      this.send({ id, method, params });
    });
  }

  send(message: object): void {
    const body = JSON.stringify({ jsonrpc: '2.0', ...message });
    this.#child.stdin.write(`Content-Length: ${String(Buffer.byteLength(body))}\r\n\r\n${body}`);
  }

  stop(): void {
    this.#child.kill();
  }

  /** Reads every whole message the buffer holds. A request of the server's own gets an empty answer. */
  #read(): void {
    for (;;) {
      const head = this.#buffer.indexOf('\r\n\r\n');
      const header = this.#buffer.subarray(0, Math.max(head, 0)).toString();
      const length = Number(/Content-Length: (?<length>\d+)/u.exec(header)?.groups?.length);
      const start = head + 4;
      if (head === -1 || this.#buffer.length < start + length) {
        return;
      }
      const message: Message = JSON.parse(this.#buffer.subarray(start, start + length).toString());
      this.#buffer = this.#buffer.subarray(start + length);
      const { id, method } = message;
      if (id !== undefined && method !== undefined) {
        this.send({ id, result: method === 'workspace/configuration' ? [] : null });
      } else if (id !== undefined) {
        this.#waiting.get(id)?.(message);
        this.#waiting.delete(id);
      }
    }
  }
}

const server = new LanguageServer();

beforeAll(async () => {
  const folder = { name: 'consumer', uri: project.href };
  await server.request('initialize', {
    capabilities: {},
    processId: process.pid,
    rootUri: project.href,
    workspaceFolders: [folder],
  });
  server.send({ method: 'initialized', params: {} });
  server.send({
    method: 'textDocument/didOpen',
    params: { textDocument: { languageId: 'typescript', text: source, uri, version: 1 } },
  });
});

afterAll(() => {
  server.stop();
});

/** The labels offered at the marker one case names. */
async function offered(marker: string): Promise<string[]> {
  const before = source.slice(0, source.indexOf(`/*${marker}*/`)).split('\n');
  const { result } = await server.request('textDocument/completion', {
    position: { character: before.at(-1)?.length ?? 0, line: before.length - 1 },
    textDocument: { uri },
  });
  return (result?.items ?? []).map(({ label }) => label.replace(/\?$/u, ''));
}

test.each([
  ['help', ['help']],
  ['mcp', ['agent', 'force', 'http']],
  ['self-update', ['channel', 'check', '"refresh-notice"']],
  ['commanded', ['audit']],
  ['hooked', ['level', 'stamp', 'tag']],
])('an editor offers the names %s states', async (marker, names) => {
  const labels = await offered(marker);
  expect(labels.map((label) => label.replaceAll(/['"]/gu, '')).toSorted()).toEqual(
    names.map((name) => name.replaceAll('"', '')).toSorted(),
  );
});
