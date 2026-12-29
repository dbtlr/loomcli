export interface Train {
  time: string;
  train: string;
  from: string;
  track: string;
}

const timetable: Train[] = [
  { from: 'Chur', time: '09:05', track: '7', train: 'IR 13' },
  { from: 'Geneva', time: '09:11', track: '12', train: 'IC 1' },
  { from: 'Basel', time: '09:18', track: '16', train: 'IR 37' },
  { from: 'Chur', time: '09:26', track: '4', train: 'IC 3' },
];

export const stations = ['Zürich HB', 'Zürich Oerlikon'];

export function arrivals(limit: number, from?: string) {
  return timetable.filter((row) => from === undefined || row.from === from).slice(0, limit);
}

export function table(rows: readonly Train[]) {
  const lines = rows.map(
    (row) => `${row.time}  ${row.train.padEnd(7)}${row.from.padEnd(8)}${row.track}`,
  );
  return ['TIME   TRAIN  FROM    TRACK', ...lines].join('\n');
}

export function count(raw: string) {
  const value = Number(raw);
  return Number.isInteger(value) && value >= 1 && value <= 4 ? value : undefined;
}
