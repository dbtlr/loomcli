import { Application, Command, optionSet } from '@loomcli/core';
import { help } from '@loomcli/plugins/help';

// The one declaration of the shared options. A Command has them only when it applies the set.
const filter = optionSet({
  done: { description: 'Include finished tasks.', type: 'boolean' },
  owner: { description: 'Only tasks of this person.', type: 'string' },
});

const list = new Command('list', { description: 'List tasks.' })
  .options(filter)
  .action(({ options, out }) =>
    out.print(`List tasks: owner=${options.owner ?? 'anyone'}, done=${options.done}`),
  );

const search = new Command('search', { description: 'Search tasks.' })
  .argument('word', { description: 'The word to look for.', required: true })
  .options(filter)
  .action(({ args, options, out }) =>
    out.print(`Search for ${args.word}: owner=${options.owner ?? 'anyone'}, done=${options.done}`),
  );

const add = new Command('add', { description: 'Add a task.' })
  .argument('title', { description: 'What to do.', required: true })
  .action(({ args, out }) => out.print(`Added task: ${args.title}`));

const app = new Application('tasks', { description: 'Keep a task list.', plugins: [help()] })
  .command(list)
  .command(search)
  .command(add);

await app.run();
