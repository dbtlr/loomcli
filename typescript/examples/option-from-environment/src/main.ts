import { Application } from '@loomcli/core';

const app = new Application('hello', { description: 'Print a greeting.' })
  .option('greeting', {
    default: 'Hello',
    description: 'The word to greet with.',
    env: 'HELLO_GREETING',
    type: 'string',
  })
  // The action reads one value, whichever source supplied it.
  .action(({ options, out }) => out.print(`${options.greeting}, world!`));

await app.run();
