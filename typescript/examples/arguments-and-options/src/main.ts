import { Application } from '@loomcli/core';

const app = new Application('hello', { description: 'Print a greeting.' })
  .argument('name', { default: 'world', description: 'The name to greet.' })
  .option('uppercase', { description: 'Print the greeting in capitals.', type: 'boolean' })
  .action(({ args, options, out }) => {
    const greeting = `Hello, ${args.name}!`;
    return out.print(options.uppercase ? greeting.toUpperCase() : greeting);
  });

await app.run();
