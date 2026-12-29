import { setTimeout } from 'node:timers/promises';

import { Application } from '@loomcli/core';
import { jsonlRows } from '@loomcli/plugins/format';

interface Row {
  step: string;
  time: string;
}

const pause = 400;

// The wait stands in for work that finishes one row at a time.
async function* recipe() {
  const rows: Row[] = [
    { step: 'mix', time: '10 min' },
    { step: 'knead', time: '8 min' },
    { step: 'proof', time: '60 min' },
    { step: 'bake', time: '35 min' },
  ];
  for (const row of rows) {
    await setTimeout(pause);
    yield row;
  }
}

const app = new Application('bread', { description: 'List the steps of a bread recipe.' })
  // A row view writes each row as it arrives.
  .rows<Row>({ views: { jsonl: jsonlRows() } })
  .action(({ out }) => out.results(recipe()));

await app.run();
