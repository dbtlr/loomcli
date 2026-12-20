import { optionSet } from '@loomcli/core';
import { integer } from '@loomcli/validators';

/** The two ways to lay out printed JSON, which no Command may combine. */
export const jsonLayout = optionSet({
  compact: { description: 'Print the JSON on one line.', type: 'boolean' },
  indent: {
    default: '2',
    description: 'Indent nested JSON by this many spaces, from 0 to 8.',
    type: 'string',
    validate: integer({ max: 8, min: 0 }),
  },
}).exclusive('compact', 'indent');

/** The settled layout values a Command that applies `jsonLayout` reads. */
export interface JsonLayout {
  readonly compact: boolean;
  readonly indent: number;
}

/** A value as JSON, on one line when compact and otherwise indented by the chosen spaces. */
export function formatJson(value: unknown, layout: JsonLayout): string {
  return JSON.stringify(value, undefined, layout.compact ? undefined : layout.indent);
}
