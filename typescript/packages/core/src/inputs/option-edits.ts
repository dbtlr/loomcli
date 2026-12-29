import type { Finding } from '../diagnostics/diagnostic-text.js';
import { DeclarationError } from '../failures/errors.js';
import { checkOptionName } from './options.js';
import { optionEditUnmatched } from './rules.js';

/**
 * One change to an option someone else declared, which `withOptions()` on an option set or a plugin
 * takes under the option's declared name.
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/options.md#renaming-a-sets-options
 * @public
 */
interface OptionEdit {
  /** The option's new public name, a bare name such as `output`. No spelling of the old one stays. */
  readonly name: string;
}

/** The edits one call carries, by declared name. A key whose value is `undefined` edits nothing. */
type OptionEdits = Readonly<Record<string, OptionEdit | undefined>>;

/** Public names by declared name. */
type PublicNames = ReadonlyMap<string, string>;

/** The finding for one key of the edits a `withOptions()` call takes. */
function editFinding(call: string, edits: OptionEdits, mark: string): Finding {
  return { arguments: [edits], call, mark: `0.${mark}` };
}

/**
 * The new names one call gives, by declared name, each a valid option name. `call` opens each
 * finding, as `plugin('@acme/stamp', …).withOptions`.
 */
function readEdits(call: string, edits: OptionEdits): PublicNames {
  const names = new Map<string, string>();
  for (const [declared, edit] of Object.entries(edits)) {
    if (edit !== undefined) {
      const mark = `${declared}.name`;
      checkOptionName(edit.name, () => ({
        at: `0.${declared}`,
        declaration: { arguments: [edits], call },
        named: `0.${mark}`,
        subject: 'An option edit',
      }));
      names.set(declared, edit.name);
    }
  }
  return names;
}

/** The fault for an edit whose key names no option its set or plugin has, marking the key. */
function unmatchedEdit(
  finding: Finding,
  parts: { correction: string; sentence: string },
): DeclarationError {
  return new DeclarationError(optionEditUnmatched, { ...parts, findings: [finding] });
}

export type { OptionEdit, OptionEdits, PublicNames };
export { editFinding, readEdits, unmatchedEdit };
