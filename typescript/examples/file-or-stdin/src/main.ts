import { Application } from '@loomcli/core';

// `type: 'content'` hands the action a handle, and `stdin: true` lets piped text fill it.
// A path the operator supplies is read instead.
const app = new Application('show', { description: 'Print a note from a file or from stdin.' })
  .argument('note', {
    description: 'The file to read. Pipe text to read stdin instead.',
    required: true,
    stdin: true,
    type: 'content',
  })
  .action(async ({ args, out }) => {
    const text = await args.note.text();
    return out.print(`${args.note.name}: ${text.trim()}`);
  });

await app.run();
