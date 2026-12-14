import { Application, plugin } from '@loomcli/core';
import type { Middleware, Plugin, PluginOptions } from '@loomcli/core';

const options = {
  explain: {
    control: true,
    description: 'Explain the command instead of running it.',
    type: 'boolean',
  },
} satisfies PluginOptions;

// Core runs this middleware only when `--explain` is on the command line.
const explainMiddleware: Middleware<typeof explain> = async ({ command, graph, out }) => {
  await out.print(`${graph.name}: ${command.description}`);
  // The decision: this middleware never calls `next()`, so the run stops and the action never runs.
  // Calling `await next()` here instead would continue the run and the action would print its greeting.
};

// The annotated return type lets the middleware above name the plugin's options.
function explain(): Plugin<typeof options> {
  return plugin('@loom/middleware-option', {
    middleware: { activate: ['explain'], load: async () => ({ default: explainMiddleware }) },
    options,
  });
}

const app = new Application('hello', {
  description: 'Print a greeting.',
  plugins: [explain()],
}).action(({ out }) => out.print('Hello, world!'));

await app.run();
