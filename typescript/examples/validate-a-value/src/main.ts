import { Application } from '@loomcli/core';
import { integer } from '@loomcli/validators';

const minimum = 1;
const once = 1;

const app = new Application('hello', { description: 'Print a greeting.' })
  .option('repeat', {
    description: 'How many times to print the greeting.',
    type: 'string',
    validate: integer({ min: minimum }),
  })
  .action(async ({ options, out }) => {
    for (let printed = 0; printed < (options.repeat ?? once); printed += once) {
      await out.print('Hello, world!');
    }
  });

await app.run();
