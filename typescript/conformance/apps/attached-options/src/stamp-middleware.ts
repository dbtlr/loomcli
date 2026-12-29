import type { Middleware } from '@loomcli/core';

import type { stamp } from './stamp.js';

const middleware: Middleware<typeof stamp> = async (context) => {
  await context.next();
  if (typeof context.ownOptions.stamp === 'string') {
    await context.out.info('Stamped this run.');
  }
};

export default middleware;
