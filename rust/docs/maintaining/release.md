---
description: How a maintainer releases the eight Loom CLI crates for Rust by hand. The prerequisites, the cut, the checks before publishing, cargo publish in dependency order with a read before each write, the rust/v<version> tag and GitHub Release, and recovery from a step that fails partway.
binds: rust
---

# Releasing the Rust crates

A Rust release publishes eight crates to crates.io at one version, then records the annotated tag `rust/v<version>` and a GitHub Release for it. A maintainer runs it by hand from a clean checkout; no workflow runs it. Every write reads first, so a release that stops partway is finished by running the same steps again, and a step that already happened changes nothing.

The version, tag, and changelog rules are [ADR-0221](../../../docs/decisions/0221-per-language-versions-and-tags.md)'s: the minor names the shared feature set, the patch belongs to Rust, and Rust keeps its own [`.changes/`](../../.changes/README.md) and [`CHANGELOG.md`](../../CHANGELOG.md). The cut is [`loom changelog write`](../../../docs/toolchain/changelog.md), which sets the version and every internal requirement under [ADR-0230](../../../docs/decisions/0230-loom-finds-a-cargo-workspace-root-as-cargo-does-and-a-cut-updates-the-requirements-on-the-packages-it-versions.md).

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

Every other workspace member, the examples, `conformance/harness`, `docs/check`, and `tools/voice`, sets `publish = false`. The four examples set their own `version = "0.0.0"`, so a cut leaves them alone: `jsonkit` and `textstat` print their version in help, manifest, and manpage output that the shared conformance cases pin, and `doctor` and `explain` are the plugin crates they install. `conformance/harness`, `docs/check`, and `tools/voice` print no version, and inherit it.

Each crate inherits its version from the root's `[workspace.package]`, and each internal requirement is declared once, with a `path` and a `version`, in the root's `[workspace.dependencies]`. The release's configuration sits in [`crates/loomcli-core/loom.config.json`](../../crates/loomcli-core/loom.config.json), because `loom` cuts a package and the workspace root is a virtual manifest with no `[package]`. A cut from `loomcli-core` sets the root's version, which all eight crates inherit, and the six requirements beside it, so one cut versions every crate and `sharedVersion` lists nothing. The file sets `tagPrefix` to `rust/` and points `paths.changes` and `paths.changelog` at `rust/.changes/` and `rust/CHANGELOG.md`.

A packaged crate holds its `src/`, its `build.rs`, its `README.md`, its `LICENSE`, and any other license texts it carries, under the root's `include` list. Each crate's `LICENSE` is a link to the repository's MIT license, and `cargo package` writes the linked file's text into the package. Tests stay out, because their dev-dependencies are stripped, so `cargo package` warns once for each test target it leaves out. Those warnings are expected.

## Prerequisites

- A clone of `dbtlr/loomcli` with full history, because the cut orders fragments by the commit that added each one. A shallow clone fails the cut.
- The toolchain `rust/rust-toolchain.toml` pins, which rustup installs when cargo first runs in `rust/`.
- A `loom` that carries ADR-0230, which until a TypeScript release ships it is the one built from the checkout: from `typescript/`, run `pnpm install --frozen-lockfile` and `pnpm run build`. The setup below defines `loom` to run it from any directory.
- A crates.io account that owns all eight crate names, and an API token with the `publish-update` scope for them, saved with `cargo login`. The names exist on crates.io as empty `0.0.0` placeholders, so the first release updates them.
- `gh`, signed in with permission to push tags and create releases in `dbtlr/loomcli`.

From the repository root, set the version, define `loom` over the checkout's build by its absolute path, and keep cargo's temporary files in the checkout's `.scratch/`, as [the checks](../../AGENTS.md#checks) do:

```sh
repository=$(pwd -P)
loom() { node "$repository/typescript/packages/loom/dist/main.js" "$@"; }
version=0.21.0
mkdir -p "$repository/.scratch/tmp" && export TMPDIR="$repository/.scratch/tmp"
cd rust
```

A shell that holds a published `loom` with ADR-0230 on its `PATH` skips the function.

## Review the authoring skill

