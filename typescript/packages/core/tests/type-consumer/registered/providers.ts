import { Application, Command, provider } from '@loomcli/core';
import type { Opener, OptionsOf, OwnOptionValues, Provider } from '@loomcli/core';
import { z } from 'zod';

import type { vocabulary } from './commands.js';

// Where the Application's registration is visible, a Command's globals are that Application's.
declare const openQuiet: Opener<typeof quiet>;
const quiet: Provider<'quiet', boolean, { quiet: boolean }> = provider('quiet', {
  load: async () => ({ default: openQuiet }),
});
declare const openPool: Opener<typeof pool>;
const pool: Provider<'pool', number, { 'database-url': string | undefined }, 'persistent'> =
  provider('pool', { lifetime: 'persistent', load: async () => ({ default: openPool }) });

// A provider that reads a registered option opts in, and its action reads the value typed.
const muted = new Command('muted', { uses: [quiet] }).action(({ provided }) => {
  const value: boolean = provided.quiet;
  return value;
});

// @ts-expect-error TS2322: The registered Application declares no option the pool reads.
const unmet = new Command('unmet', { uses: [pool] });

// An action reads the names its Application chose, whatever names a plugin's provider reads.
declare const openSource: Opener<typeof source>;
const source: Provider<
  'source',
  string,
  OwnOptionValues<OptionsOf<ReturnType<typeof vocabulary>>>
> = provider('source', {
  load: async () => ({ default: openSource }),
  plugin: 'registered/vocabulary',
});
const fetched = new Command('fetched', { uses: [source] }).action(({ options, provided }) => {
  const origin: string | undefined = options.origin;
  // @ts-expect-error TS2339: The registered Application renamed the option the provider reads.
  void options.source;
  return [origin, provided.source];
});

// The provider's plugin stays a requirement of an Application that declares each public name itself.
new Application('other')
  .globalOption('file', { default: 'other.json', type: 'string' })
  .globalOption('quiet', { type: 'boolean' })
  .globalOption('limit', { type: 'string', validate: z.string().transform(Number) })
  .globalOption('identifier', { type: 'boolean' })
  .globalOption('level', { type: 'string' })
  .globalOption('origin', { type: 'string' })
  // @ts-expect-error TS2345: No installed plugin declares the option the provider reads.
  .command(fetched);

export { fetched, muted, unmet };
