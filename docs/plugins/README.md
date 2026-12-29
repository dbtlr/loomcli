---
description: How first-party plugins use the public plugin contract and where to find each plugin’s behavior.
binds: mixed
---

# First-party plugins

Core installs no plugins. An Application chooses its capabilities by listing plugins in installation order. First-party plugins use the same [public contract](../core/plugin-contract.md) as any plugin an author writes.

In TypeScript, import the factories you need from their `@loomcli/plugins/<plugin>` subpaths. The pack has no root export. In [Rust](../../rust/docs/guide/plugins.md), enable the corresponding Cargo features on `loomcli-plugins`. Importing a factory or enabling a feature makes a plugin available. The Application still chooses whether to install it.

```ts
import { Application } from '@loomcli/core';
import { help } from '@loomcli/plugins/help';
import { version } from '@loomcli/plugins/version';

export const hello = new Application('hello', {
  description: 'Print a greeting.',
  plugins: [help(), version()],
  version: '1.0.0',
}).action(({ out }) => out.print('Hello!'));
```

## How plugins work together

**Reserve only what needs a single owner.** An application has one [theme](theme.md), so a second theme claim fails. Help needs no exclusive slot. Two help plugins with distinct identities and spellings can coexist and take their turns in installation order. A duplicate identity or a conflicting [option spelling](../core/plugin-contract.md#global-options-from-plugins) fails under the ordinary rules. To replace help, omit `help()` and install your own plugin. To change its appearance, keep the plugin and [override](../core/views.md) its `helpPage` view.

**Publish facts on the graph.** A fact that belongs to an option, such as whether it [controls the invocation](../core/commands.md#control-options), belongs on that option even if core never acts on it. Help marks its option and MCP can omit it from tool inputs without knowing which plugin supplied it. For facts specific to one projection, the recipient declares an [extension](../core/extensions.md#collecting-extensions). For example, [help supplies examples to the manifest](help.md#help-in-the-manifest). The manifest can accept examples from another plugin without changing its own code.

**Keep declarations available independently.** Within the TypeScript pack, the only module a plugin imports from a sibling is its extension module (`<subpath>/extension`). This lets it read or contribute facts without loading the other plugin's entry, middleware or views. The [logging extension](logging.md#the-file-fact) also exports the reader for its file fact. The Rust pack separates extension features for the same reason. In TypeScript, a plugin loads its middleware or configuration source lazily. Keep shared code outside plugin entries and [operator messages](../core/failures.md#where-looms-messages-live) with the code that owns them.

**Separate graph construction from execution.** The [formatter](format.md) can add options and missing machine views to a Command during attachment. At run time its middleware reads the request and selects a view. Projections such as help and the manifest can already describe the available formats before the action runs.

**Name an option as the application installed it.** An application can [edit any plugin's options](../core/plugin-contract.md#editing-a-plugins-options), so a sentence, a hint, or a command a plugin starts takes the option's spelling from [`ownOption()`](../core/plugin-contract.md#a-plugins-own-names). Text fixed in a declaration, such as a description, `details`, or an example, prints as written, because core cannot tell which words in it name an option. An application writes its examples with the names it chose. A plugin keeps option spellings out of fixed text, or says them where code runs.

**Keep effects visible.** A plugin that changes external state records a [change event](../core/logging.md#change-events). Use `-v` to see what it did and `-vv` to see how it decided. Each plugin documents its own log lines. Starting an [external command](external-commands.md#at--v-and-in-the-log) records the launch without claiming to know what the program changed.

**Respect file ownership.** The installer script records the binary. Plugins that install files in shared directories each keep their own entry in the [installation record](../core/installation-record.md#installed-files). An expected path alone cannot prove that a file belongs to an installer. Before replacing or removing it, check what that installer wrote and whether the operator has changed it.

## Pages

### Help and version

- [Help](help.md): open it when an application installs help, or a plugin adds sections, variants, or accepted values to it.
- [The help page](help-page.md): open it when you need the help page's layout, its markdown details, or how it wraps.
- [Version](version.md): open it when an application prints its version with `--version`.

### Output

- [Formatter](format.md): open it when an operator chooses a result's format with `--format`.
- [Pack views](pack-views.md): open it when an action renders a table, records, a list, a heading, a rule, prose, a step, or a box.
- [Loom theme](theme.md): open it when an application installs the named Loom theme.
- [Color](color.md): open it when an operator turns color on or off with `--color`.
- [Verbose](verbose.md): open it when an operator raises or lowers the run's verbosity with `-v` and `-q`.
- [Localization](localization.md): open it when an application installs phrasebooks so Loom's sentences read in the operator's language.
- [Plain](plain.md): open it when an operator turns off all redrawing with `--plain`, so progress prints plain lines and questions ask line by line.
- [Background](background.md): open it when an operator states the terminal's background.
- [Patch console](../../typescript/docs/reference/patch-console.md): open it when a dependency's `console` writes tear a progress line, a question, or another live region.

### Inputs

- [Interaction](interaction.md): open it when an operator turns off questions for a run.
- [Dotenv](dotenv.md): open it when a run reads variables from `.env` files.
- [Configuration](config.md): open it when a run reads structured configuration or option values from a configuration file.
- [Suggestions](suggestions.md): open it when an unknown Command or option should suggest the closest name.
- [External commands](external-commands.md): open it when an operator should extend an application by putting `<application>-<word>` on `PATH`.

### Projections

- [Manifest](manifest.md): open it when an agent or a tool reads an application's machine-readable description.
- [MCP](mcp.md): open it when an application serves its Commands as MCP tools.
- [Completion](completion.md): open it when an application offers shell completion, or installs it.
- [Man pages](manpage.md): open it when an application writes or installs man pages.
- [Skills](skills.md): open it when an application installs its agent skills, reports whether they are current, or generates a reference for the Commands a skill selects.

### Lifecycle

- [Logging](logging.md): open it when an application writes log events to JSONL files, the console, or an OpenTelemetry logger, each with its own level.
- [Self-update](self-update.md): open it when an installed application updates itself or notices a new release.
- [Service](service.md): open it when an application runs as a service, for the user or for a named account.
- [Agent hooks](agent-hooks.md): open it when an application has a coding agent run one of its Commands at the agent's own events, such as the start of a session.
