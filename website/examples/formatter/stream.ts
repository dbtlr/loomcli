import { Application } from '@loomcli/core';
import { format } from '@loomcli/plugins/format';
import { table } from '@loomcli/plugins/table';

interface Item {
  id: string;
  status: string;
}

async function* rows() {
  yield { id: 'A3', status: 'open' };
  yield { id: 'B8', status: 'ready' };
}

// Replace rows with a source that reads one record at a time.
export function stream(read: () => AsyncIterable<Item> = rows) {
  return new Application('items', { plugins: [format()] })
    .rows<Item>({ views: { table: table({ columns: ['id', 'status'] }) } })
    .action(async ({ out }) => {
      await out.results(read());
    });
}
