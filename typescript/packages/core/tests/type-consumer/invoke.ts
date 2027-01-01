import { Application, Command, processHandle } from '@loomcli/core';
import type {
  FailureExitCode,
  InvocationOutcome,
  InvocationValues,
  InvokeOptions,
  LoomError,
  Middleware,
  Plugin,
  ProgressEvent,
} from '@loomcli/core';

const get = new Command('get').argument('path', { required: true }).action(() => undefined);
const app = new Application('probe').command(get);

// With no handler, the outcome's failure is the failure itself.
const plain: Promise<InvocationOutcome> = app.invoke(['get'], { args: { path: 'name' } });

// The outcome narrows on `status`, and `Mapped` is inferred from the handler.
async function mapped(): Promise<string> {
  const outcome = await app.invoke(
    ['get'],
    { args: { path: 'name' } },
    { failure: (failure, { exitCode }) => ({ code: exitCode, message: failure.message }) },
  );
  switch (outcome.status) {
    case 'completed': {
      return outcome.output;
    }
    case 'failed': {
      const code: FailureExitCode = outcome.failure.code;
      const message: string = outcome.failure.message;
      return `${String(code)} ${message} ${outcome.messages}`;
    }
    case 'cancelled': {
      const code: 129 | 130 | 131 | 141 | 143 = outcome.exitCode;
      // @ts-expect-error TS2339: A cancelled outcome carries no captured text.
      void outcome.output;
      return String(code);
    }
    default: {
      const exhaustive: never = outcome;
      return exhaustive;
    }
  }
}

// Every value of the union lowers: a string, a number, a Boolean, a list, and an absent key.
const values: InvocationValues = {
  args: { files: ['a', 1], path: 'x' },
  options: { count: 3, flag: true, name: undefined, ratio: 0.5 },
  passthrough: ['--', 'raw'],
};

// @ts-expect-error TS2322: null is outside the value union.
const nullish: InvocationValues = { options: { name: null } };

// @ts-expect-error TS2353: An object is outside the value union.
const nested: InvocationValues = { args: { path: { deep: 'x' } } };

// `app.invoke` reads its facts from a process handle, each supplied field a whole replacement.
const hosted = app.invoke(
  [],
  {},
  { process: processHandle({ cwd: '/virtual', env: {}, platform: 'linux' }) },
);

// @ts-expect-error TS2353: `app.invoke` takes no host overrides, only a process handle.
const argv = app.invoke([], {}, { host: { argv: ['get'] } });

// An action runs another Command of its own graph, and its call takes no process handle.
const caller = new Command('caller').action(async ({ invoke }) => {
  const outcome = await invoke(['get'], { args: { path: 'name' } }, { view: 'json' });
  const failure: LoomError | undefined = outcome.status === 'failed' ? outcome.failure : undefined;
  // @ts-expect-error TS2353: An action's call keeps its run's process handle, so it takes none.
  await invoke([], {}, { process: processHandle({ cwd: '/' }) });
  return failure;
});

// The options type is exported, with the failure handler typed by what it returns.
const options: InvokeOptions<number> = { failure: () => 1, signal: new AbortController().signal };

// The progress observer reads each typed event, from `app.invoke` and from an action's call.
const observed = app.invoke([], {}, { onProgress: (event: ProgressEvent) => void event.state });
const relay = new Command('relay').action(async ({ invoke }) => {
  const states: ProgressEvent['state'][] = [];
  await invoke(['get'], {}, { onProgress: ({ state }) => states.push(state) });
  return states;
});

// @ts-expect-error TS2322: The progress observer is a function of the event.
const unobserved = app.invoke([], {}, { onProgress: 'log' });

// A middleware's context carries no `invoke`.
const middleware: Middleware<Plugin> = async (context) => {
  // @ts-expect-error TS2339: A middleware wraps one invocation and runs no other.
  void context.invoke;
  await context.next();
};

void plain;
void mapped;
void values;
void nullish;
void nested;
void hosted;
void argv;
void caller;
void options;
void middleware;
void observed;
void relay;
void unobserved;

// A call states who can supply an option, by its public name.
export const closing = app.invoke([], {}, { callerInput: { mode: false } });

// @ts-expect-error TS2322: Each option's answer is a Boolean.
export const closingBy = app.invoke([], {}, { callerInput: { mode: 'host' } });

// A call excludes options by their declared names.
export const excluding = app.invoke([], {}, { exclude: ['mode'] });

// @ts-expect-error TS2322: The exclusion is a list of names, not a single name.
export const excludingOne = app.invoke([], {}, { exclude: 'mode' });
