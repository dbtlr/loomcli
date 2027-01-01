import { registerRule } from '../diagnostics/diagnostic-text.js';
import type { Finding } from '../diagnostics/diagnostic-text.js';
import { DeclarationError } from '../failures/errors.js';
import type { InputProblem } from '../failures/errors.js';
import { commandSentence, quoted } from '../failures/wording.js';
import type { FailureLine } from '../localization/lines.js';
import { envNames } from './bindings.js';
import { declaredNameOf, hostSupplies, shownNameOf } from './declarations.js';
import type { CallerInput, InputDeclaration, OptionInput, RemovedOption } from './declarations.js';
import type { GroupMember, OptionFix } from './messages.js';
import { stillNeeded } from './option-edits.js';
import { absentBoolean, arityOf, isSupplied, reportedOf, spellingsOf } from './options.js';
import type { OptionValues, SpellingTable } from './options.js';
import { inputPhrase } from './phrases.js';

/**
 * A relationship over supplied local options, in declaration order: a group that states one rule
 * over all its members, or a requirement of one option on others.
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/options.md#declared-option-groups
 * @public
 * @sealed
 */
type OptionGroup =
  | {
      /**
       * Which rule the group states: at most one member, at least one member, or all members or
       * none.
       */
      readonly kind: 'exclusive' | 'oneRequired' | 'requiredTogether';
      /** The names of the local options the group relates, in declaration order. */
      readonly options: readonly string[];
    }
  | {
      /** A one-way requirement: supplying `option` requires each option `requires` names. */
      readonly kind: 'requires';
      /** The name of the local option that has the requirement. */
      readonly option: string;
      /** The names of the local options it needs, in declaration order. */
      readonly requires: readonly string[];
    };

/** A group that states one rule over all its members. */
type MemberGroup = Exclude<OptionGroup, { readonly kind: 'requires' }>;

/** A one-way requirement of one option on others. */
type Requirement = Extract<OptionGroup, { readonly kind: 'requires' }>;

/** Every option a group names, in the order its call names them: a requirement's option first. */
function membersOf(group: OptionGroup): readonly string[] {
  return group.kind === 'requires' ? [group.option, ...group.requires] : group.options;
}

/**
 * The frozen group one call declares over `names`. A requirement's first name is its option and
 * the rest are the options it needs. A Command's call judges that it names at least two, and a
 * set's types require two, so the first name is always there.
 */
function groupOf(kind: OptionGroup['kind'], names: readonly string[]): OptionGroup {
  if (kind !== 'requires') {
    return Object.freeze({ kind, options: Object.freeze([...names]) });
  }
  const [option = '', ...requires] = names;
  return Object.freeze({ kind, option, requires: Object.freeze(requires) });
}

/** The same group over its members' new names. A rename changes no rule, so none is judged again. */
function renameGroup(group: OptionGroup, rename: (name: string) => string): OptionGroup {
  return groupOf(group.kind, membersOf(group).map(rename));
}

const groupDeclaration = registerRule('@loomcli/core/option-group', {
  explanation:
    'An option group relates already-declared local options. Its members must be distinct and its rules must permit those options to be used.',
  headline: 'Invalid option group',
});

type Fault = (sentence: string, correction: string) => never;

/** One group call: the options its receiver holds, the groups before it, and the call's own names. */
interface GroupCall {
  readonly inputs: readonly InputDeclaration[];
  readonly groups: readonly OptionGroup[];
  readonly kind: OptionGroup['kind'];
  readonly names: readonly string[];
}

interface Declaration extends GroupCall {
  readonly name: string | null;
  /** Whether an applied set holds the group, which a removal may have left with one member. */
  readonly fromSet?: boolean;
}

/** One member as a sentence names it: a removed option by its declared name. */
function memberName(inputs: readonly InputDeclaration[], member: string): string {
  const input = inputs.find((entry) => entry.kind === 'option' && entry.name === member);
  return quoted(input === undefined ? member : shownNameOf(input));
}

