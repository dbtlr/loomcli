---
description: Release history of the Loom CLI crates for Rust, and migration instructions for breaking changes.
---

# Changelog

Release history starts with the first release of the crates, 0.21.0. Pending changes live in [.changes/](.changes/README.md), and the [release procedure](docs/maintaining/release.md) cuts and publishes them.

## v0.22.0 - 2026-12-24

The compiler reports much of what this release breaks, and each entry under Breaking Changes says what it does not. The changes below reach an application, its operators, or a script with no compile error, so check for them first:

- An unknown name in `--fields` is now a warning with exit 0, where it was exit 2. A script that relied on exit 2 reads the warning on stderr.
- A script that reads `details` from `service status --format json` no longer finds it. Read each member by its key.
- `service install` ends with a result on stdout, a headline such as `Installed com.acme.notes and started it (pid 4120).` and rows below it, in place of the line `Started <label> (pid <pid>).` on stderr. A script that parsed that line reads the new text, or runs `--format json` with the formatter installed.
- An application with the self-update plugin that Cargo installed from crates.io now asks `index.crates.io` for a newer version about once a day. An operator turns that off by setting `NO_UPDATE_NOTIFIER`.
- Code that reads a `date_time()` value, a `time()` value, or the configuration plugin's path option by name compiles with the old type, then fails at run time. Read `jiff` 1's `Timestamp`, `jiff` 1's `civil::Time`, and a `PathBuf`. A `date()` value is still a `String`.
- A test that writes `update.json` with a recent `checked` and expects no refresh must also set the mock's clock with `MockFields::now`.

### Breaking Changes

- Upgrade `jiff` from `0.2` to `1` across `loomcli-core`, `loomcli-plugins`, and `loomcli-validators`, so `date_time()` outputs `jiff 1`'s `jiff::Timestamp` and `time()` outputs `jiff 1`'s `jiff::civil::Time`.

### Migration

**Affected surface.** No compile error on dynamic reads: `Context::argument`, `Context::option`, `MiddlewareContext::option`, and `InputValues::option`/`InputValues::argument` (including `ProviderContext.options`) calls requesting `Option<jiff::Timestamp>`, `Option<jiff::civil::Time>`, or `Vec<...>` from `jiff 0.2` satisfy `FromInputValue` at compile time and fail at run time with an `input-read` fault when a temporal value is stored because the validators store `jiff 1` values (omitted optional inputs return `None` and empty repeatable inputs return an empty vector without checking the element type). The Rust compiler reports every `#[derive(Inputs)]` declaration and direct use that passes `loomcli_validators::date_time()` (`jiff::Timestamp`) or `loomcli_validators::time()` (`jiff::civil::Time`) to `jiff 0.2` APIs.

