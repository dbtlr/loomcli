import { Application } from '@loomcli/core';
import { format } from '@loomcli/plugins/format';
import { table } from '@loomcli/plugins/table';

interface Parcel {
  parcel: string;
  city: string;
  status: string;
}

const app = new Application('parcels', {
  description: 'List parcels and where they are.',
  plugins: [format()],
})
  .rows<Parcel>({ views: { table: table({ columns: ['parcel', 'city', 'status'] }) } })
  // The table is for a person. A pipe or a file gets the view named here, which `format()` adds.
  .views({}, { piped: 'jsonl' })
  .action(({ out }) =>
    out.results([
      { city: 'Lisbon', parcel: 'PX-104', status: 'in transit' },
      { city: 'Oslo', parcel: 'PX-221', status: 'delivered' },
    ]),
  );

await app.run();