function checkMembers(declaration: Declaration, fail: Fault): void {
  const { fromSet, inputs, kind, names, name } = declaration;
  const subject = commandSentence(name);
  if (names.length < 2 && !fromSet) {
    fail(
      `${subject} declares ${kind} with fewer than two options.`,
      'Name at least two local options.',
    );
  }
  const judgeRepeat = repeatJudgment({ ...declaration, subject }, fail);
  for (const [index, member] of names.entries()) {
    judgeRepeat(member, index);
    if (!inputs.some((input) => input.kind === 'option' && input.name === member)) {
      fail(
        `${subject} ${kind} names undeclared local option ${quoted(member)}.`,
        'Declare the local option before naming it in a group.',
      );
    }
  }
}

/**
 * The option a `oneRequired` group of one member requires, which a removal left alone in it, or
 * nothing for any other group.
 */
function soleRequired(group: OptionGroup): string | undefined {
  return group.kind === 'oneRequired' && group.options.length === 1 ? group.options[0] : undefined;
}

/**
 * The first option of an exclusive `rule` that must be supplied on its own: a required one, or one
 * left alone in a `oneRequired` group.
 */
function requiredMember(
  { groups, inputs }: GroupCall,
  group: OptionGroup,
  rule: MemberGroup,
): InputDeclaration | undefined {
  const sole = new Set([...groups, group].map(soleRequired));
  return inputs.find(
    (input) =>
      input.kind === 'option' &&
      rule.options.includes(input.name) &&
      (requiresPresence(input) || sole.has(input.name)),
  );
}

/** Named calls cannot substitute stdin for a required content path. */
function requiresPresence(input: InputDeclaration): boolean {
  if (input.config.type === 'content') {
    return input.config.required === true || (input.config.min ?? 0) > 0;
  }
  return input.config.type === 'string' && Boolean(input.config.required);
}

/**
 * Only pairs involving the new rule need checking; earlier declarations were already checked.
 * `subject` opens each sentence, the Command's or the option set's.
 */
function checkConflicts(
  declaration: GroupCall & { readonly subject: string },
  group: OptionGroup,
  fail: Fault,
): void {
  const { groups, subject } = declaration;
  const exclusive = group.kind === 'exclusive' ? [group] : exclusiveGroups(groups);
  const together = asksTogether(group) ? [group] : groups.filter(asksTogether);
  for (const rule of exclusive) {
    const required = requiredMember(declaration, group, rule);
    if (required) {
      fail(
        `${subject} exclusive group contains required option ${quoted(shownNameOf(required))}.`,
        'Remove the presence requirement or remove the exclusive group.',
      );
    }
    const conflicting = together.find(
      (other) => membersOf(other).filter((name) => rule.options.includes(name)).length >= 2,
    );
    if (conflicting) {
      fail(
        `${subject} exclusive and ${conflicting.kind} groups share at least two options.`,
        'Remove one of the conflicting group rules.',
      );
    }
  }
}

/** One group beside what a removal does to it: the first member it takes, and the members it leaves. */
interface Reduction {
  readonly first: RemovedOption | undefined;
  readonly group: OptionGroup;
  readonly left: readonly string[];
}

/** Throws the fault for a removal of an option that a requirement, or a group of `kind`, still needs. */
type FailNeeded = (input: RemovedOption, kind?: OptionGroup['kind']) => never;

/** What is left of one group, or the fault for a removal that leaves it a rule nobody can satisfy. */
function reducedGroup({ first, group, left }: Reduction, fail: FailNeeded): OptionGroup[] {
  if (first === undefined) {
    return [group];
  }
  switch (group.kind) {
    case 'exclusive': {
      return left.length < 2 ? [] : [groupOf(group.kind, left)];
    }
    case 'oneRequired': {
      return left.length === 0 ? fail(first, group.kind) : [groupOf(group.kind, left)];
    }
    case 'requiredTogether': {
      return left.length === 0 ? [] : fail(first, group.kind);
    }
    case 'requires': {
      // The requirement went with its option, or else it lost an option it needs.
      return left.includes(group.option) ? fail(first, group.kind) : [];
    }
    default: {
      const exhaustive: never = group;
      return exhaustive;
    }
  }
}

