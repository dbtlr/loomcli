---
description: Release history of the Loom CLI crates for Rust, and migration instructions for breaking changes.
---

# Changelog

Release history starts with the first release of the crates, 0.21.0. Pending changes live in [.changes/](.changes/README.md), and the [release procedure](docs/maintaining/release.md) cuts and publishes them.

## v0.23.0 - 2026-12-27

This release lets an application install a system service, one that starts at boot and runs as a named account, on Linux and macOS, and gives that service a log of its own when the logging plugin writes to a file. The changes below reach an application, its operators, or a script with no compile error, so check for them first:

- `service install` as root in another user's home, as under `sudo` on macOS, exits 1. Remove `sudo` from scripts and instructions that install a user service.
- An option that a Command does not take is often a `MisplacedOptionError` with the code `misplaced-option` now, where it was an `UnknownOptionError` with the code `unknown-option`, and in a few cases the reverse. A hook, a view, a test, or a script that matches one of them matches both. The exit code is still 2.
- An `installed` or `status` callback of `service(…)` whose map holds a member named `account` loses it. Rename the member.
- Under a phrasebook, `answered_line()` prints `yes` or `no` untranslated for an `AnsweredLine` that an application builds with `AnsweredLine::new`. In a replaced view, change a clone of the line the view received.
- A run as root creates nothing when the log file is a link to a file that does not exist, and the record is lost. Create the file first, as the user who should own it.
- A log file that is a link now rotates where the link leads. The copies sit beside the linked file and take its name, where they sat beside the link. Point a script that collects them at that folder, and give the account that runs the application write access to it. Without that access the file grows past its size limit, and only an application that sets `on_error` hears of it.
- On macOS, a log file that an earlier release left to root after a run under `sudo` stays root's, and the user's own runs keep losing their records. Give it back once with `sudo chown -R "$(id -u):$(id -g)" ~/Library/Logs/<app>`. New files belong to the user.
- `hooks install`, `mcp install`, `mcp config`, and `service install` exit 1 when the program's path is outside UTF-8, and a run with the dotenv plugin exits 1 when a value refers to a variable outside UTF-8. They used text that named another file.

The compiler reports each callback passed to `service(…).environment(…)`, which now takes a second parameter.

### Breaking Changes

- Change the error for an option a Command does not take when the nearest Command above it that declares the option has a Command to name. It now names the Commands that take it, whether the option comes before or after the Command's name. With `--vault` on the group `vault` and on `vault status`, both `norn vault --vault x list` and `norn vault list --vault x` print `Command "vault list" does not take "--vault". Commands that take it: vault status.` Both printed the unknown-option error before. The failure is a `MisplacedOptionError` with the code `misplaced-option`, where it was an `UnknownOptionError` with the code `unknown-option`. The exit code is still 2. See [An option the routed Command does not take](../docs/core/commands.md#an-option-the-routed-command-does-not-take).
- Name only the Commands that take the option in the sentence for an option typed before its Command's name. A group that declares an option only to carry it to a child, and a Command that hides the option, are no longer named, because supplying the option after such a group's name fails again. With `--vault` on the group `vault` and on `vault status`, `norn --vault x` prints `Option "--vault" belongs to command "vault status". Supply it after "vault status".`, where it also named `vault`. When no Command below takes the option, and no Command above gives the error a Command to name, the failure is an `UnknownOptionError` with the code `unknown-option`, where it was a `MisplacedOptionError` with the code `misplaced-option`. When a Command above does, the failure is still a `MisplacedOptionError`, now in the form that says the routed Command does not take the option. The exit code is still 2, and an unknown-option hook hears the same options as before.
- Add `MisplacedOptionError::not_taken`, which builds this form, and `MisplacedOptionError::command()`, which returns the path of the routed Command that does not take the option, or `None` when the option belongs to the Commands named. An empty path in `commands()` is the root.
- Add the sentence `option_not_taken` to the `failures` module of core's phrasebook.

### Migration

**Affected surface.** No compile error: behavior changes at run time. The surface is a failure view, an `on_failure` hook, a test, or a script that matches `UnknownOptionError` or the code `unknown-option` for an option that a Command above the routed one declares, when the error can name a Command that takes it. With the formatter installed, that includes `--format` on a Command that declares no result, when the nearest Command above it that declares `--format` can name a Command with one.

