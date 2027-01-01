import type { Middleware } from '@loomcli/core';

import type { stamps } from './stamps.js';

const middleware: Middleware<typeof stamps> = async (context) => {
  await context.out.info(`stamps: trace ${String(context.ownOptions.trace ?? 'none')}`);
  await context.next();
};

export default middleware;