/**
 * The groups left once the options of `removed` are out of them, in declaration order, or the fault
 * for a removal that leaves a rule nobody can satisfy. Every removal is judged together. `place` is
 * the Command that holds the groups, or nothing for a set.
 */
function reduceGroups(
  groups: readonly OptionGroup[],
  removed: readonly RemovedOption[],
  place: string | undefined,
): readonly OptionGroup[] {
  const fail: FailNeeded = (input, kind) => {
    throw stillNeeded(input.removed, declaredNameOf(input), { kind, place });
  };
  const required = removed.find(requiresPresence);
  if (required !== undefined) {
    fail(required);
  }
  const gone = new Map(removed.map((input) => [input.name, input]));
  const reductions = groups.map((group): Reduction => {
    const members = membersOf(group);
    const [first] = members.flatMap((name) => gone.get(name) ?? []);
    return { first, group, left: members.filter((name) => !gone.has(name)) };
  });
  const kept = reductions.flatMap((reduction) => reducedGroup(reduction, fail));
  checkSoleMembers(reductions, exclusiveGroups(kept), fail);
  return kept;
}

/** A member a removal left alone in its group must be supplied, which no exclusive group may forbid. */
function checkSoleMembers(
  reductions: readonly Reduction[],
  exclusive: readonly MemberGroup[],
  fail: FailNeeded,
): void {
  for (const { first, group, left } of reductions) {
    const [sole] = left;
    if (
      first !== undefined &&
      group.kind === 'oneRequired' &&
      left.length === 1 &&
      exclusive.some(({ options }) => sole !== undefined && options.includes(sole))
    ) {
      fail(first, group.kind);
    }
  }
}

/** The exclusive groups among `groups`, in declaration order. */
function exclusiveGroups(groups: readonly OptionGroup[]): MemberGroup[] {
  return groups.flatMap((group) => (group.kind === 'exclusive' ? [group] : []));
}

/**
 * Whether a group asks for two of its members in one run, which an exclusive group over both
 * refuses: a required-together group or a requirement.
 */
function asksTogether(group: OptionGroup): boolean {
  return group.kind === 'requiredTogether' || group.kind === 'requires';
}

/** Contradictions are direct pairs, never a transitive constraint solver. */
function declareGroup(declaration: Declaration): OptionGroup {
  const { name, kind, names } = declaration;
  const finding: Finding = { arguments: names, call: kind, path: name === null ? [] : [name] };
  const fail: Fault = (sentence, correction) => {
    throw new DeclarationError(groupDeclaration, { correction, findings: [finding], sentence });
  };
  checkMembers(declaration, fail);
  const group = groupOf(kind, names);
  checkConflicts({ ...declaration, subject: commandSentence(name) }, group, fail);
  return group;
}

/**
 * One group call on an option set, over the set's own members. The types name only members and at
 * least two of them, so the call judges what no type expresses: a repeated member and the
 * conflicts with the set's earlier groups. `options(set)` declares the group on a Command, where
 * every rule `declareGroup` states applies to it.
 */
function declareSetGroup(declaration: GroupCall, finding: Finding): OptionGroup {
  const { kind, names } = declaration;
  const judged = { ...declaration, subject: 'An option set' };
  const fail: Fault = (sentence, correction) => {
    throw new DeclarationError(groupDeclaration, { correction, findings: [finding], sentence });
  };
  const judgeRepeat = repeatJudgment(judged, fail);
  for (const [index, member] of names.entries()) {
    judgeRepeat(member, index);
  }
  const group = groupOf(kind, names);
  checkConflicts(judged, group, fail);
  return group;
}

/**
 * A group names each member once, so a repeated name is a fault. A requirement that names its
 * option again among the options it needs requires itself, the repeat's more specific sentence.
 * The judgment takes one member at a time, with its index among the call's names, so a caller that
 * judges more of each member, as a Command does, keeps its order.
 */
