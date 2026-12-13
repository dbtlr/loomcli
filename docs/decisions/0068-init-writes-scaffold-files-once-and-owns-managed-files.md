---
type: adr
title: ADR-0068 - init writes scaffold files once and owns managed files
description: loom init acts on one package directory. Scaffold files and package.json keys are written once when missing, never overwritten, and never tracked, because they are the author's code. Managed files, the fragment guide and the changelog skill, carry a header with a checksum of their content; init re-renders a matching file, warns about a drifted one and leaves it unless --force, and treats a file without the header as the author's. loom check warns about drift and never fails for it.
status: accepted
binds: mixed
created: 2026-10-07
modified: 2026-12-13
---

# ADR-0068 - init writes scaffold files once and owns managed files

## Context

A new Loom application needs an application module, an entry, the `package.json` keys that build and check it, and the fragment guide and agent skill that keep its changelog under [ADR-0067](0067-a-packages-changelog-cuts-its-version-from-three-fragment-kinds.md). These files differ in who owns them after they are written. The application module is the author's from its first edit. The fragment guide and the skill describe the toolchain, so they go stale when the toolchain changes, and an author rarely edits them.

## Decision

- **One package directory.** `loom init` in an empty directory scaffolds a new application there. In an existing package it adds only the missing pieces, under [ADR-0066](0066-the-toolchain-acts-on-one-package-directory.md). `--only <piece>` limits it.
- **Scaffold files.** `src/application.ts`, `src/main.ts`, `tsconfig.json`, and the `package.json` keys `bin`, `scripts` for `build` and `check`, `dependencies` for `@loomcli/core`, and `devDependencies` for `@loomcli/loom` and `typescript`. Init writes each once, only when it is missing, never overwrites an existing file or key, and never tracks one, because each is the author's code.
- **Managed files.** `.changes/README.md`, the fragment guide with the `feature.` kind, and an agent skill for keeping a changelog, at `.agents/skills/<name>/SKILL.md` in the package directory. Each carries a header holding a checksum of its content, a Markdown comment, and in a skill the line after its frontmatter.
- **Re-running init.** Init re-renders a managed file whose checksum matches. A drifted managed file draws a warning and is left alone unless `--force`. Removing the header releases the file from management, and init treats it as the author's from then on.
- **Drift never fails a check.** `loom check` warns about a drifted managed file and never fails for one.
- **Later pieces.** The release-cut skill, workflows, and installer scripts join init with the release orchestration design.

The contract and the acceptance are in [loom init](../toolchain/init.md).

## Considered options

- **Overwriting every file on each run.** Rejected. It destroys the author's application code and any deliberate edit to a guide.
- **Writing everything once, with nothing managed.** Rejected. The guide and the skill would go stale with each toolchain release, and nothing would say so.
- **A manifest file listing the managed files and their checksums.** Rejected. It is one more file to keep beside the package, a file copied without it loses its state, and a header travels with the file it describes.
- **Managing the scaffold files too.** Rejected. An application module is edited at once, so it would be drifted from its first change and every run would warn.

## Consequences

An author keeps a managed file current by re-running init after upgrading `@loomcli/loom`. An author who wants a guide of their own deletes the header once. In a monorepo, the skill sits in the package directory, below the repository root, where an agent that discovers skills only at the root does not find it.

## Status

Accepted in 0.10.0.

## Changelog

- 2026-10-07: Proposed with the toolchain contract.
- 2026-10-09: A blank line may separate a skill's frontmatter from its header, because Markdown formatters insert one.
- 2026-10-09: A new scaffold includes tsconfig.json and the typescript development dependency, so loom check runs its type pass.
- 2026-10-12: Installer scripts no longer wait for release orchestration. [ADR-0072](0072-init-renders-an-installer-script-that-installs-a-verified-release-binary-and-records-it.md), proposed, adds `install.sh` as the managed piece `install`, written only when `package.json` names a GitHub repository, and a shell file's header is a `#` comment on the line after its `#!` line. The release-cut skill and workflows are not pieces.
- 2026-10-20: [ADR-0099](0099-an-assembly-check-from-loomcli-testing-replaces-loom-check.md), proposed, retires `loom check`. The decision's drift bullet moves to `loom init`: init warns about a drifted managed file when it re-renders, and nothing fails for one. The scaffold's `check` script runs `tsc --noEmit`, the linter, and the test runner, and init writes a first test that calls the `@loomcli/testing` assembly check, with a comment on why to keep it. The 2026-10-09 entry's `tsconfig.json` and `typescript` serve that `tsc` run. It binds when that record is accepted.
- 2026-10-27: In a directory that is neither empty nor inside a package, init asks at a terminal to create a `package.json` there, and an accepted answer makes the directory a new package directory, as an empty one is. Off a terminal it still fails and names `npm init -y`. Init reads `package.json` before it writes anything, so a manifest it cannot read, or one that names no application when a piece needs the name, fails with nothing written.
- 2026-10-31: [ADR-0130](0130-the-loom-toolchain-reads-loom-config-json-from-the-package-directory-and-every-path-it-owns-is-a-key.md), proposed, supersedes the fixed paths of the scaffold files `src/application.ts` and `src/main.ts`, the `bin` key's `dist/main.js`, and the fragment guide's `.changes/README.md`: they follow the `paths` keys of `loom.config.json`, whose defaults are these paths. A new application, in an empty directory or one where init creates `package.json`, uses only the defaults. The changelog skill keeps its fixed path. It binds when that record is accepted.
- 2026-11-14: [ADR-0149](../../typescript/docs/decisions/0149-init-manages-a-hand-written-authoring-skill-whose-version-a-release-cut-carries.md), proposed, adds the authoring skill as managed files at `.agents/skills/loom/` under the piece `skill`, and init removes a managed file in that folder that carries its header, matches its checksum, and is no longer rendered, and `--force` removes a drifted file there that init no longer renders, rather than re-rendering it. It binds when that record is accepted.
- 2026-12-05: **Binding scope.** Shared scaffold-once vs checksum-managed file model and drift warnings in `loom init` bind every implementation. The TypeScript scaffold file list (`src/application.ts`, `tsconfig.json`, `package.json` keys, `tsc --noEmit`) binds TypeScript alone.
- 2026-12-13: [ADR-0228](0228-init-writes-managed-skills-at-a-confirmed-skill-root-and-links-each-for-claude-code.md), proposed, moves the changelog skill from the package directory to `.agents/skills/loom-changelog/` under the skill root, with a relative link at `.claude/skills/loom-changelog`, and adds to a skill file's header the version of the `loom` that wrote it, and the sweep of files the running loom no longer renders reaches the changelog skill's folder. The authoring skill moves to `.agents/skills/loom-typescript/`, and init removes its earlier `.agents/skills/loom/` copy under the sweep's rules. An older `loom` leaves a skill folder whose header names a newer version, `--force` included. The Consequences sentence that an agent at the root does not find the skill no longer holds once a skill root is confirmed. It binds when that record is accepted.
