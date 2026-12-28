---
name: release-cut
description: Prepare a release pull request for Loom's TypeScript libraries or for the loom tool from pending change fragments, or resume an existing release cut for review.
---

# Prepare a release cut

Produce one reviewable release commit and a ready-for-review PR. Use the existing compiler and version writer for every generated file.

This procedure prepares a cut. Merging the release PR is the only authorization to publish; the [release workflow](../../../docs/maintaining/release-workflow.md) then reconciles the registry, the version tag, and the GitHub Release with the merged manifest version. A successful local guard does not prove release readiness.

## Choose the release unit

A cut releases one [release unit](../../../docs/maintaining/release-workflow.md#release-units): the TypeScript libraries or the `loom` tool. The sections below describe a library cut. For a tool cut, read [Cut the loom tool](#cut-the-loom-tool) first, which names what differs. When both units have pending changes to release, publish the libraries first.

## Establish the release inputs

Read the repository's [fragment guide](../../../typescript/.changes/README.md), [compiler reference](../../../typescript/docs/maintaining/changelog-compiler.md), and [PR guard reference](../../../docs/maintaining/pr-guards.md). Resolve these paths from the repository root if the skill is installed elsewhere.

1. Resolve the repository root, configured Git remote, and its GitHub repository identity. Use the intended upstream repository for all external checks.
2. Fetch the current `main` and tags without overwriting conflicting local tags. Record the exact upstream `main` SHA as the cut base.
3. Inspect open release PRs and recent release merges. Resume a matching unfinished cut instead of creating a duplicate. Stop if another open cut needs reconciliation.
4. Read all participating manifests at the cut base. Participation and version arithmetic belong to the compiler. Keep the package list, current version, and base SHA together in the release evidence.
5. Complete the previous-release prerequisite below before invoking `release cut`.

### Previous-release prerequisite

Confirm that the previous version, the one the manifests carry at the cut base, is in one of three states:

- **Published.** It is tagged `typescript/v<version>`, or `v<version>` for 0.20.0 and every release before it, at the commit its registry provenance names, which is an ancestor of the cut base, and every participating package is published on npm at that version with `latest` pointing at it.
- **Abandoned unpublished.** It never reached the registry, has no tag and no GitHub Release, and the maintainer confirms that it was abandoned, for example because its release run refused publication. Record the abandonment in the cut's narrative so the changelog says the version was never published.
- **Superseded in part.** Some packages are on the registry, the version has no tag and no GitHub Release, and the maintainer confirms that its own release run cannot finish it. Say in the cut's narrative which packages carry it.

Any other state, such as a published version without its tag or Release, stops the cut for maintainer reconciliation. When only some packages carry the version, re-run the release run of the commit they attest. Otherwise, dispatch the release workflow on `main`. The initial cut has no previous release; it starts from synchronized `0.0.0` manifests and uses `--initial`, defaulting to `0.1.0`.

Each package's trusted publisher on npmjs.com names the workflow file `release.yml` and the `release` environment. A package joining the release for the first time needs that publisher before its cut merges, and only the maintainer can see or set it. npm attaches a publisher only to a name that already exists on the registry, so the maintainer first publishes a placeholder `0.0.0` from outside the repository and configures the publisher on that record; the [release workflow reference](../../../docs/maintaining/release-workflow.md) describes the step. The package's manifest also joins the participating set in an ordinary pull request at the current synchronized version before the cut, because the release guard rejects a cut that changes the participating set or any manifest field other than `version`.

## Review the cycle

Read the pending fragments and the full cycle diff from the last completed release SHA to the cut base. For the initial release, inspect the public library surface and its history.

Identify the release's purpose, consumer-visible changes, and required migrations. Check for unmarked breaking changes and fragments that describe behavior later removed or changed. Land corrections in an ordinary preparatory PR before the cut, then refresh the base and repeat the review.

Choose a short release description from the actual changes. Add an optional narrative only when users need connected explanations, a new mental model, compatibility context, or upgrade actions. A release that holds a break with no compile error always carries one, as **Order the breaking changes** states. Keep the narrative file outside the release checkout. Review the compiler's no-material-changes list against the cycle diff and library dependencies.

### Order the breaking changes

The compiled `### Breaking Changes` section lists entries in commit order, and the release guard holds it to that order. So the narrative names the breaks the type checker will not report first, because the author cannot find them by compiling.

1. Read each pending `breaking.*.md` fragment's **Affected surface**. Its opening sentences state how the author finds each break, as the [fragment guide](../../../typescript/.changes/README.md) requires.
2. Mark a fragment as silent when any of its breaks has no compile error. A fragment that holds both kinds is silent.
3. The compiler fixes the order of the entries, so do not edit the compiled section. When any pending breaking fragment is silent, the narrative is required: write it so its upgrade actions name each silent break first, in one line each, before it names any break the type checker reports.
4. When that statement is missing or contradicts the change, fix the fragment in a preparatory PR before the cut. Judge the break from the code and the API report diff, not from the fragment's wording.

### Review the authoring skill

The release guard fails a cut whose authoring skill, `typescript/packages/loom/skills/loom-typescript/SKILL.md`, names a `metadata.version` other than the release version, and it rejects any change to the skill in the cut itself. Review the skill before the cut, in an ordinary PR. The Rust authoring skill, `rust/skills/loom-rust/`, is not part of this review: a Rust release reviews it and sets its version, as `rust/docs/maintaining/release.md` describes.

1. Learn the target version. In the `typescript/` workspace directory of a checkout of the cut base, install with the frozen lockfile and run `pnpm run build`, because `pnpm loom` runs the built `dist`. Then run `pnpm loom release cut --dry-run --date YYYY-MM-DD`, with the same `--target VERSION` when one is specified, and read the version it prints.
2. Read every pending feature and breaking fragment, and the cycle diff where a fragment is unclear, against what `SKILL.md` and each file in `references/` teach. Update each passage a change makes wrong or incomplete.
3. Set `metadata.version` in `SKILL.md` to the target version, even when nothing else changes.
4. Open the preparatory PR. A version-only change takes the `skip-changelog` label, with the reason that it records the skill's release review. A change to what the skill teaches takes a tool fragment, in `typescript/packages/loom/.changes/`, because the tool ships the skill.
5. Once the PR merges, refresh the cut base.

## Prepare in isolation

Create a dedicated worktree or checkout at the recorded base, with a release branch. Preserve existing worktrees and user changes. Install dependencies using the pinned package manager and frozen lockfile, then build the Loom CLI using the repository scripts.

Run these commands from the `typescript/` workspace directory of the isolated checkout:

```sh
pnpm loom changelog check
pnpm loom release cut --dry-run --date YYYY-MM-DD
pnpm loom release cut --date YYYY-MM-DD
```

Replace the date with one valid UTC release date for both commands. When a target version is specified, pass the same `--target VERSION` to both commands. The target must be a stable `0.x` version greater than the current version and at least the fragment-derived minimum. Keep fragment classifications truthful even when the target selects a larger bump. Without `--target`, keep automatic calculation. Add `--initial` to both preparation commands for the initial cut; an initial cut that consumes no fragments also requires `--narrative`, because the section carries no entries. If a narrative is warranted, pass the same `--narrative FILE` to both. Use the default material baseline; normal cuts do not use `--since` overrides.

An empty fragment set after the initial release does not create a release. A failed or interrupted `release cut` run is not a prepared cut. Inspect its diagnostic; preserve the failed checkout for diagnosis and restart preparation from the recorded base in a fresh checkout when necessary.

Review the complete diff. It must contain only participating manifest version changes, the lockfile, the compiled changelog section, and consumed-fragment deletions. Preserve `workspace:*` references in repository manifests. Commit these changes together once; obtain the target version from the generated manifests.

Validate the committed cut using its exact base and head. Set `base_sha` and `head_sha` from the recorded Git SHAs. Write the exact release title as one newline-terminated line in a file outside the checkout. Use a file-writing tool, preserving the title as data. Set `release_title_file` to that file's path.

```sh
IFS= read -r release_title < "$release_title_file"
pnpm loom pr check --base "$base_sha" --head "$head_sha" --title "$release_title"
```

Use the title form `chore(release): Release typescript/v<version> - <description>`. Keep prose out of shell source, including variable assignments. From `typescript/`, run `pnpm verify` and `pnpm check:packed` against the prepared cut, because `verify` does not run `check:packed` and a cut changes every package version, which the packed consumers read. Local verification does not publish anything.

## Publish the PR for review

Refresh upstream state before pushing. If `main` advanced, prepare again from the new base and repeat the previous-release prerequisite and cycle review. Do not rerun `release cut` on an already bumped release commit. Preserve any earlier cut until its replacement is validated; do not overwrite another contributor's branch.

Recheck that the target version is still unpublished and untagged, and that no other cut is open. Push the reviewed branch and create or update its ready-for-review PR using the exact validated title. The PR body records:

- The release purpose and upgrade actions, if any.
- The base SHA, cut SHA, version, and participating packages.
- Previous-release tag and npm evidence, or a statement that this is the initial cut.
- Validation results and any merge blocker.
- Consumed fragments and optional narrative rationale.
- What the authoring skill's review changed, or that it changed nothing but the version, with the preparatory PR.

Use a body file or a structured API argument to preserve Markdown and avoid shell evaluation. The generated release diff is its changelog decision; it needs no new fragment or `skip-changelog` exemption.

Watch the exact PR head through the required checks and review. Resolve findings before declaring the cut ready. A changed base requires refreshed preparation even if old checks passed.

Report the PR URL, validated head, check state, and remaining blockers. Explicit maintainer merge approval remains required, and the merge must preserve the release title. The maintainer's squash merge through `gh pr merge --squash` passes `--subject` with the exact PR title, because GitHub otherwise appends ` (#NNN)` to the subject. This skill never merges, publishes packages, or creates a Git tag or GitHub Release; the release workflow does that after the merge.

## Confirm the release after the merge

The squash merge is the only publication step. Watch the `Release` workflow run for the merge commit on `main` until it completes, then confirm the three records it reconciles:

- Every participating package is on npm at the new version with `latest` pointing at it, and its provenance names the commit the run published from. That is the merge commit, unless a dispatch recovered the release after later commits landed on `main`.
- The annotated tag `typescript/v<version>` exists at the commit the run published from.
- The GitHub Release `typescript/v<version>` exists on that tag with the changelog section as its notes, and as its assets one registry tarball per package. It is not the repository's latest release, which stays the tool's.

The [release workflow reference](../../../docs/maintaining/release-workflow.md#release-tool) states which copy of the Loom CLI the workflow runs, and when to move its pin.

If the run failed, follow the recovery order in the [release workflow reference](../../../docs/maintaining/release-workflow.md): re-run the failed job, dispatch the workflow on `main` after fixing the workflow, or abandon the version unpublished and cut the next one. Never publish, tag, or create a Release by hand.

## Cut the loom tool

Follow the sections above with these differences:

1. **Inputs.** The unit is `@loomcli/loom` alone. Its fragments are in `typescript/packages/loom/.changes/`, its changelog is `typescript/packages/loom/CHANGELOG.md`, and its tag is `loom/v<version>`. Versions 0.21.0 and 0.22.0 are tagged `typescript/v<version>`, and 0.20.0 and earlier `v<version>`.
2. **Libraries first.** Check that the version in `typescript/packages/core/package.json` is published and tagged `typescript/v<version>`. The PR guard refuses the cut without that tag. Check too that crates.io lists `loomcli-style` at the version of `[workspace.package]` in `rust/Cargo.toml`. The Cargo launcher is built from it, so finish a Rust release that is cut and not published first.
3. **The skills.** Skip **Review the authoring skill** and its preparatory PR. That review belongs to a library cut, and `metadata.version` stays at the libraries' version. Compare what `loom-typescript` and `loom-rust` teach with the published libraries of each language, and read the pending library fragments for behavior a skill already describes. If a skill teaches behavior that no published library has, release that language's libraries first.
4. **Prepare.** In `typescript/packages/loom/` of the isolated checkout, after the build, run the public commands in place of `release cut`:

   ```sh
   node dist/main.js changelog check
   node dist/main.js changelog write --dry-run --date YYYY-MM-DD
   node dist/main.js changelog write --date YYYY-MM-DD
   ```

   Pass the same `--target` and `--narrative` to both `write` commands when the cut has them. Then give the [Cargo launcher](../../../docs/maintaining/release-workflow.md#the-cargo-launcher) the same version. From `rust/`, with the version in `$version`:

   ```sh
   perl -pi -e "s{^version = \"[^\"]*\"\$}{version = \"$version\"}" launcher/Cargo.toml
   cargo metadata --format-version 1 > /dev/null   # refreshes the launcher's entry in Cargo.lock
   ```

   The diff holds the version in `package.json`, `rust/launcher/Cargo.toml` and `rust/Cargo.lock`, the new changelog section, and the consumed fragments. The pnpm lockfile does not change. Run `node rust/scripts/release.mjs guard` with the PR's base and title beside `loom pr check`.
5. **Title.** Use `chore(release): Release loom/v<version> - <description>`.
6. **Confirm.** `@loomcli/loom` is on npm with `latest` pointing at the version, the tag `loom/v<version>` exists at the published commit, and the GitHub Release holds the tarball, the six `loom-<platform>` binaries, and `SHA256SUMS`. It is the repository's latest release, and `install.sh` with no version installs it. crates.io lists `loomcli` at the version, and after `cargo install loomcli`, `loom --version` outside a project prints it. If a `launcher_` job failed, the tool is released and only the launcher waits: follow [When the launcher stops](../../../docs/maintaining/release-workflow.md#when-the-launcher-stops), not the recovery order of the release units.
