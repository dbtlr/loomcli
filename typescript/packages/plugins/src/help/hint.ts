import { UsageError } from '@loomcli/core';
import type { FailureHook } from '@loomcli/core';

import { helpCommandName } from './command.js';
import { helpPhrase } from './phrases.js';

const first = 0;
const rootOnly = 1;

/**
 * The words that run the help Command for one path: `help` and the path, or `help` alone at the root
 * and on the help Command itself, whose own page says nothing more than the application's.
 */
function helpWords(path: readonly string[]): readonly string[] {
  const own = path.length === rootOnly && path[first] === helpCommandName;
  return own ? [helpCommandName] : [helpCommandName, ...path];
}

/**
 * Points every usage error at the extended help page of the Command routing reached, which states
 * the usage and each input's accepted values. The command line is the application name and the
 * routed canonical names with the help option, or, where that option has no spelling or the
 * application removed it, the help Command when the plugin `attaches` one. So the hint repeats
 * nothing the operator typed. Every other failure gets no hint, and so does an invocation by name,
 * where no command line exists to rerun.
 */
export function helpHintFor(attaches: boolean): FailureHook {
  return (failure, { application, invokedBy, ownOption, path }) => {
    if (!(failure instanceof UsageError) || invokedBy !== 'argv') {
      return undefined;
    }
    const option = ownOption('help');
    const spelling = option?.long ?? option?.short ?? undefined;
    if (spelling !== undefined) {
      return helpPhrase('usageHint', [application, ...path], spelling);
    }
    // With neither a spelling nor a Command, no command line answers, so no hint prints.
    return attaches ? helpPhrase('commandUsageHint', [application, ...helpWords(path)]) : undefined;
  };
}
