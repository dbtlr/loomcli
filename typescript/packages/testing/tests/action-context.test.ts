import { Readable } from 'node:stream';

import { Application, Command, InputError, missingInputError } from '@loomcli/core';
import type { ActionHandler, Content, Host } from '@loomcli/core';
import { describe, expect, it, vi } from 'vite-plus/test';

import { actionContext, mockProcess } from '../src/index.js';

const get = new Command('get')
  .argument('path', { required: true })
  .option('verbose', { type: 'count' });

/** An extracted handler, as an author writes one to unit-test it. */
const getValue: ActionHandler<typeof get> = async ({ args, out }) => {
  await out.print(args.path);
};

const forward = get.passthrough();
const forwardValue: ActionHandler<typeof forward> = () => {};

const read = new Command('read').stdin({ required: true });

const readInput: ActionHandler<typeof read> = async ({ out, stdin }) => {
  await out.print(await stdin.text());
};

const deploy = new Command('deploy').option('target', { type: 'string' });
const deployTo: ActionHandler<typeof deploy> = (context) => {
  if (context.options.target === undefined) {
    throw missingInputError(context, 'target');
  }
};

describe('actionContext', () => {
  it('a handler that reports a missing option reads only what the test stated', async () => {
    const hosts: Host[] = [];
    const app = new Application('kit').command(
      deploy.action(({ host }) => {
        hosts.push(host);
      }),
    );
    await app.run({ process: mockProcess({ argv: ['deploy'] }) });
    const [host] = hosts;
    const [command] = app.inspect().root.children;
    if (host === undefined || command === undefined) {
      throw new Error('The run gave the action no host.');
    }
    const context = actionContext(deployTo, {
      args: {},
      command,
      host,
      interactive: false,
      options: { target: undefined },
      provided: {},
    });
    expect(() => deployTo(context)).toThrow(InputError);
    expect(() => missingInputError(context, 'region')).toThrow(
      'missingInputError() received option "region", which Command "deploy" does not declare.',
    );
  });

  it('the handler reads the inputs the test stated, as it stated them', async () => {
    const print = vi.fn(async (_message: string) => {});
    const args = { path: 'name' };
    const options = { verbose: 2 };
    const provided = {};
    const context = actionContext(getValue, { args, options, out: { print }, provided });
    await getValue(context);
    expect(print).toHaveBeenCalledWith('name');
    expect(context.args).toBe(args);
    expect(context.options).toBe(options);
    expect(context.provided).toBe(provided);
  });

  it('a required stdin is the Content the test wrote', async () => {
    const print = vi.fn(async (_message: string) => {});
    const stdin: Content = {
      kind: 'stdin',
      name: 'stdin',
      path: undefined,
      stream: () => Readable.from(['{}']),
      text: async () => '{}',
    };
    const context = actionContext(readInput, {
      args: {},
      options: {},
      out: { print },
      provided: {},
      stdin,
    });
    await readInput(context);
    expect(context.stdin).toBe(stdin);
    expect(print).toHaveBeenCalledWith('{}');
  });

  it('a stated member replaces the builder whole', () => {
    const controller = new AbortController();
    const cancel = (): void => {
      controller.abort();
    };
    const context = actionContext(getValue, {
      args: { path: 'name' },
      cancel,
      options: { verbose: 0 },
      provided: {},
      signal: controller.signal,
    });
    context.cancel();
    expect(context.signal.aborted).toBe(true);
  });

  it('an unstated invoke rejects with a sentence naming the path', async () => {
    const context = actionContext(getValue, {
      args: { path: 'name' },
      options: { verbose: 0 },
      provided: {},
    });
    await expect(context.invoke(['remote', 'sync'], {})).rejects.toThrow(
      new Error(
        `actionContext has no invoke for "remote sync". Add invoke to its values, such as invoke: async () => ({ status: 'completed', output: '', messages: '' }).`,
      ),
    );
  });

  it('a stated invoke answers the outcome the test chose', async () => {
    const invoke = vi.fn(
      async (): Promise<{
        readonly status: 'completed';
        readonly output: string;
        readonly messages: string;
      }> => ({ messages: '', output: 'synced\n', status: 'completed' }),
    );
    const context = actionContext(getValue, {
      args: { path: 'name' },
      invoke,
      options: { verbose: 0 },
      provided: {},
    });
    await expect(context.invoke(['sync'], {})).resolves.toEqual({
      messages: '',
      output: 'synced\n',
      status: 'completed',
    });
  });

  it('a handler may assign passthrough when its Command declares the mode', () => {
    const context = actionContext(forwardValue, {
      args: { path: 'name' },
      options: { verbose: 0 },
      passthrough: [],
      provided: {},
    });
    context.passthrough = ['--', 'rest'];
    expect(context.passthrough).toEqual(['--', 'rest']);
  });

  it('a handler may assign an unstated host, as its context types it', async () => {
    const hosts: Host[] = [];
    await new Application('app')
      .action(({ host }) => {
        hosts.push(host);
      })
      .run({ process: mockProcess({ argv: [] }) });
    const [host] = hosts;
    if (host === undefined) {
      throw new TypeError('The run did not reach its action.');
    }
    const context = actionContext(getValue, {
      args: { path: 'name' },
      options: { verbose: 0 },
      provided: {},
    });
    context.host = host;
    expect(context.host).toBe(host);
  });

  it('an unstated ownOption finds an option by its public name in the stated graph', () => {
    const graph = new Application('notes')
      .globalOption('level', { type: 'string' })
      .command(get.action(() => undefined))
      .inspect();
    const command = graph.root.children[0];
    if (command === undefined) {
      throw new Error('The graph holds no Command.');
    }
    const inputs = { args: { path: 'a' }, options: { verbose: 0 }, provided: {} };
    const context = actionContext(getValue, { ...inputs, command, graph });
    expect(context.ownOption('verbose')).toBe(command.options[0]);
    expect(context.ownOption('level')).toBe(graph.globals[0]);
    expect(context.ownOption('missing')).toBeNull();
    const bare = actionContext(getValue, inputs);
    expect(() => bare.ownOption('verbose')).toThrow('actionContext has no ownOption.');
  });
});
