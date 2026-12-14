---
type: adr
title: ADR-0232 - The Rust authoring skill lives under the Rust root and its links name the Rust release that reviewed it
description: The Rust authoring skill, loom-rust, is Markdown written by hand at rust/skills/loom-rust/, with the same six topics as the TypeScript one and no shared text. The build of @loomcli/loom copies the folder into the package, so the tarball and the compiled binary carry it, and the Rust adapter's piece skill writes it under ADR-0228's rules. A link out of the skill names rust/v<metadata.version>, the Rust release in the skill's own frontmatter, so no loom version appears in its content. The Rust release reviews the skill and sets that version by hand, and loom pr check does not read it. Every Rust example compiles as a doctest of rust/docs/check. A change under rust/skills/ is a change to @loomcli/loom.
status: proposed
binds: all
created: 2026-12-14
modified: 2026-12-14
---

# ADR-0232 - The Rust authoring skill lives under the Rust root and its links name the Rust release that reviewed it

## Context

[ADR-0149](../../typescript/docs/decisions/0149-init-manages-a-hand-written-authoring-skill-whose-version-a-release-cut-carries.md) gives a TypeScript package an [authoring skill](../glossary.md#toolchain), which teaches a coding agent how the parts of a Loom application fit. [ADR-0221](0221-per-language-versions-and-tags.md) has every implementation at a minor solve the same author problems, so a Rust package is owed one. [ADR-0223](0223-loom-serves-each-language-through-a-language-adapter.md) has the Rust adapter's piece `skill` write the changelog skill alone until a Rust authoring skill ships, and [ADR-0228](0228-init-writes-managed-skills-at-a-confirmed-skill-root-and-links-each-for-claude-code.md) names it `loom-rust` and states where and how init writes it.

Three of ADR-0149's rules rest on facts that hold for TypeScript alone. Its skill is committed inside `@loomcli/loom`, its links name the tag of the running `loom`'s version, and `loom pr check` holds a TypeScript release PR to the skill's reviewed version. `@loomcli/loom` shares the TypeScript libraries' version under [ADR-0012](0012-synchronized-versions-from-manifests-and-owned-fragments.md), and under ADR-0221 a Rust patch advances apart from it, so a `loom` version names no Rust release. A maintainer cuts a Rust release by hand from [the Rust release procedure](../../rust/docs/maintaining/release.md), and no guard reads its pull request.

## Decision

- **A hand-written skill under the Rust root.** The Rust authoring skill is Markdown written by hand and committed at `rust/skills/loom-rust/` in this repository: `SKILL.md`, which states the rules an agent applies first and maps the references, and one file per topic in `references/`. The topics are the TypeScript skill's six: `structure.md`, `middleware-and-actions.md`, `results-and-failures.md`, `testing.md`, `toolchain.md`, and `shipping.md`. Each is written for Rust and shares no text with the TypeScript skill. The skill is never generated. It teaches what the crates and their rustdoc do not show, and links [the Rust guides](../../rust/docs/guide/application.md) and the shared reference rather than restating their rules.
- **Its frontmatter.** `SKILL.md` carries `name: loom-rust`, matching its folder, a `description` that names Rust, and `metadata.version`, the Rust release the skill was last reviewed against, as a string. A test over the source fails a `SKILL.md` whose `metadata.version` is missing or is not a version.
- **`loom` carries it.** A `loom` run from source reads the folder where it stands in the repository. The build of `@loomcli/loom` copies it to `skills/loom-rust/` in the package, beside `skills/loom-typescript/`, so the published package carries it under the `skills` entry of `files`, and the compiled `loom` binary carries it as it carries the TypeScript skill, under ADR-0223. The copy is not committed. Nothing under `rust/` reads a file under `typescript/`.
- **The Rust adapter writes it.** In a Rust package, the piece `skill` writes the changelog skill and `loom-rust`, each under ADR-0228's rules: the folder `<skill root>/.agents/skills/loom-rust/`, the link `.claude/skills/loom-rust`, the header that names the writing `loom`'s version, the sweep of a file the running `loom` no longer renders, the rule that an older `loom` leaves a newer one's folder alone, and the move from the package directory to a confirmed skill root. The TypeScript adapter never writes or sweeps `loom-rust`, and the Rust adapter never writes or sweeps `loom-typescript`.
- **Links name the Rust release that reviewed the skill.** A link in the source to a file of this repository outside the skill folder is a plain relative path to a file, with no leading `/`, no query, no percent-escape, and no directory target, as ADR-0149's **Links at the running version** requires of the TypeScript skill, and a test over the source fails any other form. Init resolves each such target against the source file's path in the repository and renders it as `https://github.com/dbtlr/loomcli/blob/rust/v<metadata.version>/<path>`, keeping a `#fragment`, where `<metadata.version>` is the version in the skill's own `SKILL.md`. A link between the skill's own files stays relative, and an absolute URL is left as it is. The running `loom`'s version appears in each file's header and nowhere in its content, so every `loom` that carries one text of the skill renders the same bytes below the header.
- **Examples compile.** Each Rust block in the skill is fenced `rust`, with rustdoc's attributes such as `no_run` where a block must not run. [`rust/docs/check`](../../rust/docs/check/src/lib.rs) includes every Markdown file of the skill as it includes the guides, so `cargo test --workspace --all-features --doc` compiles each block against the crates in the workspace. A test in that crate fails a skill file the crate does not include and a block fenced `rs`.
- **The Rust release reviews it.** The Rust release procedure reads the release's fragments against the skill before the cut. A change to what the skill teaches lands in an ordinary pull request before the release PR. The release PR sets `metadata.version` to the release version, even when nothing else in the skill changes, so the skill's links name the release's tag. `loom pr check` reads no version from `loom-rust`, and a TypeScript release cut neither reviews it nor sets its version.
- **A change to the skill is a change to `@loomcli/loom`.** `rust/skills/` is an input of the `@loomcli/loom` build. A pull request that changes a path under it runs the TypeScript code jobs beside the Rust ones. `loom pr check` judges such a path build-affecting, so the pull request carries a fragment under `typescript/.changes/` or the `skip-changelog` label, as [the fragment guide](../../typescript/.changes/README.md) decides, and a release cut counts the change against `@loomcli/loom`. A release PR that sets `metadata.version` alone takes `skip-changelog`. No other path under `rust/` is a build input.

This record narrows ADR-0223's **The Rust scaffold**, whose last sentence has the piece `skill` write the changelog skill alone, and ADR-0228's **Each language writes its own authoring skill**, which leaves the Rust skill to this record. It narrows the rule of [the PR guard](../maintaining/pr-guards.md#ordinary-prs) that a directory beside the workspace is no build input, for `rust/skills/` alone. It extends ADR-0149's **It ships as files**: the package's `skills` folder carries a second skill, copied at build time. ADR-0149's **Links at the running version**, **Examples compile**, and **A release carries its reviewed version** keep binding the TypeScript skill alone, and the Rust skill takes this record's rules in their place.

## Considered options

- **The source beside the TypeScript skill, at `typescript/packages/loom/skills/loom-rust/`.** Not chosen by the owner's ruling. The package would carry it with no copy step, and compiling its examples would need `rust/docs/check` to read a file under `typescript/`, against the Rust root's rule that the reference is read, not loaded.
- **Links at `typescript/v<loom version>`.** Not chosen by the owner's ruling. The tag exists for every published `loom`, and a Rust author's links would name a TypeScript release.
- **Links at `rust/v<loom version>`.** Rejected. It ties a Rust skill's links to the version of the TypeScript libraries, which `@loomcli/loom` shares, and a link names no tag whenever `loom` carries a version Rust never released.
- **Links at the version of `loomcli-core` the package resolves.** Rejected. The skill's text would differ by package, so two Rust packages that share a skill root at different crate versions would each rewrite the other's files at the skill root ADR-0228 lets them share.
- **`loom pr check` holding a TypeScript release PR to `loom-rust`'s version.** Not chosen by the owner's ruling. The check exists and fails when a review is skipped, and it would have a TypeScript release own the Rust skill's review.
- **One source for the toolchain and shipping topics, rendered into both skills.** Not chosen by the owner's ruling. It needs a template mechanism, and it splits one skill's source across two roots.
- **A `SKILL.md` alone, linking the Rust guides.** Not chosen by the owner's ruling. The guides document the crates, and the skill teaches how the parts fit and which to choose.

## Consequences

- A review of the skill reaches authors with the next release of `loom`, because `loom` carries the skill. Between Rust releases, a `loom` release cut from `main` may carry text newer than the release its links name, where a page added since is missing.
- The release PR sets `metadata.version` before the maintainer pushes the tag, so until the tag exists a `loom` built from `main` writes links to a tag that is not there yet. The first skill names `0.21.0`, and `rust/v0.21.0` exists once the first Rust release is tagged.
- The TypeScript build reads one folder under `rust/`. A pull request that changes only `rust/skills/` now needs a TypeScript fragment or `skip-changelog`, where every other pull request that changes only `rust/` needs neither.
- Nothing fails a Rust release that skips the skill's review. The procedure is the only place that asks for it.
- The pages that say the Rust authoring skill is yet to ship state what it is: [loom init](../toolchain/init.md#a-rust-package), the [glossary](../glossary.md#toolchain), and the Rust guides' [shipping](../../rust/docs/guide/shipping.md) and [agents](../../rust/docs/guide/agents.md) pages.

## Acceptance tests

Tests 1 to 6 run through the public `loom init` in a sandbox, on a mock process, in the `loom` package's tests. Tests 7 to 9 are checks of this repository.

1. **A Rust package.** `loom init --only skill` in a Rust package writes `.agents/skills/loom-changelog/SKILL.md` and `.agents/skills/loom-rust/` with `SKILL.md` and the six references, each with init's header naming the running `loom`'s version, and makes the links `.claude/skills/loom-changelog` and `.claude/skills/loom-rust`. `SKILL.md` carries `name: loom-rust`. It writes no `loom-typescript`.
2. **A TypeScript package.** `loom init --only skill` in a TypeScript package writes no `loom-rust`.
3. **Links.** A link from the skill to a file of the repository outside the skill folder is written as `https://github.com/dbtlr/loomcli/blob/rust/v<version>/<path>` with its `#fragment`, where `<version>` is the source's `metadata.version` and not the running `loom`'s version. A link between the skill's files stays relative.
4. **Two languages, one root.** A TypeScript package and a Rust package with one skill root write `loom-typescript`, `loom-rust`, and one `loom-changelog`, in either order, and neither run changes or removes the other's authoring skill.
5. **Sweep.** An unedited managed file under `.agents/skills/loom-rust/` that the running `loom` does not render is removed, and a drifted one stays with the warning.
6. **The source.** Every link in the source to a file outside the skill folder resolves to a file of the repository, in the form the decision names. `SKILL.md`'s `metadata.version` is a version string.
7. **Examples.** `cargo test --workspace --all-features --doc` compiles every `rust` block of the skill, and the `docs-check` test fails when a file of the skill is missing from the crate.
8. **The package.** The packed `@loomcli/loom` tarball holds `skills/loom-rust/SKILL.md` and each reference, and the packed `loom init --only skill` writes them in a Rust package.
9. **The build input.** `loom pr check` fails a pull request that changes a file under `rust/skills/` with no fragment and no `skip-changelog` label, and passes one that changes only another path under `rust/`.

## Status

Proposed. It moves to accepted in the release of `@loomcli/loom` that ships the skill.

## Changelog

- 2026-12-14: Proposed with the Rust authoring skill (LM-723). It narrows ADR-0223's **The Rust scaffold**, ADR-0228's **Each language writes its own authoring skill**, and the PR guard's rule for a directory beside the workspace, and extends ADR-0149's **It ships as files**, each of which carries a dated entry.