function repeatJudgment(
  {
    inputs,
    kind,
    names,
    subject,
  }: Pick<GroupCall, 'inputs' | 'kind' | 'names'> & { readonly subject: string },
  fail: Fault,
): (member: string, index: number) => void {
  const seen = new Set<string>();
  return (member, index) => {
    if (kind === 'requires' && index > 0 && member === names[0]) {
      fail(
        `${subject} requires names option ${memberName(inputs, member)} as its own requirement.`,
        'Name only other local options after the first.',
      );
    }
    if (seen.has(member)) {
      fail(
        `${subject} ${kind} repeats option ${memberName(inputs, member)}.`,
        'Name each option once.',
      );
    }
    seen.add(member);
  };
}

/** The input tier that supplied an option's value. `tierRanks` orders them, argv highest. */
type Tier = 'argv' | 'configuration' | 'environment';

const tierRanks: Readonly<Record<Tier, number>> = {
  argv: 3,
  configuration: 1,
  environment: 2,
};

/** Each Boolean option's absent value, by name, the value its polarity gives an unsupplied option. */
function absentBooleans(inputs: readonly InputDeclaration[]): ReadonlyMap<string, boolean> {
  return new Map(
    inputs.flatMap((input): [string, boolean][] =>
      input.kind === 'option' && input.config.type === 'boolean'
        ? [[input.name, absentBoolean(input.config)]]
        : [],
    ),
  );
}

/**
 * Whether one member claims its exclusive group: a tier supplied it, and it is not a Boolean at its
 * absent value. Such a Boolean neither wins the group nor conflicts, and stays supplied.
 */
function claims(values: OptionValues, name: string, absent: ReadonlyMap<string, boolean>): boolean {
  const value = values.booleans.get(name);
  return isSupplied(values, name) && (value === undefined || value !== absent.get(name));
}

/** What decides which members of an exclusive group lose: the tier of each, and the rejected variables. */
interface TierContext {
  /** The names of the options whose bound variable is outside its grammar and filled nothing. */
  readonly rejected: ReadonlySet<string>;
  /** The tier that supplied one option a claim, or `undefined` when none did. */
  readonly tierOf: (name: string) => Tier | undefined;
}

/**
 * The members that lose their exclusive group: those a lower tier claimed beside a sibling a
 * higher tier claimed, and those whose variable is outside its grammar beside a sibling argv
 * claimed. Every group reads the tiers as the input-source stage left them, so a member of two
 * groups loses when either holds a higher tier, and declaration order decides nothing. A group of
 * another kind has no loser.
 */
function losingMembers(groups: readonly OptionGroup[], context: TierContext): ReadonlySet<string> {
  return new Set(exclusiveGroups(groups).flatMap((group) => losersOf(group, context)));
}

/** The losing members of one exclusive group. */
function losersOf(group: MemberGroup, context: TierContext): string[] {
  const ranked = group.options.map((name) => {
    const tier = context.tierOf(name);
    return { name, rank: tier === undefined ? 0 : tierRanks[tier] };
  });
  const top = Math.max(...ranked.map(({ rank }) => rank));
  return ranked
    .filter(({ name, rank }) =>
      rank > 0 ? rank < top : context.rejected.has(name) && top === tierRanks.argv,
    )
    .map(({ name }) => name);
}

interface GroupContext {
  readonly callerInput: CallerInput;
  readonly excluded: ReadonlySet<string>;
  readonly locals: readonly InputDeclaration[];
  readonly configured: ReadonlySet<string>;
  /** Each Boolean option's absent value, by name, at which a member claims no exclusive group. */
  readonly absent: ReadonlyMap<string, boolean>;
  readonly groups: readonly OptionGroup[];
  /**
   * The members core withdrew as the losers of an exclusive group. The sibling that won replaced
   * each in every other group: `oneRequired` counts it, and neither a `requiredTogether` group nor
   * a requirement that holds it is checked.
   */
  readonly withdrawn: ReadonlySet<string>;
  readonly values: OptionValues;
  readonly table: SpellingTable;
  readonly named: boolean;
  readonly labels: ReadonlyMap<string, string>;
  readonly unanswered: ReadonlySet<string>;
}

