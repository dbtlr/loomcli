import { Application, Command } from '@loomcli/core';
import { help } from '@loomcli/plugins/help';
import { manifest } from '@loomcli/plugins/manifest';

import { audit } from './audit.js';

/** Reads the global options as any action does, whoever contributed each. */
const pack = new Command('pack', { description: 'Pack a kit.' }).action(({ options, out }) => {
  const read: Readonly<Record<string, boolean | string | undefined>> = options;
  const shown = (name: string) => `${name}=${String(read[name] ?? 'none')}`;
  return out.print(`pack: ${['audit', 'config', 'trace', 'detail'].map(shown).join(' ')}`);
});

// `--audit` and `--config` are this application's own, so the plugin's options take other names.
await new Application('kit', {
  description: 'Pack and send kits.',
  plugins: [
    help(),
    manifest(),
    audit().withOptions({
      audit: { name: 'trace' },
      config: { name: 'layout' },
      level: { name: 'detail' },
    }),
  ],
  version: '1.0.0',
})
  .globalOption('audit', { description: 'Name the auditor.', type: 'string' })
  .globalOption('config', {
    description: 'Choose a build profile.',
    env: 'KIT_CONFIG',
    type: 'string',
  })
  .command(pack)
  .run();