The Rust authoring skill, [`skills/loom-rust/`](../../skills/loom-rust/SKILL.md), teaches an agent to author an application on these crates, and `loom init` writes it into a Rust package. This release owns its review, under [ADR-0232](../../../docs/decisions/0232-the-rust-authoring-skill-lives-under-the-rust-root-and-its-links-name-the-rust-release-that-reviewed-it.md), and nothing checks that it happened.

Before the cut, read every pending feature and breaking fragment in [`.changes/`](../../.changes/README.md) against what `SKILL.md` and each file in `references/` teach, and read the cycle's diff where a fragment is unclear. Update each passage a change makes wrong or incomplete in an ordinary pull request, and merge it before step 1. `loom` ships the skill, so that pull request takes a fragment under [`typescript/.changes/`](../../../typescript/.changes/README.md) that describes what the skill now teaches.

Step 1 sets the skill's `metadata.version` to the release version, even when the review changed nothing. The skill's links name `rust/v<metadata.version>`, so they name this release's tag from then on.

## 1. Cut the version

On a branch from `main`, cut from `loomcli-core`, pin the crate READMEs' repository links to the release tag, set the authoring skill's version, refresh `Cargo.lock`, and commit:

```sh
git fetch origin && git switch -c release/rust-v$version origin/main
(cd crates/loomcli-core && loom changelog check && loom changelog write --target $version --dry-run)
(cd crates/loomcli-core && loom changelog write --target $version)
perl -pi -e "s{(github\.com/dbtlr/loomcli/(?:blob|tree))/(?:main|rust/v[0-9][^/]*)/}{\$1/rust/v$version/}g" crates/*/README.md
perl -pi -e "s{^(  version: )\"[^\"]*\"\$}{\$1\"$version\"}" skills/loom-rust/SKILL.md
cargo metadata --format-version 1 > /dev/null   # refreshes Cargo.lock, which the cut leaves alone
description="the first release"                  # a few words that name the release
git add -A .changes CHANGELOG.md Cargo.toml Cargo.lock crates/*/README.md skills/loom-rust/SKILL.md
git commit -m "chore(rust): Release rust/v$version - $description"
```

The dry run prints the changelog section and the next version and writes nothing. The cut consumes the fragments, writes the section into `rust/CHANGELOG.md`, and sets `version` in the root's `[workspace.package]` and in the six entries of `[workspace.dependencies]` that name a published crate. `loomcli-voice` has no `version` and stays as written.

crates.io shows the README a version was published with, so each crate's README links to the repository at its own release's tag, under [ADR-0221](../../../docs/decisions/0221-per-language-versions-and-tags.md). The `perl` line rewrites every `blob/` and `tree/` link into `dbtlr/loomcli`, whether it names `main` or an earlier `rust/v<version>`, to `rust/v$version`, so the READMEs on `main` name the last release between releases. A link is live once step 4 pushes the tag.

The second `perl` line sets `metadata.version` in the authoring skill's frontmatter, which `loom init` reads to render the skill's links at `rust/v$version`. Check that `git show HEAD -- skills/loom-rust/SKILL.md` shows that one line changed. It shows nothing when the skill already names the release version, as it does at the first release, 0.21.0.

The commit is the pull request's title, `chore(rust): Release rust/v<version> - <description>`. It does not begin with `chore(release)`, because that prefix is the TypeScript release's, which the [PR guard](../../../docs/maintaining/pr-guards.md) holds to its own form. `--target` names the version, because the version table would cut `0.1.0` from `0.0.0`. A patch release whose fragments are all fixes may leave `--target` out. Without `--narrative`, the section holds the fragments alone; pass `--narrative <file>` to put a paragraph above them.

Push the branch and open a pull request. When the commit changes `skills/loom-rust/SKILL.md`, give the pull request the `skip-changelog` label, and state in its description that the change records the skill's release review. The [PR guard](../../../docs/maintaining/pr-guards.md#ordinary-prs) asks for the label because `rust/skills/` is an input of the `@loomcli/loom` build, and a version alone changes nothing the skill teaches. Review the diff: the version line, the six requirement lines, the changelog section, the deleted fragments, the pinned links in the eight READMEs, the skill's `metadata.version`, and the versions of the members that inherit it in `Cargo.lock`. Merge the pull request once the checks pass.

