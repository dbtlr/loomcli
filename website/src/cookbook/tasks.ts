import { languageIds } from '../project-language.ts';

// Category names can change without breaking a recipe's address.
export const groups = [
  {
    name: 'Output',
    id: 'output',
    tasks: [
      {
        slug: 'keep-a-script-working',
        reference: 'plugins/format/#will-adding-json-break-my-script',
        title: 'Keep a script working',
        summary: 'Add optional JSON and keep the table your script reads.',
      },
      {
        slug: 'change-piped-output',
        reference: 'plugins/format/#make-json-the-default-for-a-pipe',
        title: 'Change the output for pipes',
        summary: 'Show a table in the terminal and send JSON to scripts.',
      },
      {
        slug: 'select-fields',
        reference: 'plugins/format/#what-happens-if-a-field-is-missing',
        title: 'Select fields',
        summary: 'Send just the keys a caller asks for.',
      },
      {
        slug: 'stream-json-lines',
        reference: 'plugins/format/#what-if-the-stream-stops-early',
        title: 'Stream JSON Lines',
        summary: 'Write each row as it arrives and handle a stream that stops early.',
      },
    ],
  },
  {
    name: 'Adoption',
    id: 'adoption',
    tasks: [
      {
        slug: 'migrate-one-command',
        reference: 'reference/command-routing/#which-words-reach-the-command',
        title: 'Migrate one command',
        summary: 'Let Loom handle one command and keep the old router for the rest.',
      },
    ],
  },
] as const;

export type Task = (typeof groups)[number]['tasks'][number];
export const tasks = groups.flatMap<Task>((group) => group.tasks);

export function recipePaths() {
  return languageIds.flatMap((language) =>
    tasks.map((task) => ({
      params: { language, recipe: task.slug },
      props: { language, task },
    })),
  );
}
