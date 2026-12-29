import { DeclarationError, plugin } from '@loomcli/core';
import type { Plugin } from '@loomcli/core';

import { packageName } from '../constants.js';
import { dotenvVariableName } from '../rules.js';
import { isVariableName } from '../variable-name.js';
import { readDotenv } from './read.js';
import type { ListedOut } from './read.js';

/**
 * Which names the plugin imports. With no settings it imports every name the dotenv files define;
 * `only` imports the names it lists, and `except` imports every name but the ones it lists.
 *
 * @public
 */
type DotenvSettings =
  | { readonly only: readonly string[]; readonly except?: never }
  | { readonly except: readonly string[]; readonly only?: never };

const notFound = -1;

function listedNames(key: 'except' | 'only', names: readonly string[]): ReadonlySet<string> {
  const invalid = names.findIndex((name) => !isVariableName(name));
  if (invalid !== notFound) {
    throw new DeclarationError(dotenvVariableName, {
      correction:
        'Name each variable with a letter or underscore followed by letters, digits, or underscores, such as API_TOKEN.',
      findings: [
        { arguments: [{ [key]: names }], call: 'dotenv', mark: `0.${key}.${String(invalid)}` },
      ],
      sentence: `Plugin "${packageName}/dotenv" setting "${key}" lists a name that is not an environment variable name.`,
    });
  }
  return new Set(names);
}

/**
 * The list that leaves a name out, from the one list the settings give, or `undefined` when the
 * plugin imports the name.
 */
function leftOutBy(settings: DotenvSettings | undefined): ListedOut {
  if (settings?.only !== undefined) {
    const only = listedNames('only', settings.only);
    return (name) => (only.has(name) ? undefined : 'only');
  }
  if (settings?.except !== undefined) {
    const except = listedNames('except', settings.except);
    return (name) => (except.has(name) ? 'except' : undefined);
  }
  return () => undefined;
}

/**
 * Imports the variables the process has not set from the dotenv files in the working directory:
 * `.env`, `.env.<mode>`, `.env.local`, and `.env.<mode>.local`, the more specific file winning.
 *
 * @example
 * ```ts
 * import { Application } from '@loomcli/core';
 * import { dotenv } from '@loomcli/plugins/dotenv';
 *
 * export const app = new Application('notes', { plugins: [dotenv({ only: ['API_TOKEN'] })] });
 * ```
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/plugins/dotenv.md
 *
 * @public
 */
export function dotenv(settings?: DotenvSettings): Plugin<{}, {}, never> {
  const listedOut = leftOutBy(settings);
  return plugin(`${packageName}/dotenv`, {
    onEnvironment: (context) => readDotenv(context, listedOut),
  });
}

export type { DotenvSettings };

// The plugin pack's member of MessagePackages, which this entry's declarations load.
export type {} from '../registry.js';
