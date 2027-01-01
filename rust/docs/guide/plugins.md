---
description: The first-party plugins of loomcli-plugins, grouped by what they serve. What each adds for an operator and for an agent, the feature that compiles it, and its settings.
binds: rust
---

# The first-party plugins

Core installs no plugin. Help, `--version`, `--format`, the manifest, MCP, and completion are each a plugin in `loomcli-plugins`, built on the same public contract any crate can use ([writing a plugin](writing-a-plugin.md) shows that contract). This page lists the first-party plugins by what they serve, with what each adds for an operator and for an agent. Each plugin's module rustdoc and the reference page under [docs/plugins](../../../docs/plugins) hold the full behavior.

## Installing plugins

`loomcli-plugins` has one Cargo feature per plugin and no default features, so an application compiles only the plugins it names. An application lists them once, first, in `Application::plugins`. The list is a tuple of up to 32 values of mixed types, or a `Vec` of converted values. The order is the precedence: when two plugins contribute to one thing, such as a view override, the one installed first wins.

```rust
use loomcli_core::{Application, Command, Context, GroupApplication, ThemeMapping};
use loomcli_plugins::agent_hooks::{AgentHook, AgentHookEvent, agent_hooks};
use loomcli_plugins::background::background;
use loomcli_plugins::color::color;
use loomcli_plugins::completion::completion;
use loomcli_plugins::config::toml::TOML;
use loomcli_plugins::config::{ConfigurationSettings, Scope, configuration};
use loomcli_plugins::dotenv::dotenv;
use loomcli_plugins::format::format;
use loomcli_plugins::help::help;
use loomcli_plugins::interaction::interaction;
use loomcli_plugins::logging::logging;
use loomcli_plugins::manifest::manifest;
use loomcli_plugins::manpage::manpage;
use loomcli_plugins::mcp::mcp;
use loomcli_plugins::self_update::self_update;
use loomcli_plugins::service::service;
use loomcli_plugins::skills::skills;
use loomcli_plugins::suggestions::suggestions;
use loomcli_plugins::theme::loom_theme;
use loomcli_plugins::verbose::verbose;
use loomcli_plugins::version::version;

/// The configuration file's settings.
#[derive(serde::Deserialize, Default)]
struct Settings {
    folder: Option<String>,
}

fn notes() -> GroupApplication {
    let config = configuration::<Settings>(
        ConfigurationSettings::new(None)
            .file(".notes.{toml,json}")
            .formats(&[TOML])
            .scopes(&[Scope::Project { root: vec![".git".into()] }, Scope::User]),
    );
    Application::new("notes")
        .plugins((
            help().command(true).paging(true),
            version(),
            suggestions(),
            format().short('o'),
            manifest(),
            mcp(),
            completion(),
            manpage(),
            skills(Vec::new()).plugin(),
            agent_hooks([AgentHook::new(AgentHookEvent::SessionStart, ["guide"])]),
            color(),
            verbose(),
            background(),
            interaction().env(["NOTES_INPUT"]).plugin(),
            loom_theme(ThemeMapping::default()),
            config.plugin,
            dotenv().plugin(),
            logging(),
            self_update().plugin(),
            service("com.acme.notes", ["serve"]),
        ))
        .description("Keep notes in sync.")
        .version("1.0.0")
        .command(
            Command::new("guide")
                .description("Print how to use notes.")
                .action(|context: Context| async move {
                    context.out.print("Run notes serve to sync notes.").await
                }),
        )
        .command(
            Command::new("serve")
                .description("Keep the notes in sync until stopped.")
                .action(|context: Context| async move { context.out.print("serving").await }),
        )
}

loomcli_testing::assert_assembles(&notes());
```

That application needs the features `agent-hooks`, `background`, `color`, `completion`, `config-toml`, `dotenv`, `format`, `help`, `interaction`, `logging`, `manifest`, `manpage`, `mcp`, `self-update`, `service`, `skills`, `suggestions`, `theme`, `verbose`, and `version`. A plugin with settings returns a settings builder (`Completion`, `Dotenv`, `Format`, `Help`, `Interaction`, `Logging`, `Manifest`, `Mcp`, `SelfUpdate`, `Service`, `Skills`, `Version`) that converts into a plugin in the list. `.plugin()` converts any of them but `Mcp` explicitly. A root with an action may declare arguments beside the Commands its plugins attach.

A plugin that defines extensions keeps their descriptors in its `extension` module behind a feature of its own (`help-extension`, `manifest-extension`, `mcp-extension`, `config-extension`, `completion-extension`, `skills-extension`), and a plugin that declares views keeps them in its `views` module (`help-views`, `version-views`, `format-views`). A crate that supplies values to a plugin's extensions, such as a plugin crate that adds help sections, turns on the extension feature alone, and the application that installs the plugin turns on the plugin.