/**
 * Whether one member counts toward its group: for an exclusive group, a claim; for `oneRequired`, a
 * supplied or withdrawn member; for `requiredTogether` and a requirement, a supplied one.
 */
function countsFor(group: OptionGroup, name: string, context: GroupContext): boolean {
  switch (group.kind) {
    case 'exclusive': {
      return claims(context.values, name, context.absent);
    }
    case 'oneRequired': {
      return isSupplied(context.values, name) || context.withdrawn.has(name);
    }
    case 'requiredTogether':
    case 'requires': {
      return isSupplied(context.values, name);
    }
    default: {
      const exhaustive: never = group;
      return exhaustive;
    }
  }
}

/**
 * The needed options a requirement still lacks. There are none unless its option claims it, as a
 * member claims an exclusive group, and none when it holds a member an exclusive group withdrew,
 * which the sibling that won replaced. A needed option whose configuration request went unanswered
 * may be supplied, so it is not lacking.
 */
function lackingOf(group: Requirement, context: GroupContext): readonly string[] {
  if (
    !claims(context.values, group.option, context.absent) ||
    membersOf(group).some((name) => context.withdrawn.has(name))
  ) {
    return [];
  }
  return group.requires.filter(
    (name) => !isSupplied(context.values, name) && !context.unanswered.has(name),
  );
}

/** An unknown configuration answer suppresses only failures whose proof depends on that answer. */
function brokenGroup(group: OptionGroup, context: GroupContext): boolean {
  if (group.kind === 'requires') {
    return lackingOf(group, context).length > 0;
  }
  const counted = group.options.filter((name) => countsFor(group, name, context));
  switch (group.kind) {
    case 'exclusive': {
      return counted.length > 1;
    }
    case 'oneRequired': {
      return counted.length === 0 && !group.options.some((name) => context.unanswered.has(name));
    }
    case 'requiredTogether': {
      return (
        counted.length > 0 &&
        !group.options.some((name) => context.withdrawn.has(name)) &&
        group.options.some((name) => !counted.includes(name) && !context.unanswered.has(name))
      );
    }
    default: {
      const exhaustive: never = group;
      return exhaustive;
    }
  }
}

/** The lines one broken group reports. A group of one option reports that option alone. */
function linesOf(
  group: OptionGroup,
  context: GroupContext,
  member: (name: string) => GroupMember,
): FailureLine[] {
  const sole = soleRequired(group);
  return sole === undefined
    ? groupLines(group, context, member)
    : [soleSentence(sole, context, member(sole).spelling)];
}

/** Only suggest supplying a missing member directly when the caller can do so. */
function groupLines(
  group: OptionGroup,
  context: GroupContext,
  member: (name: string) => GroupMember,
): FailureLine[] {
  const names = group.kind === 'requires' ? lackingOf(group, context) : group.options;
  const options = names.map(member);
  if (group.kind === 'exclusive') {
    return [inputPhrase('groupSentence', group.kind, options)];
  }
  // Exclusion removes a way to satisfy a choice, but never changes the declared group.
  const available =
    group.kind === 'oneRequired' ? names.filter((name) => !context.excluded.has(name)) : names;
  const { sources, lines } = missingMembers(available, context, member);
  if (group.kind === 'requires') {
    const needed = options.map(({ spelling }) => spelling);
    return [
      sources.host.length === 0
        ? inputPhrase('requirementSentence', member(group.option), needed)
        : inputPhrase('hostRequirement', member(group.option), needed, sources),
      ...lines,
    ];
  }
  return [
    sources.host.length === 0 && available.length === names.length
      ? inputPhrase('groupSentence', group.kind, options)
      : inputPhrase('hostGroup', group.kind, options, sources),
    ...lines,
  ];
}

