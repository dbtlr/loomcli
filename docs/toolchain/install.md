---
description: "Install loom with Cargo, select its version, or distribute an application through install.sh and Homebrew."
binds: mixed
---

# The installer script

This page covers [installing and pinning loom with Cargo](#install-loom-with-cargo), `install.sh`, the release shape it reads, and how to generate a Homebrew formula for that release.

```text
install.sh [--dir <directory>] [--unmanaged] [<version>]
install.sh [--dir <directory>] [--skip-post-install] [--unmanaged] [<version>]   # when the package declares a post-install command
install.sh --help
```

```sh
curl --proto '=https' --tlsv1.2 -fsSL https://raw.githubusercontent.com/me/notes/main/install.sh | sh
curl --proto '=https' --tlsv1.2 -fsSL https://raw.githubusercontent.com/me/notes/main/install.sh | sh -s -- --dir /opt/notes/bin 1.4.0
```

```text
notes: Downloading notes-linux-x64 from the latest release of me/notes.
notes: Installed /home/me/.local/bin/notes.
notes: /home/me/.local/bin is not on PATH. Add it to your shell's PATH to run notes:
  export PATH="/home/me/.local/bin:$PATH"
```

```jsonc
// loom.config.json
{
  "postInstall": { "command": ["setup"], "message": "Run mimir init in a project to start tracking work." }
}
```

```text
mimir: Downloading mimir-linux-x64 from the latest release of me/mimir.
mimir: Installed /home/me/.local/bin/mimir.
mimir: Running the post-install command:
  /home/me/.local/bin/mimir setup
Registered mimir with Claude Code.
mimir: Run mimir init in a project to start tracking work.
```

`install.sh` installs the application's binary from a GitHub Release, verified against the release's `SHA256SUMS`, and records the installation in the [installation record](../core/installation-record.md), so self-update may later replace the binary, unless the operator passes [`--unmanaged`](#a-side-copy). A package's configuration file may declare a [post-install command](#the-post-install-command) the script runs once the install is recorded and a [post-install message](#the-post-install-message) it prints last. `loom init` renders it as a [managed file](init.md#managed-files). It runs under POSIX `sh` on Linux and macOS.

- **What init renders.** The `install` piece writes an executable script at `paths.installer`, by default `install.sh` in the package directory. The TypeScript adapter reads the [application name](init.md#scaffold-files) and GitHub repository from `package.json`. The [Rust adapter](init.md#a-rust-package) uses the binary name and the repository in `Cargo.toml`, including an inherited repository. If the package names no GitHub repository, init skips the script and warns how to set one. The [configuration file](build.md#the-configuration-file) supplies the optional post-install command and message. Rendering the installer requires no application import.
- **Two names.** The application name determines the installed file and the installation record. It must match the Application's name so core can find the record. The configuration's `name` key changes only the release asset the script requests. For example, with an application named `notes` and a release name of `notes-cli`, the script downloads `notes-cli-linux-x64` on glibc Linux x64 and installs it as `notes`.
- **The header.** A shell file's managed header is `# Managed by loom init. sha256:<hex>` on the line after its `#!` line, and the checksum covers the file without that line.
- **The version.** An optional argument, such as `1.4.0` or `1.5.0-next.2`, with or without a leading `v`, names the release `v<version>`, or `<tagPrefix>v<version>` when the configuration file sets [`tagPrefix`](build.md#the-configuration-file), which init renders into the script. With no version, the script installs the repository's latest release, which GitHub never resolves to a draft or a prerelease. A version holding any character other than a letter, a digit, `.`, `-`, or `+` is an argument error.
- **The directory.** `--dir <directory>` names the install directory, by default `$HOME/.local/bin`. It must be an absolute path, and it holds no quote, backslash, or control character, because the installation record's recipe checks both. `--unmanaged`, which runs no part of the recipe, still runs its character check, with the same sentence, before it downloads anything: a digest tool such as GNU `sha256sum` escapes such a file name in its output, so the authentic download would fail its digest check. Trailing slashes are removed from it. With no `--dir`, a `HOME` that is unset, empty, or not an absolute path fails with the recipe's `HOME` sentence, whatever `XDG_STATE_HOME` holds. The script creates the directory when it is missing, just before it downloads, and a failed install leaves a directory it created empty. The binary is `<directory>/<name>`, and a directory at that path fails the install.
- **Arguments.** `--help` and `-h` print the usage to stdout and exit 0. `--skip-post-install` skips the post-install command, and exists only in a script whose package declares one in its configuration file; in any other it is an unknown option, and `--help` lists it only where it exists. `--unmanaged` installs a [side copy](#a-side-copy), needs `--dir`, and every script has it. An unknown option, an `--unmanaged` without `--dir`, an `--unmanaged` `--dir` that [holds the recorded binary](#a-side-copy) or that already contains the target when the script cannot check the record, a `--dir` without a value or with a relative path, a second version, and a malformed version each print one sentence and the usage line to stderr and exit 2. The script reads no environment variable of its own.
- **The platform.** `uname -s` gives the operating system and `uname -m` the architecture. In the asset names below, `<name>` is the release name.

  | `uname -s` | `uname -m` | Asset |
  | --- | --- | --- |
  | `Darwin` | `arm64`, or `x86_64` under Rosetta | `<name>-darwin-arm64` |
  | `Darwin` | `x86_64` | `<name>-darwin-x64` |
  | `Linux` | `x86_64` or `amd64` | `<name>-linux-x64` |
  | `Linux` | `aarch64` or `arm64` | `<name>-linux-arm64` |

  Rosetta reads as `sysctl -n sysctl.proc_translated` printing `1`; a `sysctl` that fails or prints anything else, as on an Intel Mac, which has no such key, means native. On Linux, `ldd --version` mentioning `musl` on stdout or stderr means the C library is musl, and the asset gains `-musl`, such as `notes-linux-x64-musl`. A missing `ldd`, or one that fails without mentioning `musl`, means glibc. Any other operating system or architecture fails and names what `uname` printed.
- **Before downloading.** The script checks, in order, its arguments, the platform, a downloader, a digest tool, the install directory, the install path's characters, and, unless `--unmanaged` is set, the installation record's directory, which the first part of the [installation record's recipe](../core/installation-record.md) resolves and creates, or, under `--unmanaged`, that `<directory>/<name>` is not the binary `install.json` records, as [A side copy](#a-side-copy) states. A failure in any of them downloads nothing and installs nothing.
- **Downloading.** The asset and `SHA256SUMS` come from `https://github.com/<repository>/releases/download/<tag>/`, where `<tag>` is the release the version names, or from `https://github.com/<repository>/releases/latest/download/` with no version, where `<repository>` is the `owner/name` init read from the package manifest. The repository and the application can have different names. `curl` runs with `--fail --location --silent --proto '=https' --proto-redir '=https' --tlsv1.2`, so no redirect leaves HTTPS. With no `curl`, the script uses a `wget` whose `--version` names GNU Wget, and runs it with `--quiet --secure-protocol=TLSv1_2` on the HTTPS URL. GNU Wget does not limit the protocol of a redirect, so under `wget` only GitHub's HTTPS responses choose where a download goes. BusyBox `wget` may not verify certificates, so it counts as no downloader. A failed download prints the script's own sentence, naming the URL, and none of the downloader's. A digest tool is `sha256sum`, else `shasum -a 256`. A missing downloader or digest tool fails and names what to install.
- **Verifying.** The script reads the asset's digest from `SHA256SUMS` under [the release shape](#the-release-shape). A `SHA256SUMS` that lists no line for the asset, or two lines for it with different digests, fails and names the asset and the release. A download whose SHA-256 digest differs fails and names the asset.
- **Placing.** The download lands in a staging file that `mktemp` creates in the install directory, `.<name>.XXXXXX`, and `SHA256SUMS` in a second one there, `.<name>.sums.XXXXXX`. Once verified, the script makes it executable with mode `755` and renames it to `<directory>/<name>` with `mv -f`, which replaces an existing file or symbolic link of that name whole. A running copy of the old binary keeps running.
- **Recording.** After the rename, the second part of the installation record's recipe writes `install.json` with the method `script`, the path `<directory>/<name>`, and the digest of the binary in place. Installing again replaces the record, so the last install wins, except under [`--unmanaged`](#a-side-copy), which writes none.
- **Cleanup.** A trap removes the staging file and the downloaded `SHA256SUMS` when the script exits. `SIGHUP`, `SIGINT`, and `SIGTERM` end the script with exit 1 through the same trap, because `dash` runs no exit trap when a signal ends it.
- **PATH.** After the install, unless `--unmanaged` is set, when no `:`-separated entry of `PATH` is exactly the install directory, the script prints that the directory is not on `PATH` and the `export` line that adds it. When `command -v <name>` finds a file other than the installed binary, the script names the file that runs first and says to remove it or move the install directory earlier on `PATH`. It never edits a shell profile. Under `--unmanaged` it prints neither.
- **The post-install step.** After the PATH advice, the script runs the [post-install command](#the-post-install-command), and then prints the [post-install message](#the-post-install-message), as the sections below state. A package that declares neither gets the script with no post-install step. Under `--unmanaged` the script runs no command and prints no message.
- **Output.** Every line goes to stderr and opens with `<name>: `, other than `--help`, which goes to stdout, the indented `export` line, the indented post-install command line, and the post-install command's own output, which passes through to the script's stdout and stderr. A failure is one sentence that says what went wrong and one that says what to do, and exits 1, or 2 for an argument error.
- **A whole script or none.** The script defines each step as a function and calls them from its last line, so a download that `curl | sh` cuts short runs nothing.
- **What it never does.** The script runs the installed binary only as the application's post-install command, never asks for elevated rights, writes nothing itself outside the install directory and, unless `--unmanaged` is set, the installation record, and takes no input that exists only for tests. What the post-install command writes is the application's. It does not run on Windows.

## A side copy

```text
notes: Downloading notes-linux-x64 from the latest release of me/notes.
notes: Installed /tmp/try/notes.
```

`install.sh --unmanaged --dir <directory>` installs a side copy beside a live install, such as to try a release. A normal install would move the installation record to the new copy and leave the live binary without the matching record [self-update](../plugins/self-update.md) needs. A side copy leaves that record and the recorded binary alone.

- **What it does.** The script checks, downloads, verifies, and places the binary at `<directory>/<name>` exactly as it does without the flag, except that it runs no part of the installation record's recipe other than its path-character check, which protects the digest comparison, and it reads the installation record, as the next item states, to refuse a directory that holds the recorded binary. It resolves the record directory for that read the way the recipe's first part does, and creates and writes nothing there.
- **The directory.** `--unmanaged` needs `--dir`, and without it the script prints `--unmanaged needs --dir <directory>, the directory for the side copy.` and exits 2, because the default directory holds the live binary, which a side copy would replace while the record kept naming it. A `--dir` that holds the binary `install.json` records fails before the script downloads anything, with `--unmanaged cannot install into <directory>, which holds the installation that install.json records. Choose another directory for the side copy with --dir.` and exit 2, so the side copy never replaces the recorded binary. The script compares the recorded path with `<directory>/<name>` as text, and also compares the two directories by physical path, `cd` then `pwd -P`, so the directory given with a trailing slash, as a link, or with `.` or `..` is refused too. It does not compare the files: a link at `<directory>/<name>` to the recorded binary is replaced by the rename and leaves the recorded binary alone, so that install proceeds. A record the script cannot read, or a directory on the record's path it cannot search, fails before it downloads anything when `<directory>/<name>` exists, as a file or a link, even a dangling one, with `Cannot read the installation record <path>, so --unmanaged cannot check whether <directory> holds the recorded installation. Make the file readable, then run the installer again.` when the record itself cannot be read, or `Cannot read the installation record <path>, because <directory on the path> cannot be searched, so --unmanaged cannot check whether <directory> holds the recorded installation. Allow searching <directory on the path>, then run the installer again.` when a directory on its path cannot be searched, and exit 2, because the script cannot tell whether the directory holds the recorded binary; with no `<directory>/<name>`, the side copy cannot replace it and installs. With no record, or a record that names another directory, the script installs as before, with nothing extra on stderr.
- **What it skips.** It creates no installation record directory, writes no `install.json`, prints no PATH advice, and runs no post-install command. An existing `install.json` stays byte for byte as it was, and with none, none exists afterward. Where the package declares a post-install command, the script prints the command line under its own sentence, `<name>: Skipped the post-install command, which would point shared setup at this copy. Run it only to make this copy the one that is set up:`, because running the command from the side copy would point shared setup, such as MCP registrations and service units, at it. With `--skip-post-install` too, the script prints the sentence above, not its own. It prints no post-install message.
- **Never inferred.** The flag is the only way into the mode. Requiring `--dir` does not infer the mode from it: a `--dir` that differs from the recorded path does not select it.
- **The side copy.** A binary with no record is one installed some other way, so self-update refuses it with that sentence and update notices skip it. That holds for a `--dir` outside the package-manager roots. Core derives an installation from the path when no record matches, so a side copy placed under a Homebrew Cellar or a package manager's global root, such as npm's `<prefix>/lib/node_modules`, gets that package manager's update notice, and self-update refuses it with that package manager's command, as [Reading the installation](../core/installation-record.md#reading-the-installation) states. To get a side copy without package-manager advice, use a `--dir` outside those roots. Files that plugins write once per user, such as completion, a service, and MCP registrations, stay pointed at the live install, because the side copy runs no command that rewrites them.

## The post-install command

```text
mimir: Running the post-install command:
  /home/me/.local/bin/mimir setup
mimir: The post-install command failed with exit status 3, and mimir is installed. Run it again to finish setting up mimir:
  /home/me/.local/bin/mimir setup
mimir: Skipped the post-install command. Run it to finish setting up mimir:
  /home/me/.local/bin/mimir setup
```

The post-install command is one command a package declares as argument words in `postInstall.command` of its [configuration file](build.md#the-configuration-file), such as `["setup"]` or `["completion", "install"]`: a non-empty array of strings, the words an operator types after the application's name. The script runs the installed binary with those words once the install is recorded.

- **The words.** Init renders each word as a single-quoted shell word, so the script passes it to the binary byte for byte, and no character is rejected. Nothing checks that the words route to a Command with an action; words that route nowhere fail on the operator's install through **A failure** below.
- **When.** The command runs once, after `install.json` is written and after the PATH advice, so a command that reads the installation record finds the installation it describes. It runs as `<directory>/<name>` followed by the words, by absolute path, so an install directory that is not on `PATH` runs it the same.
- **The command line.** The script prints the command on a line of its own, indented two spaces, as the installed path and the words, each quoted for `sh` when it holds a character the shell reads specially, so the operator can copy it to run the command again. Each line below that names the command ends with a colon and is followed by that line.
- **The announcement.** Before it runs, the script prints `<name>: Running the post-install command:` and the command line.
- **stdin.** The command reads the script's stdin when that is a terminal, as under `sh install.sh`. Otherwise it reads `/dev/tty` when that opens, as under `curl ... | sh`, where the script itself arrives on stdin. Otherwise, as in CI or a container build, it reads `/dev/null`. The application's own [interaction](../core/interaction.md) rules then decide whether it asks anything.
- **Everything else is inherited.** The command runs in the script's working directory with its environment, stdout, and stderr.
- **A failure.** A command that exits with a status other than 0 prints `<name>: The post-install command failed with exit status <status>, and <name> is installed. Run it again to finish setting up <name>:` and the command line, and the script goes on to the message and exits 0, because the binary is verified, placed, and recorded. Its own output has said why it failed.
- **A signal.** A `SIGHUP`, `SIGINT`, or `SIGTERM` the script receives while the command runs, as Ctrl-C delivers it to both, ends the script through its trap with exit 1, as at any other step, and the installed binary and `install.json` stay in place. A signal that reaches the command alone ends it with a status above 128, which is a failure as above.
- **Skipping it.** Under `--skip-post-install`, the script runs nothing and prints `<name>: Skipped the post-install command. Run it to finish setting up <name>:` and the command line in place of the announcement. Under [`--unmanaged`](#a-side-copy) it also runs nothing, and prints the command line under a sentence that says running it would point shared setup at the side copy.
- **Not on self-update.** [Self-update](../plugins/self-update.md) never runs the command; a plugin refreshes after a replace through `afterReplace`. Running the installer script again runs the command again.
- **What the command keeps.** A command that records what it binds at install, such as the directories an application resolved, writes a file of the application's own in the [installation record](../core/installation-record.md), which self-update leaves in place.

## The post-install message

The post-install message is text a package declares in `postInstall.message` of its [configuration file](build.md#the-configuration-file), such as what to run next. The script prints it last, after the post-install command ran, failed, or was skipped, and after the PATH advice when no command is declared. Under [`--unmanaged`](#a-side-copy) it prints no message.

- **The text.** Init renders the message as a single-quoted shell word, so it prints byte for byte, and no character is rejected. It holds no placeholder; the installed path is in the lines above it.
- **Each line.** The message goes to stderr, and each of its lines opens with `<name>: `. A line break at the end of the message ends its last line.

## The release shape

```sh
# A repository's own release workflow, for version 1.4.0 of notes, on the commit the pushed tag v1.4.0 names:
for target in darwin-arm64 linux-x64 linux-arm64; do
  loom build --release --target "bun-$target" --out "dist/notes-$target"
done
(cd dist && sha256sum notes-* > SHA256SUMS)
gh release create v1.4.0 dist/notes-* dist/SHA256SUMS --verify-tag   # add --prerelease for 1.5.0-next.2, --latest=false for an older line
```

The installer script, self-update, and the Homebrew formula use the same release shape, each under the package's `tagPrefix` when the configuration file sets one. Each repository's release workflow publishes it.

- **The tag.** A release is the GitHub Release of the tag `v<version>`, where `<version>` is the package's `version`, or of `<tagPrefix>v<version>` when the configuration file sets [`tagPrefix`](build.md#the-configuration-file), as a repository that releases several packages or languages under their own tags does. Every release of a package carries the same prefix. The latest release is the one GitHub's `releases/latest` resolves, which is never a draft or a prerelease. GitHub reads neither from the tag: a version with a prerelease part, such as `1.5.0-next.2`, is published as a GitHub prerelease, and a release that is not the highest stable version, such as a `1.3.1` after `1.4.0`, is published with `--latest=false`, so `releases/latest` stays the highest stable version. A repository has one latest release, so in a repository whose packages carry a `tagPrefix`, the package whose installer script installs with no version owns it, and every other package's release is published with `--latest=false`. Self-update needs no latest release of its own: an application whose prefix the latest release does not carry finds its newest stable release in the repository's release feed, under [The release channel](../plugins/self-update.md#self-update-plugin).
- **The assets.** One binary per platform, named `<name>-<os>-<arch>`, with `-musl` for a musl Linux build: `darwin-arm64`, `darwin-x64`, `linux-x64`, `linux-arm64`, `linux-x64-musl`, and `linux-arm64-musl`. A release carries the ones it supports. Each is the binary `loom build --release --target bun-<os>-<arch>` compiles, whose release facts name the same asset. In a Rust package, each is the binary `loom build --release --target <triple>` builds, under [loom build in a Rust package](build.md#loom-build-in-a-rust-package). An `x64` build with the `-baseline` or `-modern` variant is not an asset the script fetches.
- **The release name.** The asset's `<name>` is the name `loom build` reads: `--name`, else the configuration file's `name`, else `bin`, or in a Rust package the binary target's name, under [loom build in a Rust package](build.md#loom-build-in-a-rust-package). `loom init` renders the installer script's asset from the same `name` key, so run `loom init --only install` after setting it. With the key set, the formula and the npm launcher install the command under the release name, while `install.sh` installs it under the name init scaffolds with, `bin`'s, and records the installation under that name. Without the key or `--name`, the build, the formula, and the installer use the name `bin` gives, and for a `bin` with several keys `install.sh` uses the package name without its scope. In a Rust package they use the binary target's name, and `install.sh` installs and records the binary under it.
- **`SHA256SUMS`.** One line per asset: 64 lowercase hexadecimal digits, two spaces or a space and `*`, and the asset's file name, then a newline. This is what `sha256sum` and `shasum -a 256` print in the directory that holds the assets. A reader matches the file name exactly and ignores every other line.

## The loom binary

```sh
curl --proto '=https' --tlsv1.2 -fsSL https://raw.githubusercontent.com/dbtlr/loomcli/main/install.sh | sh
curl --proto '=https' --tlsv1.2 -fsSL https://raw.githubusercontent.com/dbtlr/loomcli/main/install.sh | sh -s -- 0.23.0
```

Each release of `@loomcli/loom` also publishes `loom` as a compiled binary: one asset per platform, named `loom-<os>-<arch>` with `-musl` for a musl Linux build as [The assets](#the-release-shape) names them, and a `SHA256SUMS` beside them, on the repository's `loom/v<version>` GitHub Release. A binary installed from it needs no Node or Bun to run.

- **The route.** The repository's root `install.sh` is the installer script `loom init` renders for `@loomcli/loom`, whose configuration file sets `tagPrefix` to `loom/`. A version installs the binary from `loom/v<version>`, and no version installs it from the repository's latest release. The repository marks only the tool's releases as latest.
- **Updating.** `loom` has no self-update command. Run the script again to replace an installed binary with the latest release.
- **0.21.0 and 0.22.0.** These versions shipped on the TypeScript libraries' releases, under `typescript/v<version>`. Install one with the script at its own tag:

  ```sh
  curl --proto '=https' --tlsv1.2 -fsSL https://raw.githubusercontent.com/dbtlr/loomcli/typescript/v0.22.0/install.sh | sh -s -- 0.22.0
  ```

  A saved copy of one of those scripts still installs the latest release when it names no version. It cannot install a later version by number, so download the current script for that.
- **What it carries.** The binary holds the files `loom` otherwise reads beside its bundle, the reader scripts the TypeScript adapter runs under Bun and the two authoring skills `loom init` writes, `loom-typescript` and `loom-rust`. It writes the reader script a run hands to Bun to the run's temporary folder, removed when the run ends, and `loom init` writes an authoring skill from what the binary carries. Apart from the hidden release commands, which resolve pnpm beside the npm package, it reads nothing beside itself, so the binary alone is the installation.
- **What still needs a runtime.** A TypeScript application still installs `@loomcli/loom` as a development dependency, and the TypeScript adapter still needs Bun on the `PATH` for the jobs that load the application or build it, under [One package directory](build.md#one-package-directory). A Rust package needs cargo for the same jobs. The jobs that read only files, such as `loom changelog check` and `loom changelog write`, need neither.

## Install loom with Cargo

The `loomcli` name on crates.io is reserved. Until the launcher ships, use the [standalone binary](#the-loom-binary) or run `cargo install --path rust/launcher` from a Loom checkout containing the launcher. Once published, one installation provides both commands:

```sh
cargo install loomcli
loom --version
cargo loom --version
```

Check `command -v loom` first. If another program owns that name, keep it and install just the Cargo command with `cargo install loomcli --bin cargo-loom` (or add `--bin cargo-loom` to the local install). Cargo refuses to overwrite an unrelated executable in its bin directory. A command earlier on `PATH` can also hide the installed one. Use `cargo loom` in either case and remove any Cargo alias named `loom` that would intercept it.

Both commands use the [Cargo launcher](../glossary.md#toolchain), which replaces itself with the standalone tool by its absolute path. Signals reach the tool directly, and the caller sees a death by signal when one ends the tool. Only `cargo-loom` removes the first `loom` argument Cargo inserts. The tool inherits the remaining arguments, working directory and standard streams, and its exit status reaches the caller. The launcher needs neither Node nor Bun. It adds no dependency, workspace member, build script or alias to the application. Building and testing the application with Cargo never invokes the launcher on its own.

### Select the CLI version

Commit the [pin that full Rust init writes](init.md#a-rust-package). For a standalone package it looks like this in `Cargo.toml`:

```toml
[package.metadata.loom]
cli-version = "0.22.0"
```

For a workspace put the key in `[workspace.metadata.loom]` in the root manifest instead. The launcher starts at the nearest `Cargo.toml` in or above the working directory and follows the [workspace root rule](build.md#loom-build-in-a-rust-package). The root and all members use only the workspace setting, even if the root is also a package. A workspace pin takes precedence over any package pin. If the workspace has no pin and the nearest manifest or root holds a package pin, the Cargo launcher and full Rust init stop and tell you to move that key to `[workspace.metadata.loom]` at the root. This keeps a package that joins a workspace from silently changing versions. The command itself still acts on one package. Change the pin explicitly to upgrade or downgrade the tool, independently of `loomcli-core`.

With no applicable pin, even outside a project, the launcher uses the exact CLI version built into the launcher (its crate version). It never consults the latest release. Supply a string with an exact Loom release version, such as `0.22.0` or `0.23.0-rc.1`, without a leading `v`, build metadata or a version range. An unreadable or malformed manifest, invalid setting or unavailable release stops the launch with a correction. There is no fallback to another version.

### Downloads and offline use

The first invocation for a version and platform uses `curl` over HTTPS to fetch the [official binary](#the-loom-binary) and its release's `SHA256SUMS` from GitHub. Versions through 0.22.0 come from the `typescript/v<version>` release, and later ones from `loom/v<version>`. It uses the [installer's platform names and checksum format](#the-release-shape). Unsupported platforms, missing or conflicting checksums, incomplete downloads and digest mismatches fail before execution. Only a verified binary enters the cache. The launcher writes no installation record.

The cache lives under `$XDG_CACHE_HOME/loomcli` when that directory variable is absolute, otherwise under `$HOME/.cache/loomcli`. If neither variable gives an absolute path, the Cargo launcher stops before downloading and asks you to set `HOME`. A repeat run checks the binary against the saved digest and needs no network for a valid hit. A damaged or incomplete entry needs a fresh verified download. Run `cargo loom --version` in the checkout before going offline to fill the cache for that project. The command you run may have its own network requirements.

## Publish a Homebrew formula

Build and publish all four assets for macOS and glibc Linux on arm64 and x64, with their `SHA256SUMS`. The formula uses these four assets and skips musl builds.

Run `loom release formula` from the application checkout at the published tag. The command reads the nearest `package.json` for the application's name, GitHub repository, version, description, homepage, and license. In a Rust package it reads them from `Cargo.toml` instead, from `[package]`, or from the workspace root's `[workspace.package]` for each key the package inherits, as [loom build in a Rust package](build.md#loom-build-in-a-rust-package) reads the name, version, and repository. If `homepage` is absent, it uses the GitHub repository URL. A single SPDX license identifier, such as `MIT`, becomes `license "MIT"`. Identifiers joined only by `OR` become Homebrew's `any_of` list, so `MIT OR Apache-2.0` becomes `license any_of: ["MIT", "Apache-2.0"]`, and identifiers joined only by `AND` become its `all_of` list. Any other expression, one with parentheses, `WITH`, or both operators, stops the command before it writes the formula, with a sentence that names the license: simplify the license, or render the formula with a simpler one and edit its `license` line by hand. The formula's `desc` comes from the package's description, and `brew audit --strict` rejects a description that starts with an article or ends with a full stop. The command names the assets and the installed command as `loom build` does: from `--name`, else the `name` key of the [configuration file](build.md#the-configuration-file), else `bin`. Each asset's URL names the release `v<version>`, or `<tagPrefix>v<version>` when the configuration file sets [`tagPrefix`](build.md#the-configuration-file). It reads no other key, and fails with code 2 on a configuration file that cannot be used. A build that sets its name with `--name` alone needs the same `--name` here, so set `name` once instead.

Run this step after publishing the GitHub Release. The example uses the published sums from the build, a checked-out tap repository in `TAP_DIR`, and a pinned Loom CLI that provides `release formula`.

```sh
loom release formula --checksums dist/SHA256SUMS --output "$TAP_DIR/Formula/notes.rb"
git -C "$TAP_DIR" add Formula/notes.rb
if ! git -C "$TAP_DIR" diff --cached --quiet -- Formula/notes.rb; then
  git -C "$TAP_DIR" -c user.name="release bot" -c user.email="release-bot@users.noreply.github.com" \
    commit -m "Update notes formula"
fi
git -C "$TAP_DIR" push
```

The command creates the output file's parent folder when it is missing. The commit step runs only when the formula changed, so a rerun for the same release succeeds, and it sets the commit identity because a fresh runner has none. The push runs every time, so a rerun after a push that failed publishes the commit that is already there. The output file's base name sets the formula name, and Homebrew installs the binary under the application's name. A missing checksum stops the command before it writes the formula and names the asset to publish. The release workflow owns the tap checkout, credentials, commit, and push.

The formula's `test do` block runs the installed binary with `--version`, and `brew test` passes when it exits 0. That option comes from the [version plugin](../plugins/version.md), so the test passes only for an application that installs it. The application `loom init` scaffolds installs no version plugin, and for such an application `brew test` fails. Add the version plugin to the application, or edit the `test do` block to run something the application accepts. `loom release formula` writes the whole file again on each release, so an edited test must be made again after each run.

For a tap repository named `me/homebrew-tools`, operators can install the formula with `brew install me/tools/notes`.