It is also one that reads `commands()`, or matches the sentence, for an option that a group, or a Command that hides it, declares below the routed Command, whether or not another Command takes the option. When the error is left with no Command to name, it is also one that matches `MisplacedOptionError` or the code `misplaced-option`.

**Why.** The error can name the Commands that take the option, and those Commands are what `MisplacedOptionError` carries.

**Before and after.**

Before, a hook heard the option as unknown:

```rust
failure.is::<UnknownOptionError>()
```

After, it matches both classes:

```rust
failure.is::<UnknownOptionError>() || failure.is::<MisplacedOptionError>()
```

**Steps.**

1. Find each use of `UnknownOptionError` and `MisplacedOptionError`, and of the codes `unknown-option` and `misplaced-option`.
2. Where it must also cover an option that a Command above the routed one declares, match `MisplacedOptionError` or `misplaced-option` too.
3. Remove a hook or a view that named the Commands itself, because core's sentence now does.
4. In a view for `MisplacedOptionError`, read `command()` to tell the two forms apart, and handle an empty path in `commands()`.
5. Where code expects `MisplacedOptionError` or `misplaced-option` for an option that no Command below takes, match `UnknownOptionError` or `unknown-option` too, which is the failure when the error has no Command to name.
6. Where code expects `commands()` or the sentence to name a group that only carries the option, or a Command that hides it, expect only the Commands that take the option.

**Validation.** Run the application's tests. Then give a Command an option that only the Command above it and a sibling declare, and check that the error names the sibling. Also supply, before any Command's name, an option that the root does not declare and that a group carries to one of its Commands, and check that the error names that Command and not the group.

- Change the answered line of a confirm question to translate only the answer the question gave. Under a phrasebook, `answered_line()` printed the translation for any `AnsweredLine` whose kind is `Confirm` and whose answer is `yes` or `no`. It now prints that word as written for an `AnsweredLine` an application builds with `AnsweredLine::new`. A clone of a question's own line keeps its translation. See [Localization](docs/design/core-api.md#14-localization).

### Migration

**Affected surface.** No compile error: the text changes at run time. The surface is an application whose phrasebook for `loomcli-prompts` answers `yes_answer` or `no_answer`, and that renders an `AnsweredLine` it built with `AnsweredLine::new`, the kind `Confirm`, and the answer `yes` or `no` through `answered_line()`, whether it draws the line or renders it inside a replacement view. English output is unchanged.

**Why.** The translation now comes from the phrase the question's own line carries, which `localized_text` reads, and no longer from matching the words `yes` and `no`. A line built with `AnsweredLine::new` carries no phrase.

**Before and after.**

Before, a replacement built a new line, and Loom's view translated its answer:

```rust
View::new(|data: &AnsweredLine, context: &ViewContext| {
    let mut line = AnsweredLine::new(format!("[setup] {}", data.message), data.answer.clone());
    line.kind = data.kind;
    line.lines = data.lines;
    answered_line().render(&line, context)
})
```

After, it changes a clone, which keeps the phrase:

```rust
View::new(|data: &AnsweredLine, context: &ViewContext| {
    let mut line = data.clone();
    line.message = format!("[setup] {}", data.message);
    answered_line().render(&line, context)
})
```

Before, an application drew a line of its own:

```rust
let sure = AnsweredLine::new("Sure?", Some("yes".to_owned())).kind(QuestionKind::Confirm);
context.out.draw(&sure, &answered_line()).await?;
```

After, a view of its own gives the line the word to show, where `messages::YES` is a phrase of the application's own message module:

```rust
let sure = AnsweredLine::new("Sure?", Some("yes".to_owned())).kind(QuestionKind::Confirm);
let translated = View::new(|data: &AnsweredLine, context: &ViewContext| {
    let mut line = data.clone();
    line.answer = Some(context.localize(&messages::YES));
    answered_line().render(&line, context)
});
context.out.draw(&sure, &translated).await?;
```

**Steps.**

1. Find each `AnsweredLine::new` whose line has the kind `Confirm`.
2. In a replacement of `answered_line()`, clone the line the view received and change the clone's fields.
3. For a line of the application's own, give the answer the word to show, through a phrase and phrasebook entry of its own when it must follow the run's language.

