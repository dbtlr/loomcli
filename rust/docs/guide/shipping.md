---
description: How a Rust Loom application ships. The loom toolchain's Rust adapter (init, the changelog, build, the installer script, and the Homebrew formula), the release facts a build bakes in, the self-update plugin, and the service plugin.
binds: rust
---

# Shipping

An application ships as one binary. The `loom` toolchain scaffolds the package, cuts its version from change fragments, builds the binary with cargo with its release facts baked in, renders the installer script that installs a release binary from GitHub, and renders a Homebrew formula. Two plugins act on the installed binary: self-update replaces it with a newer verified release, and the service plugin runs one of its Commands as a service, for the user or for a named account.

## The loom toolchain

One `loom` serves TypeScript and Rust packages. The Rust [language adapter](../../../docs/glossary.md#toolchain) works with Cargo to build binaries, scaffold source files, write versions and read an application’s command graph. Both languages share the [toolchain](../../../docs/toolchain/README.md) for change fragments, the changelog, installer scripts, asset names and `SHA256SUMS`.

- **The package.** Every command acts on the package directory, the nearest directory at or above the working directory that holds a `Cargo.toml` or a `package.json`. A `Cargo.toml` that depends on `loomcli-core` makes the package Rust, and a package `cargo new` just made is Rust before `loom init` adds that dependency. [The package's language](../../../docs/toolchain/build.md#one-package-directory) states the whole rule, and the `language` key of `loom.config.json` settles a directory whose manifests cannot.
- **The configuration file.** A package departs from a convention, such as where the changelog lives, in `loom.config.json` beside its `Cargo.toml`, under [the configuration file](../../../docs/toolchain/build.md#the-configuration-file). `paths.source`, `paths.application`, and `paths.entry` do not apply, because `Cargo.toml` and Rust's module rules say where cargo finds the crate's targets. A package that keeps every convention needs no file.
- **Running loom.** The [Cargo launcher](../../../docs/toolchain/install.md#install-loom-with-cargo) runs the verified standalone binary without a JavaScript runtime. Once published, `cargo install loomcli` supplies both `loom` and `cargo loom`. To keep an existing `loom`, install only `cargo install loomcli --bin cargo-loom` and use `cargo loom`. Until then, install the [compiled binary](../../../docs/toolchain/install.md#the-loom-binary) or use the local launcher from a Loom checkout. The Rust adapter needs `cargo` on the `PATH`.
- **Reading the application.** [`loom docs`](../../../docs/toolchain/docs.md) and [`loom skills export`](../../../docs/toolchain/skills.md) read the application's command graph through a throwaway reader crate that `loom` writes under the package's Cargo target directory and builds with cargo. The reader calls the `application()` that the package's library target exports, as `loom init` scaffolds in `src/lib.rs`, and renders with the package's own `loomcli-plugins`, so the package depends on `loomcli-plugins`, and nothing is added to the binary an operator runs.

## loom init

```sh
mkdir notes && cd notes
loom init --language rust   # Cargo.toml, src/, its test, clippy.toml, .changes/README.md, and the two skills
cargo test
```

`loom init --language rust` scaffolds a new application in an empty directory, and `loom init` adds the pieces an existing Rust package lacks. [A Rust package](../../../docs/toolchain/init.md#a-rust-package) states each rule.

- **The scaffold files.** `src/application.rs` holds a public `application()` that returns the Application. `src/lib.rs` exports it, so `loom` can read the application's graph from the library target. `src/main.rs` runs it, and a test runs `loomcli_testing::assert_assembles` on it. Each file is written once and is the author's from then on, so in a package `cargo new` made, init keeps its `src/main.rs`.
- **The CLI pin.** Commit the [exact version](../../../docs/toolchain/install.md#select-the-cli-version) full init adds to `Cargo.toml`. It belongs in `[package.metadata.loom]` for a standalone package or in the root's `[workspace.metadata.loom]` for a workspace. The current launcher defaults to CLI 0.22.0, which predates this feature. With that release, add `cli-version = "0.22.0"` by hand. Full init keeps an existing pin and a run with `--only` never adds one. With the Cargo launcher, run `cargo loom --version` in the checkout to cache that version before going offline.
- **The dependencies.** Init runs `cargo add` for `loomcli-core` and the development dependency `loomcli-testing`, each one the package does not already declare, so cargo picks the newest published version. A declared dependency is left where it is.
- **The managed files.** `clippy.toml` disallows the methods that bypass the host, such as `std::env::var`, `std::process::exit`, and `std::io::stdout`, each naming the member of the run's host to use instead. The fragment guide, `.changes/README.md`, and the changelog skill, `.agents/skills/loom-changelog/SKILL.md` under the [skill root](../../../docs/toolchain/init.md#the-skill-root) with a link at `.claude/skills/loom-changelog`, are the same files a TypeScript package gets, and `install.sh` is written once `Cargo.toml` names a GitHub `repository`. Each carries a header with the checksum of its content, so init re-renders an unedited one and warns about an edited one as drift; `--force` re-renders it anyway.
- **The skill root.** In a repository where the package is not at the root, init asks at a terminal whether to write the skills at the repository root, where agents working from it find them, and keeps the answer as `paths.skillRoot` in `loom.config.json`. Off a terminal, the skills stay in the package directory, and init prints the key to set. A TypeScript package and a Rust package that share the root share one changelog skill.
- **The authoring skill.** The piece `skill` also writes the Rust authoring skill, `.agents/skills/loom-rust/` under the skill root with a link at `.claude/skills/loom-rust`: a `SKILL.md` and one reference per topic, which teach a coding agent how a Rust Loom application fits together. Its links name these guides at the tag of the Rust release it was last reviewed against.
- **What init leaves out.** Init writes no `loom.config.json` for a convention, and never writes the TypeScript authoring skill, `loom-typescript`, in a Rust package.

The pieces, each of which `--only <piece>` writes alone, are `application` (`src/application.rs` and `src/lib.rs`), `entry` (`src/main.rs`), `test`, `lint` (`clippy.toml`), `package` (the `cargo add` calls), `changes`, `skill`, and `install`.

## The changelog

A package cuts its version from change fragments: one Markdown file per change in `.changes/`, written as bullets. The kind is in the file's name: `breaking.<slug>.md` for a breaking change, which also holds a `### Migration` section, `feature.<slug>.md` for a feature, and `<slug>.md` for a fix.

```sh
printf -- '- Add the `hello` command.\n' > .changes/feature.hello.md
loom changelog check   # validates every fragment; it needs no git history, so it runs in CI
loom changelog write   # cuts the next version into CHANGELOG.md and Cargo.toml
cargo check            # refreshes Cargo.lock, which the cut leaves alone
```

[The package changelog](../../../docs/toolchain/changelog.md) states the fragment grammar and every rule of a cut. In a Rust package, `loom changelog write` sets `[package] version` in `Cargo.toml`, or `[workspace.package] version` in the workspace root's manifest when the package inherits it. `loom` finds that root as cargo does, through a `[package] workspace` key before any `[workspace]` table above. The cut also sets the version requirement of each path dependency on a package it versions, such as `app-lib = { path = "crates/lib", version = "0.1.0" }` in the root's `[workspace.dependencies]`, so the workspace still resolves, and it leaves a range or a wildcard as written. It writes no `Cargo.lock`, so run cargo after the cut. `sharedVersion` lists other `Cargo.toml` files whose version the cut sets too, and a member that holds its own internal requirements.

## loom build and release facts

```sh
loom build                                                # cargo build --release for the host, into dist/notes
loom build --release --target aarch64-unknown-linux-musl  # dist/notes-linux-arm64-musl, with release and asset facts
loom build --facts                                        # prints {"build":"distributed","compiled":true} and builds nothing
```

`loom build` runs `cargo build --release` for the package's one binary target, copies the binary to `dist/<name>`, and writes its line in `dist/SHA256SUMS`. [loom build in a Rust package](../../../docs/toolchain/build.md#loom-build-in-a-rust-package) states each rule.

- **One target per call.** `--target <triple>` passes the triple to cargo, and several targets take several calls. Without `--target`, a release builds for the host triple that `rustc -vV` reports. Cross-compiling toolchains are the author's to install.
- **A release.** `--release` bakes the release group from the version and repository in `Cargo.toml`, `[package]` or the inherited `[workspace.package]`, and names the binary by its release asset, `<name>-<platform>`. A release for a triple outside this table fails before it builds:

  | Triple | Platform |
  | --- | --- |
  | `x86_64-unknown-linux-gnu` | `linux-x64` |
  | `aarch64-unknown-linux-gnu` | `linux-arm64` |
  | `x86_64-unknown-linux-musl` | `linux-x64-musl` |
  | `aarch64-unknown-linux-musl` | `linux-arm64-musl` |
  | `x86_64-apple-darwin` | `darwin-x64` |
  | `aarch64-apple-darwin` | `darwin-arm64` |

- **The name.** The binary's name is `--name`, then `loom.config.json` `name`, then the name of the package's binary target. A package with several binary targets fails before it builds.
- **The other options.** `--build development` bakes a development build, `--out` moves the binary, `--repository` names the repository a release reads, and `--facts` prints the facts and builds nothing. `--entry`, `--application`, `--watch`, `--define`, and the Bun and npm targets belong to a TypeScript package and fail with exit 2.

The facts travel in the `LOOM_RELEASE` environment variable of the `cargo build` that `loom build` runs, and `loomcli-core`'s build script bakes them, so the application needs no build script of its own and malformed facts fail the build. A plain `cargo build` or `cargo run` is a `source` build. The run reads the facts as `context.host.release`: the build kind, the release (asset, repository, a channel core derives from the version, the version, and the tag prefix when `loom.config.json` sets `tagPrefix`), and the installation the installer script recorded. A source or development build prints a defect's Developer Diagnostic; a distributed build prints `<app>: Something went wrong.`

```rust
use loomcli_core::{Application, Build, Context, Release, ReleaseFacts, RunOptions};
use loomcli_testing::{MockFields, mock_process};

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let about = Application::new("notes")
        .description("Keep notes.")
        .action(|context: Context| async move {
            let release = serde_json::to_string(&context.host.release.release).unwrap_or_default();
            context.out.print(&release).await
        });
    let facts = ReleaseFacts::new(Build::Distributed)
        .release(Release::new("1.4.0-rc.1", "acme/notes").asset("notes-linux-x64"));
    let process = mock_process(MockFields::new().release(facts));
    about.run(RunOptions::new().process(process.clone())).await;
    assert_eq!(
        process.stdout_text(),
        "{\"asset\":\"notes-linux-x64\",\"repository\":\"acme/notes\",\"channel\":\"rc\",\"version\":\"1.4.0-rc.1\"}\n"
    );
}
```

## The installer script and the Homebrew formula

With a GitHub `repository` in `Cargo.toml`, `loom init` renders `install.sh`, a managed POSIX shell script. An operator runs it from the repository:

```sh
curl --proto '=https' --tlsv1.2 -fsSL https://raw.githubusercontent.com/acme/notes/main/install.sh | sh
curl --proto '=https' --tlsv1.2 -fsSL https://raw.githubusercontent.com/acme/notes/main/install.sh | sh -s -- --dir /opt/notes/bin 1.4.0
```

It downloads the release asset for the platform from the repository's GitHub Releases, verifies it against the release's `SHA256SUMS`, moves it into place (`~/.local/bin` unless `--dir` names another folder), and writes the installation record, `install.json`, which self-update reads. `loom.config.json` may declare a `postInstall` command and message the script runs and prints. A release publishes each asset that `loom build --release --target <triple>` wrote and the `SHA256SUMS` beside them. The script is the same one a TypeScript package gets, and [the installer script](../../../docs/toolchain/install.md) states the release shape it reads.

`loom release formula` renders a Homebrew formula from the same assets and `SHA256SUMS`, reading the release name, version, and repository as `loom build` does, under [Publish a Homebrew formula](../../../docs/toolchain/install.md#publish-a-homebrew-formula).

## Self-update

Feature `self-update`. `self_update()` adds the `self-update` Command and update notices:

- `app self-update` replaces the running binary with the newest release on its channel, or `app self-update <version>` with a named one, and `--check` reports what an update would do and downloads nothing. It acts only on a binary the installer script placed, still at the recorded path and with the recorded digest. It verifies the asset against the release's `SHA256SUMS`, renames it over the binary, rewrites `install.json`, and then calls the author's `after_replace` hook. In a repository that releases several packages, set `tagPrefix` in `loom.config.json`: a release build bakes it, and the Command reads only releases tagged `<tagPrefix>v<version>`, under [The release's tag](../../../docs/plugins/self-update.md#self-update-plugin).
- After a run at a terminal, a notice names a newer release when the cache in the application's cache directory knows of one. A cache older than a day is refreshed by a detached copy of the application that the run never waits for. `NO_UPDATE_NOTIFIER`, the variable `notice_env` names, `CI`, and a stream that is not a terminal each turn the notice off, and `.notices(false)` turns it off for good.

How the application was installed decides where the notice looks and which command it names:

| Installation | Running version | Where it looks | Command |
| --- | --- | --- | --- |
| The installer script | The release facts | GitHub releases | `app self-update` |
| A Homebrew Cellar | The release facts | GitHub releases | `brew upgrade <formula>` |
| Cargo, from crates.io | Cargo's installation record | The crates.io index | `cargo install <crate>@<version>` |

A notice from GitHub needs a release build, and it can announce a release before Homebrew has it. A notice from crates.io needs no release facts, so an application installed with a plain `cargo install` gets one, and the author passes nothing to Loom. `cargo-binstall` writes the same record, so an application it installed from crates.io follows the same row.

```text
notes 1.5.1 is available on the stable channel. Run cargo install notes-cli@1.5.1 to update from 1.5.0.
```

For a Cargo installation, the refresh reads the crate's file in the crates.io index, `https://index.crates.io/<path>`, where `<path>` is the [index path](https://doc.rust-lang.org/cargo/reference/registry-index.html#index-files) of the crate's name. It takes the highest version by SemVer precedence that is not yanked and is on the running version's channel or `stable`. A crate the index does not have, or one with no such version, gives no notice. `update.json` holds the crate's name in a `crate` member in place of `repository`, so a cache written for one kind of installation is stale for the other. A `tagPrefix` the build baked plays no part in it. The notice does not compare the new version's `rust-version` with the operator's compiler. When the compiler is too old, `cargo install` says which version the crate needs.

On every platform, core matches the running binary's real path against the Cargo installation root or Cargo home, including for source builds. It reads `CARGO_INSTALL_ROOT` and `CARGO_HOME` from the run's environment. With no absolute `CARGO_HOME`, it looks in `.cargo` under the run's absolute home folder. The matching `.crates2.json` must list the binary in `bins`. A matching `install.json` supplies the host's installation facts. The notice and the command refusal also check whether the recorded path resolves into a Homebrew or Cargo installation.

`self-update` and `--check` refuse to replace a Homebrew or Cargo installation. Homebrew uses the same command as the notice. For any binary Cargo recorded with a crates.io source, including a source build from `cargo install`, a named version gives `cargo install <crate>@<version>`, and the stable channel without a named version gives `cargo install <crate>`. Other channels without a version, Git or path installs, and package names that cannot form a command give `Update it with Cargo.` An installation without an upgrade command skips the notice and its cache refresh.

Each request starts at `https://github.com/`, or at `https://index.crates.io/` for a Cargo installation's notice, with no credential and no API call, through `reqwest` over rustls. An [attestation](#attestation) adds the requests its section names. An application that installs completion, man pages, or skills passes their refresh to `after_replace`, so the new binary rewrites what the old one installed:

```rust
use loomcli_core::{Application, Context};
use loomcli_plugins::completion::{completion, refresh_completion};
use loomcli_plugins::self_update::self_update;
use loomcli_plugins::skills::{refresh_skills, skills};

let notes = Application::new("notes")
    .plugins((
        completion(),
        skills(Vec::new()).plugin(),
        self_update()
            .notice_env("NOTES_NO_UPDATE_NOTICE")
            .after_replace(|context| async move {
                refresh_completion(context.refresh()).await?;
                refresh_skills(context.refresh()).await
            })
            .plugin(),
    ))
    .description("Keep notes in sync.")
    .action(|context: Context| async move { context.out.print("notes").await });
loomcli_testing::assert_assembles(&notes);
```

### Attestation

Feature `self-update-attestation`, which turns on `self-update`. `.attestation(workflow)` makes self-update verify a GitHub artifact attestation of the release asset before it downloads the asset. `workflow` is the path of the workflow file that runs the attestation job in the application's repository, such as `.github/workflows/release.yml`. Any other value panics at the call with the `@loomcli/plugins/self-update/attestation-workflow` diagnostic.

```rust
use loomcli_plugins::self_update::self_update;

let plugin = self_update()
    .attestation(".github/workflows/release.yml")
    .plugin();
# let _ = plugin;
```

Once `SHA256SUMS` lists the asset's digest, a run that would replace the binary does three things before the download:

- It lists the digest's provenance attestations through `https://api.github.com/`, one page of at most ten, with no credential. GitHub allows an address 60 such requests an hour. A run past the limit fails with the minutes until it resets.
- It brings Sigstore's trust root current through TUF from `https://tuf-repo-cdn.sigstore.dev`, in `sigstore` in the application's cache directory. Every run starts from the root the binary ships and writes the shipped `trusted_root.json` over the cached one. Whoever can write the cache can stop an update but cannot choose the keys it trusts. A warm cache costs two small requests.
- It checks each listed attestation in GitHub's order. It passes at the first that verifies against Sigstore's trust root in full and names GitHub Actions, `workflow` in the application's repository, a run on the release's own tag, `v<version>` after the application's tag prefix when it has one, and the asset with its listed digest. When none passes, the run fails with the fault of the one that got furthest, and replaces nothing.

Nothing falls back to the digest alone. `--check` makes no attestation request. Every request goes through the plugin's transport, follows redirects only to HTTPS, and stops with the run, and `-vv` names each one. Bodies are bounded: the list at 4 MiB, a bundle at 2 MiB compressed and 1 MiB decoded, and each TUF file at its role's limit.

The feature adds the Sigstore project's Rust crates `sigstore-verify`, `sigstore-trust-root`, `sigstore-tuf`, `sigstore-types`, and `sigstore-bundle` 0.18.0. They use the same `aws-lc-rs` as the HTTPS client and bring no HTTP client of their own. An application without the feature links none of them. The reference's contract is [Attestation](../../../docs/plugins/self-update.md#attestation).

## The service plugin

Feature `service`. `service(label, run)` runs one of the application's own Commands as a service the platform supervises: the user's, a systemd user unit on Linux and a launchd user agent on macOS, or [a system service](#a-system-service) that runs as a named account. `label` is the unit's reverse-DNS name, and `run` the words the unit runs the application with. The plugin adds the `service` Command group:

- `service install` writes the unit, records it in the installation record, loads it, and starts it. It is refused for a source or development build, which the service would outlive. On macOS with no login session, such as over SSH, it writes and records the agent and leaves it to start at the next login. It sends a `ServiceInstallResult` on stdout with `text` and `json` views; `.installed(callback)` adds the application's own members, and `override_view(views::service_install(), …)` replaces the text.
- `service uninstall`, `start`, `stop`, and `restart` act on the installed unit. On macOS, `start` and `restart` fail with no login session.
- After the manager accepts an `install`, `start`, or `restart` start call, the plugin checks that the process stays running across two readings three seconds apart. `start` and `restart` report the process ID when known, and `install` reports it in its result. A failed check leaves the unit installed.
- `service status` reports the unit's state as a result with `text` and `json` views. The text view shows an `output` row when the unit has an output file and one `log` row per file the logging plugin writes. When the logging plugin is installed but writes to no file, and the unit has no output file, one `log` row says where the service manager sends the console output: to journald under systemd, and nowhere under launchd. `.status(callback)` adds the application's own members, and `override_view(views::service_status(), …)` replaces the text.
- `service status --check` reports the final state once and exits 1 unless the process passes the same stability check. Ordinary status exits 0 whenever it reports. The typed status exposes `restarts` and `last_exit_code` when available. The JSON view spells the second field `lastExitCode`.

`.environment(callback)` writes the environment values returned by the callback to the unit file only. The callback takes the host and an `EnvironmentContext`, whose `options` reads every option of the install by name, as `context.options.option::<Option<String>>("data")?`, and whose `account` is the account a system service runs as. `.output(path)` sets the unit's stdout and stderr destinations to the same file. `.stop_timeout(milliseconds)` writes the manager's stop timeout as `TimeoutStopSec` on systemd or `ExitTimeOut` on launchd, which takes whole seconds rounded up.

The plugin never touches a file it did not record, and every graph build checks that the `run` words route to a Command with an action.

```rust
use loomcli_core::{Application, Command, Context, GroupApplication, RunOptions};
use loomcli_plugins::service::service;
use loomcli_testing::{MockFields, mock_process};

fn notes() -> GroupApplication {
    Application::new("notes")
        .plugins((service("com.acme.notes", ["serve"]).status(|status| {
            Box::pin(async move {
                let health = if status.result.running { "ok" } else { "down" };
                Ok(serde_json::Map::from_iter([("health".to_owned(), health.into())]))
            })
        }),))
        .description("Keep notes in sync.")
        .command(
            Command::new("serve")
                .description("Keep the notes in sync until stopped.")
                .action(|context: Context| async move { context.out.print("serving").await }),
        )
}

#[tokio::main(flavor = "current_thread")]
async fn main() {
    // The mock process reports a source build, which service install refuses.
    let process = mock_process(MockFields::new().argv(["service", "install"]));
    let code = notes().run(RunOptions::new().process(process.clone())).await;
    assert_eq!(code.get(), 1);
    assert_eq!(
        process.stderr_text(),
        "notes is a source build, so it cannot install a service that would outlive it. Build it with loom build, then run the built notes service install.\n"
    );
}
```

Every call to `systemctl`, `loginctl`, and `launchctl` goes through `host.spawn`, so a test scripts those programs on the mock process with `MockFields::script`. A system install also starts `getent` and `runuser` on Linux, and `dscl` and `sudo` on macOS, the same way.

### A system service

A user service runs in its owner's login session. A system service starts at boot, runs as an account the operator names, and needs nobody logged in. `.system()` allows one with Loom's defaults: every child gains `--system`, and `install` gains `--account`, so `sudo notes service install --system --account svc` installs a systemd system unit or a launchd daemon. Without the setting, neither option exists. [The service plugin reference](../../../docs/plugins/service.md#a-system-service) states where each file goes, who may change it, and what each child checks.

`.system_with(callback)` allows one too, with a callback that decides each install before anything is written. It receives a `SystemContext`: the host, the `account`, the install's `options`, the `program` that ran `install` with the first path on the way to it that an account other than root can change, and the `output` and `working_directory` Loom chose. Its paths are native, so a name outside UTF-8 keeps its bytes. It returns a `SystemChoices`, whose `.output(path)`, `.working_directory(path)`, and `.program(path)` replace Loom's choices and whose default keeps them, or an error, which stops the install:

```rust
use loomcli_core::{Application, Command, Context, Env, FatalError, Opt};
use loomcli_plugins::service::{SystemChoices, service};

let notes = Application::new("notes")
    .plugins((service("com.acme.notes", ["serve"])
        .system_with(|system| {
            Box::pin(async move {
                if system.account.name == "root" && system.program.changeable.is_some() {
                    return Err(FatalError::new("notes runs as root only from a folder that root alone can change. Install it in /usr/local/bin, then run the command again.").into());
                }
                Ok(SystemChoices::new().output("/srv/notes/notes.log"))
            })
        })
        .environment(|_, context| {
            let Some(account) = context.account else {
                return Ok(Env::new());
            };
            let data = account.home.join("notes").display().to_string();
            Ok(Env::from([("NOTES_DATA".to_owned(), data)]))
        }),))
    .description("Keep notes.")
    .command(
        Command::new("serve")
            .option("data", Opt::string().env(["NOTES_DATA"]))
            .action(|context: Context| async move { context.out.print("serving").await }),
    );
loomcli_testing::assert_assembles(&notes);
```

`sudo` drops most environment variables, so a value the service needs comes from an option of the install, which both callbacks read through `options`. Keep secrets out of the environment of a system service, because the managers show it to every account.

#### The system service's log

With the [logging plugin](plugins.md#logging) installed, a system service keeps a log of its own in `/var/log/<app>/<account>/` on Linux and `/Library/Logs/<app>/<account>/` on macOS. `install --system` prepares that folder for the account, and `install` and `status --system` name each file in a `log` row. A log never stops an install: `install` adds a note for one the account cannot write, and for one the `group` you named cannot read.

`.file(path)` and [`.place(callback)`](plugins.md#choose-a-file-for-each-place) choose another file. Keep it out of the folder that holds the service's output, which only root may change. [The reference](../../../docs/plugins/service.md#the-system-services-log) states who owns each folder and file.
