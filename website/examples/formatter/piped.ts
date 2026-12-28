import { Application } from '@loomcli/core';
import { format } from '@loomcli/plugins/format';
import { table } from '@loomcli/plugins/table';

interface Item {
  id: string;
  status: string;
}

export const application = new Application('items', {
  description: 'List items.',
  plugins: [format()],
})
  .rows<Item>({ views: { table: table({ columns: ['id', 'status'] }) } })
  .views({}, { piped: 'json' })
  .action(({ out }) =>
    out.results([
      { id: 'A3', status: 'open' },
      { id: 'B8', status: 'ready' },
    ]),
  );
