---
type: adr
title: ADR-0230 - loom finds a Cargo workspace root as cargo does, and a cut updates the requirements on the packages it versions
description: In a Rust package, loom finds the workspace root the way cargo does, through a [package] workspace key before any [workspace] table above, and past a root that excludes the package and lists neither its directory nor one above it as a member, so build, formula, and cut read the version and repository cargo reads. A cut also sets the version requirement of each path dependency on a package it versions, in the manifests it already reads, the package's, its workspace root's, and the ones sharedVersion lists, so the workspace still resolves after the cut. sharedVersion may list a member that inherits its version. The cut runs no cargo and expands no member list.
status: proposed
binds: all
created: 2026-12-14
modified: 2026-12-14
---

# ADR-0230 - loom finds a Cargo workspace root as cargo does, and a cut updates the requirements on the packages it versions

## Context

[ADR-0223](0223-loom-serves-each-language-through-a-language-adapter.md) has the Rust adapter read a package's version and repository from `[package]`, or from `[workspace.package]` "in the workspace's root manifest" when the package inherits them, and has `loom changelog write` set the version there, "changing nothing else in it". Two cases break against cargo.

**The root.** The record never says how the root is found, and the adapter takes the nearest `Cargo.toml` above the package that holds `[workspace]`. Cargo does not. It walks up from the package's own manifest and stops at the first manifest that names a root: one with `[package] workspace = "<path>"` names the directory at that path, and one with `[workspace]` is the root unless its `exclude` holds the package and no `members` entry names the package's directory or one above it. `loom` reads that rule the same way. A package in `outer/nested/member` that sets `workspace = "../.."`, below an `outer/nested/Cargo.toml` with a `[workspace]` of its own, belongs to `outer`. `cargo metadata` reports `outer` and its version, while `loom build --release` bakes `outer/nested`'s version and repository, and a cut writes the next version into `outer/nested/Cargo.toml`, a file cargo never reads for that package.

**The requirements.** Crates.io accepts a path dependency only when it also carries a `version`, so a workspace that publishes its crates declares each internal dependency with both, such as `app-lib = { path = "crates/lib", version = "0.1.0" }`. A cut that sets `[workspace.package] version` to `0.2.0` and nothing else leaves that requirement at `^0.1.0`, and cargo then fails every command: `failed to select a version for the requirement app-lib = "^0.1.0"`. Running cargo after the cut, as ADR-0223 asks, cannot repair it. A prerelease cut fails the same way, because `^0.2.0` does not match `0.3.0-rc.1`.

`cargo metadata` confirmed each rule below on fixtures of both cases: the root for a package with the key, for one below a root that excludes it, and for one whose ancestor carries the key, and a workspace that resolves once the requirement holds the cut's version, with `=`, `^`, `~`, or no operator, for a stable and a prerelease version.

## Decision

This record binds the `loom` toolchain's Rust adapter, which serves every Rust package.

- **The root is the one cargo finds.** To find a package's workspace root, `loom` reads the manifest in the package directory and then the `Cargo.toml` in each directory above it, nearest first, and stops at the first that names a root:
  - A manifest whose `[package]` holds a string `workspace` names the directory at that path, resolved against the manifest's own directory. That directory's `Cargo.toml` is the root. When it is missing or holds no `[workspace]` table, the command fails with exit 1, names both files, and says to point `workspace` at the workspace root's directory.
  - A manifest that holds a `[workspace]` table is the root, unless a path in its `exclude` list, resolved against its directory, is the package directory or a directory above it, and no entry of its `members` list, read as a literal path resolved against its directory, is the package directory or a directory above it. Then the walk goes on. `exclude` is a list of paths and not of patterns, as cargo reads it, and `members` entries are compared as literal paths with no pattern expansion, so an entry such as `examples/*` never overrides `exclude`.

  A manifest's `workspace` key is read before its `[workspace]` table. With no root on the walk, a package that inherits a field fails as it does today.
