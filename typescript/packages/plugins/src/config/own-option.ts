import { reportedSpelling } from '@loomcli/core';
import type { OptionNode } from '@loomcli/core';

/** Finds the node of one of the plugin's options, by the name the plugin declares. */
type OwnOption = (name: string) => OptionNode | null;

/** How a problem names one of the plugin's options: its public name, and what a sentence prints. */
interface NamedOption {
  readonly name: string;
  readonly spelling: string;
}

/**
 * One of the plugin's options as the application named it: by its spelling, or, in an invocation by
 * name, by its public name, as core names an option there.
 */
function namedOption(
  scene: { readonly invokedBy: 'argv' | 'name'; readonly ownOption: OwnOption },
  declared: string,
): NamedOption {
  const node = scene.ownOption(declared);
  const name = node?.name ?? declared;
  if (scene.invokedBy === 'name') {
    return { name, spelling: name };
  }
  return { name, spelling: node === null ? `--${declared}` : reportedSpelling(node) };
}

export { namedOption };
export type { NamedOption, OwnOption };
