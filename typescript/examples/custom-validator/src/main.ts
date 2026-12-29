import { Application } from '@loomcli/core';
import { createValidator } from '@loomcli/validators';

const smallest = 1;
const largest = 9;

const fits = (side: number) => side >= smallest && side <= largest;

// The message says what is expected and never repeats the token, which may be a secret.
const expected = `Expected a size as ROWSxCOLUMNS, such as 3x4, with each side from ${smallest} through ${largest}.`;

const gridSize = createValidator({
  parse: (token) => {
    const match = /^(?<rows>\d+)x(?<columns>\d+)$/u.exec(token);
    const rows = Number(match?.groups?.rows);
    const columns = Number(match?.groups?.columns);
    return fits(rows) && fits(columns)
      ? { value: { columns, rows } }
      : { issues: [{ message: expected }] };
  },
});

const app = new Application('grid', { description: 'Draw a grid.' })
  .argument('size', {
    description: 'The rows and columns, such as 3x4.',
    required: true,
    validate: gridSize,
  })
  .action(async ({ args, out }) => {
    const { columns, rows } = args.size;
    const line = '#'.repeat(columns);
    await out.print(Array.from({ length: rows }, () => line).join('\n'));
    await out.print(`Cells: ${rows * columns}`);
  });

await app.run();
