import { declaredName } from '../commands/rules.js';
import type { Finding } from '../diagnostics/diagnostic-text.js';
import { DeclarationError, midSentence } from '../failures/errors.js';
import { quoted } from '../failures/wording.js';
import { isMarked } from '../marks/marks.js';
import { validateLayer } from '../plugins/extension.js';
import type { AdmittedDescriptor, ExtensionLayer, ExtensionValue } from '../plugins/extension.js';
import { checkOptionName, declaredNameCorrection, isDeclaredName } from './options.js';
import {
  optionAlreadyRemoved,
  optionEditSpelling,
  optionEditUnmatched,
  optionStillNeeded,
} from './rules.js';
import type { OptionConfig, StringOption } from './types.js';

/**
 * One change to an option someone else declared, which `withOptions()` on an option set or a plugin
 * takes under the option's declared name. Each property it states replaces that property, and each
 * one it omits, or states as `undefined`, keeps the value the option had.
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/options.md#what-an-edit-changes
 * @public
 */
interface OptionEdit {
  /** Whether to accept command-line input. Changing the name or aliases leaves this choice alone. */
  readonly cli?: boolean;
  /** The option's new public name, a bare name such as `output`. No spelling of the old one stays. */
  readonly name?: string;
  /** The letter that replaces or adds the short spelling, or `false` to remove it. */
  readonly short?: NonNullable<StringOption['short']> | false;
  /** The unadvertised aliases, which replace the list whole. An empty list clears it. */
  readonly aliases?: readonly string[];
  /** The advertised aliases, which replace the list whole. An empty list clears it. */
  readonly visibleAliases?: readonly string[];
  /**
   * Extension values, which add one layer over the values the option has. An ordinary extension
   * keeps the last value whole, and a collecting extension keeps the value of every layer.
   */
  readonly extensions?: readonly ExtensionValue<'option'>[];
}

/**
 * The edits one call carries, by declared name. `false` removes the option, and a key whose value is
 * `undefined` edits nothing.
 */
type OptionEdits = Readonly<Record<string, OptionEdit | false | undefined>>;

/** The call an edit was stated in, and whose options it edits, which a fault about it names. */
interface EditSource {
  readonly call: string;
  /** The owner as a sentence names it, such as `An option set` or `Plugin "@acme/stamp"`. */
  readonly owner: string;
}

/**
 * What the calls so far state for one declared name, merged property by property, with the source of
 * the last one. `removed` holds once a call removed the option, which no later call changes.
 */
interface StatedEdit extends EditSource {
  readonly edit: Omit<OptionEdit, 'extensions'>;
  /** The extension values each call stated, one validated layer for each call that stated some. */
  readonly layers: readonly ExtensionLayer[];
  readonly removed: boolean;
}

/** Public names by declared name. */
type PublicNames = ReadonlyMap<string, string>;

/** The merged edits by declared name. */
type EditTable = ReadonlyMap<string, StatedEdit>;

/** The finding for one key of the edits a `withOptions()` call takes. */
function editFinding(call: string, edits: OptionEdits, mark: string): Finding {
  return { arguments: [edits], call, mark: `0.${mark}` };
}

/** Each alias one edit states answers the declared-name rule, at the call that states it. */
function checkEditAliases(finding: (mark: string) => Finding, declared: string, edit: OptionEdit) {
  for (const list of ['aliases', 'visibleAliases'] as const) {
    for (const [index, alias] of (edit[list] ?? []).entries()) {
      if (!isDeclaredName(alias)) {
        throw new DeclarationError(declaredName, {
          correction: declaredNameCorrection,
          findings: [finding(`${declared}.${list}.${String(index)}`)],
          sentence: `An option edit declares an alias named ${quoted(alias)}.`,
        });
      }
    }
  }
}

/** The properties one edit states, each alias list copied, so a later change to it changes nothing. */
function statedProperties({
  aliases,
  cli,
  name,
  short,
  visibleAliases,
}: OptionEdit): StatedEdit['edit'] {
  return {
    ...(cli === undefined ? {} : { cli }),
    ...(name === undefined ? {} : { name }),
    ...(short === undefined ? {} : { short }),
    ...(aliases === undefined ? {} : { aliases: [...aliases] }),
    ...(visibleAliases === undefined ? {} : { visibleAliases: [...visibleAliases] }),
  };
}

