import { Application } from '@loomcli/core';

import { greeter } from './plugin.js';

const app = new Application('notes', {
  description: 'Keep notes.',
  plugins: [greeter()],
}).action(({ out }) => out.print('No notes yet.'));

await app.run();
