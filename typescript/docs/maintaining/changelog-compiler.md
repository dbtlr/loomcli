---
description: Commands, version rules, inputs, and failure behavior for local changelog compilation and release-file preparation.
binds: typescript
---

# Changelog compiler

The changelog compiler prepares this repository's synchronized release cut in the Loom CLI, `@loomcli/loom`, in `typescript/packages/loom`. Loom declares its commands and options, supplies the invocation context, and handles output and exit codes. The application owns its compiler modules, dependencies, and process tests. `@loomcli/loom` is published with the libraries, and its version moves with theirs. The fragment check is the public `loom changelog check`. The cut, `loom release cut`, is hidden, so no listing advertises it.

This reference documents this repository's own release, and the [toolchain reference](../../../docs/toolchain/README.md) documents the public commands that act on one package directory. The repository releases its packages together, at one synchronized version, under [ADR-0012](../../../docs/decisions/0012-synchronized-versions-from-manifests-and-owned-fragments.md), and its [fragment guide](../../.changes/README.md) admits the three fragment kinds the public check reads. The synchronized cut, the PR guard `loom pr check`, and `loom release plan` and `loom release record` stay hidden until release orchestration is designed, and they are not part of the toolchain's contract.

`pnpm build` compiles the library, examples, and local Loom CLI. Running `release cut` prepares release files.

An agent release skill coordinates preparation and reviews the result. Merging the release PR publishes it through the [release workflow](../../../docs/maintaining/release-workflow.md), which reconciles the registry, the version tag, and the GitHub Release with the manifest version.

## Commands

