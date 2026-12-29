import type { Middleware } from '@loomcli/core';

import type { audit } from './audit.js';

const middleware: Middleware<typeof audit> = async (context) => {
  await context.out.info(`audit: level=${context.ownOptions.level ?? 'none'}`);
  await context.next();
};

export default middleware;
