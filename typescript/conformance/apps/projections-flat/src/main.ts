import { Application } from '@loomcli/core';
import { completion } from '@loomcli/plugins/completion';
import { configuration } from '@loomcli/plugins/config';
import { configInput } from '@loomcli/plugins/config/extension';
import { help } from '@loomcli/plugins/help';
import { helpCommand, helpInput } from '@loomcli/plugins/help/extension';
import { manifest } from '@loomcli/plugins/manifest';
import { version } from '@loomcli/plugins/version';
import { oneOf } from '@loomcli/validators';
import { z } from 'zod';

import Package from '../package.json' with { type: 'json' };

const { plugin: configPlugin } = configuration({
  file: '.projections-flat.json',
  root: false,
  schema: z.object({ shape: z.string().optional() }),
  short: 'c',
});

/**
 * A root that takes arguments and installs no `help` Command, so the word `help` is an argument.
 * Its option sits in a nested help section and carries a default, an environment variable, and a
 * configuration path.
 */
await new Application('projections-flat', {
  description: 'Read text sources at the root.',
  extensions: [
    helpCommand({
      details: 'Use - to place stdin among the sources.',
      examples: [{ command: 'one.txt -' }],
      optionSections: [['Reading', 'Shape']],
    }),
  ],
  plugins: [help(), version(), manifest({ short: 'M' }), configPlugin, completion()],
  version: Package.version,
})
  .argument('sources', {
    description: 'The files and piped text to read. Use - to place stdin.',
    required: true,
    stdin: true,
    type: 'content',
    variadic: true,
  })
  .option('shape', {
    default: 'lines',
    description: 'What to read the sources as.',
    env: 'PROJECTIONS_FLAT_SHAPE',
    extensions: [configInput({ path: 'shape' }), helpInput({ section: ['Reading', 'Shape'] })],
    short: 'S',
    type: 'string',
    validate: oneOf(['lines', 'words']),
  })
  .action(async ({ args, out }) => {
    await out.print(`${args.sources.length} sources`);
  })
  .run();
