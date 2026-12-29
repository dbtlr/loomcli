import { Application, Command } from '@loomcli/core';
import { help } from '@loomcli/plugins/help';
import { manifest } from '@loomcli/plugins/manifest';

import { audit } from './audit.js';

/** Reads the global options as any action does, whoever contributed each. */
const pack = new Command('pack', { description: 'Pack a kit.' }).action(({ options, out }) => {
  const read: Readonly<Record<string, boolean | number | string | readonly string[] | undefined>> =
    options;
  const shown = (name: string) => `${name}=${String(read[name] ?? 'none')}`;
  const tags = read.tag;
  const tagged = (Array.isArray(tags) ? tags.join(',') : '') || 'none';
  return out.print(
    [
      `pack: ${['audit', 'config', 'trace', 'detail'].map(shown).join(' ')}`,
      `pack: ${shown('tally')} tag=${tagged} mode=${String(read.style ?? 'none')} ${shown('sign')}`,
    ].join('\n'),
  );
});

// `--audit` and `--config` are this application's own, so the plugin's options take other names, and
// `config` takes the letter the plugin's `audit` releases.
await new Application('kit', {
  description: 'Pack and send kits.',
  plugins: [
    help(),
    manifest(),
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
  .command(pack)
  .run();
