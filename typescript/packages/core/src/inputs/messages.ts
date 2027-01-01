/*
 * The operator sentences of validation, missing inputs, option groups, and content inputs.
 * `tests/message-voice.test.ts` holds this module to the failure message voice.
 */
import { quoted } from '../failures/wording.js';
import { escapeControlCharacters } from '../support/controls.js';
import { inputSubject, origin } from './wording.js';
import type { InputSubject } from './wording.js';

function position(path: string | undefined): string {
  return path === undefined ? '' : ` at ${escapeControlCharacters(path)}`;
}

function issueLine(subject: InputSubject, path: string | undefined, issueSentence: string): string {
  return `${inputSubject(subject)}${position(path)}: ${issueSentence}`;
}

function stdinIssue(issueSentence: string): string {
  return `Stdin: ${issueSentence}`;
}

/**
 * The `-v` log template for a configuration fill core dropped, whose fields are the option's
 * reported spelling, the answer's label, and the first issue's message.
 */
const ignoredFill = 'Ignored option "{option}" from {label}: {issue}';

/** The `-v` log template for a dropped fill whose issue has a path inside the value, as `position`. */
const ignoredFillAt = 'Ignored option "{option}" at {position} from {label}: {issue}';

function values(count: number): string {
  return `${String(count)} values`;
}

function missingValues(collected: boolean, arity: number | undefined): string {
  if (arity === undefined) {
    return collected ? 'at least one value' : 'a value';
  }
  return collected ? `at least one set of ${values(arity)}` : values(arity);
}

type OptionFix =
  | { readonly kind: 'spellings'; readonly spellings: readonly string[] }
  | { readonly kind: 'values'; readonly collected: boolean; readonly arity: number | undefined }
  | { readonly kind: 'value' };

/** Names a list quotes, separated by `separator`. */
function quotedList(names: readonly string[], separator: string): string {
  return names.map((name) => quoted(name)).join(separator);
}

function optionFix(fix: OptionFix): string {
  switch (fix.kind) {
    case 'spellings': {
      return `Supply ${quotedList(fix.spellings, ' or ')}.`;
    }
    case 'values': {
      return `Supply ${missingValues(fix.collected, fix.arity)}.`;
    }
    default: {
      return 'Supply a value.';
    }
  }
}

function requiredOption(
  subject: InputSubject,
  whenNotInteractive: boolean,
  fix: OptionFix,
): string {
  return `${inputSubject(subject)} is required${whenNotInteractive ? ' when input is not interactive' : ''}. ${optionFix(fix)}`;
}

function requiredHostOption(
  subject: InputSubject,
  variable: string | undefined,
  configured: boolean,
): string {
  if (variable !== undefined) {
    return configured
      ? `${inputSubject(subject)} is required. Set ${quoted(variable)} in the environment or set the option in the configuration.`
      : `${inputSubject(subject)} is required. Set ${quoted(variable)} in the environment.`;
  }
  return configured
    ? `${inputSubject(subject)} is required. Set it in the configuration.`
    : `${inputSubject(subject)} is required. Supply it through the application.`;
}

function groupSource(name: string, variable: string | undefined, configured: boolean): string {
  if (variable === undefined) {
    return `The host can supply ${quoted(name)} through the configuration.`;
  }
  return configured
    ? `The host can supply ${quoted(name)} through the ${quoted(variable)} environment variable or the configuration.`
    : `The host can supply ${quoted(name)} through the ${quoted(variable)} environment variable.`;
}

function requiredArgument(name: string, collected: boolean, whenNotInteractive: boolean): string {
  return `Argument ${quoted(name)} requires ${collected ? 'at least one value' : 'a value'}${whenNotInteractive ? ' when input is not interactive' : ''}. Supply a value for ${quoted(name)}.`;
}

const silentRejection =
  'The validator rejected this value without an explanation. Supply a different value.';

function environmentTuple(arity: number, delimiter: string): string {
  return `Use ${values(arity)} separated by ${quoted(delimiter)}.`;
}

const environmentCount = 'Use a whole number of 0 or more.';

const environmentBoolean = 'Use true, false, yes, no, y, n, on, off, 1, or 0.';

const unreadableFile = 'Expected a readable file that exists.';

const filePathsOnly = 'This input accepts file paths only. Use ./- for a file named -.';

const pipedStdin = 'Expected piped or redirected stdin.';

function tooFewSources(minimum: number): string {
  return `Expected at least ${String(minimum)} readable ${minimum === 1 ? 'source' : 'sources'}.`;
}

