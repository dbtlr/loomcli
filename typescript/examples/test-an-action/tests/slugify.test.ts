import { actionContext } from '@loomcli/testing';
import { expect, test, vi } from 'vite-plus/test';

import { slugify } from '../src/slugify.js';

test('slugify joins the words of a title with hyphens', async () => {
  const print = vi.fn();
  // The values are prepared: nothing parses or validates them.
  const context = actionContext(slugify, {
    args: { title: 'Ten Tips: Testing CLIs!' },
    options: {},
    out: { print },
    provided: {},
  });

  await slugify(context);

  expect(print).toHaveBeenCalledWith('ten-tips-testing-clis');
});
