import { Application } from '@loomcli/core';
import { manifest } from '@loomcli/plugins/manifest';
import { mcp } from '@loomcli/plugins/mcp';
import { mcpCommand } from '@loomcli/plugins/mcp/extension';
import { integer } from '@loomcli/validators';

const minimum = 1;
const maximum = 20;

const app = new Application('ruler', {
  description: 'Print a ruler of dashes.',
  // The root Command is the tool: it is read-only and touches nothing outside the process.
  extensions: [mcpCommand({ annotations: { openWorld: false, readOnly: true } })],
  plugins: [manifest(), mcp()],
  version: '1.0.0',
})
  .option('length', {
    description: 'How many dashes to print.',
    required: true,
    type: 'string',
    validate: integer({ max: maximum, min: minimum }),
  })
  .action(({ options, out }) => out.print('-'.repeat(options.length)));

await app.run();
