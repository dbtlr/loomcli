import { Command, plugin } from '@loomcli/core';
import type { Plugin } from '@loomcli/core';

// The plugin compiles on its own, without the application that installs it.
const hello = new Command('hello', { description: 'Print a greeting.' }).action(({ out }) =>
  out.print('Hello from a plugin!'),
);

/** A plugin that adds one Command, `hello`, to the application that installs it. */
export function greeter(): Plugin {
  return plugin('@loom/plugin-command', { commands: [hello] });
}