/**
 * What a `oneRequired` group of one option reports: the sentence a missing required option of its
 * kind takes, which names the option alone.
 */
function soleSentence(name: string, context: GroupContext, spelling: string): FailureLine {
  const input = context.locals.find((entry) => entry.kind === 'option' && entry.name === name);
  const subject = { kind: 'option', spelling } as const;
  if (input?.kind !== 'option') {
    return inputPhrase('requiredOption', subject, false, { kind: 'value' });
  }
  const { config } = input;
  if (hostSupplies(input, context.callerInput)) {
    const [variable] = context.excluded.has(name) ? [] : envNames(config);
    const configured = !context.excluded.has(name) && context.configured.has(name);
    return inputPhrase('requiredHostOption', subject, variable, configured);
  }
  return inputPhrase('requiredOption', subject, false, soleFix(input, context));
}

/** How the caller supplies the one option of a group: its spellings for a flag typed as a word, else a value. */
function soleFix({ config, name }: OptionInput, context: GroupContext): OptionFix {
  if (config.type !== 'boolean' && config.type !== 'count') {
    return { arity: arityOf(config), collected: config.multiple === true, kind: 'values' };
  }
  const { long, negative, short } = spellingsOf(context.table, name);
  const spellings = [long, negative].filter((form) => form !== null);
  const forms = spellings.length === 0 && short !== null ? [short] : spellings;
  return context.named || forms.length === 0
    ? { kind: 'value' }
    : { kind: 'spellings', spellings: forms };
}

/** Preserve declaration order in both the correction and the lines naming sources. */
function missingMembers(
  names: readonly string[],
  context: GroupContext,
  member: (name: string) => GroupMember,
) {
  const sources: { caller: string[]; host: string[] } = { caller: [], host: [] };
  const lines: FailureLine[] = [];
  const missing = names.filter(
    (name) => !context.unanswered.has(name) && !isSupplied(context.values, name),
  );
  for (const name of missing) {
    const input = context.locals.find((entry) => entry.kind === 'option' && entry.name === name);
    if (input?.kind === 'option' && hostSupplies(input, context.callerInput)) {
      sources.host.push(name);
      lines.push(...sourceLines(name, envNames(input.config)[0], context));
    } else {
      sources.caller.push(member(name).spelling);
    }
  }
  return { lines, sources };
}

function sourceLines(
  name: string,
  variable: string | undefined,
  context: GroupContext,
): FailureLine[] {
  const configured = context.configured.has(name);
  return context.excluded.has(name) || (variable === undefined && !configured)
    ? []
    : [inputPhrase('groupSource', name, variable, configured)];
}

function reportGroup(
  group: OptionGroup,
  context: GroupContext,
): { lines: readonly FailureLine[]; problem: InputProblem } {
  const members = membersOf(group);
  const spelling = (name: string): string =>
    context.named ? name : reportedOf(spellingsOf(context.table, name), name);
  const member = (name: string): GroupMember => ({
    label: context.labels.get(name),
    spelling: spelling(name),
  });
  return {
    lines: linesOf(group, context, member),
    problem: {
      inputs: members.map((name) => ({ global: false, kind: 'option', name })),
      reason: group.kind,
      spellings: members.map(spelling),
      supplied: members.flatMap((name) =>
        countsFor(group, name, context) ? [spelling(name)] : [],
      ),
    },
  };
}

/** Runs once after the complete individual-input pass, without placing group reports in its ledger. */
function groupReports(
  context: GroupContext,
): { lines: readonly FailureLine[]; problem: InputProblem }[] {
  return context.groups
    .filter((group) => brokenGroup(group, context))
    .map((group) => reportGroup(group, context));
}

export type { OptionGroup, Tier };
export {
  absentBooleans,
  claims,
  declareGroup,
  declareSetGroup,
  groupReports,
  losingMembers,
  membersOf,
  reduceGroups,
  renameGroup,
  requiresPresence,
};