function tooManySources(maximum: number): string {
  return `Expected at most ${String(maximum)} readable ${maximum === 1 ? 'source' : 'sources'}.`;
}

/** One option of a group a sentence names: its reported spelling and its value's source label. */
interface GroupMember {
  /** The spelling the sentence reports the option by. */
  readonly spelling: string;
  /** The label of the source that supplied the value, or none for a token. */
  readonly label: string | undefined;
}

/** Names joined for a sentence: `a`, `a and b`, or `a, b, and c`. */
function listed(names: readonly string[]): string {
  return names.length <= 2
    ? names.join(' and ')
    : [names.slice(0, -1).join(', '), names.at(-1) ?? ''].join(', and ');
}

function quotedNames(names: readonly string[]): string {
  return listed(names.map((name) => quoted(name)));
}

function groupMembers(members: readonly GroupMember[]): string {
  return listed(members.map((member) => quoted(member.spelling) + origin(member.label)));
}

/** A group has no singular subject, so each sentence states the complete relationship. */
function groupSentence(
  kind: 'exclusive' | 'oneRequired' | 'requiredTogether',
  members: readonly GroupMember[],
): string {
  switch (kind) {
    case 'exclusive': {
      return `Options ${groupMembers(members)} cannot be used together. Supply only one of them.`;
    }
    case 'oneRequired': {
      return `One of options ${groupMembers(members)} is required. Supply at least one of them.`;
    }
    default: {
      return `Options ${groupMembers(members)} must be supplied together. Supply all of them, or none.`;
    }
  }
}

interface GroupSources {
  /** Missing options the caller can supply, in group order. */
  readonly caller: readonly string[];
  /** Missing options only the host can supply, in group order. */
  readonly host: readonly string[];
}

/** Name the caller's own choices alone, because the caller cannot supply the rest. */
function hostChoice(caller: readonly string[]): string {
  if (caller.length === 0) {
    return 'Have the host supply at least one of them.';
  }
  return caller.length === 1
    ? `Supply ${quotedNames(caller)}.`
    : `Supply at least one of ${quotedNames(caller)}.`;
}

function hostGroup(
  kind: 'oneRequired' | 'requiredTogether',
  members: readonly GroupMember[],
  { caller, host }: GroupSources,
): string {
  if (kind === 'oneRequired') {
    return `One of options ${groupMembers(members)} is required. ${hostChoice(caller)}`;
  }
  return caller.length === 0
    ? `Options ${groupMembers(members)} must be supplied together. Have the host supply ${quotedNames(host)}, or omit the whole group.`
    : `Options ${groupMembers(members)} must be supplied together. Supply ${quotedNames(caller)} and have the host supply ${quotedNames(host)}, or omit the whole group.`;
}

/** Only the trigger can have a source label, because every other member is missing. */
function requirement(option: GroupMember, lacking: readonly string[]): string {
  const subject: InputSubject = { kind: 'option', origin: option.label, spelling: option.spelling };
  return lacking.length === 1
    ? `${inputSubject(subject)} requires option ${quotedNames(lacking)}.`
    : `${inputSubject(subject)} requires options ${quotedNames(lacking)}.`;
}

function requirementSentence(option: GroupMember, lacking: readonly string[]): string {
  return lacking.length === 1
    ? `${requirement(option, lacking)} Supply it as well, or remove ${quoted(option.spelling)}.`
    : `${requirement(option, lacking)} Supply them as well, or remove ${quoted(option.spelling)}.`;
}

function hostRequirement(
  option: GroupMember,
  lacking: readonly string[],
  { caller, host }: GroupSources,
): string {
  return caller.length === 0
    ? `${requirement(option, lacking)} Remove ${quoted(option.spelling)}, or have the host supply ${quotedNames(host)}.`
    : `${requirement(option, lacking)} Supply ${quotedNames(caller)} and have the host supply ${quotedNames(host)}, or remove ${quoted(option.spelling)}.`;
}

export type { GroupMember, OptionFix };
export {
  environmentBoolean,
  environmentCount,
  environmentTuple,
  filePathsOnly,
  groupSentence,
  groupSource,
  hostGroup,
  hostRequirement,
  ignoredFill,
  ignoredFillAt,
  issueLine,
  pipedStdin,
  requiredArgument,
  requiredHostOption,
  requiredOption,
  requirementSentence,
  silentRejection,
  stdinIssue,
  tooFewSources,
  tooManySources,
  unreadableFile,
};
