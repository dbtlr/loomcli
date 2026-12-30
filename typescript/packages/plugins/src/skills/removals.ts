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

/** The uninstall that names the folders the child removes and those it releases. */
function removalOf({ entry, record }: Pick<Removal, 'entry' | 'record'>) {
  return {
    plugin: recordName(entry.place.target),
    record,
    releaseFolders: entry.releasing.map(({ path }) => path),
    remove: entry.removing.map(({ path }) => path),
  };
}

/** The module's reads and checks of a removal, before the child changes any target. */
function checkRemoval(removal: Pick<Removal, 'entry' | 'record'>): void {
  checkUninstall(removalOf(removal));
}

/** States each folder a child released, after the module dropped it from the target's record. */
async function stateReleased(run: ChildRun, { releasing }: Wanted): Promise<void> {
  for (const { say } of releasing) {
    await say?.(run);
  }
}

/** Removes and releases the target's folders the child acts on through the module, and states each. */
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
  for (const { path, shown = path } of entry.removing) {
    await (outcome.kept.includes(path)
      ? run.warn(skillsPhrase('modifiedKept', run.name, shown))
      : run.info(
          outcome.removed.includes(path)
            ? skillsPhrase('removedFolder', shown)
            : skillsPhrase('folderGone', shown),
        ));
  }
  await stateReleased(run, entry);
}

export { checkRemoval, removeFolders, stateReleased };
