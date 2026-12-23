import { Application, Command } from '@loomcli/core';
import { agentHooks } from '@loomcli/plugins/agent-hooks';
import { format } from '@loomcli/plugins/format';
import { help } from '@loomcli/plugins/help';

const guide = new Command('guide', { description: 'Print how to use the application.' })
  .option('hook', { description: 'Print the short form a session starts with.', type: 'boolean' })
  .action(({ options, out }) => out.print(options.hook ? 'Short.' : 'Long.'));

const save = new Command('save', { description: 'Save the session.' }).action(({ out }) =>
  out.print('Saved.'),
);

await new Application('agent-hooks', {
  description: 'Add its own commands to the hooks of a coding agent.',
  plugins: [
    help(),
    format(),
    agentHooks({
      hooks: [
        { event: 'SessionStart', matcher: 'startup', run: ['guide', '--hook'] },
        { event: 'Stop', run: ['save'] },
      ],
    }),
  ],
})
  .command(guide)
  .command(save)
  .run();
