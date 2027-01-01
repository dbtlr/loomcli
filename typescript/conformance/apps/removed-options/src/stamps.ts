import { Command, optionSet, plugin } from '@loomcli/core';
import type { Plugin, PluginOptions } from '@loomcli/core';

const options = {
  audit: { description: 'Record this run.', type: 'boolean' },
  cache: { description: 'Skip the cache.', polarity: 'negative', type: 'boolean' },
  limit: { description: 'Stop after this many.', env: 'STAMPS_LIMIT', type: 'string' },
  mode: {
    default: 'plain',
    description: 'Choose a mode.',
    env: 'STAMPS_MODE',
    type: 'string',
  },
  trace: { description: 'Show each step.', type: 'count' },
} satisfies PluginOptions;

const labels = optionSet({
  group: { description: 'Group runs.', type: 'string' },
  stamp: { description: 'Label this run.', type: 'string' },
}).requires('group', 'stamp');

/** Reads every global option by its declared name, whichever of them the application removed. */
const stampsCommand = new Command('stamps', {
  description: 'Show what the plugin reads.',
}).action(({ options: read, out }) => {
  const own: Readonly<Record<string, boolean | number | string | undefined>> = read;
  const line = (name: string) => `${name}=${String(own[name] ?? 'none')}`;
  return out.print(['audit', 'trace', 'mode', 'cache', 'limit'].map(line).join('\n'));
});

/** A plugin whose every option an application may remove, and which offers no setting for it. */
export function stamps(): Plugin<typeof options> {
  return plugin('@fixture/stamps', {
    commands: [stampsCommand],
    localOptions: labels,
    middleware: { activate: ['audit', 'trace'], load: () => import('./stamps-middleware.js') },
    options,
  });
}
