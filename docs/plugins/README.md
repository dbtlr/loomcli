---
description: The router into @loomcli/plugins. The shape every first-party plugin shares, then one page per plugin, each listed with the moment to open it.
binds: mixed
---

# First-party plugins

`@loomcli/plugins` is the plugin pack: the one first-party package that ships every first-party plugin as its own subpath export, `@loomcli/plugins/<plugin>`. Each one is an ordinary plugin under the [plugin contract](../core/plugin-contract.md): an entry module with the annotated factory at the subpath and the exported options type when it declares options, an extension module at `<subpath>/extension` when the plugin defines facts, which holds declarations, with the [logging plugin's](logging.md#the-file-fact) module also holding `resolveLoggingFiles`, a reader of its own fact that reads the filesystem and creates nothing, a views module at `<subpath>/views` when it declares views, a middleware module the entry loads lazily when the plugin acts on an invocation, and a source module the entry loads lazily through `source.load` when the plugin declares a configuration source. A plugin's identity is `${packageName}/<plugin>`, the convention for a package that ships several, so the help plugin is `@loomcli/plugins/help` and its descriptors are `@loomcli/plugins/help/command` and `@loomcli/plugins/help/input`. A subpath imports nothing from a sibling subpath except the sibling's extension module at `<subpath>/extension`, which it imports to supply values to a [collecting extension](../core/extensions.md#collecting-extensions) the sibling declares, or to read the sibling's facts; it never imports a sibling's entry, middleware, or views module. A plugin's operator sentences live in the `messages.ts` of its folder, which no sibling imports either, and the code several plugins share, the files at the top of `src` and the `installation` and `markdown` folders, which hold no plugin entry, keeps its sentences in `src/messages.ts`, under [Where Loom's messages live](../core/failures.md#where-looms-messages-live). The package has no root export, so an application that installs one plugin bundles one, plus the declarations of any collecting extension that plugin supplies, and importing the package installs nothing. The package lives at `typescript/packages/plugins` and is released at the one synchronized version every first-party library shares. The pack ships help, version, the formatter, the [manifest](manifest.md), the [configuration plugin](config.md), [dotenv](dotenv.md), [completion](completion.md), [man pages](manpage.md), [suggestions](suggestions.md), [MCP](mcp.md), the [logging plugin](logging.md), [self-update](self-update.md), the [service plugin](service.md), the [skills plugin](skills.md), the [interaction plugin](interaction.md), the [color plugin](color.md), the [plain plugin](plain.md), the [background plugin](background.md), the [patch-console plugin](../../typescript/docs/reference/patch-console.md), the [external-commands plugin](external-commands.md), the [localization plugin](localization.md), the bare `theme(mapping)` factory of [Theme plugins and typed names](../core/styles.md#theme-plugins-and-typed-names), and the `table`, `records`, `list`, `heading`, `rule`, `prose`, and `box` pack views of [Table](pack-views.md#table), [Records](pack-views.md#records), [List](pack-views.md#list), and [Views over a string](pack-views.md#views-over-a-string).

```ts
// src/application.ts
import { Application } from '@loomcli/core';
import { help } from '@loomcli/plugins/help';
import { version } from '@loomcli/plugins/version';

import Package from '../package.json' with { type: 'json' };

export const jsonkit = new Application('jsonkit', {
  description: 'Read and reshape one JSON document.',
  plugins: [help(), version()],
  version: Package.version,
});

// package.json
{ "name": "jsonkit", "version": "0.2.0", "type": "module" }
```

The help factory takes an optional `paging` setting under [Help paging](help.md#help-paging) and an optional `command` setting under [The help Command](help.md#the-help-command), and the version factory takes an optional `postfix` and an optional `extended` under [Version](version.md). A spelling a plugin reserves is a declaration error for an application option that uses it, under [Global options from plugins](../core/plugin-contract.md#global-options-from-plugins), and the application renames its own option. The theme factory claims the theme slot; that claim is the plugin's whole contribution. Help needs no slot of its own, because being the only help plugin is not an invariant core has to hold: the same plugin installed twice fails on its identity, a second help plugin that shares a spelling fails on the option table, and a second one with its own spellings installs beside it and takes its turn in installation order. Replacing help means omitting `help()` and installing the other plugin; restyling its page means overriding `helpPage` under [Views](../core/views.md) while `help()` stays installed. Help's page reads the graph and its plugin's own option alone, so it is a projection in the sense [Graph inspection](../core/graph-inspection.md) gives the word: it adds nothing the graph does not hold. The version line is that projection of the graph's name and version, plus the postfix, which is its plugin's own setting and no graph fact; the [extended output](version.md#extended-output) adds the run's release facts, runtime, and platform, which it reads from the host and adds to no graph. Help's hook restates help's own facts under the manifest's collecting extension, as [Help in the manifest](help.md#help-in-the-manifest) states, so it adds no fact the graph did not already hold. The formatter is not one: its hook adds an option and two views to the graph, and its middleware reads the request, as [Formatter](format.md) states.

A plugin that acts on files, programs, or the environment says what it did at `-v` and how it decided at `-vv`, and records each change it makes outside the process as a [change event](../core/logging.md#change-events), in its page's **At -v and in the log** section: the [configuration plugin](config.md#at--v-and-in-the-log), [dotenv](dotenv.md#at--v-and-in-the-log), [self-update](self-update.md#at--v-and-in-the-log), the [service plugin](service.md#at--v-and-in-the-log), [completion](completion.md#at--v-and-in-the-log), [man pages](manpage.md#at--v-and-in-the-log), the [skills plugin](skills.md#at--v-and-in-the-log), [MCP](mcp.md#at--v-and-in-the-log), and the [logging plugin](logging.md#at--v-and-in-the-log). Help, format, color, theme, verbose, interaction, suggestions, manifest, version, background, patch-console, plain, localization, and the pack views print nothing at `-v` or `-vv` and record no change event, the [external-commands plugin](external-commands.md#at--v-and-in-the-log) logs the program it starts and records no change event, and `@loomcli/prompts` is a library with no lines. [ADR-0165](../decisions/0165-first-party-plugins-say-what-they-did-at-v-and-record-each-change-they-make-as-a-log-event.md) records the rule.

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
- [Service](service.md): open it when an application runs as a user service.
