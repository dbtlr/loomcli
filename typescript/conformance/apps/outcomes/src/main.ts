import { Application } from '@loomcli/core';
import { color } from '@loomcli/plugins/color';
import { format } from '@loomcli/plugins/format';
import { help } from '@loomcli/plugins/help';
import { manifest } from '@loomcli/plugins/manifest';
import { records } from '@loomcli/plugins/records';
import { suggestions } from '@loomcli/plugins/suggestions';
import { loomTheme } from '@loomcli/plugins/theme';
import { verbose } from '@loomcli/plugins/verbose';

import { dump, entries, fetch, list, pick, show, stats } from './commands.js';
import { invalidJson, namesInput, readNames } from './names.js';
import type { Name } from './names.js';

/** One name reads as "1 name", never "1 names". */
const ONE = 1;

// The root reads the same source its Commands read, so a `-f` before a Command name carries to it.
await new Application('outcomes', {
  description: 'Read a list of names.',
  plugins: [
    help(),
    suggestions(),
    format({ short: 'o' }),
    manifest(),
    loomTheme(),
    color(),
    verbose(),
  ],
  translators: [invalidJson],
})
  .option('file', namesInput)
  .command(show)
  .command(list)
  .command(pick)
  .command(stats)
  .command(entries)
  .command(fetch)
  .command(dump)
  .rows<Name>({ views: { records: records({ identifier: 'name' }) } })
  .action(async ({ log, options, out }) => {
    const names = await readNames({ log, options });
    await out.info(`${names.length} ${names.length === ONE ? 'name' : 'names'}`);
    await out.results(names);
  })
  .run();
