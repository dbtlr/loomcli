import type { ActionHandler } from '@loomcli/core';

import { readNarrative, releaseDate } from '../../helpers/changelog.js';
import { changelogFiles, packagePaths } from '../../helpers/loom-config.js';
import { preparePackageCut, writePackageCut } from '../../helpers/package-changelog.js';
import type { PackageCut } from '../../helpers/package-changelog.js';
import { loomPackage } from '../../helpers/package-directory.js';
import { report } from '../../helpers/report.js';
import type { changelogWrite } from './command.js';
import { nextVersion, pendingFragments } from './messages.js';

// A stable cut prints its section and the version, and a prerelease cut the version and how many fragments stay pending.
function cutSummary(cut: PackageCut) {
  if (cut.kind === 'release') {
    return `${cut.section}${nextVersion(cut.version)}\n`;
  }
  return `${nextVersion(cut.version)}\n${pendingFragments(cut.pending, cut.release)}\n`;
}

/**
 * Cuts the package's next version from its fragments, or prints the section and the version alone
 * under `--dry-run`. A prerelease target sets the version and leaves the fragments pending.
 */
export const writeChangelog: ActionHandler<typeof changelogWrite> = async ({
  host,
  onShutdown,
  options,
  out,
  provided,
  signal,
}) => {
  await report({ out, signal }, async () => {
    const { directory, language } = loomPackage(host.cwd, provided.config);
    const cut = await preparePackageCut(
      { host, onShutdown, root: directory, signal },
      {
        date: releaseDate(options.date),
        narrative: readNarrative(host.cwd, options.narrative),
        sharedVersion: provided.config.sharedVersion,
        target: options.target,
      },
      changelogFiles(directory, packagePaths(directory, provided.config)),
      language,
    );
    if (!options['dry-run']) {
      writePackageCut(directory, cut);
    }
    return cutSummary(cut);
  });
};
