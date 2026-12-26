---
description: Local and CI checks for PR fragments, library versions, normal or initial release cuts, and the version of the Rust crates.
binds: mixed
---

# PR guards

The Loom CLI, `@loomcli/loom`, validates committed PR content with the changelog compiler's parser, version calculation, renderer, and build-path policy.

This reference documents this repository's own release, and the [toolchain reference](../toolchain/README.md) documents the public commands that act on one package directory.

The PR guard lives in `typescript/packages/loom/src/commands/pr/`, and the synchronized cut in `typescript/packages/loom/src/commands/release/cut.ts`. Both are hidden, so no listing advertises them. The public `loom changelog` commands live in `typescript/packages/loom/src/commands/changelog/`. All three use `typescript/packages/loom/src/helpers/` for shared release logic. Helpers do not import command code.

```sh
pnpm build
pnpm loom pr check --base origin/main --title "Fix command output"
pnpm loom pr check --base origin/main --title "Refactor internal code" --label skip-changelog
```

Run the command in the workspace directory, the one that holds `pnpm-workspace.yaml`, at the git root or below it. In any other directory it refuses before it reads anything, as the [release workflow reference](release-workflow.md#workspace-directory) describes. It reads the workspace's `packages/`, `.changes/`, and `CHANGELOG.md` there, and names each path relative to the workspace directory.

The guard reads the base and the head as Git objects, and finds the workspace at each revision where that revision holds `pnpm-workspace.yaml`: in the working directory when the revision holds the file there, else at the git root when the revision holds it there, else in the working directory. A pull request that moves the workspace from the git root into a directory below it is therefore judged from the new workspace directory against the libraries its merge base holds at the git root. The move is build-affecting, so it needs a fragment or `skip-changelog` as any other such pull request does. A head fragment counts as added or modified only when the merge base, read where it held the workspace, lacks it or holds it with other content or mode, so a pending fragment the move carries unchanged satisfies nothing, while one the move carries and edits, or a renamed one, satisfies the guard. The [release workflow reference](release-workflow.md#workspace-directory) lists the reads the rule covers.

`--base` and `--title` are required. `--head` defaults to `HEAD`. Repeat `--label` for multiple labels. Base and head can be commit references. The command requires full Git history and reads Git objects, so local edits and untracked files do not affect the result. It leaves the checkout, commits, and tags unchanged.

Success prints `PR checks passed.` and exits with status 0. Invalid PR content or missing history exits with status 1. Invalid command arguments exit with status 2.

## Ordinary PRs

The comparison starts at the merge base of the supplied base and head. Changes made only on the base branch do not satisfy fragment admission.

- A build-affecting diff requires an added or modified fragment, or the exact label `skip-changelog`. Root Markdown files and `docs/` are excluded from the build-path policy. A path inside the workspace is judged from the workspace directory, and a path outside it from the git root, so `docs/` and top-level Markdown at the git root stay excluded from a workspace below it. Outside a workspace the judged revision holds below the git root, only `.github/`, a top-level file that is not Markdown, and `rust/skills/` are build-affecting, so a sibling directory such as `rust/` is otherwise not. `rust/skills/` holds the Rust authoring skill, which the `@loomcli/loom` build copies into the package.
- An unchanged fragment, a deleted fragment, or `.changes/README.md` does not satisfy admission.
- Every fragment at the head must pass validation, even with `skip-changelog` or a documentation-only diff.
- Participating libraries must retain the synchronized stable `0.x` version from the comparison base. New libraries join that version.
- A previously participating manifest cannot change its version by becoming private. Removed libraries need no retained manifest. Private packages and the root package do not participate.

The [fragment guide](../../typescript/.changes/README.md) governs consumer relevance and skip reasons. CI checks structure; review judges the content and migration instructions.

## Release PRs

Release titles have this exact form:

```text
chore(release): Release typescript/v0.4.8 - Improve command output
```

A title beginning with `chore(release)` must match that form. Release PRs are exempt from ordinary fragment admission and must satisfy every release check:

- The head includes the supplied base commit. A stale release branch must incorporate the current base and prepare the cut again.
- Every participating library carries the title version, with the same participation and all other manifest fields preserved.
- The title version supplies the explicit target and meets or exceeds the compiler's minimum from the base fragments. The target must exceed the current version and remain a stable `0.x` version. The initial minimum is `0.1.0`. An initial cut that consumes no fragments carries a narrative, because a section without entries would leave the release without notes.
- The corresponding local Git tag `typescript/v<version>` is absent, and no pending fragments remain.
- The authoring skill at the head, `typescript/packages/loom/skills/loom-typescript/SKILL.md`, names the title version as its `metadata.version`. The release diff cannot change the skill, so its review and its version land in an ordinary PR before the cut. The guard reads no version from the Rust authoring skill, `rust/skills/loom-rust/SKILL.md`, whose version a Rust release sets.
- The changelog preserves its introduction and earlier releases. The new section matches the compiler output, including fragment order and the material-change report. An optional narrative follows the compiler's Markdown rules and the [safe narrative rule](../toolchain/changelog.md) a `--narrative` file follows, read from the bytes of `CHANGELOG.md`, so a narrative edited after the cut cannot carry a terminal control, a carriage return, invalid UTF-8, or an invisible reordering onto `main`. The failure names `CHANGELOG.md`, the line within it, and the first such character by its code point, as in `CHANGELOG.md: line 6 holds the carriage return U+000D. Save the narrative with LF line endings.`
- The diff contains only library version fields, `pnpm-lock.yaml`, the new changelog section, and consumed-fragment deletions. Retained files keep their modes, and the lockfile remains a regular file.
- The lockfile exactly matches the version writer's output from the base with bumped manifests. Unrelated dependency-resolution changes require an ordinary PR.

The lockfile comparison uses the pinned pnpm in a temporary directory, with offline resolution and scripts and pnpmfile hooks disabled. Dependencies must be cached. This is the same preparation used by `loom release cut`.

The material-change baseline is the first-parent commit at the base that set the current version. No tag enters this computation, so a version that was abandoned without a tag gives the same baseline as a published one. The guard needs the full first-parent history of the base, and still rejects an existing local tag for the new version.

The title, manifests, changelog, and regenerated lockfile must all carry the selected target. The guard needs no separate target metadata. This guard checks only the contents of the pull request. A passing check does not publish; merging the release PR authorizes the [release workflow](release-workflow.md), which publishes only a version absent from the registry.

## Rust releases

Merging a change of the Rust version [publishes the crates](../../rust/docs/maintaining/release.md#the-workflow), so the same required check also runs `rust/scripts/release.mjs guard` on every pull request. It compares the head with the merge base, and reads Git objects alone.

```sh
node rust/scripts/release.mjs guard --base origin/main --title "chore(rust): Release rust/v0.23.0 - system services"
```

`--base` and `--title` are required. `--head` defaults to `HEAD`.

An ordinary pull request leaves the version in `rust/Cargo.toml` as it is, both in `[workspace.package]` and in the six requirements on published crates. A Rust release pull request has this exact title form:

```text
chore(rust): Release rust/v0.23.0 - system services
```

A title that begins with `chore(rust): Release` must match that form, and its pull request must satisfy every check:

- The version in `[workspace.package]` and in each of the six requirements is the title version. It is a stable version above the one at the merge base.
- No tag `rust/v<version>` exists.
- `rust/CHANGELOG.md` has a section for the version, and `rust/.changes/` holds no pending fragment.
- Every `blob/` and `tree/` link into `dbtlr/loomcli` in a published crate's README names `rust/v<version>`.
- The authoring skill, `rust/skills/loom-rust/SKILL.md`, names the version as its `metadata.version`.

Success prints `Rust release checks passed.` and exits with status 0. A pull request that fails a check exits with status 1 and names each one. Invalid arguments exit with status 2.

## GitHub Actions

`.github/workflows/pr.yml` provides `PR / fragment and version guards`. It checks the event's base and head commits with full history and tags. It reruns on PR creation, reopening, new commits, title or base edits, and label additions or removals. A newer run cancels an older run for the same PR. A run reads the labels from its own event, and re-running a run replays that event, so a re-run of a run that started before `skip-changelog` was added still reads the old labels; start a fresh run instead by pushing a commit or by removing and adding the label again.

The job uses read-only repository permissions and passes PR metadata from environment variables directly into a process argument array. Label names retain their exact case. Builds and consumer tests remain in the existing CI workflow.

Repository administrators must require `PR / fragment and version guards` on `main` to make this check a merge gate. This workflow does not change branch protection settings. Release merges must preserve the release PR title as the commit title on `main`.
