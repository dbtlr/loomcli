import { Application } from '@loomcli/core';
import { table } from '@loomcli/plugins/table';

interface Trail {
  name: string;
  region: string;
  climb: number;
  km: number;
}

const app = new Application('trails', { description: 'List hiking trails.' })
  .rows<Trail>({
    views: {
      // The list picks the columns and their order. `region` is not listed, so it is not shown.
      table: table({
        columns: ['name', { align: 'right', key: 'km' }, { align: 'right', key: 'climb' }],
      }),
    },
  })
  .action(({ out }) =>
    out.results([
      { climb: 640, km: 12, name: 'Ridge Loop', region: 'North' },
      { climb: 85, km: 4, name: 'Mill Path', region: 'South' },
    ]),
  );

await app.run();
