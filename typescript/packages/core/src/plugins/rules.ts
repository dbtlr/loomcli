import { registerRule } from '../diagnostics/diagnostic-text.js';

/*
 * Core's rules for the declaration faults of plugins, extensions, views, translators, lifecycle
 * hooks, and the Application options that install them. Each is declared once here and shared by
 * every site that raises it, as a plugin's rules are.
 */

/** A value another installed copy of `@loomcli/core` built, which this copy's registry misses. */
const foreignValue = registerRule('@loomcli/core/foreign-value', {
  explanation:
    'Core reads a plugin, an extension value, a declared view, a view override, a translation, a failure encoding, a phrasebook, a provider, and an option set through facts the copy of @loomcli/core that built it recorded. When two copies of @loomcli/core are installed, a value one copy built carries no facts the other copy can read.',
  headline: 'Value from another copy of core',
});

/** The fix every foreign-value diagnostic shares. */
const foreignValueCorrection =
  'Install one copy of @loomcli/core, so the Application and every plugin package share it.';

/** Two different providers sharing one name among the providers a `uses` list reaches. */
const providerNameTaken = registerRule('@loomcli/core/provider-name-taken', {
  explanation:
    "An action reads each provided value under its provider's name, so two different providers with one name among the providers a uses list reaches would leave one name for two values. The types reject two such providers whose types differ; core rejects two that share one type, such as two values one generic factory returns, where the list is declared.",
  headline: 'Provider name taken',
});

/** A provider that states no plugin, reading a plugin's option by a name the application changed. */
const providerPlugin = registerRule('@loomcli/core/provider-plugin', {
  explanation:
    "A provider that ships beside a plugin reads the plugin's options by the names the plugin declares, once it states the plugin's identity. Without it the provider reads the application's names, so an option the application renamed is missing or belongs to another owner under the name the provider asks for.",
  headline: 'Provider states no plugin',
});

/** One plugin identity installed twice. */
const pluginInstalledTwice = registerRule('@loomcli/core/plugin-installed-twice', {
  explanation:
    'Core keys each plugin by its identity, and a plugin contributes its options, middleware, hooks, and views once, so a second installation would contribute each of them again.',
  headline: 'Plugin installed twice',
});

/** A second plugin claiming the theme or the configuration source slot. */
const slotTaken = registerRule('@loomcli/core/slot-taken', {
  explanation:
    'A slot is a position exactly one plugin claims: the theme and the configuration source. A second claim would leave two plugins answering where core asks one.',
  headline: 'Slot already claimed',
});

/** Two failure encoders for one media type, in one plugin or across two installed plugins. */
const failureEncoderTaken = registerRule('@loomcli/core/failure-encoder-taken', {
  explanation:
    'A failed run writes its failure through the one encoder registered for its media type: the one the selected view declares, the declared default standing in for the piped view, or on a Command that declares no result the one a middleware assigned. Two encoders for one media type leave core no way to choose between them.',
  headline: 'Failure encoder taken',
});

/** A plugin's phrasebooks keyed by something other than a canonical language subtag. */
const phrasebookLanguage = registerRule('@loomcli/core/phrasebook-language', {
  explanation:
    "A run renders a phrase through the phrasebooks installed for its language: the first subtag of the operator's canonical locale, two or three lowercase letters. A key in any other form, such as a region tag, an uppercase spelling, or a deprecated code Intl replaces, never equals a run's language, so its phrasebooks would never render.",
  headline: 'Phrasebook language not canonical',
});

/** Two distinct objects under one extension or declared-view identity. */
const twoPackageCopies = registerRule('@loomcli/core/two-package-copies', {
  explanation:
    'Core keys each extension and each declared view by its identity and compares it by reference. Two distinct objects under one identity mean two copies of the package that defines it are installed, and a value one copy made cannot be read through the other.',
  headline: 'Two copies of one package',
});

/** An extension value its schema rejects, by an issue or by a throw, or answers asynchronously. */
const invalidExtensionValue = registerRule('@loomcli/core/invalid-extension-value', {
  explanation:
    "An extension value passes its descriptor's schema at the call that carries it, synchronously, so every plugin that reads it reads a value the schema accepted.",
  headline: 'Invalid extension value',
});

/** An extension output that is not plain data. */
const extensionOutput = registerRule('@loomcli/core/extension-output', {
  explanation:
    "Every projection, the manifest included, reads an extension's output as frozen plain data: strings, finite numbers, Booleans, null, arrays, and plain objects.",
  headline: 'Extension output not plain data',
});

/** An `onCommandAttach` hook that threw something other than a `DeclarationError`. */
const brokenAttachHook = registerRule('@loomcli/core/broken-attach-hook', {
  explanation:
    "onCommandAttach receives each Command's declaration at graph build and returns it, or a value derived from it, synchronously and without throwing. Core builds the Command the hook returns, so a throw leaves it nothing to build.",
  headline: 'Broken attach hook',
});

/** An `onGraphBuilt` hook that threw something other than a `DeclarationError`. */
const brokenGraphHook = registerRule('@loomcli/core/broken-graph-hook', {
  explanation:
    'onGraphBuilt receives the frozen graph once per build and judges it: it returns nothing, and it rejects the graph only by throwing a DeclarationError. Any other throw is a defect in the hook.',
  headline: 'Broken graph hook',
});

export {
  brokenAttachHook,
  brokenGraphHook,
  extensionOutput,
  failureEncoderTaken,
  foreignValue,
  foreignValueCorrection,
  invalidExtensionValue,
  phrasebookLanguage,
  pluginInstalledTwice,
  providerNameTaken,
  providerPlugin,
  slotTaken,
  twoPackageCopies,
};
