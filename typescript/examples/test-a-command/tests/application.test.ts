import { assertAssembles, mockProcess } from '@loomcli/testing';
import { expect, test } from 'vite-plus/test';

import { application } from '../src/application.js';

test('the application assembles', () => {
  // The helper throws one error that lists every fault, so no throw is the assertion.
  expect(() => assertAssembles(application)).not.toThrow();
});

test('hello greets the name it is given', async () => {
  // The mock supplies the arguments an operator would type, and reads nothing from the real process.
  const mock = mockProcess({ argv: ['hello', 'Ada'] });

  const code = await application.run({ process: mock });

  expect(code).toBe(0);
  expect(mock.stdout.text).toBe('Hello, Ada!\n');
});
