// Acceptance plan: see packages/plugins/tests/mcp.test.ts.
import { describe, expect, it, test } from 'vite-plus/test';

import { childEnvironment } from '../../../scripts/test-process.js';
import { initialize, launch, meta, request } from '../../mcp/tests/session.js';
import type { Message } from '../../mcp/tests/session.js';
import { inspectScenario, run } from './fixtures/mcp-app.js';
import { exposureCalls, exposureEnvironment, exposureSchema } from './mcp-exposure-cases.js';
import { fixture, serve, toolNamed, toolsOf } from './mcp-helpers.js';
import { invalidTimeZone, timeZoneCalls, timeZoneKey } from './mcp-time-zone-cases.js';

describe('cancellation and concurrency', () => {
  it('notifications/cancelled aborts a call, which answers nothing, while a second call answers', async () => {
    const session = serve('calls');
    session.send(request(1, 'tools/call', { arguments: { label: 'one' }, name: 'wait' }));
    await session.observed('started one');
    session.send({
      jsonrpc: '2.0',
      method: 'notifications/cancelled',
      params: { _meta: meta, requestId: 1 },
    });
    await session.observed('aborted one');
    session.send(request(2, 'tools/call', { arguments: { word: 'two' }, name: 'echo' }));
    await expect(session.next()).resolves.toMatchObject({ id: 2 });
    const ending = await session.close();
    expect(ending.messages.map((message) => message.id)).toEqual([2]);
    expect(ending).toMatchObject({ status: 0, stderr: 'started one\naborted one\n' });
  });

  it('two overlapping calls answer by their own ids', async () => {
    const session = serve('calls');
    session.send(request('a', 'tools/call', { arguments: { word: 'one' }, name: 'echo' }));
    session.send(request('b', 'tools/call', { arguments: { word: 'two' }, name: 'echo' }));
    const answers = [await session.next(), await session.next()];
    await session.close();
    const byId = new Map(answers.map((answer) => [answer.id, Object(answer.result).content]));
    expect(byId.get('a')).toEqual([
      { text: '{"args":{"word":"one"},"loud":false}\n', type: 'text' },
    ]);
    expect(byId.get('b')).toEqual([
      { text: '{"args":{"word":"two"},"loud":false}\n', type: 'text' },
    ]);
  });

  it('closing stdin aborts every call in flight, answers none of them, and exits 0', async () => {
    const session = serve('calls');
    session.send(request(1, 'tools/call', { arguments: { label: 'one' }, name: 'wait' }));
    await session.observed('started one');
    const ending = await session.close();
    expect(ending).toEqual({
      lines: [],
      messages: [],
      status: 0,
      stderr: 'started one\naborted one\n',
    });
  });

  it("a run cancelled through its caller's signal aborts every call in flight and resolves 130", async () => {
    const session = launch(fixture, ['calls', 'mcp'], {
      env: childEnvironment({ FIXTURE_CALLER_SIGNAL: '1' }),
    });
    session.send(request(1, 'tools/call', { arguments: { label: 'one' }, name: 'wait' }));
    session.send(request(2, 'tools/call', { arguments: { label: 'two' }, name: 'wait' }));
    await session.observed('started one');
    await session.observed('started two');
    session.kill('SIGUSR2');
    const ending = await session.finish();
    expect(ending.messages).toEqual([]);
    expect(ending.status).toBe(130);
    expect(ending.stderr.split('\n').toSorted()).toEqual([
      '',
      'aborted one',
      'aborted two',
      'started one',
      'started two',
    ]);
  });

  it('a client that stops reading leaves the server to exit 0 with nothing on stderr', async () => {
    const session = serve('calls');
    session.send(request(1, 'tools/list'));
    const ending = await session.hangUp();
    expect(ending).toMatchObject({ status: 0, stderr: '' });
  });
});

/** A tools/call request whose `_meta` carries a progress token. */
function tracked(id: number, token: number | string, name: string) {
  return {
    id,
    jsonrpc: '2.0',
    method: 'tools/call',
    params: { _meta: { ...meta, progressToken: token }, arguments: {}, name },
  };
}

/** The messages a session wrote before the answer to `id`, and that answer. */
async function untilAnswer(session: ReturnType<typeof serve>, id: number) {
  const before: Message[] = [];
  for (;;) {
    const message = await session.next();
    if (message.id === id) {
      return { answer: message, before };
    }
    before.push(message);
  }
}

/** One progress notification on a token. */
function progressNote(progressToken: number | string, progress: number, message: string) {
  return {
    jsonrpc: '2.0',
    method: 'notifications/progress',
    params: { message, progress, progressToken },
  };
}

