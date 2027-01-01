import { createInterface } from 'node:readline';
import { PassThrough } from 'node:stream';

import type { Application } from '@loomcli/core';
import type { mockProcess } from '@loomcli/testing';
import { expect } from 'vite-plus/test';

import { childEnvironment } from '../../../scripts/test-process.js';
import { launch, request } from '../../mcp/tests/session.js';
import type { Message } from '../../mcp/tests/session.js';

export const fixture = new URL('fixtures/mcp.mjs', import.meta.url);

/** One fixture application serving MCP over the process's stdio. */
export function serve(scenario: string) {
  return launch(fixture, [scenario, 'mcp'], { env: childEnvironment({}) });
}

/** The tools one fixture application lists, in the order it lists them. */
export async function toolsOf(scenario: string): Promise<unknown> {
  const session = serve(scenario);
  session.send(request(1, 'tools/list'));
  const answer = await session.next();
  await session.close();
  return Object(answer.result).tools;
}

/** A tool listed by name, from a listing. */
export function toolNamed(tools: unknown, name: string): unknown {
  return [tools].flat().find((tool) => Object(tool).name === name);
}

export const kitInfo = {
  'io.modelcontextprotocol/serverInfo': {
    description: 'A fixture kit.',
    name: 'kit',
    version: '1.2.3',
  },
};

/** One tool call's answer, from a fresh session of the scenario's application. */
export async function called(scenario: string, name: string, args?: unknown): Promise<Message> {
  const session = serve(scenario);
  session.send(
    request(1, 'tools/call', { name, ...(args === undefined ? {} : { arguments: args }) }),
  );
  const answer = await session.next();
  const ending = await session.close();
  expect(ending).toMatchObject({ status: 0, stderr: '' });
  return answer;
}

/** The result of one tool call, without the identity every result carries. */
export async function resultOf(scenario: string, name: string, args?: unknown): Promise<unknown> {
  const answer = await called(scenario, name, args);
  const { _meta: _identity, resultType, ...result } = Object(answer.result);
  expect(resultType).toBe('complete');
  return result;
}

/** One in-process application serving MCP over stdio, asked one request at a time. */
export function toolSession(app: Pick<Application, 'run'>, mock: ReturnType<typeof mockProcess>) {
  // Keep stdin open for the replies. EOF cancels outstanding calls.
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const lines = createInterface({ input: stdout });
  const replies = lines[Symbol.asyncIterator]();
  const running = app.run({ process: { ...mock, stdin, stdout } });
  const ask = async (message: ReturnType<typeof request>): Promise<unknown> => {
    stdin.write(`${JSON.stringify(message)}\n`);
    const reply = await replies.next();
    return JSON.parse(reply.value);
  };
  const close = async () => {
    stdin.end();
    lines.close();
    await expect(running).resolves.toBe(0);
  };
  return { ask, close };
}
