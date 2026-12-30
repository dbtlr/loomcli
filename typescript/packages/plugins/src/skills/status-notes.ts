/*
 * The note under a skill's status row: the choice of sentence for the skill's state, said as a
 * phrase so the text view renders it in the run's language.
 */
import type { Phrase } from '@loomcli/core';

import type { OwnSpellings } from '../own-option.js';
import { skillsPhrase } from './phrases.js';
import { installOptions } from './spellings.js';
import type { SkillState } from './types.js';
import { installStep } from './wording.js';
import type { InstallOptions, NoteScope } from './wording.js';

/** What a note repeats: the application, the skill, and the step that installs the skill. */
interface NoteFacts {
  readonly name: string;
  readonly skill: string;
  readonly install: string;
  readonly options: InstallOptions;
}

function projectNote(state: SkillState, { install, name, options }: NoteFacts): Phrase[] {
  if (state === 'missing') {
    return [skillsPhrase('projectSkillMissing', install)];
  }
  if (state === 'unmanaged') {
    return [skillsPhrase('projectSkillUnmanaged', name, install, options.project)];
  }
  return [skillsPhrase('projectSkillOutdated', install)];
}
/** The global notes explain refusal conditions before offering a replacing command. */
function globalNote(state: SkillState, { install, name, options, skill }: NoteFacts): Phrase[] {
  if (state === 'missing') {
    return [skillsPhrase('globalSkillMissing', install)];
  }
  if (state === 'unmanaged') {
    return [skillsPhrase('globalSkillUnmanaged', install, options.force)];
  }
  if (state === 'modified') {
    return [skillsPhrase('globalSkillModified', name, install, options.force)];
  }
  return [skillsPhrase('globalSkillOutdated', name, skill)];
}
function statusNote(
  { name, spell }: { readonly name: string; readonly spell: OwnSpellings },
  state: SkillState,
  scope: NoteScope,
): Phrase[] {
  if (state === 'current') {
    return [];
  }
  const options = installOptions(spell);
  const install = installStep(name, scope, options);
  if (state === 'available') {
    return [skillsPhrase('skillAvailable', install)];
  }
  return (scope.project ? projectNote : globalNote)(state, {
    install,
    name,
    options,
    skill: scope.skill,
  });
}

export { statusNote };