## Help and version

### Help

Feature `help`; `help()`, with `.command(true)` and `.paging(true)`.

- **Operator:** `-h` prints the compact page of the routed Command and `--help` the extended one, under [the spellings the application gives the option](../../../docs/plugins/help.md#help-variants), then exits 0, even when the other inputs are missing or invalid. With `.command(true)`, `app help <command>` prints the extended page, and the hints name that Command once the application [removes the option](../../../docs/plugins/help.md#help-variants). With `.paging(true)`, a page that outgrows the terminal goes to the operator's pager. While the help option has a spelling, every usage failure of a run from the command line ends with `Run "<app> <path> --help" to see the usage.`, with the installed long spelling. Without one, the hint names the help Command when it is attached, and otherwise there is none.
- **Agent:** the hook restates each Command's details and examples under the manifest's collecting extension, so `--manifest` carries them.
- **Author:** `HELP_COMMAND` carries a Command's details (a Markdown subset), examples, section, and the order of its option and Command sections; `HELP_INPUT` and `HELP_ARGUMENT` carry an input's section and placeholder. A replacement help plugin marks its own option with `HelpInputFacts::opens_help()`, or its own Command with `HelpCommandFacts::opens_help()`, so the page's hints name it, and builds the view's data with `HelpPage::new`. Examples, details, and descriptions print as written, so write them with the names and letters you installed: after `help` is renamed `usage`, an example reads `report --usage`. `help::views::help_page` is the declared view to override when restyling the page.

### Version

Feature `version`; `version()`, with `.postfix(text)`.

- **Operator:** `-V` and `--version` print `<app> v<version>` and the postfix, then exit 0.
- **Author:** Set `.extended(true)` to include the channel, build, asset, installation method, runtime, and platform. See [extended version facts](../design/core-api.md#extended-version-facts).

## Output

### Formatter

Feature `format`; `format()`, with `.short(letter)`, and `.with_options(...)` to change their names, CLI exposure, short spellings, aliases, and extension values, or to remove either one.

- **Operator:** `--format <view>` on every Command that declares a result selects one of its views, such as `table` or `records`.
  Use `--fields` to select top-level keys in a formatter-provided JSON view, or use the hidden `--format` on a group root to select JSON or JSON Lines for failures. See [formatter options](../design/core-api.md#formatter-options).
- **Agent:** every result gains `json` (one JSON document) and `jsonl` (one JSON document per line) views with their media types, `application/json` and `application/jsonl`. Under either one, a failure is written to stderr as one line, `{"error":{"code":…,"exitCode":…,"message":…,"hints":[…]}}`, so a machine reads the outcome from the same stream it asked for.
- **Author:** `format::views::json::<D>()` and `format::views::jsonl::<D>()` are the views themselves, and `json_mapped(map)` and `jsonl_mapped(map)` reshape the data first. A Command lists one of them among its own views to choose its JSON shape.
  For a rows result, use `jsonl_rows()` to stream one JSON line per row or `jsonl_rows_mapped()` to reshape each row before writing it. See [formatter views](../design/core-api.md#formatter-views).

An application that already uses `--format` for something else gives the formatter's option another name. Import `WithOptions` and rename the option by the name the plugin declares:

```rust
use loomcli_core::{
    Application, Command, Context, NoInputs, Opt, RowViews, RowsResult, RunOptions, WithOptions,
};
use loomcli_plugins::format::format;
use loomcli_plugins::records::{RecordsConfig, records};
use loomcli_testing::{MockFields, mock_process};
use serde::Serialize;

#[derive(Serialize)]
struct Screening {
    screen: &'static str,
    start: &'static str,
}

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let shows = Command::new("shows")
        .description("List the screenings.")
        .option("format", Opt::string().description("Keep one film format."))
        .rows(RowViews::new().view("list", records(RecordsConfig::new("screen"))))
        .action(|context: Context<NoInputs, RowsResult<Screening>>| async move {
            context.out.results(vec![Screening { screen: "02", start: "17:10" }]).await
        });
    let reel = Application::new("reel")
        .plugins((format().with_options(|edits| {
            edits.named("format").rename("output");
        }),))
        .description("Plan a cinema's week.")
        .command(shows);

    let argv = ["shows", "--format", "35mm", "--output", "jsonl"];
    let process = mock_process(MockFields::new().argv(argv));
    reel.run(RunOptions::new().process(process.clone())).await;
    assert_eq!(process.stdout_text(), "{\"screen\":\"02\",\"start\":\"17:10\"}\n");
}
```

The new name holds on every Command and group, for the operator, the action, `invoke`, and each projection. `--fields` is renamed the same way, by `edits.named("fields")`, in an application where the formatter adds it to some Command. An edit can also replace or remove a short spelling and replace the alias lists, as `edits.named("format").rename("output").short('o').visible_aliases(["layout"])` does. `remove_short()` takes the letter away, and an empty list clears its aliases. The same setters change a fixed letter such as help's `-h`. Every plugin takes the same call, for its global options and the options of its own Commands too, under [editing a plugin's options](../../../docs/core/plugin-contract.md#editing-a-plugins-options). So an application with a `--config` of its own gives the configuration plugin's another name:

```rust
use loomcli_core::{Application, Context, Opt, RunOptions};
use loomcli_plugins::config::{ConfigurationSettings, configuration};
use loomcli_testing::{MockFields, mock_process};
use serde::Deserialize;

#[derive(Default, Deserialize)]
#[serde(default)]
struct Settings {
    title: Option<String>,
}

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let config = configuration::<Settings>(ConfigurationSettings::new(None));
    let provider = config.provider;
    let kit = Application::new("kit")
        .plugins([config.plugin.with_options(|edits| {
            edits.named("config").rename("settings");
        })])
        .uses([&provider])
        .global_option("config", Opt::string())
        .action(move |ctx: Context| {
            let provider = provider.clone();
            async move {
                let profile: Option<String> = ctx.option("config")?;
                let settings = ctx.provided(&provider)?;
                ctx.out.print(&format!("{profile:?} {:?}", settings.title)).await
            }
        });
    let process = mock_process(MockFields::new().argv(["--config", "ci"]));
    kit.run(RunOptions::new().process(process.clone())).await;
    assert_eq!(process.stdout_text(), "Some(\"ci\") None\n");
}
```

Each plugin's own code, its Commands' actions included, keeps reading the names it declares.

### Pack views

Features `table`, `records`, `list`, `heading`, `rule`, `prose`, `step`, and `box`. Each is a view value that installs nothing: `table(TableConfig)`, `records(RecordsConfig)`, `list(ListConfig)`, `heading(HeadingConfig)`, `rule()`, `prose()`, `step()`, and `boxed(BoxConfig)` (`box` is a Rust keyword). A result lists them among its views, or an action writes data through one with `out.render`. Each fits the destination: the table shrinks and wraps its columns to the terminal's width and falls back to records when even the narrowest columns do not fit, and every one prints plain text in a pipe. A semantic message can use a text view through `Message::new(text).view(&step())`. The output method still sets the destination and verbosity.

### Theme

Feature `theme`; `loom_theme(overrides)` installs the named Loom theme, and `theme(mapping)` a theme of the application's own. Either claims the one theme slot. Style tokens such as `primary` and `highlight` resolve through the installed theme, on the terminal's light or dark background.

### Color

Feature `color`; `color()`.

- **Operator:** `--color` and `--no-color` turn color on or off for one run, overriding `NO_COLOR`.

### Verbose

Feature `verbose`; `verbose()`.

- **Operator:** `-v` shows log events from `debug` through `error`. `-vv` adds `trace` events. `-q` hides `out.info` and `out.success` messages. `out.warn`, `out.error`, and the result always print.

### Background

Feature `background`; `background()`.

- **Operator:** `--background dark` or `--background light` states the terminal's background, so the theme picks its colors without asking the terminal.

### Plain

Feature `plain`; `plain()`.

- **Operator:** `--plain` turns off every redraw: progress prints plain start and end lines, and questions ask line by line. A nonempty `ACCESSIBLE` variable does the same, and core reads it even when the application leaves this plugin out.

### Localization

Feature `localization`. Use `localization().language(tag, books)` to install a phrasebook or a tuple of phrasebooks for one language.

- **Operator**. Loom matches phrasebooks against the first subtag of the run's canonical locale. The first nonempty value of `LC_ALL`, `LC_MESSAGES`, or `LANG` sets the locale unless the process handle supplies one. `LANG=de_AT.UTF-8` selects the `de` phrasebooks.
- **Author**. Supply translations for the packages whose sentences you want to localize. Loom uses the first installed phrasebook that supplies each sentence and falls back to English for missing translations. Machine-readable failure forms and log records keep the English text. Plain fallback failure reports use English, and declared descriptions keep their original wording.

#### Print a translation in your own view

A view that replaces one of Loom's reads its notes in English. Pass each through `localized_text`, with the data that holds it, to print it in the run's language. Without the call the view prints English, and nothing warns about it.

```rust
use loomcli_core::{RowView, ViewContext, escape_control_characters, localized_text, override_view};
use loomcli_plugins::skills::views::{SkillStatus, skill_status};

let brief = override_view(
	skill_status(),
	RowView::new(|row: &SkillStatus, _index: usize, context: &ViewContext| {
		let shown = |text: &str| context.style.escape(&escape_control_characters(text));
		let mut lines = format!("{}: {}\n", shown(&row.skill), row.state.as_str());
		for note in &row.notes {
			lines += &format!("  {}\n", shown(&localized_text(row, note, context)));
		}
		lines
	}),
);
# let _ = brief;
```

`service::views::service_install()` and `service_status()`, `agent_hooks::views::agent_hook_status()`, and a confirm question's `answer` in `loomcli_prompts::views::answered_line()` work the same way. A question's issue and hint are already translated.

#### Write a phrasebook

For each message module you want to translate, implement its generated trait in the package's `phrasebooks` module. Override a method for each translated sentence and return `Some` with the translation. The remaining methods default to `None`. Escape each value exactly as the English body does. A sentence in marked text, which is a `FatalError`'s, an output method's, or a hint, takes `escape(&escape_control_characters(value))`. The question in the prompts' `interaction_unavailable` is the author's marked text already, so it takes `escape_control_characters(value)` alone, which keeps its styles. A sentence in plain text, which is every other failure's or an issue, takes `escape_control_characters(value)` alone, because Loom escapes it whole. For a path or URL the English body frames with `nowrap`, use `nowrap(&escape(&escape_control_characters(value)))` with the public functions from `loomcli_core`. Preserve values that the English body repeats as written, such as a validator's issue sentence.

Collect modules from the same package into a phrasebook with `Phrasebook::new().module(…)`. Pass the phrasebook to `.language()` under the canonical language subtag, such as `de` for both `de-DE` and `de-AT`. To override a plugin's sentences, enable the feature for that plugin, such as `completion` for the path sentence below.

```rust
use std::path::Path;

use loomcli_core::{Application, Context, Opt, Phrasebook, RunOptions};
use loomcli_core::{escape, escape_control_characters, nowrap, phrasebooks};
use loomcli_plugins::completion::completion;
use loomcli_plugins::localization::localization;
use loomcli_testing::{MockFields, mock_process};

struct German;

impl phrasebooks::Failures for German {
	fn missing_value(&self, spelling: &str) -> Option<String> {
		let option = escape_control_characters(spelling);
		Some(format!("Die Option „{option}“ braucht einen Wert. Gib nach „{option}“ einen Wert an."))
	}
}

impl loomcli_plugins::phrasebooks::Completion for German {
	fn removed_file(&self, path: &Path) -> Option<String> {
		let path = nowrap(&escape(&escape_control_characters(&path.to_string_lossy())));
		Some(format!("Datei {path} entfernt."))
	}
}

let core_de = Phrasebook::new().module(phrasebooks::failures(German));
let plugins_de = Phrasebook::new().module(loomcli_plugins::phrasebooks::completion(German));
let notes = Application::new("notes")
	.plugins((completion(), localization().language("de", (core_de, plugins_de))))
	.option("title", Opt::string())
	.action(|_: Context| async { Ok(()) });

let process = mock_process(MockFields::new().argv(["--title"]).locale("de-AT"));
# let runtime = tokio::runtime::Builder::new_current_thread().build().unwrap();
let exit = runtime.block_on(notes.run(RunOptions::new().process(process.clone())));
assert_eq!(exit.get(), 2);
assert_eq!(
	process.stderr_text(),
	"notes: Die Option „--title“ braucht einen Wert. Gib nach „--title“ einen Wert an.\n"
);
#
# let home = std::env::temp_dir().join(format!("docs-check-completion-{}", std::process::id()));
# std::fs::create_dir_all(&home).unwrap();
# let home = home.canonicalize().unwrap();
# let data = home.join("data \u{e000}\u{e001}\u{e002}\u{e003}E000 path");
# let state = home.join("state");
# let run_completion = |verb| {
# 	let process = mock_process(
# 		MockFields::new()
# 			.argv(["completion", verb, "nu"])
# 			.locale("de-AT")
# 			.platform("linux")
# 			.cwd(&home)
# 			.home(&home)
# 			.env("XDG_DATA_HOME", data.to_str().unwrap())
# 			.env("XDG_STATE_HOME", state.to_str().unwrap()),
# 	);
# 	let exit = runtime.block_on(notes.run(RunOptions::new().process(process.clone())));
# 	assert_eq!(exit.get(), 0, "{}", process.stderr_text());
# 	process
# };
# run_completion("install");
# let path = data.join("nushell/vendor/autoload/notes.nu");
# assert!(path.is_file());
# let removed = run_completion("uninstall");
# assert!(!path.exists());
# std::fs::remove_dir_all(&home).unwrap();
# assert_eq!(removed.stdout_text(), "");
# assert_eq!(removed.stderr_text(), format!("ℹ Datei {} entfernt.\n", path.display()));
```

## Inputs

### Interaction

Feature `interaction`; `interaction()`, with `.env(variables)`.

- **Operator and agent:** `--no-input` turns questions off for one run: a question linked to an input answers from it or fails with the input's missing-input error, exit 2. `.env(["NOTES_INPUT"])` binds a variable, so `NOTES_INPUT=false` does the same for every run. A run asks only when stdin and stderr are both terminals and `CI` is unset, empty, or `false`, so a pipe, CI, and every MCP tool call ask nothing without the option.

### Configuration

Feature `config`; `configuration::<T>(ConfigurationSettings)` returns the plugin and a provider of the parsed file.

- **Operator:** the run reads one configuration file in JSON with comments or in a format the application opted in to with a reader: the one `--config <file>` names, else the one a variable names, else the first match of the file pattern from the working directory up to the project's root marker, then in the home and XDG folders. `--no-config` reads none. A value the type rejects is dropped and reported at `-v` by default. With strict enabled, covered values and unknown keys fail the run with exit code 2, as does an unusable file.
- **Author:** enable `config-toml` or `config-yaml` and pass the corresponding reader in `.formats()` to accept TOML or YAML. An option links to a key with `CONFIG_INPUT.value(ConfigInputFacts::path("minBytes"))`, so the file fills it below the command line and the environment. A Command that needs the whole file opts in to `config.provider` with `uses` and reads it with `context.provided(&config.provider)`. `ConfigOptions::config` and the directory option hold the path as the operator wrote it, so an action reads either as `Option<PathBuf>`.
- **Agent:** the manifest publishes the file's JSON Schema, which `ConfigurationSettings::new(schema)` supplies.

### Dotenv

Feature `dotenv`; `dotenv()`, with `.only(names)` or `.except(names)`, then `.plugin()`.

- **Operator:** before the inputs validate, the run imports variables the process has not set from `.env.<mode>.local`, `.env.local`, `.env.<mode>`, and `.env` in the working directory, the mode being `NODE_ENV`. A variable the environment holds always wins.

#### A library that reads the environment itself

An imported variable reaches Loom's inputs, `context.host.env`, and every program the run starts through the host. It does not reach the process environment, because writing that from a threaded program is unsound in Rust. A library that calls `std::env::var` inside itself therefore does not see a variable from `.env`, and neither does a program that library starts itself.

`context.host.env` is a plain map of the process's variables and the imported ones. Give the library the value it would have read through its own configuration, or the whole map when it accepts one. Passing a value does not change what `std::env` returns, so a library that takes a setting only from the process environment cannot be given an imported one.

```rust
use loomcli_core::{Application, Command, Context};
use loomcli_plugins::dotenv::dotenv;

/// Stands for a library's client that would read `HTTPS_PROXY` from the process environment.
struct Client {
    proxy: Option<String>,
}

let fetch = Command::new("fetch").action(|context: Context| async move {
    let client = Client {
        proxy: context.host.env.get("HTTPS_PROXY").cloned(),
    };
#   let _ = client.proxy;
    Ok(())
});

let notes = Application::new("notes")
    .plugins([dotenv().plugin()])
    .command(fetch);

loomcli_testing::assert_assembles(&notes);
```

### Suggestions

Feature `suggestions`; `suggestions()`.

- **Operator:** an unknown Command or option suggests the closest declared name in place of core's sentence:

  ```text
  $ jsonkit kyes -f doc.json
  jsonkit: Unknown command "kyes". Did you mean "keys"?
  Run "jsonkit --help" to see the usage.
  ```

### External commands

Enable the `external-commands` feature and install `external_commands()`.

When the first word of argv is an unknown Command, the plugin looks for an executable
named `<app>-<word>` on `PATH`. For example, `notes sync --all` runs `notes-sync` with
`--all` and uses its exit code. On Linux, if an executable script without a shebang fails
to start with `ENOEXEC`, the plugin runs it through `/bin/sh` with the same separate arguments. External commands take text arguments. A non-UTF-8 argument fails with exit 2 before the child starts.

```rust
use loomcli_core::{Application, Command, Context};
use loomcli_plugins::external_commands::external_commands;

let notes = Application::new("notes")
    .plugins([external_commands()])
    .command(Command::new("list").action(|_: Context| async { Ok(()) }));

loomcli_testing::assert_assembles(&notes);
```

## Projections for agents and tools

The [agents guide](agents.md) shows each of these with captured output.

### Manifest

Feature `manifest`; `manifest()`, with `.short(letter)`.

- **Agent:** `--manifest` prints the routed Command's machine-readable description as JSON: the application, the exit codes and their meanings, the encodings, the global options, the configuration schema, and the Command with its result, failures, details, examples, arguments, options, and children, each input with its JSON Schema.
- **Author:** `MANIFEST_COMMAND` is a collecting extension: the author, and other plugins such as help, add details, examples, and the failures a Command declares. `DeclaredFailure::of::<F>(meaning)` lists a failure class with its code and exit code.

### MCP

Feature `mcp`; `mcp()`, with `.authorize(hook)`, `.max_body_bytes(limit)`, and `.session_idle(interval)` for the HTTP server.

- **Agent:** `app mcp` serves every Command that carries an `MCP_COMMAND` value as a tool of a Model Context Protocol server over stdin and stdout. Each tool call runs the Command through `invoke`, renders the Command's piped view or the view its `MCP_COMMAND` value names, and its result answers as text; the output of that view, when it declares `application/json`, also answers as structured content when it is an object, or always under the per-request revision; and a failure answers with its failure form and exit code. The server speaks the per-request revision `2026-07-28` and the handshake revisions `2025-11-25` and `2025-06-18`.
  A client can set the time zone for one tool call by passing an IANA zone name in `params._meta` under `io.github.dbtlr.loomcli/timeZone`. See [MCP tool call time zones](../design/core-api.md#mcp-tool-call-time-zone).
- **Operator:** `app mcp --http <address>` serves the same tools over the protocol's streamable HTTP transport at `/mcp`. The address is a port such as `8080`, which listens on 127.0.0.1, or `host:port`. Port 0 takes any free port. The endpoint URL, such as `http://127.0.0.1:8080/mcp`, is the only line on stdout. A non-loopback bind first warns on stderr. The warning depends on whether the application installed an authorize hook.
  - Without a hook, for `0.0.0.0:8080`, it says “Serving at 0.0.0.0:8080, which other hosts can reach, with no authorize hook, so any host that reaches it can call the tools without credentials. Serve on 127.0.0.1, or put the server behind something that authenticates.”
  - With a hook, for `10.1.2.3:8080`, it says “Serving at 10.1.2.3:8080 over plain HTTP, so requests and their credentials cross the network unencrypted, where anyone on the path can read and replay them. Put TLS in front of the server, such as a reverse proxy that terminates it.”
- **Operator:** `app mcp install` registers the server with Claude Code and Codex through each agent's own CLI and records it in the installation record, `app mcp uninstall` removes the registration, and `app mcp config` prints a client configuration.
- **Author:** `mcp().authorize(|request: McpHttpRequest| async move { … })` judges each HTTP request from its headers. A `true` serves it, a `false` answers 401, and an `Err` answers 500 and is reported once the server stops. The hook compares credentials the author reads from their own sources: a comparison of a secret takes the same time whether or not the values match, and refuses an empty secret, as the example in the rustdoc of `authorize` does. `.max_body_bytes(limit)` sets the largest POST body the server reads, with a default of 4 MiB. `.session_idle(interval)` sets how long a handshake session may sit idle before it ends, with a default of 30 minutes. See [MCP over HTTP](../design/core-api.md#mcp-over-http).
- **Author:** `McpCommandFacts` sets a tool's annotations, its description, and with `.view(name)` the view every call renders, `MCP_INPUT` and `MCP_ARGUMENT` describe one input, an `MCP_INPUT` value also says [whether an agent may supply its option](agents.md#different-options-for-agents) or excludes it, and an `on_graph_built` check rejects a graph whose tools cannot be served, a view the result does not declare included.

### Completion

Feature `completion`; `completion()`, which returns the `Completion` settings builder.

- **Author:** an input declares a value hint through `completion::extension` (feature `completion-extension`): files, files with given extensions, directories, nothing, Commands for an argument, or `Values(name)` for values a named completer computes. `completion().completer(name, handler)` registers that completer, an async function of a `CompleterContext` (the word so far and the words already typed for each input) that returns the values to offer; a hint that names no registered completer is a build fault.
- **Operator:** `app completion bash`, `zsh`, `fish`, `nu`, and `powershell` print a completion script. `app completion install` installs the script for the login shell and adds a startup line when the shell needs one. Nushell 0.117 and later load the installed script from the vendor autoload folder. `update` and `uninstall` keep the script current or remove it.
- **How it works:** the Bash, Zsh, Fish, and PowerShell scripts are Cobra's, ported, and the Nushell script is Loom's own, speaking the same protocol. Each completion asks the application itself through the hidden `completion __complete -- <words>`, which reads the partial command line with the parser's own grammar, so a candidate never disagrees with the parser.

### Man pages

Feature `manpage`; `manpage()`.

- **Operator:** `app manpage generate --out <folder>` writes one roff page per Command an operator can find; `app manpage install` writes them to `~/.local/share/man/man1` and records them, and `update` and `uninstall` keep them current or remove them. A page reads the graph and the help facts, so one graph gives the same bytes on every host.

### Skills

Feature `skills`; `skills(list)`, with `.folder(path)` and `.embedded_folder(list)`, then `.plugin()`.

- **Agent:** `app skills install` writes the application's agent skills to the Claude folder and the shared agents folder, and `--project` to the repository root; `update` and `uninstall` keep them current or remove them. A skill's files are embedded in the binary with `SkillFile::embedded(path, include_bytes!(…))`.
  `app skills status` reports whether each skill is installed and up to date, and `--project` checks the repository's skills.
  On both commands, `--project -C <directory>` or `--project --directory <directory>` starts the search at the named directory, including Unix paths outside UTF-8. Status escapes non-Unicode bytes in the folder name and uses dollar-single-quotes with octal escapes for those bytes in a suggested Bash or Zsh command.
- **Author:** Use `Skills::select_commands` to choose which Command references a skill includes, or call `skills::command_references` to generate the Markdown from a built graph. `Skills::optional` leaves a skill out of an install that names none. See [skill Command references](../design/core-api.md#skills).

### Agent hooks

Feature `agent-hooks`; `agent_hooks(hooks)`, with a list of `AgentHook` values.

- **Operator:** `app hooks install` adds the application's own commands to the hooks Claude Code and Codex run at their events, such as the start of a session, in each agent's user-level file. `app hooks status` reports each one as `missing`, `current`, `stale`, or `modified` with what to do about it, and `app hooks uninstall` removes only what an install added. An install keeps every other byte of the agent's file and leaves a hook the operator changed. Codex runs a new hook only after the operator reviews it under `/hooks`.
- **Author:** `AgentHook::new(AgentHookEvent::Stop, ["save"])` runs `app save` at every occurrence of the event, and `AgentHook::matching(AgentHookFilteredEvent::SessionStart, "startup", ["guide", "--hook"])` at the ones the matcher selects. `UserPromptSubmit` and `Stop` are not filtered events, so a matcher there does not compile. `.timeout_seconds(n)` and `.status_message(text)` set the time limit and what the agent shows while the command runs. The commands work on Linux and macOS. See the [agent hooks reference](../../../docs/plugins/agent-hooks.md).

## Lifecycle

### Logging

Feature `logging`; `logging()`, with `.level(level)`, `.target(LogTarget::Stderr)`, `.file(name)`, `.max_bytes(n)`, `.keep(n)`, `.user(id)`, `.group(id)`, `.mode(bits)`, `.place(callback)`, and `.on_error(hook)`.

- **Operator:** each log event of the run, `info` and above by default, is appended as one JSON line to `<app>.jsonl` in the platform's log directory, rotated past 10,000,000 bytes with 5 copies kept, or written to stderr. The line holds the time, level, message, fields, application, run id, routed path, plugin, failure, and defect.
  By default, `<APP>_LOG_LEVEL` sets the minimum level for every file and `<APP>_LOG_FILE` changes the first file's path. For `my-tool`, the names are `MY_TOOL_LOG_LEVEL` and `MY_TOOL_LOG_FILE`. When the plugin records a runtime failure and adds a hint, the report includes `Read the log of this run in <path> (run <id>).`
- **Author:** `.destinations(list)` replaces the shorthand with file, console, or OpenTelemetry destinations, each with its own level. `.level_env(binding)` names or disables the variable that overrides file levels. `.file_env(binding)` names or disables the variable that overrides the first file's path. `.failure_hint(mode)` selects which failures point the operator to their log records. See the [logging plugin contract](../design/core-api.md#logging-plugin).
- **A system service:** the application's [system service](shipping.md#the-system-services-log) logs in a folder of its account's own in the platform's log folder, `/var/log/<app>/<account>/` on Linux, where that account and root alone can read the log.

#### Choose a file for each place

`.place(callback)` decides one file's location and protection where one setting does not suit every place the application runs. It receives a `LogPlaceContext` with `system`, `uid`, `home`, `env`, `platform`, and the `path` the other settings give, and returns a `LogPlaceChoices`. Its `.file(path)`, `.user(id)`, `.group(id)`, and `.mode(bits)` each replace the setting of that name, and its default keeps them all. The operator's `<APP>_LOG_FILE` still wins.

```rust
use loomcli_core::{Application, Context};
use loomcli_plugins::logging::{LogPlaceChoices, logging};

let notes = Application::new("notes")
    .plugins((logging().place(|place| {
        if place.system {
            LogPlaceChoices::new().file("/srv/notes/log/notes.jsonl").group(4).mode(0o640)
        } else {
            LogPlaceChoices::default()
        }
    }),))
    .description("Keep notes.")
    .action(|context: Context| async move { context.out.print("notes").await });
loomcli_testing::assert_assembles(&notes);
```

The plugin calls it at every log event, and the service plugin at `install` and `status`, so it gives the same answer for the same place. [One log for each place](../../../docs/plugins/logging.md#logging-plugin) states what each place gets.

#### Forward records to OpenTelemetry

Pass a logger from your OpenTelemetry provider to the destination closure. Configure the
provider's resource, exporters, and shutdown in your application. This example uses the
no-op logger from `opentelemetry` 0.33 with the `logs` feature. The Rust API's
`AnyValue` has no null variant, so the example leaves out an attribute whose value is null,
such as `loom.plugin` on a core event, and uses the string `"null"` for a null nested in an
array or an object, to keep array positions. Unsigned integers outside the signed 64-bit range
keep their decimal digits as strings.

```rust
use loomcli_core::{Application, Context, LogFields, LogLevel};
use loomcli_plugins::logging::{OpenTelemetryDestination, logging};
use opentelemetry::logs::{AnyValue, LogRecord, Logger, LoggerProvider, NoopLoggerProvider, Severity};
use serde_json::Value;

fn json_attribute(value: Value) -> AnyValue {
	match value {
		Value::Null => AnyValue::from("null"),
		Value::Bool(value) => AnyValue::from(value),
		Value::Number(value) => {
			if let Some(integer) = value.as_i64() {
				AnyValue::from(integer)
			} else if let Some(double) = value.as_f64().filter(|_| value.is_f64()) {
				AnyValue::from(double)
			} else {
				AnyValue::from(value.to_string())
			}
		}
		Value::String(value) => AnyValue::from(value),
		Value::Array(values) => values.into_iter().map(json_attribute).collect(),
		Value::Object(values) => values
			.into_iter()
			.map(|(key, value)| (key, json_attribute(value)))
			.collect(),
	}
}

fn destination(logger: impl Logger + Send + Sync + 'static) -> OpenTelemetryDestination {
	OpenTelemetryDestination::new(move |record| {
		let mut output = logger.create_log_record();
		output.set_timestamp(record.timestamp);
		output.set_severity_text(record.severity_text);
		let severity = match record.severity_number {
			1 => Some(Severity::Trace),
			5 => Some(Severity::Debug),
			9 => Some(Severity::Info),
			13 => Some(Severity::Warn),
			17 => Some(Severity::Error),
			21 => Some(Severity::Fatal),
			_ => None,
		};
		if let Some(severity) = severity {
			output.set_severity_number(severity);
		}
		output.set_body(AnyValue::from(record.body));
		output.add_attributes(
			record
				.attributes
				.into_iter()
				.filter(|(_, value)| !value.is_null())
				.map(|(key, value)| (key, json_attribute(value))),
		);
		logger.emit(output);
	})
}

let provider = NoopLoggerProvider::new();
let logger = provider.logger("notes");
let app = Application::new("notes")
	.plugins((logging().destinations((destination(logger).level(LogLevel::Debug),)),))
	.action(|ctx: Context| async move {
		ctx.log.info("Indexed {count} notes.", LogFields::new().field("count", 3));
		Ok(())
	});
# let runtime = tokio::runtime::Builder::new_current_thread().build().unwrap();
# let process = loomcli_testing::mock_process(loomcli_testing::MockFields::new());
# let exit = runtime.block_on(async {
#     app.run(loomcli_core::RunOptions::new().process(process)).await
# });
# assert_eq!(exit.get(), 0);
```

### Self-update

Feature `self-update`; `self_update()`, with `.after_replace(hook)`, `.notices(on)`, `.notice_env(variable)`, and `.transport(transport)`, then `.plugin()`. With feature `self-update-attestation`, which turns on `self-update`, `.attestation(workflow)` makes self-update verify a GitHub artifact attestation of the release asset before it downloads the asset. The [shipping guide](shipping.md#self-update) describes it, and its [Attestation](shipping.md#attestation) section the attestation.

### Service

Feature `service`. `service(label, run)` declares a service that runs one of the application's Commands, for the user or, when the application allows it, for a named account.

- **Author:** `.environment(callback)` writes the environment values returned by the callback, which reads the host, the options of the install, and the account, to the unit file only. `.system()` allows [a system service](shipping.md#a-system-service), and `.system_with(callback)` allows one with a callback that decides each install. `.output(path)` puts stdout and stderr on the same file in the unit. `.stop_timeout(milliseconds)` puts the manager's stop timeout in the unit. `.allow_root_install()` lets `install` as root write a user service into another user's home, which Loom refuses by default. `.installed(callback)` and `.status(callback)` add the application's own members to the results of `install` and `status`.
- **Operator:** `service status` shows an `output` row when the unit has an output file and one `log` row per file the logging plugin writes. When the logging plugin is installed but writes to no file, and the unit has no output file, one `log` row says where the service manager sends the console output: to journald under systemd, and nowhere under launchd.

See [the service plugin in the shipping guide](shipping.md#the-service-plugin).
