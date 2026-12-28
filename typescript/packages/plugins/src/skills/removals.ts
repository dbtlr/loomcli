/*
 * The removal of recorded skill folders at one target. A child that leaves the target other skills
 * keeps them through an install that lists none, and one that leaves it none uninstalls it, which
 * takes the created directories and the plugin's file with it.
 */
import { FatalError } from '@loomcli/core';

import { checkInstall, checkUninstall, install, uninstall } from '../installation/files.js';
import type { ChildRun } from './global.js';
import { skillsPhrase } from './phrases.js';
import { leavesNone } from './target-plan.js';
import type { Wanted } from './target-plan.js';
import { recordName } from './targets.js';

/** What a removal reads: the run, the record's directory, and the target's plan. */
interface Removal {
  readonly run: ChildRun;
  readonly record: string;
  readonly entry: Wanted;
}

/** The install that lists no folder and keeps the ones the child does not remove. */
function keepingRequest({ entry, record }: Pick<Removal, 'entry' | 'record'>) {
  return { files: [], keep: entry.keep, plugin: recordName(entry.place.target), record };
}

/** The module's reads and checks of a removal, before the child changes any target. */
function checkRemoval(removal: Pick<Removal, 'entry' | 'record'>): void {
  const request = keepingRequest(removal);
  if (leavesNone(removal.entry)) {
    checkUninstall(request);
  } else {
    checkInstall(request);
  }
}

/** Removes the target's folders the child acts on through the module, and states each. */
async function removeFolders({ entry, record, run }: Removal): Promise<void> {
  const request = { ...keepingRequest({ entry, record }), log: run.log, signal: run.signal };
  const outcome = leavesNone(entry) ? uninstall(request) : install(request);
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
