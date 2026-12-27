---
description: How one Loom toolchain serves TypeScript and Rust packages and which command to use for each job.
binds: mixed
---

# Toolchain reference

`loom` builds, versions, scaffolds and documents [one package](build.md#one-package-directory) at a time. TypeScript applications typically install `@loomcli/loom` as a development dependency. The [standalone binary](install.md#the-loom-binary) lets Rust authors use the same tool without installing Node or Bun.

The `loom` bin ships as one bundle with no runtime dependencies. Its optional peers are pnpm and TypeScript. It loads the work of each command only when that command runs, so asking for help needs only the declarations.

## Language adapters

Each [language adapter](../glossary.md#toolchain) handles the parts that depend on the package's language. The package manifests determine which adapter runs. If both manifests are present and their core dependencies leave the choice ambiguous, set `language` in [loom.config.json](build.md#the-configuration-file).

| Job | TypeScript | Rust |
| --- | --- | --- |
| Build the application | Bun produces a bundle or a compiled binary. | Cargo builds the package's binary. |
| Scaffold the package | Write the modules, tests, tool settings and missing package keys. | Follow Cargo target paths and use `cargo add` for missing dependencies. |
| Write the version | Update `package.json`. | Update `Cargo.toml` where the version is declared, including an inherited workspace version. |
| Read the command graph | Import the Application module in a Bun process. | Build a reader crate against the application's library target. |

Both adapters use the same change fragments, version rules, release asset names, checksums and installer script. A build supplies [release facts](../core/release-facts.md) to the running application. The author’s repository decides when and where to publish.

## Reading the application

[loom docs](docs.md) and [loom skills export](skills.md) read the application through its own dependencies. Each reader inspects the Application and renders the requested projection in a separate process. It returns JSON through a result file so that output from the application cannot be mistaken for the result. Loading the application executes author code, but the reader never dispatches a Command.

- **TypeScript.** The reader runs under Bun with `--no-install` so it uses the dependencies the package installed. It reads `--application` relative to the working directory, otherwise `paths.application` relative to the package directory, otherwise `<source>/application.ts` with `src` as the default source directory.
- **Rust.** Cargo metadata identifies the library target, target directory and Loom dependencies. The reader crate lives under that target directory and depends on the library by path. It uses the package’s Loom sources and versions, including workspace patches, and enables the `skills` feature of `loomcli-plugins`. The library exports `application()`, as [loom init](init.md#a-rust-package) scaffolds. The reader adds nothing to the binary an operator runs.

## Author and operator commands

A command that generates sources or writes into the author's repository belongs in the toolchain. For example, `loom skills export` prepares files for a commit. The application itself provides [skills install](../plugins/skills.md), which an operator runs against the installed version. Hiding author tooling in a [hidden Command](../glossary.md#names-and-routing) would still ship it with the application and leave it callable by an operator.

The assembly check in [TypeScript](../../typescript/docs/reference/testing.md) or [Rust](../../rust/docs/guide/application.md#testing) runs in the application's own test suite. `loom init` scaffolds the test so the author can run it with the language's normal tools.

## Commands

- [loom build](build.md): open it when you build an application for Node, Bun, or a compiled binary, build a Rust application with cargo, ship a TypeScript application's binaries through npm as launcher and platform packages, or need the facts a build bakes in.
- [The package changelog](changelog.md): open it when you write change fragments, cut a package's version or prerelease, or print a version's release notes.
- [loom docs](docs.md): open it when you publish a Markdown command reference for the whole application.
- [loom init](init.md): open it when you scaffold a new application or refresh the files init manages.
- [loom skills export](skills.md): open it when you keep a committed copy of application skills and generated references.
- [Installing a release](install.md): open it to publish binaries for `install.sh`, render a Homebrew formula, install the compiled `loom` binary, or install and pin `loom` with Cargo.

This repository's own release commands `loom release cut`, `plan`, and `record` are hidden and not part of this contract. `loom release formula` is the one release command that is, and [Publish a Homebrew formula](install.md#publish-a-homebrew-formula) documents it. The [changelog compiler](../../typescript/docs/maintaining/changelog-compiler.md), [PR guards](../maintaining/pr-guards.md), and [release workflow](../maintaining/release-workflow.md) references document the hidden commands.