/** The edits after some calls, and every descriptor the values they state name. */
interface ReadEdits {
  readonly descriptors: ReadonlyMap<string, AdmittedDescriptor>;
  readonly edits: EditTable;
}

/** The layer one edit's `extensions` add, validated at its call and joined to `descriptors`. */
function editLayer(
  source: EditSource,
  stated: { declared: string; edits: OptionEdits; values: OptionEdit['extensions'] },
  descriptors: Map<string, AdmittedDescriptor>,
): readonly ExtensionLayer[] {
  const { declared, edits, values } = stated;
  if (values === undefined) {
    return [];
  }
  const sentence = `${source.owner} edit of option ${quoted(declared)}`;
  const layer = validateLayer({
    declared: values,
    descriptors,
    site: {
      at: `0.${declared}.extensions`,
      declaration: { arguments: [edits], call: source.call },
    },
    subject: { phrase: `on ${midSentence(sentence)}`, sentence },
  });
  return [layer];
}

/** A removal as the table holds it, which states nothing else about the option. */
function statedRemoval(source: EditSource): StatedEdit {
  return { ...source, edit: {}, layers: [], removed: true };
}

/** One edit that is no removal over what the earlier calls state for its option, each part valid. */
function mergedEdit(
  source: EditSource,
  stated: { declared: string; edit: OptionEdit; edits: OptionEdits; prior: StatedEdit | undefined },
  descriptors: Map<string, AdmittedDescriptor>,
): StatedEdit {
  const { declared, edit, edits, prior } = stated;
  if (prior?.removed) {
    throw alreadyRemoved(source, edits, declared);
  }
  const { call } = source;
  if (edit.name !== undefined) {
    checkOptionName(edit.name, () => ({
      at: `0.${declared}`,
      declaration: { arguments: [edits], call },
      named: `0.${declared}.name`,
      subject: 'An option edit',
    }));
  }
  checkEditAliases((mark) => editFinding(call, edits, mark), declared, edit);
  const layer = editLayer(source, { declared, edits, values: edit.extensions }, descriptors);
  return {
    ...source,
    edit: { ...prior?.edit, ...statedProperties(edit) },
    layers: [...(prior?.layers ?? []), ...layer],
    removed: false,
  };
}

/**
 * The edits one call states over `earlier`, merged property by property, so the last value stated
 * for a property wins and each call's extension values add a layer. Each new name, alias, and
 * extension value is a valid one, and no edit but another removal names a removed option.
 * `source.call` opens each finding, as `plugin('@acme/stamp', …).withOptions`.
 */
function readEdits(source: EditSource, edits: OptionEdits, earlier: ReadEdits): ReadEdits {
  const merged = new Map(earlier.edits);
  const descriptors = new Map(earlier.descriptors);
  for (const [declared, edit] of Object.entries(edits)) {
    const prior = earlier.edits.get(declared);
    if (edit === false) {
      // Removal is final, so a repeated one leaves the first as it is.
      merged.set(declared, prior?.removed ? prior : statedRemoval(source));
    } else if (edit !== undefined) {
      merged.set(declared, mergedEdit(source, { declared, edit, edits, prior }, descriptors));
    }
  }
  return { descriptors, edits: merged };
}

/** The fault for an edit of an option an earlier edit removed, marking its key. */
function alreadyRemoved(
  { call, owner }: EditSource,
  edits: OptionEdits,
  declared: string,
): DeclarationError {
  return new DeclarationError(optionAlreadyRemoved, {
    correction: 'Remove this edit, or derive from the value before the removal.',
    findings: [editFinding(call, edits, declared)],
    sentence: `${owner} has an edit for option ${quoted(declared)}, which an earlier edit removed.`,
  });
}

/**
 * The fault for a removal that leaves a rule nobody can satisfy: a required option, or a group of
 * `kind` that still needs it. `place` is the Command that holds the option, and nothing for a set.
 */
function stillNeeded(
  { call, owner }: EditSource,
  declared: string,
  { kind, place }: { kind: string | undefined; place: string | undefined },
): DeclarationError {
  const required = place === undefined ? 'is required' : `${place} requires`;
  const grouped = `a ${String(kind)} group${place === undefined ? '' : ` of ${place}`} still needs`;
  return new DeclarationError(optionStillNeeded, {
    correction:
      kind === undefined
        ? 'Keep the option, or turn off its CLI input and bind a source.'
        : 'Remove every option of the group that depends on it, or keep the option.',
    findings: [editFinding(call, { [declared]: false }, declared)],
    sentence: `${owner} has an edit that removes option ${quoted(declared)}, which ${kind === undefined ? required : grouped}.`,
  });
}

