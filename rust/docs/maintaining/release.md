---
description: How the eight Loom CLI crates for Rust are released. The cut and its pull request, the workflow that publishes them when that pull request merges, the checks and checksums it holds them to, the crates.io settings, publishing by hand when the workflow cannot finish, and the rehearsal against a local registry.
binds: rust
---

# Releasing the Rust crates

A Rust release publishes eight crates to crates.io at one version, then records the annotated tag `rust/v<version>` and a GitHub Release for it. A maintainer cuts the version in a pull request. Merging that pull request is the only authorization: [the workflow](#the-workflow), `.github/workflows/release-rust.yml`, then publishes the crates and records the release. It holds no registry secret, and every write reads first, so a repeated run finishes what is missing and changes nothing else.

A minor version names the feature set shared across languages. Release that minor when Rust provides the whole set. The implementations can publish on different dates and ship patch fixes independently. Rust keeps its own [change fragments](../../.changes/README.md) and [changelog](../../CHANGELOG.md). [`loom changelog write`](../../../docs/toolchain/changelog.md) updates the version and the matching internal requirements together.

The workflow, the pull request guard, and a maintainer who [publishes by hand](#publish-by-hand) all run `rust/scripts/release.mjs`, which needs Node.js, Git, and cargo, and `gh` to plan or record a release, and installs nothing. It acts on the Git checkout that holds the working directory, wherever the script itself is, and runs from any directory in that checkout.

## What a release publishes

The eight library crates under [`crates/`](../../crates), in this order:

| Order | Crate | Depends on, among the eight |
| --- | --- | --- |
| 1 | `loomcli-style` | none |
| 2 | `loomcli-derive` | none |
| 3 | `loomcli-core` | `loomcli-style`, `loomcli-derive` |
| 4 | `loomcli-validators` | `loomcli-core` |
| 5 | `loomcli-mcp` | none |
| 6 | `loomcli-plugins` | `loomcli-core`, `loomcli-validators`, `loomcli-mcp` |
| 7 | `loomcli-prompts` | `loomcli-core` |
| 8 | `loomcli-testing` | `loomcli-core`, `loomcli-plugins` |

Crates.io accepts a crate only when every dependency it names is already there, and `cargo publish` verifies a crate by building it against the registry, so each crate publishes after the crates it depends on. The order counts normal, build, and optional dependencies, such as `loomcli-testing`'s optional `loomcli-plugins`. It leaves out dev-dependencies: each crate names its dev-dependencies on the others, and on the unpublished `loomcli-voice`, by `path` alone, and `cargo package` strips a path dependency with no `version`, so a cycle such as `loomcli-core` testing with `loomcli-testing` never reaches a published manifest.

The Cargo launcher in `launcher/`, the `loomcli` crate, is the one other crate this workspace publishes. It carries the Loom tool's version and is published with [the tool's release](../../../docs/maintaining/release-workflow.md#the-cargo-launcher), never with this one. The library cut leaves its version alone, and `release.mjs` acts on it only under `--unit launcher`.

Every remaining workspace member, the lessons under `examples/`, the conformance applications under `conformance/apps/`, `conformance/harness`, `docs/check`, and `tools/voice`, sets `publish = false`. Each crate under `conformance/apps/` sets its own `version = "0.0.0"`, so a cut leaves the applications alone. The shared cases pin that version in the `--version`, manifest and man page output of `projections`, the manifest output of `projections-flat`, and the manifest and MCP output of `agents`. `conformance/harness`, `docs/check`, and `tools/voice` print no version, and inherit it.

Each library crate inherits its version from the root's `[workspace.package]`, and each internal requirement is declared once, with a `path` and a `version`, in the root's `[workspace.dependencies]`. The release's configuration sits in [`crates/loomcli-core/loom.config.json`](../../crates/loomcli-core/loom.config.json), because `loom` cuts a package and the workspace root is a virtual manifest with no `[package]`. A cut from `loomcli-core` sets the root's version, which all eight crates inherit, and the six requirements beside it, so one cut versions all eight libraries and `sharedVersion` lists nothing. The file sets `tagPrefix` to `rust/` and points `paths.changes` and `paths.changelog` at `rust/.changes/` and `rust/CHANGELOG.md`.

A packaged crate holds its `src/`, its `build.rs`, its `README.md`, its `LICENSE`, and any other license texts it carries, under the root's `include` list. Each crate's `LICENSE` is a link to the repository's MIT license, and `cargo package` writes the linked file's text into the package. Tests stay out, because their dev-dependencies are stripped, so `cargo package` warns once for each test target it leaves out. Those warnings are expected.

## Prerequisites

- A clone of `dbtlr/loomcli` with full history, because the cut orders fragments by the commit that added each one. A shallow clone fails the cut.
- The toolchain `rust/rust-toolchain.toml` pins, which rustup installs when cargo first runs in `rust/`, and Node.js 22 or newer.
- A `loom` with support for Cargo workspace versions and path dependency requirements. To use the checkout’s build, run `pnpm install --frozen-lockfile` and `pnpm run build` from `typescript/`. The setup below defines `loom` to run it from any directory.
- To publish by hand, a crates.io account that owns all eight crate names, and an API token with the `publish-update` scope for them, saved with `cargo login`.
- To record a release by hand, `gh`, signed in with permission to create tags and releases in `dbtlr/loomcli`.

From the repository root, set the version, define `loom` over the checkout's build by its absolute path, and keep cargo's temporary files in the checkout's `.scratch/`, as [the checks](../../AGENTS.md#checks) do:

```sh
repository=$(pwd -P)
loom() { node "$repository/typescript/packages/loom/dist/main.js" "$@"; }
version=0.22.0  # example only, set the target for this cut
mkdir -p "$repository/.scratch/tmp" && export TMPDIR="$repository/.scratch/tmp"
cd rust
```

If a compatible `loom` is already on your `PATH`, skip the function.

## Review the authoring skill

The [Rust authoring skill](../../skills/loom-rust/SKILL.md) teaches the API of these crates. The shared toolchain distributes it through `loom init`, but only a Rust release establishes which crate versions its advice covers. Review it by hand before every Rust cut.

Before the cut, read every pending feature and breaking fragment in [`.changes/`](../../.changes/README.md) against what `SKILL.md` and each file in `references/` teach, and read the cycle's diff where a fragment is unclear. Update each passage a change makes wrong or incomplete in an ordinary pull request, and merge it before [the cut](#cut-the-version). `loom` ships the skill, so that pull request takes a fragment under [`typescript/packages/loom/.changes/`](../../../typescript/packages/loom/.changes/README.md) that describes what the skill now teaches.

The cut sets the skill's `metadata.version` to the release version, even when the review changed nothing. The skill's links name `rust/v<metadata.version>`, so they name this release's tag from then on.

## Write the narrative

Read the Migration section of each pending breaking fragment before the cut. When one says that the compiler does not report a change, write a narrative that names each such change, and check each line against its fragment and the source. The merge publishes the notes, so a narrative that is missing at the cut is missing from the release. When every change is reported and the cut supersedes no unpublished version, leave the narrative out.

## Cut the version

On a branch from `main`, cut from `loomcli-core`, pin the crate READMEs' repository links to the release tag, set the authoring skill's version, refresh `Cargo.lock`, and commit:

```sh
git fetch origin && git switch -c release/rust-v$version origin/main
narrative="$repository/.scratch/narrative.md"  # leave --narrative out of both commands when there is none
(cd crates/loomcli-core && loom changelog check && loom changelog write --target $version --narrative "$narrative" --dry-run)
(cd crates/loomcli-core && loom changelog write --target $version --narrative "$narrative")
perl -pi -e "s{(github\.com/dbtlr/loomcli/(?:blob|tree))/(?:main|rust/v[0-9][^/]*)/}{\$1/rust/v$version/}g" crates/*/README.md
perl -pi -e "s{^(  version: )\"[^\"]*\"\$}{\$1\"$version\"}" skills/loom-rust/SKILL.md
cargo metadata --format-version 1 > /dev/null   # refreshes Cargo.lock, which the cut leaves alone
description="new commands"                  # a few words that name the release
git add -A .changes CHANGELOG.md Cargo.toml Cargo.lock crates/*/README.md skills/loom-rust/SKILL.md
git commit -m "chore(rust): Release rust/v$version - $description"
```

The dry run prints the changelog section and the next version and writes nothing. The cut consumes the fragments, writes the section into `rust/CHANGELOG.md`, and sets `version` in the root's `[workspace.package]` and in the six entries of `[workspace.dependencies]` that name a published crate. `loomcli-voice` has no `version` and stays as written.

crates.io shows the README a version was published with, so each crate's README links to the repository at its own release's tag. The `perl` line rewrites every `blob/` and `tree/` link into `dbtlr/loomcli`, whether it names `main` or an earlier `rust/v<version>`, to `rust/v$version`, so the READMEs on `main` name the last release between releases. A link is live once the workflow creates the tag.

The second `perl` line sets `metadata.version` in the authoring skill's frontmatter, which `loom init` reads to render the skill's links at `rust/v$version`. Check that `git show HEAD -- skills/loom-rust/SKILL.md` shows that one line changed. Expect no diff for that file if the skill already names the release version.

The commit is the pull request's title, `chore(rust): Release rust/v<version> - <description>`. It does not begin with `chore(release)`, because that prefix is the TypeScript release's, which the [PR guard](../../../docs/maintaining/pr-guards.md) holds to its own form. Use `--target` for a chosen version at or above the fragment minimum. A patch release whose fragments are all fixes may omit it.

Push the branch and open a pull request. When the commit changes `skills/loom-rust/SKILL.md`, give the pull request the `skip-changelog` label, and state in its description that the change records the skill's release review. The [PR guard](../../../docs/maintaining/pr-guards.md#ordinary-prs) asks for the label because `rust/skills/` is an input of the `@loomcli/loom` build, and a version alone changes nothing the skill teaches. Review the diff: the version line, the six requirement lines, the changelog section, the deleted fragments, the pinned links in the eight READMEs, the skill's `metadata.version`, and the versions of the members that inherit it in `Cargo.lock`. The [guard](../../../docs/maintaining/pr-guards.md#rust-releases) checks the title, the version, the links, the skill, and the changelog.

Merging the pull request publishes the release. Squash-merge it once the checks pass, so that the release commit is the whole reviewed pull request, and watch the run of `Release Rust` that the merge starts.

## The workflow

`release-rust.yml` runs on every push to `main`, and on `workflow_dispatch` with no inputs. It is a separate file from the [TypeScript workflow](../../../docs/maintaining/release-workflow.md), because crates.io and npm trust a workflow by its file name. The eight library crates trust this one, and the npm packages and the Cargo launcher trust the other, so neither workflow can publish what the other one does. All runs share the concurrency group `release-rust`, and a running release is never cancelled.

The signal is the version in the root's `[workspace.package]`, not the title of a commit. The **release commit** is the first-parent commit on `main` that set that version. Every run publishes, checks, and tags that commit, whatever landed on `main` after it, so the eight crates and the tag come from one source. A run reads its scripts from the commit that started it, so a fix to the workflow reaches a release that has already been cut. Each job checks out the starting commit with full history and finds the version and the release commit itself, and `release.mjs commit` fails in a shallow clone. A job takes only three things from another: whether to run, the checksums, which it compares with its own packages, and the notes, which are text and which `record` downloads by the artifact ID `plan` hands on, so another job cannot replace them.

| Job | Runs when | Permission | Environment |
| --- | --- | --- | --- |
| `plan` | Every run | `contents: read` | None |
| `check` | A crate is missing | `contents: read` | None |
| `publish` | A crate is missing | `id-token: write`, `contents: read` | `release` |
| `record` | The tag or the Release is missing | `contents: write` | `release` |

- **`plan`** reads the version, the release commit, each crate's entry in the crates.io index, the tag, and the GitHub Release. When nothing is missing, the run ends there. Otherwise it reads the crate READMEs, the authoring skill, and `rust/CHANGELOG.md` at the release commit, and stops the run when a `blob/` or `tree/` link into `dbtlr/loomcli` in a crate's README names any ref but `rust/v<version>`, when the authoring skill's `metadata.version` is not the version, or when the tag exists and names a commit other than the release commit. When the Release is missing, it also writes the notes, the version's section of `rust/CHANGELOG.md`, with the [release tool](../../../docs/maintaining/release-workflow.md#release-tool), so a section that is missing or empty stops the run before anything is published.
- **`check`** runs the [checks](#check-the-release-commit) on the release commit and packages the eight crates, building each one from its packaged form. It hands on the SHA-256 of each package.
- **`publish`** compiles nothing and runs no build script, so no dependency's code runs in the job that can ask for a token. It packages the crates again without building them, and stops unless all eight match the checksums from `check`. It then compares every crate the index already lists at the version with its package, and stops before the first upload when one differs. Only then does it exchange GitHub's OIDC token for a crates.io token, which lasts 30 minutes and is revoked when the job ends. It publishes the missing crates in the order above, and stops at the first failure.
- **`record`** packages the crates once more without building them, and stops unless the index lists all eight with the same checksums. It then creates the annotated tag `rust/v<version>` on the release commit, and the GitHub Release with the notes. The Release is never marked as the latest: `loom`'s installer reads `releases/latest`, which belongs to the `loom` tool's releases. An existing tag on the release commit and an existing Release are kept as they are.

`publish` and `record` restore no cache, because a cache can carry in code from a job that ran a dependency's code.

Cargo writes the commit into each package, so equal checksums prove that a crate on crates.io was built from the release commit. The bytes also depend on the toolchain, and on the registry: cargo records a compatible version of each sibling crate in the package's `Cargo.lock`. After a newer compatible version is published, such as the next patch, packaging an older version can give other checksums from the same commit.

Every third-party action is pinned to a full commit SHA with its version in a comment. GitHub's own `actions/*` stay on their major tags.

### Settings outside the repository

- Each crate has a trusted publisher on crates.io, under **Settings**, then **Trusted Publishing**, on the crate's page. An owner of the crate adds it once, with exactly these values:

  | Field | Value |
  | --- | --- |
  | Publisher | GitHub |
  | Repository owner | `dbtlr` |
  | Repository name | `loomcli` |
  | Workflow filename | `release-rust.yml` |
  | Environment | `release` |

  A crate without one fails its upload, and so does a value that differs, except an empty Environment, which fails nothing and removes that crate's pin to `main`. Read each saved publisher back. The crates before it stay published. Add or correct the publisher, then re-run the failed job. crates.io attaches a trusted publisher only to a crate that exists, so a maintainer publishes the first version of a new crate by hand.
- The `release` environment admits `main` alone, holds no secret, and has no reviewer. The [TypeScript workflow](../../../docs/maintaining/release-workflow.md#repository-settings) shares it.

## When the workflow stops

- **A network failure, a rate limit, or a runner that was lost.** Re-run the failed jobs with `gh run rerun <run-id> --failed`. The run reads what is published and finishes the rest.
- **A defect in the workflow or in `release.mjs`.** Fix it on `main` through an ordinary pull request. The merge starts a new run, which publishes the same release commit.
- **A check fails, and no crate is published.** The version cannot be published by the workflow. Fix the cause on `main`, with a fix fragment in `rust/.changes/` even when the fix would not otherwise need one, because a cut with no fragment fails, and cut the next version, which supersedes it. Say in that cut's narrative that the earlier version was not published.
- **crates.io refuses a crate, and others are published.** Fix the cause on `main`, with a fragment as above, and cut the next patch version, which publishes all eight again. When the version itself must be completed, [publish the rest by hand](#publish-by-hand). crates.io never deletes a version, and a yanked version is still taken.
- **GitHub refuses the tag with a 403.** GitHub can refuse a workflow's token a tag on a commit when a workflow file on `main` has changed since, as after a fix to this workflow. The crates are published. Run the setup under [Publish by hand](#publish-by-hand), then the `loom changelog notes` and `node "$release" record` commands in the first block of [Publish and record](#publish-and-record). `record` creates the tag and the Release. The `gh` login needs the `workflow` scope for the same reason, which `gh auth refresh --scopes workflow` adds.
- **A checksum differs.** A crate at this version was published from another source, or a newer compatible version has reached crates.io since. Settle how before anything else is published. After a release that was partly published by hand from a later commit, finish it by hand too.

Until the version is complete or superseded, each push to `main` starts a run that stops in the same place.

## Publish by hand

Publish by hand when the workflow cannot finish, such as while GitHub Actions or trusted publishing is unavailable. These are the workflow's own steps, for the version `main` carries. In a clean checkout, run the setup in [Prerequisites](#prerequisites) first. Then find the release commit from `main`, and keep `main`'s copy of the scripts, so a fix made after the cut is used:

```sh
git fetch origin && git switch --detach origin/main
mkdir -p "$repository/.scratch/release" && cp -R scripts "$repository/.scratch/release/"
release="$repository/.scratch/release/scripts/release.mjs"
release_commit=$(node "$release" commit)
git switch --detach "$release_commit"
version=$(sed -n 's/^version = "\(.*\)"/\1/p' Cargo.toml | head -1)
```

### Check the release commit

```sh
cargo fmt --all --check
cargo clippy --workspace --all-targets --all-features -j 4 -- -D warnings
cargo test --workspace --all-features -j 4
node "$release" package --sums "$repository/.scratch/SHA256SUMS"
```

`package` runs `cargo package` over the eight together. It builds each crate from its packaged form, with the other seven taken from a temporary registry of the packages it just made, so it proves every crate builds as crates.io will hold it before any of them exists there. `cargo package --list -p <crate>` shows what one crate holds. Stop here when any check fails. Nothing has been published.

### Publish and record

```sh
node "$release" publish --sums "$repository/.scratch/SHA256SUMS"
(cd crates/loomcli-core && loom changelog notes $version) > "$repository/.scratch/notes.md"
node "$release" record --notes "$repository/.scratch/notes.md"
```

`publish` uses the token `cargo login` saved. It skips a crate the index lists with the same checksum, and waits for the index to list each crate it uploads, so the next one resolves it. `record` reads the tag and the Release through `gh`, and creates what is missing. Run either again after a failure.

To complete a partly published version from a later commit that holds a fix, use cargo directly, because the script stops when a published crate's checksum differs. Check out that commit, and read `git log --oneline "$release_commit"..HEAD` first, because every change it lists ships in the version. When the fix changes a crate that is already published, cut the next patch instead, rather than publish a crate whose source differs from the tag. Run the three cargo checks there, then publish each missing crate in the order above. `cargo publish` builds each one against crates.io before it uploads:

```sh
cargo publish --registry crates-io -p <crate> --locked -j 4
```

When all eight are published, record the release on that commit:

```sh
git tag -a "rust/v$version" -m "Loom CLI for Rust $version" HEAD
git push origin "refs/tags/rust/v$version"
(cd crates/loomcli-core && loom changelog notes $version) > "$repository/.scratch/notes.md"
gh release create "rust/v$version" --verify-tag --latest=false --title "rust/v$version" --notes-file "$repository/.scratch/notes.md"
```

A GitHub Release created without the script can be marked as the latest by mistake. Correct it with `gh release edit "rust/v$version" --latest=false`, and mark the `loom` tool's newest release as the latest again: the newest `loom/v` release, or `typescript/v0.22.0` before the first one.

## Rehearsing a release

The same script runs against a registry on the loopback address, with no crates.io token. Run it in a scratch clone of the repository, with a private `CARGO_HOME` and `TMPDIR` under the checkout's `.scratch/`, and no `rust/target` copied in:

1. **A local registry.** Install one into the private `CARGO_HOME`, such as `cargo install cargo-http-registry --locked`, start it on `127.0.0.1` with a registry root under `.scratch/`, and name it in the private `CARGO_HOME`'s `config.toml`:

   ```toml
   [registries.loom-local]
   index = "file://<registry root>"
   ```

   Run `cargo fetch --locked` in the clone's `rust/` before the cut, so `cargo metadata --offline` resolves after it.
2. **The cut.** Cut in the clone as [the cut](#cut-the-version) does, with `cargo metadata --offline --format-version 1` in place of the online refresh. Cargo resolves a dependency that names no registry on crates.io, even when it publishes to another registry, so also add `registry = "loom-local"` to the six entries of the root's `[workspace.dependencies]` that name a published crate, and commit both together. That commit is the release commit. The tracked manifests never name the registry.
3. **The checks and the publish.** Set `release=scripts/release.mjs` in the clone's `rust/`. Run [the checks](#check-the-release-commit), with `--registry loom-local` on `package` alone, then `publish` with `--registry loom-local --index "file://<registry root>"`. The local registry checks no token, and cargo still asks for one, so set `CARGO_REGISTRIES_LOOM_LOCAL_TOKEN` to any placeholder.
4. **A release that stops partway.** Add `--limit 3` to `publish` in a fresh registry, which stops it after three crates, then run it again without the option: it skips the three and publishes five. A third run publishes nothing, and the registry's index gains no commit.
5. **The tag and the notes.** Write the notes with `loom changelog notes`, and run `record` with `--notes`, `--dry-run`, and the same `--registry` and `--index` as `publish`. It compares the checksums and prints the tag and the Release it would create. A rehearsal writes nothing to GitHub.
6. **An author's application.** With `CARGO_REGISTRY_DEFAULT=loom-local`, `cargo add` takes crates from the local registry, so run `loom init --language rust` in an empty directory outside the clone, then `cargo test`, and check with `cargo metadata` that every `loomcli-*` package's `source` is the local registry. `cargo add` writes `registry = "loom-local"` beside each version, where an author's manifest names the version alone. An application that adds `loomcli-plugins` with the `help` and `skills` features and installs both plugins proves `loom docs` and `loom skills export`, which build a reader crate against the same crates.
