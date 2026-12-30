export const days = ['fri', 'sat', 'sun'] as const;
export const formats = ['dcp', '35mm', '16mm'] as const;
export type Show = { start: string; title: string; screen: string; format: string };
const schedule: Record<string, Show[]> = {
  fri: [
    { start: '16:15', title: 'Salt Lines', screen: '01', format: 'dcp' },
    { start: '18:00', title: 'Last Ferry', screen: '02', format: '35mm' },
    { start: '20:45', title: 'Low Tide', screen: '01', format: 'dcp' },
  ],
  sat: [
    { start: '11:00', title: 'The Night Bus', screen: '03', format: '16mm' },
    { start: '14:30', title: 'White Pines', screen: '01', format: 'dcp' },
    { start: '17:10', title: 'A Small Planet', screen: '02', format: '35mm' },
    { start: '19:20', title: 'Back Roads', screen: '01', format: '35mm' },
  ],
  sun: [],
};

export function shows(day: string, selected: readonly string[]) {
  return schedule[day].filter(s => !selected.length || selected.includes(s.format));
}

export function listing(rows: readonly Show[], terminal: boolean) {
  if (terminal && !rows.length) return 'No screenings.\n';
  return rows.map(s => terminal
    ? s.start + '  ' + s.title + ' · Screen ' + s.screen + ' (' + s.format + ')\n'
    : [s.start, s.screen, s.format, s.title].join('\t') + '\n'
  ).join('');
}