The release commit is the pull request's merge commit, not `main`'s tip, which may already hold a change the changelog does not list. Check it out, detached, and run every later step there:

```sh
release_commit=$(gh pr view <number> --json mergeCommit --jq .mergeCommit.oid)
git fetch origin && git switch --detach "$release_commit"
```

## 2. Check before publishing

Run the workspace gate on the release commit, then package all eight crates:

```sh
cargo fmt --all --check
cargo clippy --workspace --all-targets --all-features -j 4 -- -D warnings
cargo test --workspace --all-features -j 4
cargo package -j 4 -p loomcli-style -p loomcli-derive -p loomcli-core -p loomcli-validators \
  -p loomcli-mcp -p loomcli-plugins -p loomcli-prompts -p loomcli-testing
```

`cargo package` packages the eight together: it builds each crate from its packaged form, with the other seven taken from a temporary registry of the packages it just made, so it proves every crate builds as crates.io will hold it before any of them exists there. `cargo package --list -p <crate>` shows what one crate holds. Stop here when any check fails; nothing has been published.

## 3. Publish the crates

Publish each crate in order, reading the registry first, so a version the registry already holds is skipped:

```sh
registry=crates-io
# Exit 0 when the registry holds the version, 1 when it does not, and 2, with cargo's output, when
# the read itself failed. cargo info runs outside the workspace, so it reads the registry, not a member.
published() {
  out=$(cd .. && cargo info --registry "$registry" "$1@$version" 2>&1) && return 0
  case $out in
    *"could not find \`$1@$version\`"*) return 1 ;;
    *) printf '%s\n' "$out" >&2; return 2 ;;
  esac
}
crates="loomcli-style loomcli-derive loomcli-core loomcli-validators loomcli-mcp loomcli-plugins loomcli-prompts loomcli-testing"
publish_all() {
  for crate in $crates; do
    published "$crate"; status=$?
    if [ "$status" -eq 0 ]; then echo "$crate $version is already on $registry; skipping."; continue; fi
    if [ "$status" -ne 1 ]; then echo "Could not read $crate from $registry. Stopping." >&2; return 1; fi
    cargo publish --registry "$registry" -p "$crate" --locked -j 4 ||
      { echo "Publishing $crate failed. Stopping." >&2; return 1; }
  done
}
publish_all
```

`cargo publish` packages the crate, verifies it by building it against the registry, uploads it, and waits until the registry's index lists it, so the next crate in the loop resolves it. `publish_all` stops at the first failure, names the crate, returns 1, and publishes nothing after it. Run it again once the cause is fixed: the crates already published are skipped.

When the loop finishes, all eight crates read the version on the registry:

```sh
for crate in $crates; do published "$crate" && echo "$crate $version is on $registry"; done
```

## 4. Tag the release

Record the annotated tag `rust/v<version>` on the release commit, once every crate is published. Read the remote first:

```sh
tag=rust/v$version
tagged=$(git ls-remote --tags origin "refs/tags/$tag^{}" | cut -f1)
if [ -z "$tagged" ]; then
  git tag -a "$tag" -m "Loom CLI for Rust $version" "$release_commit"
  git push origin "refs/tags/$tag"
elif [ "$tagged" = "$release_commit" ]; then
  echo "$tag already names the release commit."
else
  echo "$tag names $tagged, not the release commit $release_commit. Stopping." >&2
fi
```

`refs/tags/<tag>^{}` names the commit an annotated tag points at. A tag that names another commit is never moved: settle why before the release, because the crates were published from the release commit.

## 5. Create the GitHub Release

Create the release from the tag with the changelog section as its notes. It is never marked as the latest release: `loom`'s installer reads `releases/latest`, which belongs to TypeScript's releases.

```sh
if gh release view "$tag" > /dev/null 2>&1; then
  echo "The GitHub Release $tag already exists."
else
  (cd crates/loomcli-core && loom changelog notes $version) > "$repository/.scratch/rust-release-notes.md"
  gh release create "$tag" --verify-tag --latest=false --title "$tag" --notes-file "$repository/.scratch/rust-release-notes.md"
fi
```

`loom changelog notes` prints the body of the version's section in `rust/CHANGELOG.md`. `--verify-tag` refuses to create a tag the previous step did not push.

