import { Application, Command } from '@loomcli/core';
import { completion } from '@loomcli/plugins/completion';
import { format } from '@loomcli/plugins/format';
import { help } from '@loomcli/plugins/help';
import { helpCommand } from '@loomcli/plugins/help/extension';
import { manifest } from '@loomcli/plugins/manifest';
import { suggestions } from '@loomcli/plugins/suggestions';

import { audit } from './audit.js';

/** Reads the global options as any action does, whoever contributed each. */
const pack = new Command('pack', {
  description: 'Pack a kit.',
  extensions: [
    helpCommand({ details: 'Packs every tool.', examples: [{ command: 'pack -h attic' }] }),
  ],
})
  // The released `-h` of the help option is this application's own.
  .option('host', { description: 'Name the host.', short: 'h', type: 'string' })
  .action(({ options, out }) => {
    const read: Readonly<
      Record<string, boolean | number | string | readonly string[] | undefined>
    > = options;
    const shown = (name: string) => `${name}=${String(read[name] ?? 'none')}`;
    const tags = read.tag;
    const tagged = (Array.isArray(tags) ? tags.join(',') : '') || 'none';
    return out.print(
      [
        `pack: ${['audit', 'config', 'trace', 'detail'].map(shown).join(' ')}`,
        `pack: ${shown('tally')} tag=${tagged} mode=${String(read.style ?? 'none')} ${shown('sign')}`,
        ...(read.host === undefined ? [] : [`pack: ${shown('host')}`]),
      ].join('\n'),
    );
  });

// `--audit` and `--config` are this application's own, so the plugin's options take other names, and
// `config` takes the letter the plugin's `audit` releases.
await new Application('kit', {
  description: 'Pack and send kits.',
  plugins: [
    help().withOptions({ help: { name: 'usage', short: 'u' } }),
    manifest(),
    completion(),
    suggestions(),
    format().withOptions({ fields: { name: 'select' }, format: { name: 'output' } }),
    audit().withOptions({
      audit: { name: 'trace', short: 'r' },
      config: { name: 'layout' },
      level: { name: 'detail' },
      mode: { name: 'style', short: 't' },
      sign: { aliases: ['approve'], visibleAliases: [] },
      tag: { aliases: ['label'], short: false },
      tally: { aliases: [], short: 'y', visibleAliases: ['passes'] },
    }),
  ],
  version: '1.0.0',
})
  .globalOption('audit', { description: 'Name the auditor.', type: 'string' })
  .globalOption('config', {
    description: 'Choose a build profile.',
    env: 'KIT_CONFIG',
    short: 'a',
    type: 'string',
  })
  .command(
    new Command('connect', { description: 'Show the selected profile.' })
      .option('profile', {
        cli: false,
        description: 'Choose a connection profile.',
        env: 'KIT_PROFILE',
        required: true,
        type: 'string',
      })
      .option('remote', { description: 'Use the remote service.', type: 'boolean' })
      .option('region', {
        cli: false,
        description: 'Select the remote region.',
        env: 'KIT_REGION',
        type: 'string',
      })
      .requires('remote', 'region')
      .action(({ options, out }) =>
        out.print(options.remote ? `${options.profile} in ${options.region}` : options.profile),
      ),
  )
  .command(pack)
  .run();