**Why.** The workspace previously compiled both `jiff 0.2` and `jiff 1` (required by the Sigstore crates in `loomcli-plugins`'s `self-update-attestation` feature). Unifying on `jiff 1` aligns the public temporal types with the stable 1.x release and removes duplicate compilation.

**Before and after.**

Before, in the application's `Cargo.toml`:

```toml
[dependencies]
jiff = "0.2"
```

After:

```toml
[dependencies]
jiff = "1"
```

**Steps.**

1. Update the application's `jiff` dependency in `Cargo.toml` from `0.2` to `1`.
2. Update any application code affected by `jiff 1` API changes where `date_time()` or `time()` outputs are used.

**Validation.** Run `cargo check --all-targets` and `cargo test` in the application workspace to confirm all `jiff::Timestamp` and `jiff::civil::Time` uses compile and pass.

- Change `ConfigOptions::config` to `Option<PathBuf>` and read the configuration plugin's directory option as a `PathBuf`, so `--config`, the directory option, and the configuration variable open the file their native bytes name. A `--config` path outside UTF-8 no longer fails with `Supply valid UTF-8 text.`, and messages show each such byte as `\xFF`.

### Migration

**Affected surface.** The compiler reports each use of `loomcli_plugins::config::ConfigOptions::config` as a `String`. It reports nothing for a read by name: `option::<Option<String>>("config")`, and the same call for the option `DirectoryOption::new(name)` declares, on a `Context`, a `MiddlewareContext`, `InputValues`, or `ProviderContext::options`, and a `String` field of either name in a `#[derive(Inputs)]` struct read through `globals::<G>()`, compile and fail at run time with an `input-read` fault when the operator gives the option.

**Why.** A Unix path can hold bytes outside UTF-8, which a `String` cannot. The value is still the path as the operator wrote it, and a relative one still resolves against `host.cwd`.

**Before and after.**

```rust
let config: Option<String> = context.option("config")?;
let project: Option<String> = context.option("project")?;
```

```rust
let config: Option<PathBuf> = context.option("config")?;
let project: Option<PathBuf> = context.option("project")?;
```

**Steps.**

1. Search for reads of the `config` option and of the directory option's name, and for struct fields that hold either, and change each `String` to `std::path::PathBuf`.
2. Pass the path to file system calls directly. To print it, pass `loomcli_core::escape_control_characters(&loomcli_core::inputs::display_word(path.as_os_str()))` through `context.style.escape`.

**Validation.** Run `cargo check --all-targets`, then run each Command that reads one of these options with the option given, such as `notes --config notes.json list`.

- Add `CargoPackage::version`, the version Cargo recorded for the running binary's crate, and take it as the third argument of `Installation::cargo`. The JSON of a Cargo installation in `host.release` gains the member too, between `name` and `source`.

### Migration

**Affected surface.** Calls to `Installation::cargo`, which are usually in tests that supply release facts. The compiler reports each one.

**Why.** The update notice of an application installed with Cargo compares the version Cargo recorded with the newest one on crates.io.

**Before and after.**

```rust
Installation::cargo("/home/me/.cargo/bin/notes", "notes-cli", source)
```

```rust
Installation::cargo("/home/me/.cargo/bin/notes", "notes-cli", "1.5.0", source)
```

**Steps.**

1. Pass the crate's installed version between its name and its source in each call.

**Validation.** Run `cargo check --all-targets`.

- Remove `Service::probe`, the `details` field of `ServiceStatus`, and the types `ProbeContext`, `ProbeRows`, `ServiceDetail`, and `ServiceState`. The new `Service::status` replaces them, as `Service::installed` does for `service install`. Its callback receives a `StatusContext` with the result, host, signal, log, and `invoke` once status has built its result for an installed unit, and returns a JSON map of the author's own members, which status adds after Loom's. A name a `ServiceStatus` member takes is dropped at run time, so Loom's value stands. String, number, and boolean members print as rows of the text view, now below the `note` rows, and an object, an array, or `null` appears in JSON alone. An `Err` fails status with no report.
- Add the declared view `service_status()`, identity `@loomcli/plugins/service/status`, to `loomcli_plugins::service::views`, so an application replaces the text of `service status` with `override_view(service_status(), …)`. Status now sends a `ServiceStatusResult`, which holds Loom's members in `status` and the author's in `extras`. Add the types `StatusContext`, `StatusMembers`, and `ServiceStatusResult`.

### Migration

**Affected surface.** The compiler reports each call of `.probe(…)`, each use of a removed type, and each read of `details`. It reports nothing for a script that reads `details` from `service status --format json`, which finds no such member, or for a name `ServiceStatus` takes in the returned map, which is dropped.

**Why.** `probe` returned rows, and `installed` returns a map. One shape now serves both results, and a member can hold any JSON value instead of text alone.

**Before and after.** A row's `name` is now the member's key, and its `value` the member's value.

```rust
service("com.acme.notes", ["serve"]).probe(|probe| {
    Box::pin(async move {
        let health = if probe.state.running { "ok" } else { "down" };
        Ok(vec![ServiceDetail::new("health", health)])
    })
})
```

```rust
service("com.acme.notes", ["serve"]).status(|status| {
    Box::pin(async move {
        let health = if status.result.running { "ok" } else { "down" };
        Ok(serde_json::Map::from_iter([("health".to_owned(), json!(health))]))
    })
})
```

**Steps.**

1. Add `serde_json = "1"` to the application's dependencies when it is not there, because the callback returns a `serde_json::Map`.
2. Rename each `.probe(…)` on the service settings to `.status(…)`.
3. Read `result` in place of `state`. It holds the same members, and `output` and `logs`.
4. Return a `serde_json::Map` in place of the rows, one member per row. Rename a row that takes a name the status JSON already uses, such as `state`. Give rows that share a name one key each.
5. Replace `ProbeContext` with `StatusContext`, `ProbeRows` with `StatusMembers`, and `ServiceState` with `ServiceStatus`.
6. Change each script that reads `details` from the JSON to read the member by its key. To keep the old list for such a script, also return it as `details`, a name Loom does not reserve: `("details".to_owned(), json!([{ "name": "health", "value": "ok" }]))`. Status does not call the callback for a unit that is not installed, so there the script finds no `details`, where it found an empty list before.

**Validation.** Run `cargo check --all-targets`, then `service status` and `service status --format json` with the service installed, and check that each former row appears.

- Change the self-update plugin's update notices to read the run's clock, `Host::now`, so a test that sets `MockFields::now` decides when a check was made and whether it is still fresh. An application's own runs are unchanged, because the process's clock is the system clock.

### Migration

**Affected surface.** Tests that run an application with `self_update()` on `mock_process`, write `update.json` with a recent `checked`, and expect no refresh. They still compile, and then fail.

**Why.** The notices read the system clock, so a test could not choose when a check was due. A mock's clock stands at the Unix epoch unless the test sets it, which puts a recent `checked` in the future, and a check dated in the future is not fresh.

**Before and after.**

```rust
mock_process(MockFields::new().argv(["add"]))
```

```rust
mock_process(MockFields::new().argv(["add"]).now(SystemTime::now()))
```

**Steps.**

1. Add `.now(…)` to the mock of each test that writes `update.json`, with the time its `checked` is measured from.

**Validation.** Run `cargo test`.

### Features

- Add `ResultViews::declared(name, view)`, which puts a `DeclaredView<V>` in a value result's views, and accept a `DeclaredView<[R]>` or a `DeclaredRowView<R>` in `RowViews::view`, through the new `RowViewEntry::DeclaredWhole` and `RowViewEntry::DeclaredRow`. A declared view in a result resolves through the run's overrides, the Application's first, then each plugin's in installation order, then its default, as it does under `out.render`, so `Application::overrides` and `override_view` now reach a result's presentation. A bare view, every pack view and the formatter's `json()` included, still renders its own function, so a result that names only bare views prints the same bytes. See [view overrides](../docs/core/views.md).

- Change `service install` to send a typed result, `ServiceInstallResult`, on stdout, with the views `text` (the default) and `json`. Its members are `label`, `unit`, `manager`, `written`, `start` (`now` or `at-login`), `running`, `pid` when known, `session` when known, `notes`, `output`, `logs`, and `statusCommand`. The text view prints a headline such as `Installed com.acme.notes and started it (pid 4120).`, then the rows `unit`, `output`, `log`, `note`, and `next`. Install's final line moves from stderr to stdout: the `Started <label> (pid <pid>).` line that install printed through `out.success` is replaced by this result. A script that read that line from stderr reads the result from stdout, or runs `--format json` with the formatter installed. The `Wrote`, `is unchanged`, `Removed`, and `Kept` lines stay on stderr, and a start that fails its window still fails with no result.
- Add `Service::installed`, a callback that receives an `InstalledContext` with the result, host, signal, log, and `invoke` once install has built its result, and returns a JSON map of the author's own members, which install adds after Loom's. A name a `ServiceInstall` member takes is dropped at run time, so Loom's value stands. String, number, and boolean members print as rows of the text view, and every member appears in JSON. An `Err` fails install with the unit left installed and no result sent.
- Add `loomcli_plugins::service::views`, which exports the declared view `service_install()`, identity `@loomcli/plugins/service/install`, and the types it reads, so an application replaces install's text with `override_view(service_install(), …)`.
- Add `session` to `ServiceStatus`: a `ServiceSession` with `logged_in` and `lingering`, spelled `loggedIn` and `lingering` in JSON, when the session read answered for an installed unit. On Linux, status and install read it with `loginctl show-user <uid> --property=State,Linger`, so the `-v` line names `State,Linger`. Add the types `ServiceSession`, `ServiceInstall`, `ServiceInstallResult`, `ServiceManager`, `ServiceStart`, `InstalledContext`, and `InstalledMembers`.

- Add `ProcessHandle::wait` and `Host::wait`, which wait through the run's process handle. `Host::wait` ends early with the cancellation when the `RunSignal` its caller passes is cancelled, and runs its full length when passed `None`; `ProcessHandle::wait` takes no signal, and dropping its future cancels it. A test's `mock_process` records each wait, readable through `MockProcess::waited`, and ends it at once unless `MockFields::waits(Waits::Real)` asks for a real sleep. The service plugin's start window and launchd unload poll now wait through the host, so a test on `mock_process` spends no real time in them.

- Add `Host::env_os`, which returns a variable's exact value, including bytes outside UTF-8 that `Host::env` replaces. A `ProcessHandle` supplies those values through the new `native_env` method, which defaults to none; a handle that wraps another and passes on its `env` should pass on `native_env` too. `MockFields::env_os` sets a native value in a test.
- Add `DirectoryFacts::env_os`, which returns a variable's exact value as `Host::env_os` does, `DirectoryFacts::with_native_env`, which adds such values to facts built with `new`, and `DirectoryFacts::from(&LogDestination)`, which carries them into a log hook.

- Add update notices for an application installed with `cargo install`. An application with the self-update plugin that Cargo installed from crates.io, through `cargo install` or `cargo-binstall`, now looks for a newer version in the crates.io index and names the command that installs it, such as `cargo install notes-cli@1.5.1`. The author passes nothing, and the build needs no release facts. A `cargo-binstall` copy looked at GitHub releases before, which could announce a version that crates.io did not have yet. Script and Homebrew installations still look at GitHub releases.

- Add the `agent-hooks` feature to `loomcli-plugins`, a plugin that adds an application's own commands to the hooks Claude Code and Codex run at their events, such as the start of a session. `agent_hooks::agent_hooks(hooks)` takes a list of `AgentHook` values, each an event, the argument words to run, and optionally a matcher, a time limit, and a status message, and contributes three Commands:
  - `hooks install` adds one entry for each event and matcher to each agent's user-level file, `settings.json` for Claude Code and `hooks.json` for Codex, keeps every other byte of the file, and records what it added. A second run updates an entry this version writes differently and leaves one the operator changed.
  - `hooks status` reports each entry at each agent as `missing`, `current`, `stale`, or `modified`, with what to do about it.
  - `hooks uninstall` removes only the entries an install recorded.

  Each Command sends typed rows, so `--format json` works with the formatter installed. Codex runs a new hook only after the operator reviews it, which `install` and `status` say. The Commands work on Linux and macOS. See the [agent hooks reference](../docs/plugins/agent-hooks.md).

### Fixes

- Fix `service install` on macOS for an account with no login session, such as one reached over SSH. Install used to write and record the launchd agent, then fail at `launchctl enable` with exit 125, or 112 on newer macOS. It now reads `launchctl print gui/<uid>` first. When that read exits 112, 113, or 125, install keeps the agent written and recorded, runs no `enable` or `bootstrap`, and succeeds, reporting that the service starts at the next login. An agent disabled earlier stays disabled until an install with a session enables it. See [the service plugin](../docs/plugins/service.md#the-install-result).
- Fix `service stop` and `service uninstall` on macOS with no login session: `bootout` and `print` answering 112 or 125 now read as not loaded instead of failing.
- Change `service start` and `service restart` on macOS with no login session to fail with `<label> cannot start because there is no login session. Log in to start it.`, or `cannot restart`, instead of a raw `launchctl` exit code. Both now read `launchctl print gui/<uid>` first, so `-v` shows one more `Ran` line.
- Change `service status` on macOS to read a domain that answers 112 or 125 as no login session, which adds the no-session note, and an agent that answers 112 or 125 as not loaded. An installed agent waiting for the next login reads `not loaded, starts at next login`, and `--check` fails with `<label> is not loaded because there is no login session. Log in to start it.`

- Fix the MCP plugin's `tools/list`, which dropped a validator's own published `default` from each item of a multiple option, a variadic argument, or an option with an arity when the declared integer or number default could not be converted. The property still publishes no default of its own, and each item keeps the validator's.

- Change `loomcli-derive` to build on syn 3, so a workspace that depends on it no longer compiles syn 2 for it.

- Fix the MCP plugin's `tools/list`, which published a single declared default on a multiple option or a variadic argument, such as `.multiple().default("json")`, as a bare string that did not match the property's array type. It now publishes the one-item list the action receives, `["json"]`.

- Fix help pages, man pages, and command references to print no `default: true` fact for a Boolean option with negative polarity, such as `--no-input`, where it read as though the negation were on. The option's other facts, its value at run time, the manifest, and graph inspection are unchanged.

- Fix first-party messages that read a private-use character, U+E000 to U+E003, in an operator's value as styling. A log-level variable that held a padding frame could abort the run with a failed allocation, and a value such as `EDITOR`, a shell's answer, an agent's output, or a `.env` name could pad, move, or drop text in a warning, a failure, or a hint of `loomcli-plugins` and `loomcli-prompts`. It now prints as it is, and so do the startup line `completion install` prints and the `MANPATH` line `manpage install` prints. A phrasebook that translates a `FatalError`'s sentence, a notice, or a hint should escape each value with `escape(&escape_control_characters(value))`, except the question in the prompts' `interaction_unavailable`, which can carry the author's styles and takes `escape_control_characters` alone.
- Fix Backspace, Ctrl-U, and Ctrl-W in a question asked line by line, which erased five cells for one such character and took text before it off the screen. Each now erases the one cell the character took.

- Fix an option bound to an environment variable whose value is outside UTF-8. A path or content option opens the file the variable's bytes name, where it could open another file whose name holds U+FFFD, and an option that takes text fails with exit code 2, such as `Option "--title" (from NOTES_TITLE): Supply valid UTF-8 text.`.
- Fix the logging plugin's file variable, such as `NOTES_LOG_FILE`, whose value is outside UTF-8. The plugin appends to and rotates the file the variable's bytes name, and `service status` looks for it, where each could use another file whose name holds U+FFFD. Messages show each such byte as `\xFF`. A level variable outside UTF-8 is rejected with the usual warning.

- Fix `--fields` failing a run whose action had already finished. The formatter can read a result's fields only once the action emits it, so an unknown field ended a Command that had already written with exit 2, and a retry repeated the write.
  - A field the output does not hold is now a warning on stderr. The run prints the named fields the output does hold and exits 0.
  - A result that is not an object or an array, such as `null` or a string, is printed unchanged with a warning, and the run exits 0. In an array, each object keeps the named fields, and any other element is printed unchanged with the same warning.
  - `--fields` under a view it does not apply to, and an empty field name, still exit 2 before the action runs. A script that read exit 2 to detect an unknown field now reads the warning on stderr, or the missing key.
  - The `Format` phrasebook's `unknown_fields` and `fields_need_objects` sentences are reworded and are now marked text, so a translation escapes each value with `escape(&escape_control_characters(value))`. `unknown_fields` no longer covers an output that holds no fields, which is now `no_fields_held`. `unknown_row_fields` and `no_row_fields_held` are new.

- Fix content inputs on macOS that name `/dev/stdin`, a `/dev/fd` path, or a symlink to one while another process looks up the same descriptor number. A command-line call no longer fails at random on an open descriptor, and a call by name, such as an MCP tool call, always rejects the process's own stdin when it is a pipe or a device.
- Fix a call by name that names the process's own stdin pipe or device while the process is at its open-file limit, such as a busy `mcp --http` server. The call is rejected there too.
- Fix a content input on macOS that names a closed descriptor, such as `/dev/fd/9`, to fail with exit code 2 instead of 1.

- Fix the MCP plugin's `tools/list` for a Boolean option with negative polarity, whose description read as what sending `true` does. The description now opens with the value to send, so `--no-hooks` described as `Skip hooks.` lists `hooks` as `Send false for this: Skip hooks.`. A description set for the tool is published as written, and the calls a tool accepts are unchanged.

- Fix `skills install` and `manpage install` for a home folder whose path is not UTF-8. Their failure now says to use a folder whose path is UTF-8.

- Fix the sentence `service install` prints when permissions stop it from creating the output folder. It now asks the operator to make the location writable and searchable, because a folder that can be written but not searched fails the same way.

- Fix the folders Loom locates from an environment variable whose value is outside UTF-8, where it could read, change, or remove files in another folder whose name holds U+FFFD. This covers `HOME`, `TMPDIR`, `XDG_STATE_HOME`, `XDG_CACHE_HOME`, `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `ZDOTDIR`, `CLAUDE_CONFIG_DIR`, `CARGO_HOME`, and `CARGO_INSTALL_ROOT`. An install that would record a path in such a folder now fails, says to use a folder whose path is UTF-8, and changes nothing. A service unit is the exception: with `HOME` outside UTF-8, it still names the U+FFFD folder. An installation that an earlier release wrote to the U+FFFD folder is not found under the variable's own folder.
- Fix a child program's environment on the real process handle: a variable with a value outside UTF-8 that is passed on unchanged now arrives with its exact bytes, not with U+FFFD. This covers the refresh of an update notice and of installed files after a self-update.
- Change an editor question to fail before it writes a file or starts the editor when `TMPDIR` is outside UTF-8, because the editor receives the file's path as text. The error names the code `EILSEQ` and says to set `TMPDIR` to a folder you can write to.

## v0.21.0 - 2026-12-15

### Features

- Add Loom CLI for Rust, the first release of the Rust implementation of Loom CLI, at the shared feature set of 0.21. An author declares an Application and its Commands once, with typed inputs and declared results, and installs plugins that serve people, agents, and automation from that one command graph: help pages, a machine-readable manifest, structured output and failures, MCP tools that answer what each Command prints or the view it names for MCP, and shell completion. What an operator or an agent reads matches the TypeScript implementation byte for byte, except the differences [the deviations register](docs/deviations.md) lists. [The Rust README](README.md) shows a complete application, and [the author guides](docs/guide/application.md) document the framework.
- Add eight crates, each at 0.21.0:
  - `loomcli-core`: Applications and Commands, typed inputs through `#[derive(Inputs)]` and the builder, validation, the run, output and views, failures, the plugin contract, providers, and the host. It re-exports `loomcli-derive` and `loomcli-style`, so an application depends on neither.
  - `loomcli-plugins`: every first-party plugin and the pack views, one Cargo feature each and no default features, so an application compiles only the plugins it installs.
  - `loomcli-validators`: the validator catalog, such as `integer`, `url`, `path`, and `duration`, with `create_validator` and `pipe`.
  - `loomcli-prompts`: questions and progress lines for an action.
  - `loomcli-testing`: the assembly check, the mock process, and the context builders for an application's tests.
  - `loomcli-mcp`: the Model Context Protocol server over stdio and streamable HTTP that the MCP plugin serves through.
  - `loomcli-derive` and `loomcli-style`: the procedural macros and the style module that `loomcli-core` re-exports.
- Add a Rust application's toolchain through `loom` 0.21.0 or later, which serves a Rust package through its Rust adapter: `loom init --language rust` scaffolds an application that depends on `loomcli-core` and tests with `loomcli-testing`, and writes the Rust authoring skill, `loom-rust`, which teaches a coding agent how an application on these crates fits together, and `loom build`, `loom changelog`, `loom docs`, `loom skills export`, the installer script, and the Homebrew formula act on it as [Shipping](docs/guide/shipping.md) describes.

- Read supplied globals and a plugin’s own attached options with [`MiddlewareContext::routing_option`](docs/guide/writing-a-plugin.md#options-on-an-unknown-command). The formatter now honors `--format json` and `--format jsonl` on either side of an unknown command and writes one error line to stderr.

- Add [`Plugin::on_unknown_option`](docs/guide/writing-a-plugin.md#handling-an-unknown-long-option) so an application can handle or remap an unmatched long spelling after declared options and aliases take precedence.