**Validation.** Run the application with `MockFields::new().locale("de-DE")`, or the language of your phrasebook, with the phrasebook installed. Answer a confirm question, and check that each answered line prints the translated word.

- Add system services to the service plugin. `service(label, run).system()` lets an operator install a service that starts at boot, runs as a named account, and needs nobody logged in, with `sudo notes service install --system --account svc`: a systemd system unit on Linux and a launchd daemon on macOS. The other `service` Commands reach it with `--system`. Without the setting, no Command, option, or message changes. See [A system service](docs/guide/shipping.md#a-system-service).
  - `.system_with(callback)` allows one with a callback that decides each install before anything is written. It receives the account, the options, the program, and the paths Loom chose as a `SystemContext`, and returns the paths to use in their place as `SystemChoices`, or an error to refuse.
  - The results of `service install` and `service status` hold `account` for a system service, and both text views print it.
- Change the callback of `.environment(callback)` to take an `EnvironmentContext` after the host. Its `options` reads every option of the install by name, for a user service too, and its `account` is the account a system service runs as.
- Reserve the member name `account` in the results of `service install` and `service status`. Loom drops an `account` member that an `installed` or `status` callback returns.

### Migration

**Affected surface.** The compiler reports every closure or function passed to `service(…).environment(…)`. It reports nothing about the reserved name: the other surface is an `installed` or `status` callback of `service(…)` whose map holds a member named `account`, which Loom drops at run time.

**Why.** `sudo` drops most environment variables, so the environment of a system service is computed from the options and the account of the install. Both results now hold `account`, the account a system service runs as, and Loom's own members keep their names whatever a callback returns.

**Before and after.**

Before:

```rust
service("com.acme.notes", ["serve"])
    .environment(|host| {
        let path = host.env.get("PATH").cloned().unwrap_or_default();
        Ok(Env::from([("PATH".to_owned(), path)]))
    })
    .status(|_status| {
        Box::pin(async { Ok(Map::from_iter([("account".to_owned(), json!("team-7"))])) })
    })
```

After:

```rust
service("com.acme.notes", ["serve"])
    .environment(|host, _context| {
        let path = host.env.get("PATH").cloned().unwrap_or_default();
        Ok(Env::from([("PATH".to_owned(), path)]))
    })
    .status(|_status| {
        Box::pin(async { Ok(Map::from_iter([("team".to_owned(), json!("team-7"))])) })
    })
```

**Steps.**

1. Add a second parameter to each callback passed to `.environment(…)`. Name it `_context` when the callback reads the host alone.
2. Rename the `account` member in each `installed` and `status` callback.
3. Read the new name wherever a replaced view, a script, or a tool reads `account` from the result of `service install` or `service status`.

**Validation.** Run `cargo check`. Then run `<application> service status --format json`, or the application's own JSON option, and check that the renamed member is there.

- Change a run as root to create nothing when the log's path is a link to a file that does not exist. The record is lost and the failure is reported to `on_error`. Create the file first, as its user, to log through such a link.

### Migration

**Affected surface.** No compile error: behavior changes at run time. The surface is an application with the logging plugin that runs as root and whose log file is itself a link to a file that does not exist. A link to a file that exists, a link to a folder on the way, and a run as any other user work as before.

**Why.** Root would own the new file, or give it away wherever the link points.

**Before and after.**

Before, the first run as root created the file the link names:

```sh
ln -s /data/notes.jsonl /var/log/notes/notes.jsonl
sudo notes sync
```

After, the file exists before that run. Here `svc` is the account that should own it:

```sh
ln -s /data/notes.jsonl /var/log/notes/notes.jsonl
sudo -u svc touch /data/notes.jsonl
sudo notes sync
```

**Steps.**

1. Find each log file that is a link and that a run as root writes to.
2. Create the file the link names, as the user who should own it, before the first run and again after anything removes it.

**Validation.** As root, run a Command that logs at `info` or above, and check that the file the link names gains a record.

- Fix `service install` under `sudo` on macOS, which left a root-owned unit the user could not uninstall. An install as root in another user's home now fails in every application with `<name> cannot install a user service as root in <home>. Run the command again without sudo.` An application that allows a system service also names the `--system` command. Call `.allow_root_install()` to allow it.

### Migration

**Affected surface.** No compile error: `service install` exits 1 at run time. The surface is every application with the service plugin that someone, or an installer or a script, installs as root while `HOME` is another user's folder. `sudo` on macOS does that by default, and `sudo` on Linux does when it is set to keep `HOME`.

**Why.** The unit then belonged to root in that user's home, and the user could not manage the service.

**Before and after.**

Before:

```sh
sudo notes service install
```

After, the user installs it:

```sh
notes service install
```

To keep the install as root, allow it in the application:

```rust
service("com.acme.notes", ["serve"]).allow_root_install()
```

**Steps.**

1. Remove `sudo` from each `service install` for a user service in scripts, installers, and instructions.
2. Where an earlier install ran with `sudo`, undo it once, then install as the user.
   - On macOS, run `sudo <application> service uninstall`.
   - On Linux, where `sudo` kept your `HOME`, `uninstall` fails, because root's systemd manager, if one runs, does not read a unit in your home. Give the files back with `sudo chown -R "$(id -u):$(id -g)" ~/.config/systemd ~/.local/state/<application>`.
   - If `install`, or a later `uninstall`, still fails on a folder, give back that folder, or the one above it that root owns, with `sudo chown "$(id -u):$(id -g)" <folder>`.
3. Call `.allow_root_install()` only when the application needs the install as root.

**Validation.** Run `<application> service install` as the user, in a login session. Then run `<application> service status --check`, and check that it exits 0.

### Features

- Add `Host::program_os()`, which answers the program's words by their exact bytes, and `EnvironmentContext::env_os()`, which answers a variable's exact value to an `on_environment` hook, so a plugin can refuse a path outside UTF-8 rather than write text that names another file. A `ProcessHandle` reports the words through `native_program()`, whose default answers the text of `program()`; a handle that wraps another and passes on its `program` should pass on `native_program` too, or the plugins read the replaced text as exact. `MockFields::program_os()` sets the words in a test.

- Add `localized_text(data, text, context)`, which gives a view a string of its data in the run's language. An application that replaces a view of Loom's can now print the translation of a note under `service install`, `service status`, `skills status`, and `hooks status`, and of a confirm answer. The data and its JSON stay English, and a view that does not call it prints English, with no warning. See [Localization](docs/design/core-api.md#14-localization).
- Add the trait `PhrasedData` and the type `TextPhrases`, so a plugin's own view data can be read through `localized_text`.
- Add the declared row views `skills::views::skill_status()` and `agent_hooks::views::agent_hook_status()`, so an application can replace the text of `skills status` and `hooks status` with `override_view`. `skills` now exports the row, `SkillStatus`, and its `SkillTarget`, `SkillScope`, and `SkillState`.
- Add the sentence `issue_sentences` to the phrasebook of `loomcli-prompts`. It joins the two sentences of an issue that names values a list cannot select and values past its maximum.

- Fix log files on macOS that a run under `sudo` left to root, so the user's own later runs lost their records with no message. A run as root now gives each log file and folder it creates to the user and group of the folder it is created in, after a rotation too. A log an earlier release left to root stays root's: give it back once with `sudo chown -R "$(id -u):$(id -g)" ~/Library/Logs/<app>`. See [Logging plugin](../docs/plugins/logging.md).
- Add `user`, `group`, and `mode` to the logging plugin's file settings, as `.user(id)`, `.group(id)`, and `.mode(bits)` on `logging()` and `FileDestination`. `user` and `group` are numeric IDs that replace the folder's for what root creates, and `mode` sets the permission bits of each new log file whatever the umask.
- Add `uid` to the log destination an `on_log` hook receives, the user ID of the outermost run's host. `LogDestinationValues::uid` sets it in a test.

- Add a log of its own for a system service of an application whose logging plugin writes to a file. `sudo notes service install --system --account svc` prepares `/var/log/notes/svc/`, or `/Library/Logs/notes/svc/` on macOS, for the account, and the service keeps its log there, readable by that account and root alone. `service install` and `service status --system` name the file. An account with no home folder keeps its log too. See [The system service's log](docs/guide/shipping.md#the-system-services-log).
- Add `.place(callback)` to `logging()` and `FileDestination`, which decides the file, the owner, the group, and the permission bits for each place the application runs. It receives `system`, `uid`, `home`, `env`, `platform`, and the `path` the other settings give, as `LogPlaceContext`, and returns what it changes, as `LogPlaceChoices`. The operator's `<APP>_LOG_FILE` still wins.
- Add `protection`, a `LogProtection` with each file's `user`, `group`, and `mode`, to the `ResolvedLogFile` that `resolve_logging_files` returns, and `user`, `group`, `mode`, and `place` to `DeclaredLogFile`.
- Add `with_uid`, `uid`, and `platform` to `DirectoryFacts`. The facts built from a `Host` or a `LogDestination` hold its user ID.

### Fixes

- Fix the lowest `serde_json` and `url` the crates accept, so an application no longer resolves a version with a published advisory. The crates now need `serde_json` 1.0.157, which fixes RUSTSEC-2026-0649, RUSTSEC-2026-0650, and RUSTSEC-2026-0659, and `url` 2.5.9, which fixes RUSTSEC-2026-0592. `cargo update` takes both, unless the application pins an older one.
- Fix the `url` validator reading `file://host/C:/x` as `file:///C:/x`. It now keeps the host of a `file:` URL whose path starts with a drive letter, as the WHATWG URL Standard does.

- Change `hooks install`, `mcp install`, `mcp config`, and `service install` to fail with exit 1 and change nothing when the program's path is outside UTF-8. They wrote a command that named a path with U+FFFD, which does not exist, and reported success. `hooks status` shows an entry such an install wrote as `stale`.
- Change `service install` to fail and change nothing when the home folder is outside UTF-8, or when a value of the `environment` callback repeats a variable of `host.env` outside UTF-8, alone or joined to other text. The unit named another folder or value.
- Change the dotenv plugin to fail the run with exit 1 when a value it would import refers to a variable outside UTF-8. The message names the variable and the file. The expanded path named another file.
- Fix `completion install pwsh` and the external-commands plugin, which could run a program from the folder whose name holds U+FFFD in place of a `PATH` entry's own bytes. They search the entry itself, and refuse a program found there, because a child program starts by its text.
- Change `completion install pwsh` to fail and change nothing when the folder PowerShell keeps its profile in is outside UTF-8. It wrote the startup line to a profile in another folder.
- Fix a `PAGER`, `VISUAL`, or `EDITOR` outside UTF-8, which could start the program its text with U+FFFD names. The help page prints unpaged, and an editor question says the editor could not start. An update notice starts no refresh when the program's path is outside UTF-8.
- Change most plugin messages that name a path, and an editor question's message about `TMPDIR`, to show each byte outside UTF-8 of a path as `\xFF`, not as U+FFFD, so an instruction such as the line to add to a startup file names the right file.

- Fix the `skills status` text to escape control characters, line breaks, and bidirectional marks in a phrasebook's note, as the notes of `service install`, `service status`, and `hooks status` already are. A note that holds a right-to-left mark now shows `\u200f`, so leave such marks out of the sentence. English output is unchanged.

- Fix `service status` and `service install` on Linux, which since 0.22.0 left out the login session and never said that a service stops when you log out because lingering is off.

- Fix `service status`, `start`, `stop`, `restart`, and `uninstall` when the folder of the unit cannot be searched. They name the path and the step, where they printed `Something went wrong.`

- Fix `service stop` and `service uninstall` under `sudo` on macOS, which said they stopped or removed the service while it kept running. `status`, `start`, `stop`, `restart`, and `uninstall` as root now act on the service of the user whose home the run was given.

- Fix the rotation of a log file that is a link. It renamed the link and started a plain file in its place, so later records no longer reached the file an operator had linked to. The linked file now rotates where it is, with its copies beside it, and the link stays. That takes write access to the linked file's folder. Without it the file keeps growing, and `on_error` receives a `LoggingErrorKind::Rotate` failure.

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
  - `--fields` under a view it does not apply to, and an empty field name, still exit 2 before the action runs. A script that read exit 2 to detect an unknown field now reads the warning on stderr.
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