## After the first release

The first release, `0.21.0`, also updates the pages that say the crates are unpublished, in a pull request after the release: the dependency example and the sentence after it in [README.md](../../README.md#a-small-application), and the path declarations under [loom init](../guide/shipping.md#loom-init) in the shipping guide, which a scaffold no longer needs once `cargo add` finds the crates.

## When a step fails

- **The cut fails.** It changes no file. Correct what it names, such as a fragment or the target, and cut again. A cut that is wrong after it ran is undone with `git reset --hard origin/main` on the release branch, before the pull request merges.
- **A check fails.** Nothing has been published. Fix the cause on `main` through an ordinary pull request, then set `release_commit` to that pull request's merge commit, check out the commit detached as step 1 does, run the checks again there, and publish from it. Read `git log --oneline <old release commit>.."$release_commit"` first: every change it lists ships in the version, so one that the changelog section should name waits for the next version, or the cut is made again on a new branch. The version stays cut; the fix itself needs no new cut.
- **A crate fails to publish.** The crates before it are published at the version and stay there: crates.io never deletes a version, and a yanked version is still taken. Find the cause in cargo's output.
  - A network failure, an expired token, a rate limit, or an index that had not caught up within cargo's wait: run the loop again. It skips what is published.
  - A crate crates.io refuses, or one that does not build against the registry: fix it on `main`, set `release_commit` to the fix's merge commit and check it out as above, run the checks again, and run the loop there, which publishes the remaining crates at the same version. Step 4 tags that commit. When the fix changes a crate that is already published, cut the next patch version and release all eight again, rather than publishing a crate whose source differs from the tag.
- **The tag push fails.** Run step 4 again; it reads the remote first.
- **The release fails.** Run step 5 again; it reads the release first. A release created by hand without `--latest=false` is corrected with `gh release edit "$tag" --latest=false` and by marking TypeScript's newest release as the latest again.

## Rehearsing a release

The same steps run against a registry on the loopback address, with no crates.io token, to rehearse a release before it is real. Run them in a scratch clone of the repository, with a private `CARGO_HOME` and `TMPDIR` under the checkout's `.scratch/`, and no `rust/target` copied in:

1. **A local registry.** Install one into the private `CARGO_HOME`, such as `cargo install cargo-http-registry --locked`, start it on `127.0.0.1` with a registry root under `.scratch/`, and name it in the private `CARGO_HOME`'s `config.toml`:

   ```toml
   [registries.loom-local]
   index = "file://<registry root>"
   ```

   Run `cargo fetch --locked` in the clone's `rust/` before the cut, so `cargo metadata --offline` resolves after it.
2. **The cut.** Cut in the clone as step 1 does, with `cargo metadata --offline --format-version 1` in place of the online refresh, and commit there. With no pull request, the cut commit is the release commit: `release_commit=$(git rev-parse HEAD)`.
3. **The checks.** Run step 2. `cargo package` needs no registry of its own.
4. **The publish.** Cargo resolves a dependency that names no registry on crates.io, even when it publishes to another registry, so in the clone, add `registry = "loom-local"` to the six entries of the root's `[workspace.dependencies]` that name a published crate, and commit. The tracked manifests never name it. Run step 3 with `registry=loom-local`. The local registry checks no token, and cargo still asks for one, so set `CARGO_REGISTRIES_LOOM_LOCAL_TOKEN` to any placeholder. Run step 3 a second time: every crate reads as published, and the registry's index gains no commit.
5. **The tag and the notes.** Create the annotated tag in the clone without pushing it, and run `loom changelog notes`. The pushed tag and the GitHub Release write to GitHub, so a rehearsal stops before them.
6. **An author's application.** With `CARGO_REGISTRY_DEFAULT=loom-local`, `cargo add` takes crates from the local registry, so run `loom init --language rust` in an empty directory outside the clone, then `cargo test`, and check with `cargo metadata` that every `loomcli-*` package's `source` is the local registry. `cargo add` writes `registry = "loom-local"` beside each version, where an author's manifest names the version alone. An application that adds `loomcli-plugins` with the `help` and `skills` features and installs both plugins proves `loom docs` and `loom skills export`, which build a reader crate against the same crates.
