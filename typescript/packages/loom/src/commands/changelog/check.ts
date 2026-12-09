import type { ActionHandler } from '@loomcli/core';

import { readFragments } from '../../helpers/fragments.js';
import { changelogFiles, packagePaths } from '../../helpers/loom-config.js';
import { loomPackage } from '../../helpers/package-directory.js';
import { report } from '../../helpers/report.js';
import type { changelogCheck } from './command.js';
import { checkedFragments } from './messages.js';

/** Checks every fragment in the package's fragment folder, `paths.changes`, and counts them. */
export const checkChangelog: ActionHandler<typeof changelogCheck> = async ({
  host,
  onShutdown,
  out,
  provided,
  signal,
}) => {
  await report({ out, signal }, async () => {
    const root = loomPackage(host.cwd, provided.config).directory;
    const { changes } = changelogFiles(root, packagePaths(root, provided.config));
    const fragments = await readFragments({ host, onShutdown, root, signal }, undefined, changes);
    return `${checkedFragments(fragments.length)}\n`;
  });
};
