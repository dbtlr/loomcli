---
description: The router into the loom toolchain. What @loomcli/loom is, then one page per command, each listed with the moment to open it.
binds: mixed
---

# Toolchain reference

`@loomcli/loom` is the Loom toolchain. An application installs it as a development dependency, and its `loom` bin builds, versions, and scaffolds that application, and the installer script rendered by `loom init` installs its release binary. The runtime the application ships depends on `@loomcli/core` alone. The `loom` bin is one bundle that loads each command's code only when that command runs, so installing `@loomcli/loom` installs no runtime dependency beyond its optional peers, pnpm and TypeScript. [ADR-0099](../decisions/0099-an-assembly-check-from-loomcli-testing-replaces-loom-check.md), [ADR-0067](../decisions/0067-a-packages-changelog-cuts-its-version-from-three-fragment-kinds.md), [ADR-0132](../decisions/0132-a-packages-changelog-cut-may-choose-its-version-cut-a-prerelease-and-set-a-shared-version.md), [ADR-0068](../decisions/0068-init-writes-scaffold-files-once-and-owns-managed-files.md), and [ADR-0072](../decisions/0072-init-renders-an-installer-script-that-installs-a-verified-release-binary-and-records-it.md) record the decisions, and the [release facts](../core/release-facts.md) a build bakes in are core's contract.

`loom` serves TypeScript and Rust packages through a [language adapter](../glossary.md#toolchain) each: the adapter builds the binary, scaffolds the application, writes the version into the package's manifest, and reads the application's command graph, and every other job, such as the changelog, the installer script, and the release shape, is the same in every language. The manifest that depends on Loom's core decides which adapter serves a package, under [One package directory](build.md#one-package-directory). The Rust adapter does not read the command graph yet: until its reader crate ships, [loom docs](docs.md) and [loom skills export](skills.md) fail in a Rust package. Besides the npm package, `loom` ships as a compiled binary per platform, so a Rust author needs no Node or Bun, under [The loom binary](install.md#the-loom-binary). The compiled binary is proposed in [ADR-0223](../decisions/0223-loom-serves-each-language-through-a-language-adapter.md) and ships with the Rust adapter.

Author tooling lives in the toolchain. A tool that writes files into the author's repository, generates sources, or runs checks is a `loom` command, even when `loom` must load or assemble the author's application to do it; it is never a hidden plugin Command inside the application. A [hidden Command](../glossary.md#names-and-routing) is a full operator Command kept off the listings. Operator-facing plugin Commands, such as `skills install`, stay in the application.

The toolchain has no `check` command: the assembly check from [`@loomcli/testing`](../../typescript/docs/reference/testing.md), which `loom init` wires into a test, replaces it under [ADR-0099](../decisions/0099-an-assembly-check-from-loomcli-testing-replaces-loom-check.md). `loom build` offers no `bun-windows-*` target, under [ADR-0100](../decisions/0100-acceptance-plans-live-beside-the-tests.md).

## Commands

- [loom build](build.md): open it when you build an application for Node, Bun, or a compiled binary, build a Rust application with cargo, ship a TypeScript application's binaries through npm as launcher and platform packages, or need the facts a build bakes in.
- [The package changelog](changelog.md): open it when you write change fragments, cut a package's version or prerelease, or print a version's release notes.
- [loom docs](docs.md): open it when you publish a Markdown command reference for the whole application.
- [loom init](init.md): open it when you scaffold a new application or refresh the files init manages.
- [loom skills export](skills.md): open it when you keep a committed copy of application skills and generated references.
- [Installing a release](install.md): open it to publish binaries for `install.sh`, render a Homebrew formula, or install the compiled `loom` binary.

This repository's own release commands `loom release cut`, `plan`, and `record` are hidden and not part of this contract. `loom release formula` is the one release command that is, and [Publish a Homebrew formula](install.md#publish-a-homebrew-formula) documents it. The [changelog compiler](../../typescript/docs/maintaining/changelog-compiler.md), [PR guards](../maintaining/pr-guards.md), and [release workflow](../maintaining/release-workflow.md) references document the hidden commands.
