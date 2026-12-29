import { Application } from '@loomcli/core';

import { slugify } from './slugify.js';

// The action's module takes its type from this declaration, so `action()` stays the last call.
const application = new Application('slugify', { description: 'Make a slug from a title.' })
  .argument('title', { description: 'The title to convert.', required: true })
  .action(slugify);

await application.run();

export type { application };
