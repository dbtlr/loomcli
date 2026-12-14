import { Application, Command } from '@loomcli/core';

const hello = new Command('hello', { description: 'Greet someone.' })
  .argument('name', { default: 'world', description: 'Who to greet.' })
  .action(({ args, out }) => out.print(`Hello, ${args.name}!`));

const goodbye = new Command('goodbye', { description: 'Say goodbye to someone.' })
  .argument('name', { default: 'world', description: 'Who to leave.' })
  .action(({ args, out }) => out.print(`Goodbye, ${args.name}!`));

// The root attaches each Command with `command()`. It declares no action, so it is a group.
const app = new Application('greet', { description: 'Greet or say goodbye.' })
  .command(hello)
  .command(goodbye);

await app.run();
