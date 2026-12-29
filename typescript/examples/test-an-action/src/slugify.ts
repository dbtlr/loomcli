import type { ActionHandler } from '@loomcli/core';

// A type import is erased, so importing this module never loads or runs the application.
import type { application } from './main.js';

export const slugify: ActionHandler<typeof application> = ({ args, out }) => {
  const words = args.title
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word !== '');
  return out.print(words.join('-'));
};
