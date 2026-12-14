import { Application } from '@loomcli/core';
import { format } from '@loomcli/plugins/format';
import { table } from '@loomcli/plugins/table';

interface Row {
  project: string;
  stack: string;
}

const app = new Application('projects', {
  description: 'List projects and their languages.',
  plugins: [format()],
})
  // The one declaration of the result: each row is a `Row`, and the table is its default view.
  .rows<Row>({ views: { table: table({ columns: ['project', 'stack'] }) } })
  .action(({ out }) =>
    out.results([
      { project: 'loom', stack: 'TypeScript' },
      { project: 'norn', stack: 'Rust' },
    ]),
  );

await app.run();