- **Every command reads through that root.** `loom build`, `loom release formula`, `loom changelog write`, and `sharedVersion` read an inherited `[package]` field, the version and the repository among them, from that root's `[workspace.package]`, and a cut sets an inherited version there. `loom build` and `loom release formula` look for the root only when the package inherits a field they read. A cut always looks for it, under **The manifests a cut reads**, and a package with no root above it cuts as it does today.
- **Membership is cargo's.** `loom` reads `members` only for that literal comparison, so it still does not check that the root lists the package. Cargo checks it in every command it runs, `loom build`'s `cargo build` included.
- **The manifests a cut reads.** A cut in a Rust package reads the package's own `Cargo.toml`, its workspace root's when the walk finds one, whether or not the package inherits its version, and each `Cargo.toml` `sharedVersion` lists. It reads no other manifest for requirements, runs no cargo, and expands no member list.
- **The packages a cut versions.** A cut sets one or more version strings: the package's `[package] version` or its root's `[workspace.package] version`, and the one each `sharedVersion` entry holds. A package is one the cut versions when its version is one of those strings: its own `[package] version`, or, when it inherits its version, its workspace root's.
- **A cut sets the requirements on those packages.** In each manifest the cut reads, it looks at every dependency entry that is a table with a string `path` and a string `version`, in `[dependencies]`, `[dev-dependencies]`, and `[build-dependencies]`, in the same tables under `[target.<name>]`, and in `[workspace.dependencies]`. An entry's `path` resolves against the directory of the manifest that holds it. When the `Cargo.toml` there belongs to a package the cut versions, the cut sets the entry's `version` to the cut's version, keeping a leading `=`, `^`, or `~` and the space after it as written: `"0.1.0"` becomes `"0.2.0"`, and `"=0.1.0"` becomes `"=0.2.0"`. It sets it whatever version the requirement named, so `"0.1"` becomes `"0.2.0"` too. A prerelease cut writes the prerelease version, such as `"0.3.0-rc.1"`.
- **What a cut leaves.** A requirement in any other form stays as written: one with a comparison operator, a comma, or a wildcard, such as `">=0.1, <0.3"` or `"0.*"`. So does an entry with no `version`, an entry that inherits with `workspace = true`, an entry whose path holds no `Cargo.toml` the tool can read, and every entry on a package the cut does not version. When a range the author wrote no longer matches the cut's version, cargo says so the next time it runs.
- **One replacement, every other byte kept.** The cut writes each requirement as it writes a version: it replaces the one string, keeps every other byte of the file, and proves the edit by parsing the result. A requirement it cannot rewrite that way, such as one written with an escape, fails the cut before any file changes and names the manifest and the entry. The manifests change in the same replacement as the changelog and the version, so a failure changes none of them. `--dry-run` writes nothing, as before, and the cut prints what it printed before.
- **`sharedVersion` may list a member.** A listed `Cargo.toml` that inherits its version is accepted when the workspace root it inherits from holds a version the cut sets, the package's own root or a root the list names. The cut sets no version in that file and sets the requirements it holds. A listed member whose root the cut does not version is refused before any file changes, naming the entry and the root to list beside it. This is how an author brings a member that declares its own internal requirements, rather than in `[workspace.dependencies]`, into the cut.
- **No lockfile, still.** The cut writes no `Cargo.lock`. The author runs cargo after it, as before, and cargo now resolves.
- **TypeScript is unchanged.** A cut in a TypeScript package sets `version` in its `package.json` and in each file `sharedVersion` lists and changes nothing else in them, under [ADR-0132](0132-a-packages-changelog-cut-may-choose-its-version-cut-a-prerelease-and-set-a-shared-version.md).

This record narrows ADR-0223's **A Rust package's name, version, and repository**, whose "workspace's root manifest" is the root found above, and supersedes two parts of its **A cut writes the version where cargo reads it**: "changing nothing else in it" becomes the version and the requirements above, and a listed member that inherits its version is no longer refused in every case.

## Considered options

- **Ask cargo for the root, with `cargo locate-project --workspace` or `cargo metadata`.** Rejected. It is cargo's own answer, but a cut and a formula would then need cargo on the `PATH` and a workspace that already resolves, and a cut is what repairs one that does not. The rule is a walk over files `loom` already parses.
- **Every member of the workspace.** Not chosen. Reading `members` and its patterns, or `cargo metadata`, would reach each member's own requirements with nothing to list. The cut would then write files that no key of `loom.config.json` names and that no earlier cut touched, in a tool that acts on one package and reads no workspace list. An author who keeps requirements in members lists them in `sharedVersion`, the key that already names the other files a cut writes.
- **Fail the cut and leave the requirements to the author.** Rejected. The author would edit by hand, at every cut, the one string the cut already knows.
- **Rewrite only a requirement that names the old version.** Not chosen. A requirement written as `"0.1"`, or left behind by an earlier hand edit, would break at the next minor. A path dependency on a workspace package means that package at the version beside it.
- **Rewrite ranges and wildcards.** Rejected. An author who writes `">=0.1, <0.3"` chose a range on purpose, and no single replacement keeps its meaning.
- **The same rule for `package.json`.** Not taken. A TypeScript workspace declares an internal dependency with its package manager's `workspace:` protocol, which writes the range when the package is published. Cargo has no such form, so a published path dependency carries a literal version.

