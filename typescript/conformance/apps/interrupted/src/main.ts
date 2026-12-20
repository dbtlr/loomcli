import { Application, Command, FatalError } from '@loomcli/core';
import { color } from '@loomcli/plugins/color';
import { format } from '@loomcli/plugins/format';
import { records } from '@loomcli/plugins/records';
import { table } from '@loomcli/plugins/table';
import { loomTheme } from '@loomcli/plugins/theme';

interface Item {
  name: string;
}

function* items(): Generator<Item> {
  yield { name: 'first' };
  throw new FatalError('Cannot read the next row. Try again.');
}

const read = new Command('read', { description: 'Read rows until the source fails.' })
  .rows<Item>({
    views: { list: records({ identifier: 'name' }), table: table({ columns: ['name'] }) },
  })
  .views({}, { piped: 'jsonl' })
  .action(({ out }) => out.results(items()));

await new Application('interrupted', {
  description: 'Fail after one row.',
  plugins: [format(), loomTheme(), color()],
})
  .command(read)
  .run();
