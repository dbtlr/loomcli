import { InputError } from '@loomcli/core';

import { optionLine } from './messages.js';

/** The option error one option draws from the build's other options or the package, with exit code 2. */
export function optionError(name: string, message: string): InputError {
  return new InputError(optionLine(name, message), [
    {
      input: { global: false, kind: 'option', name },
      issues: [{ message }],
      reason: 'invalid',
      spelling: `--${name}`,
    },
  ]);
}
