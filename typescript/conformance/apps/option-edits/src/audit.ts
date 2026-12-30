import { Command, plugin } from '@loomcli/core';
import type { Plugin, PluginOptions, StandardSchemaV1 } from '@loomcli/core';
import { oneOf } from '@loomcli/validators';

const options = {
  audit: {
    description: 'Record what the run did.',
    env: 'KIT_AUDIT',
    short: 'a',
    type: 'boolean',
  },
  level: {
    default: 'info',
    description: 'Choose how much to record.',
    type: 'string',
    validate: oneOf(['info', 'debug']),
  },
  mode: {
    description: 'Choose how to write the record.',
    lastWins: true,
    short: 'm',
    type: 'string',
  },
  sign: {
    description: 'Sign the record.',
    polarity: 'both',
    type: 'boolean',
    visibleAliases: ['seal'],
  },
  tag: { description: 'Tag the record.', multiple: true, short: 'g', type: 'string' },
  tally: { aliases: ['count'], description: 'Count the passes.', short: 't', type: 'count' },
} satisfies PluginOptions;

/** Accepts a value that ends in `.json`. */
const jsonFile: StandardSchemaV1<string, string> = {
  '~standard': {
    validate: (value) =>
      typeof value === 'string' && value.endsWith('.json')
        ? { value }
        : { issues: [{ message: 'Name a .json file.' }] },
    vendor: 'option-edits',
    version: 1,
  },
};

const send = new Command('send', { description: 'Send the audit report.' })
  .option('config', {
    description: 'Read the address from this file.',
    type: 'string',
    validate: jsonFile,
  })
  .action(({ options: { config }, out }) => out.print(`send: config=${config ?? 'none'}`));

const list = new Command('list', { description: 'List the audit entries.' })
  .rows<{ entry: string; pass: number }>({
    views: { list: { render: (rows) => rows.map((row) => `${row.entry}\n`).join('') } },
  })
  .action(({ out }) => out.results([{ entry: 'sealed', pass: 1 }]));

const report = new Command('report', { description: 'Print the audit report.' })
  .option('config', { description: "Read the report's layout from this file.", type: 'string' })
  .option('force', { description: 'Print even when nothing changed.', short: 'f', type: 'boolean' })
  .command(send)
  .command(list)
  .action(({ options: { config, force }, out }) =>
    out.print(`report: config=${config ?? 'none'} force=${String(force)}`),
  );

/** Offers no setting for a name, and reads every option by the name it declares. */
export function audit(): Plugin<typeof options, {}, 'config' | 'force'> {
  return plugin('@acme/audit', {
    commands: [report],
    middleware: { activate: ['audit'], load: () => import('./audit-middleware.js') },
    options,
  });
}
