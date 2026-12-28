/*
 * The removal of recorded skill folders at one target, through the module's uninstall. The child
 * names the folders it removes, so a folder another run recorded since the child read the record
 * stays. Once the target records none, the created directories and the plugin's file go too.
 */
import { FatalError } from '@loomcli/core';

import { checkUninstall, uninstall } from '../installation/files.js';
import type { ChildRun } from './global.js';
import { skillsPhrase } from './phrases.js';
import type { Wanted } from './target-plan.js';
import { recordName } from './targets.js';

/** What a removal reads: the run, the record's directory, and the target's plan. */
interface Removal {
  readonly run: ChildRun;
  readonly record: string;
  readonly entry: Wanted;
}

/** The uninstall that names the folders the child removes. */
function removalOf({ entry, record }: Pick<Removal, 'entry' | 'record'>) {
  return {
    plugin: recordName(entry.place.target),
    record,
    remove: entry.removing.map(({ path }) => path),
  };
}

/** The module's reads and checks of a removal, before the child changes any target. */
function checkRemoval(removal: Pick<Removal, 'entry' | 'record'>): void {
  checkUninstall(removalOf(removal));
}

/** Removes the target's folders the child acts on through the module, and states each. */
async function removeFolders({ entry, record, run }: Removal): Promise<void> {
  const outcome = uninstall({
    ...removalOf({ entry, record }),
    log: run.log,
    signal: run.signal,
  });
  if (outcome.status === 'refused') {
    const [refused] = outcome.refused;
    throw new FatalError(
      skillsPhrase('recordUnreadable', run.name, refused?.path ?? record, 'uninstall'),
    );
  }
  for (const { path } of entry.removing) {
    await (outcome.kept.includes(path)
      ? run.warn(skillsPhrase('modifiedKept', run.name, path))
      : run.info(
          outcome.removed.includes(path)
            ? skillsPhrase('removedFolder', path)
            : skillsPhrase('folderGone', path),
        ));
  }
}

export { checkRemoval, removeFolders };
