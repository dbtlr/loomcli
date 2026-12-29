import { Application } from '@loomcli/core';
import { configuration } from '@loomcli/plugins/config';
import { configInput } from '@loomcli/plugins/config/extension';
import { z } from 'zod';

const config = configuration({
  file: 'hello.json',
  // The walk stops at this project's folder.
  root: 'package.json',
  schema: z.object({ greeting: z.string().optional() }),
  // The project scope alone, so no file of yours in the home folder is read.
  scopes: ['project'],
});

const app = new Application('hello', {
  description: 'Print a greeting.',
  plugins: [config.plugin],
})
  .option('greeting', {
    default: 'Hello',
    description: 'The word to greet with.',
    // The link: the file's `greeting` key can supply this option.
    extensions: [configInput({ path: 'greeting' })],
    type: 'string',
  })
  .action(({ options, out }) => out.print(`${options.greeting}, world!`));

await app.run();
