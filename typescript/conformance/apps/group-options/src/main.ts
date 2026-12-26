import { Application, Command } from '@loomcli/core';
import { suggestions } from '@loomcli/plugins/suggestions';

const vault = { description: 'The vault to use.', type: 'string' } as const;
const root = { description: 'The folder to read.', type: 'string' } as const;
const key = { description: 'The key to use.', type: 'string' } as const;
const tag = { description: 'The tag to use.', type: 'string' } as const;

const list = new Command('list', { description: 'List the vaults.' })
  .option('limit', { description: 'How many vaults to list.', type: 'string' })
  .action(({ out }) => out.print('list'));

const status = new Command('status', { description: 'Show one vault.' })
  .option('vault', vault)
  .option('root', root)
  .action(({ out }) => out.print('status'));

const check = new Command('check', { description: 'Check the vaults.' })
  .option('root', root)
  .action(({ out }) => out.print('check'));

// `repair` is hidden and `fix` is deprecated, so no sentence names either.
const repair = new Command('repair', { description: 'Repair one vault.', hidden: true })
  .option('vault', vault)
  .option('key', key)
  .action(({ out }) => out.print('repair'));

const fix = new Command('fix', { deprecated: 'Use check instead.', description: 'Fix one vault.' })
  .option('vault', vault)
  .action(({ out }) => out.print('fix'));

// The group hides the options it only carries to a child.
const vaults = new Command('vault', { description: 'Work with vaults.' })
  .option('vault', { ...vault, hidden: true })
  .option('root', { ...root, hidden: true })
  .option('key', { ...key, hidden: true })
  .command(list)
  .command(status)
  .command(check)
  .command(repair)
  .command(fix);

const add = new Command('add', { description: 'Add a note.' })
  .option('tag', tag)
  .action(({ out }) => out.print('add'));

const show = new Command('show', { description: 'Show a note.' }).action(({ out }) =>
  out.print('show'),
);

// `prune` hides `--trace`, so no sentence names it.
const prune = new Command('prune', { description: 'Remove old notes.' })
  .option('trace', { description: 'Print each step.', hidden: true, type: 'boolean' })
  .action(({ out }) => out.print('prune'));

// `note` runs with its own `--tag` and has children.
const note = new Command('note', { description: 'Work with notes.' })
  .option('tag', tag)
  .command(add)
  .command(show)
  .command(prune)
  .action(({ out }) => out.print('note'));

await new Application('group-options', {
  description: 'Declare options on groups and on some of their commands.',
  plugins: [suggestions()],
})
  .command(vaults)
  .command(note)
  .run();
