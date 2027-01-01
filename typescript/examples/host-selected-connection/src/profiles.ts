import { Command, InputError, plugin, provider } from '@loomcli/core';
import type { OwnOptionValues, Plugin, Provider } from '@loomcli/core';

import type { Connection } from './service.js';

const options = {
  profile: {
    description: 'The connection profile to read with.',
    env: 'DESK_PROFILE',
    type: 'string',
  },
} as const;

// The connection for the profile, or nothing when no source supplied one.
const session: Provider<
  'session',
  Connection | undefined,
  OwnOptionValues<typeof options>
> = provider('session', {
  load: () => import('./open-session.js'),
  plugin: '@desk/profiles',
});

const ids = new Command('ids', {
  description: 'List the ticket ids.',
  uses: [session],
}).action(async ({ out, provided }) => {
  // A global option cannot declare `required`, so the action reports a missing one itself.
  if (provided.session === undefined) {
    throw new InputError('Option "profile" is required. Set "DESK_PROFILE" in the environment.', [
      {
        input: { global: true, kind: 'option', name: 'profile' },
        reason: 'missing',
        spelling: 'profile',
      },
    ]);
  }
  await out.print(
    provided.session
      .read()
      .map((ticket) => ticket.id)
      .join(' '),
  );
});

/** A plugin that adds the global `--profile` option and the `ids` Command. */
function profiles(): Plugin<typeof options> {
  return plugin('@desk/profiles', { commands: [ids], options });
}

export { profiles, session };
