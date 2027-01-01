import { plugin } from '@loomcli/core';

/** A plugin that owns one global option, which the application renames and denies to tool callers. */
export const region = () =>
  plugin('@fixture/region', {
    options: {
      region: { description: 'Choose a region.', env: 'EXPOSURE_REGION', type: 'string' },
    },
  });