Run `pnpm build` after installing dependencies or changing the application source. Run the following commands from the [workspace directory](../../../docs/maintaining/release-workflow.md#workspace-directory), the one that holds `pnpm-workspace.yaml`, at the git root or below it. The compiled application runs with Node 22.23.2 or Bun 1.4.4. The workspace's `loom` script keeps the workspace directory as the working directory.

```sh
pnpm loom changelog check
pnpm loom release cut --dry-run --date 2026-09-07
pnpm loom release cut --date 2026-09-07
```

`changelog check` validates every entry in `.changes/`, except the regular file `README.md` and hidden entries whose names start with `.`, and names every invalid one. It accepts an empty set and does not require Git history. The [toolchain reference](../../../docs/toolchain/changelog.md) documents it, and the [fragment guide](../../.changes/README.md) defines the Markdown grammar. Leading verbs, consumer relevance, and migration accuracy remain review judgments. Fragments and narratives cannot leave Markdown blocks open across generated release headings.

`release cut --dry-run` validates the fragments and prints one proposed release section. It does not change files. Fragments must have a recorded addition in the current branch's first-parent history. Existing fragments can contain local edits during a dry run.

`release cut` prints the same section and updates `CHANGELOG.md`, participating library versions, and `pnpm-lock.yaml`. It deletes the consumed fragments. It requires a clean checkout and refuses an existing tag for the proposed version. Only release preparation uses this command.

`release cut` accepts these options, with or without `--dry-run`:

| Option              | Meaning                                                                                                                                                  |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--target VERSION`  | Select a stable `0.x` version at or above the fragment-derived next version. Omission preserves automatic calculation. |
| `--date YYYY-MM-DD` | Release date. The default is the current UTC date. Invalid calendar dates fail.                                                                          |
| `--initial`         | Explicitly prepare the first release from `0.0.0`, defaulting to `0.1.0`, including when no fragments exist. Without fragments it also requires `--narrative`, so the release carries notes. Other current versions reject this option. |
| `--since REF`       | Ancestor commit or tag used for the material-change report. The default is the first-parent commit that set the current manifest version. The first release marks all libraries changed. |
| `--narrative FILE`  | Copy Markdown prose before the entries. The file cannot be empty, contain level-one or level-two headings, or hold a byte or character the [safe narrative rule](../../../docs/toolchain/changelog.md) refuses.                                             |

Without `--initial`, an empty fragment set fails preparation. Success exits with status 0. Loom command and option errors exit with status 2. Invalid release content or an operational failure exits with status 1. Diagnostics go to stderr. Release options belong to `release cut`; `changelog check` accepts no options. Nonempty argument tails after `--` are rejected with status 1 before preparation.

## Version calculation

Every non-private library directly under `packages/` participates. The root package and private packages, including examples, do not participate.

Participating `package.json` versions must be identical stable `0.x` versions. Package names come from those manifests.

| Current version | Fragment set                   | Next version |
| --------------- | ------------------------------ | ------------ |
| `0.0.0`         | Any permitted initial release  | `0.1.0`      |
| `0.4.7`         | A breaking or feature fragment | `0.5.0`      |
| `0.4.7`         | Fix fragments only             | `0.4.8`      |

The table gives the automatic version and the minimum explicit target. For example, `pnpm loom release cut --target 0.14.0` can cut from `0.12.0` when the pending fragments need only `0.13.0`. Pass the same `--target` to the dry run and written cut. The target must exceed the current version and meet the minimum. It accepts the same stable `0.x` syntax as synchronized manifests: no leading zeroes, `v` prefix, prereleases, build metadata, or `1.0.0`. The initial minimum remains `0.1.0`, including with `--initial`. An explicit target does not permit an empty fragment set outside that initial cut.

Fragment kinds and migration requirements describe consumer effects independently of the chosen version. The public `loom changelog write` follows the same floor rule through its own `--target`, which also takes prereleases and any major, under [ADR-0132](../../../docs/decisions/0132-a-packages-changelog-cut-may-choose-its-version-cut-a-prerelease-and-set-a-shared-version.md).

Git tags never determine the next version. The `--since` option changes only the material-change report, whose default baseline is the first-parent commit that set the current version. The release agent owns any external check of what is already published. Target selection changes no publication or recovery rule.

## Rendering and material changes

The compiler copies fragment prose verbatim, adding blank lines between entries. It renders the groups `### Breaking Changes`, `### Features`, and `### Fixes`, in that order, with the same renderer as the public `loom changelog write`. Each group follows the first-parent history in the order of the commits that added its fragments, with the filename as a tie-break within one commit. Commit dates never enter. Later corrections preserve the original landing position.

The optional narrative appears first. Each breaking fragment retains its migration section once. Empty groups are omitted. A new section precedes existing release sections, preserving prior history and frontmatter. The changelog has no Unreleased section.

A library changes materially when its directory changes or one of its library dependencies changes. Dependencies include regular, optional, development, and peer dependencies. Propagation is transitive, including workspace aliases and relative workspace references.

Shared build inputs conservatively mark all libraries changed. Root Markdown, `docs/`, and fragment metadata do not affect the current library build. Other paths outside participating library directories count as shared inputs. These exclusions must narrow if packaging starts consuming those files.

The material report includes local changes and untracked files during a dry run. Full Git history and the comparison reference must be available locally. Shallow repositories fail preparation. The compiler does not query GitHub or npm for release state.

## Write failures and retries

Run `release cut` in an isolated release checkout. The writer copies tracked regular files into a temporary directory and updates the lockfile there. It runs pnpm with scripts and pnpmfile hooks disabled, offline resolution, and a lockfile destination inside that directory. Missing cached dependencies fail preparation.

The writer launches the pinned pnpm native executable directly, so its timeout controls the package-manager process. The workspace permits pnpm's installation scripts to prepare that executable during dependency installation.

Invalid inputs and lockfile preparation failures leave release files untouched. Before applying changes, the writer checks that the checkout and release inputs still match. After a filesystem failure, it attempts to restore every affected file. Persistent filesystem failures produce an explicit rollback-incomplete diagnostic naming the files that need recovery. An exclusive lock in the checkout's Git directory prevents concurrent writers.

A process kill or machine crash can interrupt the final multi-file update. Use a fresh isolated checkout after such an interruption. Do not treat a partial working tree as a completed cut. No commit, tag, push, or publication occurs in this command.

A second `release cut` against the prepared working tree refuses the dirty checkout or empty fragment set. It does not increment the version again. The release skill reviews and commits the prepared files together.
