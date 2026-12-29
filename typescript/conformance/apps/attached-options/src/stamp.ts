import { optionSet, plugin } from '@loomcli/core';
import type { Plugin } from '@loomcli/core';
import { oneOf } from '@loomcli/validators';

const stampOptions = optionSet({
  'log-group': {
    description: 'Group related runs.',
    type: 'string',
    validate: oneOf(['build', 'deploy']),
  },
  stamp: { description: 'Label this run.', type: 'string' },
}).requires('log-group', 'stamp');

/** Attaches its set by default, and says what it read under its own names. */
export function stamp(): Plugin<{}, {}, 'log-group' | 'stamp'> {
  return plugin('attached-options/stamp', {
    localOptions: stampOptions,
    middleware: { activate: 'always', load: () => import('./stamp-middleware.js') },
  });
}
