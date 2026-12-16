import { Command } from '@loomcli/core';
import { manifestCommand } from '@loomcli/plugins/manifest/extension';
import { records } from '@loomcli/plugins/records';
import { table } from '@loomcli/plugins/table';

import { listPaths } from '../actions/list-paths.js';
import { documentInput } from '../document-input.js';
import type { Entry } from '../entries.js';
import { readFailures } from '../failures.js';

// `paths` is a hidden Command, so no listing shows it and no candidate names it.
// It declares a sequence of rows, so stdout carries the walk and nothing else the action writes.
// A person at a terminal reads the `list` records, and a pipe reads the `jsonl` view the formatter
// Appends, one line for each path.
export const paths = new Command('paths', {
  description: 'List every path in the document.',
  extensions: [manifestCommand({ failures: readFailures })],
  hidden: true,
})
  .option('file', documentInput)
  .rows<Entry>({
    views: {
      list: records({ identifier: 'path' }),
      table: table({ columns: ['path', 'kind'] }),
    },
  })
  .views({}, { piped: 'jsonl' })
  .action(listPaths);
