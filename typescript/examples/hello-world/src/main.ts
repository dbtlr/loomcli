import { Application } from '@loomcli/core';

const app = new Application('hello', { description: 'Print a greeting.' }).action(({ out }) =>
  out.print('Hello, world!'),
);

await app.run();
