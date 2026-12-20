/** One entry of the fixed data every action reads. */
export interface Entry {
  name: string;
  type: string;
}

export const entries: readonly Entry[] = [
  { name: 'alpha', type: 'letter' },
  { name: 'one', type: 'number' },
];

export function findEntry(name: string): Entry | undefined {
  return entries.find((entry) => entry.name === name);
}
