import { Application, Command } from '@loomcli/core';

const hello = new Command('hello', { description: 'Greet someone.' })
  .argument('name', { default: 'world', description: 'Who to greet.' })
  .action(({ args, out }) => out.print(`Hello, ${args.name}!`));

// The module exports the application and does not run it, so a test imports it safely.
export const application = new Application('greet', { description: 'Greet someone.' }).command(
  hello,
);