describe('progress', () => {
  it("sends one notifications/progress per event of a counted line, counting every event, before the call's result", async () => {
    const session = serve('progress');
    session.send(tracked(1, 'records', 'counted'));
    const { answer, before } = await untilAnswer(session, 1);
    await session.close();
    expect(before).toEqual([
      progressNote('records', 1, 'Fetching records 0/3 (started)'),
      progressNote('records', 2, 'Fetching records 1/3 (updated)'),
      progressNote('records', 3, 'Fetching records 2/3 (updated)'),
      progressNote('records', 4, 'Fetching records 3/3 (updated)'),
      progressNote('records', 5, 'Fetching records 3/3 (ended)'),
    ]);
    const [content] = Object(answer.result).content;
    expect(content.text.split('\n')).toEqual([
      expect.stringMatching(/ Fetching records$/u),
      expect.stringMatching(/ Fetching records$/u),
      '',
    ]);
  });

  it('a spinner line whose label changes once sends progress 1, 2, and 3', async () => {
    const session = serve('progress');
    session.send(tracked(1, 7, 'spinner'));
    const { before } = await untilAnswer(session, 1);
    await session.close();
    expect(before).toEqual([
      progressNote(7, 1, 'Building the index (started)'),
      progressNote(7, 2, 'Writing the index (updated)'),
      progressNote(7, 3, 'Writing the index (ended)'),
    ]);
  });

  it("a line that ends with a message sends that message as its end notification's label", async () => {
    const session = serve('progress');
    session.send(tracked(1, 'finished', 'finished'));
    const { before } = await untilAnswer(session, 1);
    await session.close();
    expect(before).toEqual([
      progressNote('finished', 1, 'Fetching records (started)'),
      progressNote('finished', 2, 'Fetched 3 records. (ended)'),
    ]);
  });

  it('two lines in one call share the token and one counter, in the order their events were delivered', async () => {
    const session = serve('progress');
    session.send(tracked(1, 'pair', 'pair'));
    const { before } = await untilAnswer(session, 1);
    await session.close();
    expect(before).toEqual([
      progressNote('pair', 1, 'First (started)'),
      progressNote('pair', 2, 'Second (started)'),
      progressNote('pair', 3, 'First (ended)'),
      progressNote('pair', 4, 'Second (ended)'),
    ]);
  });

  it('a skipped and a warned line send their own end states, a cleared line sends ended, and the result holds the plain lines', async () => {
    const session = serve('progress');
    session.send(tracked(1, 'ends', 'ends'));
    const { answer, before } = await untilAnswer(session, 1);
    await session.close();
    expect(before).toEqual([
      progressNote('ends', 1, 'Fetching records (started)'),
      progressNote('ends', 2, 'Fetched nothing: the cache is fresh (skipped)'),
      progressNote('ends', 3, 'Fetching more 0/120 (started)'),
      progressNote('ends', 4, 'Fetching more 118/120 (updated)'),
      progressNote('ends', 5, 'Fetched 118 of 120 records 118/120 (warned)'),
      progressNote('ends', 6, 'Reading the cache (started)'),
      progressNote('ends', 7, 'Reading the cache (ended)'),
    ]);
    const [content] = Object(answer.result).content;
    expect(content.text.split('\n')).toEqual([
      expect.stringMatching(/ Fetching records$/u),
      expect.stringMatching(/ Fetched nothing: the cache is fresh$/u),
      expect.stringMatching(/ Fetching more$/u),
      expect.stringMatching(/ Fetched 118 of 120 records$/u),
      expect.stringMatching(/ Reading the cache$/u),
      '',
    ]);
  });

  it('a region with no label sends its counts and state alone, and one with neither sends the state', async () => {
    const session = serve('progress');
    session.send(tracked(1, 'bare', 'bare'));
    const { before } = await untilAnswer(session, 1);
    await session.close();
    expect(before.slice(0, 2)).toEqual([
      progressNote('bare', 1, '1 (started)'),
      progressNote('bare', 2, '(started)'),
    ]);
  });

  it('a call without a token sends no notification', async () => {
    const session = serve('progress');
    session.send(request(1, 'tools/call', { arguments: {}, name: 'counted' }));
    const { before } = await untilAnswer(session, 1);
    await session.close();
    expect(before).toEqual([]);
  });

  it('a call the client cancels sends no notification after its cancellation', async () => {
    const session = serve('progress');
    session.send(tracked(1, 'waiting', 'waiting'));
    await session.observed('started waiting');
    session.send({
      jsonrpc: '2.0',
      method: 'notifications/cancelled',
      params: { _meta: meta, requestId: 1 },
    });
    await session.observed('aborted waiting');
    session.send(request(2, 'server/discover'));
    const { before } = await untilAnswer(session, 2);
    const ending = await session.close();
    expect(before).toEqual([progressNote('waiting', 1, 'Waiting (started)')]);
    expect(ending.messages).toHaveLength(2);
  });
});