## Consequences

- A cut in a Rust package may change more than one string in a manifest. Authors and reviewers see the requirement lines beside the version line in the cut's diff.
- A workspace that declares its internal requirements once, in the root's `[workspace.dependencies]`, needs no `sharedVersion` entry for them, because the root is always read.
- A package whose own manifest sets its version, in a workspace whose root declares a requirement on it, now has that root manifest rewritten by its cut.
- A workspace whose members declare internal requirements and are not listed still fails to resolve after a cut, as it does today. The page says to move the requirement to the root or list the member.
- `loom` still follows no layout beyond these files. A root that does not list the package, a virtual manifest with no `[workspace.package]`, and a second workspace reached only through a `path` dependency stay cargo's to report.

## Acceptance tests

LM-733 implements this record in the `loom` tool and passes these tests, each through the public commands in a sandbox with a ceiling. Test 8 is evidence in the pull request.

1. **The key wins.** With `outer/Cargo.toml` as a workspace at version `0.1.0` and repository `sample/outer`, `outer/nested/Cargo.toml` as a workspace at `3.0.0` and `sample/nested`, and a member at `outer/nested/member` that sets `workspace = "../.."` and inherits both fields, `loom build --release --facts` prints `0.1.0` and `sample/outer`, `loom release formula` reads the same, and a fix cut writes `0.1.1` into `outer/Cargo.toml` and leaves `outer/nested/Cargo.toml` byte for byte.
2. **An excluding root is passed.** The same member without the key, below an `outer/nested` whose `exclude` lists `member`, reads `outer`. With `exclude = ["mem*"]`, it reads `outer/nested`.
3. **An ancestor's key.** A package with no key, in a directory below a package whose manifest sets `workspace`, reads the root that key names.
4. **A key that names no root.** A `workspace` that points at a directory with no `Cargo.toml`, or at one with no `[workspace]`, fails with exit 1 and names both files, in `loom build` and in a cut, before any file changes.
5. **Requirements follow the cut.** In a workspace whose root holds `[workspace.package] version = "0.1.0"` and `[workspace.dependencies] app-lib = { path = "crates/lib", version = "0.1.0" }`, a feature cut from `crates/app` changes two strings in the root, the version and the requirement, both to `0.2.0`, and no other byte. `"=0.1.0"`, `"^0.1.0"`, `"~0.1.0"`, and `"0.1"` become `"=0.2.0"`, `"^0.2.0"`, `"~0.2.0"`, and `"0.2.0"`. A `--target 0.3.0-rc.1` cut writes `0.3.0-rc.1` in both places.
6. **What stays.** A requirement of `">=0.1, <0.3"` or `"0.*"`, an entry with `workspace = true`, an entry with no `version`, a `path` entry on a package the cut does not version, and a registry dependency whose `version` reads `0.1.0` are each left byte for byte. An entry in `[dev-dependencies]`, in `[target.'cfg(unix)'.dependencies]`, and in a `[dependencies.app-lib]` table is each rewritten.
7. **A listed member.** With `sharedVersion` listing `../app/Cargo.toml`, a member that inherits its version and holds `app-lib = { path = "../lib", version = "0.1.0" }`, the cut sets that requirement and no version in the file. A listed member that inherits from a root the cut does not version is refused before any file changes. A requirement written with an escape fails the cut, names the manifest and the entry, and changes no file.
8. **Cargo agrees.** In the pull request, `cargo metadata --offline` reports the root and version of test 1's member that `loom build --release --facts` prints, and resolves test 5's workspace before the cut and after it, where it fails after a cut by the last released `loom`.
9. **A literal member at or above the package overrides exclude.** With `outer/Cargo.toml` a workspace at `0.1.0` and `outer/inner/Cargo.toml` a workspace at `3.0.0` whose `members = ["examples/app"]` and `exclude = ["examples"]`, the package `outer/inner/examples/app` reads `outer/inner`. With `members = ["examples/*"]`, it reads `outer`. With `members = ["crates/app"]` and `exclude = ["crates/app/sub"]`, the package `outer/inner/crates/app/sub`, a path dependency of `crates/app`, reads `outer/inner`, because the entry is a directory above it.

## Status

Proposed. The release PR that ships the behavior moves this record to accepted.
