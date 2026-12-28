import { DeclarationError, escapeControlCharacters } from '@loomcli/core';

import { packageName } from '../constants.js';
import { skillsSettings } from '../rules.js';
import type { FolderSkillCommands, FolderSkillsSettings, Skill, SkillsSettings } from './types.js';

/** Either shape `skills()` takes. */
type Settings = SkillsSettings | FolderSkillsSettings;

const identity = `${packageName}/skills`;

/** The longest skill name, the Agent Skills grammar's limit. */
const longestName = 64;

/** Runs of lowercase ASCII letters and digits joined by single hyphens. */
const nameGrammar = /^[\da-z]+(?:-[\da-z]+)*$/u;

/** Whether a value is a skill name: the Agent Skills grammar, safe as one path segment. */
function isSkillName(name: string): boolean {
  return name.length <= longestName && nameGrammar.test(name);
}

/** The Commands one entry of the `skills` list selects, by the entry's name. */
interface Selection {
  readonly name: string;
  readonly commands: readonly (readonly string[])[];
}

/**
 * What the settings declare once judged: the folder as given, the listed skills, which a loader
 * supplies, the names of the entries without files, which the folder's skills supply, the
 * Commands every entry selects, in declaration order, and the names of the optional skills.
 */
interface Declared {
  readonly folder: URL | string | undefined;
  readonly skills: readonly Skill[];
  readonly folderEntries: readonly string[];
  readonly selections: readonly Selection[];
  readonly optional: ReadonlySet<string>;
}

/** One entry of the `skills` list: a listed skill, or the settings of a folder skill. */
type Entry = Skill | FolderSkillCommands;

/** What a setting's fault says: the sentence after the plugin's name, its correction, and its mark. */
interface FaultText {
  readonly sentence: string;
  readonly correction: string;
  /** The key the finding marks, or the settings whole when left out. */
  readonly key?: 'folder' | 'skills';
}

/** A fault of the settings, marked on the key at fault. */
function settingFault(settings: Settings, text: FaultText): DeclarationError {
  return new DeclarationError(skillsSettings, {
    correction: text.correction,
    findings: [
      {
        arguments: [settings],
        call: 'skills',
        mark: text.key === undefined ? '0' : `0.${text.key}`,
      },
    ],
    sentence: `Plugin "${identity}" ${text.sentence}`,
  });
}

/** The correction of a folder setting that names no folder. */
const folderCorrection =
  "Name the folder with a file: URL, such as new URL('../skills/', import.meta.url), or a path.";

/** Judges the `folder` setting: a `file:` URL, or a string that is not empty. */
function judgeFolder(settings: Settings): void {
  const { folder } = settings;
  if (folder instanceof URL && folder.protocol !== 'file:') {
    throw settingFault(settings, {
      correction: folderCorrection,
      key: 'folder',
      sentence: `setting "folder" is the URL ${escapeControlCharacters(folder.href)}, which is not a file URL.`,
    });
  }
  if (folder === '') {
    throw settingFault(settings, {
      correction: folderCorrection,
      key: 'folder',
      sentence: 'setting "folder" is an empty string.',
    });
  }
}

/** Judges the entries' names, in order: each a skill name, and none an earlier entry's. */
function judgeNames(settings: Settings, listed: readonly Entry[]): void {
  const seen = new Set<string>();
  for (const { name } of listed) {
    if (!isSkillName(name)) {
      throw settingFault(settings, {
        correction:
          'Use lowercase letters, digits, and single hyphens, 64 characters at most, such as notes.',
        key: 'skills',
        sentence: `setting "skills" holds a name that is not a skill name: ${escapeControlCharacters(name)}.`,
      });
    }
    if (seen.has(name)) {
      throw settingFault(settings, {
        correction: 'Give each skill its own name.',
        key: 'skills',
        sentence: `setting "skills" holds the skill name ${name} twice.`,
      });
    }
    seen.add(name);
  }
}

/**
 * Judges the settings at the `skills()` call, throwing the first fault: settings that hold neither
 * a folder nor a list, a folder that is not a `file:` URL or is an empty string, then each entry's
 * name outside the Agent Skills grammar or held by an earlier entry. An empty list with no folder
 * declares no skill, as it did before the folder existed. A folder skill's name is judged when the
 * folder is read, because only the folder knows it. It answers what the settings declare.
 */
function judgeSettings(settings: Settings): Declared {
  if (settings.folder === undefined && settings.skills === undefined) {
    throw settingFault(settings, {
      correction:
        "Name a folder of skills, such as folder: new URL('../skills/', import.meta.url), or list a skill in skills.",
      sentence: 'settings name no skills folder and list no skill.',
    });
  }
  const listed: readonly Entry[] = settings.skills ?? [];
  judgeFolder(settings);
  judgeNames(settings, listed);
  return { folder: settings.folder, ...entriesOf(listed) };
}

/**
 * The entries of the `skills` list apart: the listed skills, the names of the entries without
 * files, the Commands every entry selects, in declaration order, and the names of the optional
 * skills.
 */
function entriesOf(listed: readonly Entry[]): Omit<Declared, 'folder'> {
  const skills: Skill[] = [];
  const folderEntries: string[] = [];
  for (const entry of listed) {
    if (entry.files === undefined) {
      folderEntries.push(entry.name);
    } else {
      skills.push(entry);
    }
  }
  return {
    folderEntries,
    optional: new Set(listed.filter(({ optional }) => optional === true).map(({ name }) => name)),
    selections: listed.map(({ commands, name }) => ({ commands: commands ?? [], name })),
    skills,
  };
}

export type { Declared, Selection };
export { identity, isSkillName, judgeSettings };
