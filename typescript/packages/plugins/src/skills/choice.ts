/*
 * The skills a child acts on: the ones the operator named, or the ones the child takes when no name
 * is given. Only the skills folder knows its skills' names, so a choice is judged once it is read.
 */
import { basename } from 'node:path';

import { InputError, phrasedIssue } from '@loomcli/core';

import type { RecordedFolder } from '../installation/record.js';
import { skillsPhrase } from './phrases.js';

/** The skills one child acts on. */
interface Choice {
  /** The names the operator gave, each once, in the order given. */
  readonly named: readonly string[];
  /** Whether the child acts on the declared skill of this name. */
  readonly acts: (name: string) => boolean;
}

/** The count of an empty list. */
const none = 0;

/** The choice of the operator's names, or of the skills `byDefault` takes when there are none. */
function choiceOf(
  names: readonly string[],
  byDefault: (name: string) => boolean = () => true,
): Choice {
  const named = [...new Set(names)];
  return { acts: named.length === none ? byDefault : (name) => named.includes(name), named };
}

/** Fails the run for each name the operator gave that the application does not declare. */
function judgeChoice(application: string, choice: Choice, declared: readonly string[]): void {
  const unknown = choice.named.filter((name) => !declared.includes(name));
  if (unknown.length === none) {
    return;
  }
  throw new InputError(
    unknown.map((name) => skillsPhrase('unknownSkill', application, name, declared)),
    [
      {
        input: { global: false, kind: 'argument', name: 'skill' },
        issues: unknown.map((name) =>
          phrasedIssue(skillsPhrase('unknownSkillIssue', application, name, declared)),
        ),
        reason: 'invalid',
        spelling: 'skill',
      },
    ],
  );
}

/** The name of the skill a recorded folder holds, wherever agents read skills from then. */
function skillOf({ path }: Pick<RecordedFolder, 'path'>): string {
  return basename(path);
}

export type { Choice };
export { choiceOf, judgeChoice, skillOf };