/** The marks whose options core reads from argv before it parses, so they have long spellings alone. */
const longOnlyMarks = [
  { fact: 'background', type: 'string' },
  { fact: 'color', type: 'boolean' },
  { fact: 'plain', type: 'boolean' },
] as const;

/** Whether core reads this option's spellings before it parses, so no letter may be given to it. */
function isLongOnly(config: OptionConfig): boolean {
  return longOnlyMarks.some((mark) => isMarked(config, mark));
}

/** The fault for an edit its option cannot take, marking the property at fault. */
function spellingFault(
  stated: StatedEdit,
  declared: string,
  fault: { property: keyof StatedEdit['edit']; correction: string; reason: string },
): DeclarationError {
  const { call, edit, owner } = stated;
  return new DeclarationError(optionEditSpelling, {
    correction: fault.correction,
    findings: [editFinding(call, { [declared]: edit }, `${declared}.${fault.property}`)],
    sentence: `${owner} has an edit for option ${quoted(declared)} that ${fault.reason}.`,
  });
}

/** Refuses an edit that takes from a short-only option its one spelling, or gives it an alias. */
function checkShortOnly(stated: StatedEdit, declared: string): void {
  const { aliases, short, visibleAliases } = stated.edit;
  if (short === false) {
    throw spellingFault(stated, declared, {
      correction: 'Give the option another letter, or remove short from the edit.',
      property: 'short',
      reason: 'removes its short spelling, the only spelling it has',
    });
  }
  const added = [
    ['aliases', aliases],
    ['visibleAliases', visibleAliases],
  ] as const;
  const [property] = added.find(([, list]) => (list?.length ?? 0) > 0) ?? [];
  if (property !== undefined) {
    throw spellingFault(stated, declared, {
      correction: 'Remove the aliases from the edit.',
      property,
      reason: 'gives it an alias, which an option without a long spelling does not take',
    });
  }
}

/**
 * Refuses an edit its option cannot take: a letter on an option core reads before it parses, or
 * what `checkShortOnly` refuses.
 */
function checkEditFits(config: OptionConfig, stated: StatedEdit, declared: string): void {
  if (typeof stated.edit.short === 'string' && isLongOnly(config)) {
    throw spellingFault(stated, declared, {
      correction: 'Remove short from the edit.',
      property: 'short',
      reason: 'gives it a short spelling, which an option core reads before parsing does not take',
    });
  }
  if (config.shortOnly) {
    checkShortOnly(stated, declared);
  }
}

/** A copy of `config` with `patch` over it, typed so that each variant keeps its own type. */
function patched<Config extends object, Patch extends object>(
  config: Config,
  patch: Patch,
): Config & Patch {
  return { ...config, ...patch };
}

/**
 * The config after an edit states CLI exposure, a letter, or no letter with
 * `false`, and the alias lists it replaces. The receiver stays as it was.
 */
function editedConfig(config: OptionConfig, stated: StatedEdit, declared: string): OptionConfig {
  checkEditFits(config, stated, declared);
  const { aliases, cli, short, visibleAliases } = stated.edit;
  if (
    cli === undefined &&
    short === undefined &&
    aliases === undefined &&
    visibleAliases === undefined
  ) {
    return config;
  }
  // A short-only option holds no list, and a marked option takes no letter: `checkEditFits` judged both.
  const lists = config.shortOnly
    ? {}
    : {
        ...(aliases === undefined ? {} : { aliases }),
        ...(visibleAliases === undefined ? {} : { visibleAliases }),
      };
  const edited = patched(config, {
    ...lists,
    ...(cli === undefined ? {} : { cli }),
    ...(typeof short === 'string' ? { short } : {}),
  });
  if (short === false) {
    delete edited.short;
  }
  return edited;
}

/** The fault for an edit whose key names no option its set or plugin has, marking the key. */
function unmatchedEdit(
  finding: Finding,
  parts: { correction: string; sentence: string },
): DeclarationError {
  return new DeclarationError(optionEditUnmatched, { ...parts, findings: [finding] });
}

export type { EditSource, EditTable, OptionEdit, OptionEdits, PublicNames, ReadEdits, StatedEdit };
export { alreadyRemoved, editedConfig, editFinding, readEdits, stillNeeded, unmatchedEdit };