describe('excluded options', () => {
  const secrets = { FIXTURE_REGION: 'from-env', FIXTURE_SECRET: 'from-env' };

  /** One call of the excluded scenario's tool on a server whose environment binds both excluded options. */
  async function shown(args: unknown): Promise<Message> {
    const session = launch(fixture, ['excluded', 'mcp'], { env: childEnvironment(secrets) });
    session.send(request(1, 'tools/call', { arguments: args, name: 'show' }));
    const answer = await session.next();
    await session.close();
    return answer;
  }

  it('an excluded local option and an excluded global option leave properties and required', async () => {
    const tool = Object(toolNamed(await toolsOf('excluded'), 'show'));
    expect(Object.keys(tool.inputSchema.properties)).toEqual(['plain', 'left', 'right']);
    expect(tool.inputSchema).not.toHaveProperty('required');
  });

  it('an option that carries only an mcpInput description keeps its group constraints', async () => {
    const tool = Object(toolNamed(await toolsOf('excluded'), 'show'));
    expect(tool.inputSchema.allOf).toHaveLength(1);
    expect(JSON.stringify(tool.inputSchema.allOf)).toContain('"left"');
  });

  it('help and the manifest still show the excluded options', async () => {
    const help = await run(['excluded', 'show', '--help']);
    expect(help).toMatchObject({ status: 0, stderr: '' });
    expect(help.stdout).toContain('--secret');
    const manifest = await run(['excluded', '--manifest']);
    expect(manifest).toMatchObject({ status: 0, stderr: '' });
    expect(manifest.stdout).toContain('"secret"');
    expect(manifest.stdout).toContain('"region"');
  });

  it.each(['secret', 'region'])(
    'a call naming the excluded option %s is the takes-no-argument error',
    async (key) => {
      const answer = await shown({ [key]: 'x', left: 'a' });
      expect(Object(answer.result)).toMatchObject({
        content: [
          {
            text: `Tool "show" takes no argument "${key}". Use a property its input schema lists.`,
            type: 'text',
          },
        ],
        isError: true,
      });
    },
  );

  it('a call reads the declared default although the server environment binds the option', async () => {
    const answer = await shown({ left: 'a' });
    const [item] = Object(answer.result).content;
    expect(JSON.parse(item.text)).toMatchObject({
      left: 'a',
      region: 'default-region',
      secret: 'default-secret',
    });
  });

  it('an mcpInput value that holds a description and exclude is the invalid-extension-value fault', async () => {
    const invocation1 = inspectScenario('both-keys');
    expect(invocation1.stdout).toContain('thrown:1:@loomcli/core/invalid-extension-value:');
  });
});

test('stdio lists and accepts what the tool’s caller may supply, and keeps the server’s connection', async () => {
  const session = launch(fixture, ['exposure', 'mcp'], {
    env: childEnvironment(exposureEnvironment),
  });
  session.send(request(0, 'tools/list'));
  await expect(session.next()).resolves.toMatchObject({
    result: { tools: [{ inputSchema: exposureSchema, name: 'read' }] },
  });
  for (const [id, call] of exposureCalls.entries()) {
    session.send(request(id, 'tools/call', { arguments: call.arguments, name: 'read' }));
    await expect(session.next()).resolves.toMatchObject({
      id,
      result: { content: [{ text: call.text, type: 'text' }], isError: call.failed },
    });
  }
  await expect(session.close()).resolves.toMatchObject({ status: 0, stderr: '' });
});

test.each(['2026-07-28', '2025-11-25', '2025-06-18'])(
  'stdio serves supplied and default dates in each caller zone on %s and refuses invalid metadata',
  async (revision) => {
    const session = launch(fixture, ['timeZone', 'mcp'], { env: childEnvironment({ TZ: 'UTC' }) });
    try {
      if (revision !== '2026-07-28') {
        session.send(initialize(0, revision));
        await session.next();
      }
      let id = 0;
      for (const call of timeZoneCalls) {
        id += 1;
        const requestMeta = {
          ...(revision === '2026-07-28' ? meta : {}),
          ...(Object.hasOwn(call, 'zone') ? { [timeZoneKey]: call.zone } : {}),
        };
        session.send({
          id,
          jsonrpc: '2.0',
          method: 'tools/call',
          params: {
            _meta: requestMeta,
            arguments: call.arguments ?? {},
            name: 'stamp',
          },
        });
        const message = await session.next();
        expect(message.id).toBe(id);
        const result = Object(message.result);
        expect(result).toMatchObject({
          content: [{ text: call.output ?? call.error ?? invalidTimeZone, type: 'text' }],
          isError: call.output === undefined,
        });
        expect(result).not.toHaveProperty('structuredContent');
      }
    } finally {
      const ending = await session.close();
      expect(ending.status).toBe(0);
      expect(ending.stderr).toBe('');
    }
  },
);
