import manifest from '../package.json' with { type: 'json' };
import { discardedDeclaration } from './rules/discarded-declaration.js';
import { hostBypass } from './rules/host-bypass.js';
import { nameShape } from './rules/name-shape.js';
import { strictConfigurationSchema } from './rules/strict-configuration-schema.js';
import { undescribed } from './rules/undescribed.js';
import { unrootedConfiguration } from './rules/unrooted-configuration.js';

/** The plugin's published name, which is also the specifier both tools load it by. */
const packageName = '@loomcli/eslint-plugin';

/** The namespace ESLint's scoped-plugin convention gives `@loomcli/eslint-plugin`. */
const namespace = '@loomcli';

/** Every rule the plugin ships, by the name that follows the namespace in a rule id. */
const rules = {
  'discarded-declaration': discardedDeclaration,
  'host-bypass': hostBypass,
  'name-shape': nameShape,
  'strict-configuration-schema': strictConfigurationSchema,
  undescribed,
  'unrooted-configuration': unrootedConfiguration,
};

/** The rules that are advice, which the configurations turn on at `warn` rather than `error`. */
const advice: ReadonlySet<string> = new Set(['unrooted-configuration']);

/**
 * Every rule at `error`, or at `warn` when it is advice, under the rule id a tool resolves for
 * this plugin's namespace.
 */
const enabledRules = Object.fromEntries(
  Object.keys(rules).map((name): [string, 'error' | 'warn'] => [
    `${namespace}/${name}`,
    advice.has(name) ? 'warn' : 'error',
  ]),
);

/** The version comes from the package manifest, so the plugin never states its own. */
const meta = { name: packageName, version: manifest.version };

/**
 * The ESLint flat-config object that registers the plugin under `@loomcli` and turns every rule
 * on at `error`, or at `warn` when it is advice. Add it to `eslint.config.js` as it is.
 */
const recommended = { plugins: { [namespace]: { meta, rules } }, rules: enabledRules };

/**
 * The oxlint configuration that loads the plugin and turns every rule on at `error`, or at `warn`
 * when it is advice. It is plain JSON, so an `.oxlintrc.json` can hold it as it is.
 */
const oxlint = { jsPlugins: [packageName], rules: enabledRules };

/**
 * The plugin: its name and version, its rules, and the configurations that turn them on.
 * `configs.recommended` goes in `eslint.config.js`, and `configs.oxlint` in `.oxlintrc.json`.
 *
 * @example
 * ```ts
 * // eslint.config.js: ESLint reads TypeScript only through a parser such as typescript-eslint's.
 * import loom from '@loomcli/eslint-plugin';
 * import tseslint from 'typescript-eslint';
 *
 * // ESLint selects a file only through a pattern that names its extension, such as `.ts`.
 * // The glob is split in two because a doc comment cannot hold it whole.
 * const typescript = ['src/**' + '/*.ts'];
 *
 * export default [
 *   { files: typescript, languageOptions: { parser: tseslint.parser } },
 *   { files: typescript, ...loom.configs.recommended },
 * ];
 * ```
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/typescript/docs/reference/eslint-plugin.md
 * @public
 */
const loomPlugin = { configs: { oxlint, recommended }, meta, rules };

export default loomPlugin;
