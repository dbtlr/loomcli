---
description: Trigger, jobs, commands, recovery modes, and repository settings for the workflow that publishes a release, records its tag and GitHub Release, and publishes the Cargo launcher.
binds: mixed
---

# Release workflow

`.github/workflows/release.yml` releases two [units](#release-units) from the TypeScript workspace: the libraries and the Loom tool. For each unit it reconciles three records with the version in the unit's manifests: the npm registry, the annotated tag, and the GitHub Release. Merging a unit's guarded release PR is the only authorization to publish that unit. The workflow holds no registry secret, and every step reads before it writes, so a repeated run changes nothing.

After a tool release, the workflow also publishes the [Cargo launcher](#the-cargo-launcher), the `loomcli` crate, to crates.io. A second workflow, `.github/workflows/release-rust.yml`, publishes the eight Rust library crates when a Rust release PR merges, as [Releasing the Rust crates](../../rust/docs/maintaining/release.md#the-workflow) describes. The two share the `release` environment. The [release tool](#release-tool) section says which copy of the CLI each one runs.

This reference documents this repository's own release, and the [toolchain reference](../toolchain/README.md) documents the public commands that act on one package directory.

The Loom CLI, `@loomcli/loom` in `typescript/packages/loom`, carries the logic. Its release commands are hidden, so no listing advertises them. `typescript/packages/loom/src/commands/release/` holds `plan`, `record`, and `cut`, the libraries' synchronized cut. It also holds `formula`, an author command in the same hidden `release` group that `loom release --help` lists. `typescript/packages/loom/src/helpers/` holds the registry, GitHub, plan, and record helpers they share. The workflow runs one copy of the CLI, the [release tool](#release-tool), whose section says where that copy comes from.

## Release units

A release unit is a set of packages that share one version, changelog, set of change fragments and tag. The TypeScript workspace has two. Releasing one leaves the version, changelog, fragments and tags of the other as they were.

| | Libraries | Loom tool |
| --- | --- | --- |
| Unit name | `libraries` | `loom` |
| Packages | Every public package under `typescript/packages/` except `@loomcli/loom` | `@loomcli/loom` |
| Fragments | `typescript/.changes/` | `typescript/packages/loom/.changes/` |
| Changelog | `typescript/CHANGELOG.md` | `typescript/packages/loom/CHANGELOG.md` |
| Cut | `loom release cut`, in `typescript/` | [`loom changelog write`](../toolchain/changelog.md), in `typescript/packages/loom/` |
| Tag and Release | `typescript/v<version>` | `loom/v<version>` |
| Release assets | One tarball for each package | The tarball, the six `loom-<platform>` binaries, and `SHA256SUMS` |
| GitHub's latest release | Never | Always, unless a newer tool version already is |
| Published with it | None | The [Cargo launcher](#the-cargo-launcher), at the same version |

- **The shared versions.** Through 0.22.0 the tool shared the libraries' version, tag, changelog and Release. A tool version at or below 0.22.0 therefore has no release of its own. Its plan has `publish: false`, `record: false` and empty notes, and reads no changelog, registry or GitHub record.
- **The library version the tool carries.** The tool's build reads the libraries' version from their manifests. [`loom init`](../toolchain/init.md) pins that version in a new TypeScript package. A library release reaches new packages with the next tool release.
- **The order.** The libraries' version must be published before a tool that carries it. The [PR guard](pr-guards.md#release-prs) requires the tag of that library version, and `loom release plan` requires each library on the registry at that version.
- **The authoring skill.** The tool ships `loom-typescript`, and a library release reviews it. Its `metadata.version` names that library release, and its links name `typescript/v<metadata.version>`. The Rust skill follows a [Rust release](../../rust/docs/maintaining/release.md#review-the-authoring-skill) in the same way. Before a tool cut, check that neither skill teaches behavior its last published release lacks. If one does, release that language's libraries first.

## Versions across languages

Each implementation owns its change fragments, changelog, synchronized package version and release tags. The Loom tool serves every language and has its own, as [Release units](#release-units) describes. A minor version identifies a shared feature set. An implementation publishes that minor when it provides the whole set. The releases need not happen together. Patch versions advance independently, so a fix in one language need not republish the others.

An addition to one authoring API normally waits for a minor. A maintainer can include a small convenience in a patch when it adds no capability and changes no operator behavior. Breaking changes wait for a minor below 1.0 and a major thereafter. Follow the [fragment rules](../../typescript/.changes/README.md) for TypeScript and the [Rust release procedure](../../rust/docs/maintaining/release.md) for the crates.

A library tag uses the language directory as a prefix, such as `typescript/v0.21.0` or `rust/v0.21.0`. The tool's tag uses `loom/`, such as `loom/v0.23.0`. TypeScript releases through `v0.20.0` retain their original bare tags. These conventions govern this repository. An application's [release settings](../toolchain/build.md) determine its own tags.

## Trigger

The workflow runs on every push to `main`, and on `workflow_dispatch` with no inputs. All runs share one concurrency group named `release`, and a running release is never cancelled.

The manifest version is the signal, not the commit subject. Only a release cut changes that version on `main`, and the [PR guard](pr-guards.md) validates the cut before the merge. A squash title edited in the merge dialog therefore cannot make a release vanish, and a release that no run recorded is picked up by the next push. A version that a run published in part is the exception, and [Recovery](#recovery) covers it. The plan job fails a run whose ref is not `refs/heads/main`.

## Jobs

Each job holds one permission, except `launcher_publish`, which also reads the repository. The three jobs that publish or record run under the `release` environment.

| Job       | Runs when                | Permission        | Environment |
| --------- | ------------------------ | ----------------- | ----------- |
| `plan`    | Every run                | `contents: read`  | None        |
| `build`   | Either unit misses a publication | `contents: read`  | None        |
| `publish` | Either unit misses a publication | `id-token: write` | `release`   |
| `binaries` | The tool's plan asks to record | `contents: read`  | None        |
| `record`  | Either plan asks to record | `contents: write` | `release`   |
| `outcome` | The tool's plan failed | None | None |
| `launcher_plan` | The tool's plan succeeded, and no job before it failed | `contents: read` | None |
| `launcher_check` | crates.io misses the launcher | `contents: read` | None |
| `launcher_publish` | crates.io misses the launcher | `id-token: write`, `contents: read` | `release` |

`plan` checks out `main` with full history, installs the release tool, and runs `loom release plan` from `typescript/` once for each unit, the libraries first. A libraries' plan that fails stops the run before anything is published. The libraries do not depend on the tool, so when only the tool's plan fails, the run still publishes and records the libraries, publishes and records nothing for the tool, and then fails: the `outcome` job runs last, prints the tool's reason, and exits with status 1. The job reports `publish` and `libraries` for both units together, `record` for each unit, and the tool's `version`, `publish` and `provenanceCommit`. `libraries` is a compact JSON array of the directories of the units that miss a publication. No job uploads the plans, because the `record` job derives them again from the same checkout.

`build` checks out the commit the run attests, installs with a frozen lockfile, builds, and runs `pnpm check:packed`. It then packs each directory in `libraries` with `pnpm --dir <directory> pack`, so a private or non-participating package is never packed. It uploads the tarballs as the `release-tarballs` artifact.

npm shows the README a version was published with, so each packed README links to the docs at its own version's tag. Each published package's `prepack` script runs `typescript/scripts/readme-links.mjs pin`, which rewrites every `blob/main/` link in its README to the tag of its own unit, `blob/typescript/v<version>/` for a library and `blob/loom/v<version>/` for the tool, taking the version from the package's `package.json`, and its `postpack` script runs `unpin`, which restores the source README. The source READMEs keep `blob/main/`, so they read correctly on GitHub between releases. A link is live once the release creates its tag. `pnpm check:packed` fails when a packed README links anywhere else in the repository or when packing leaves a source README changed. A relative link counts as one that links elsewhere, a Markdown link or an HTML `src` or `href` alike, because npm resolves it against the default branch, so a package README links to the repository's files only by absolute URL.

`binaries` checks out the commit the Release records, `provenanceCommit` from the plan, or the head while the version is unpublished, because the run publishes the head. It installs with a frozen lockfile, builds, and compiles the `loom` binary for each platform from `typescript/packages/loom` with `loom build --release --target bun-<platform>`, for `darwin-arm64`, `darwin-x64`, `linux-x64`, `linux-arm64`, `linux-x64-musl`, and `linux-arm64-musl`, each named `loom-<platform>`, and writes their `SHA256SUMS`. Bun compiles every platform on the Linux runner. It uploads them as the `release-binaries` artifact. For a published version whose plan has no `provenanceCommit` yet, the job fails, and a later run builds the attested commit. It runs whenever the tool's plan asks to record, so a Release whose binaries went missing gets them from a later run, and a run that only records still compiles them from the commit the Release names.

`publish` runs Node.js 24 for npm 11.5.1 or newer, which trusted publishing requires. It has no checkout, because the repository's `devEngines` setting makes npm refuse to run inside one. For each tarball it reads the registry first with `npm view <name>@<version> version`. A version the registry already carries is skipped. Every other version is published with `npm publish --access public --provenance --ignore-scripts`, and a failed publication fails the job.

`record` checks out `main` with full history, installs the release tool, downloads the `release-binaries` artifact, and then, for each unit whose plan asks to record, the libraries first, runs `loom release plan` again and `loom release record` with that plan, both from `typescript/`. The registry can show a publication or its provenance some time after it, so a refused plan is made again up to five times, over 75 seconds, before the job fails. The tool's record takes `--binaries` naming the artifact's folder. The job builds nothing from the checkout. It runs after a successful publication, and also when `build` and `publish` were both skipped. It records the tool only when `binaries` succeeded. When `binaries` failed, it still records the libraries if their plan asks to, records nothing for the tool, and the run ends as failed. `binaries` is skipped when the tool's plan does not ask to record.

The three `launcher_` jobs run after `record`, as [The Cargo launcher](#the-cargo-launcher) describes. They hold back nothing else, so a failure in one leaves both units published and recorded.

Every third-party action is pinned to a full commit SHA with its version tag in a comment. GitHub-owned `actions/*` stay on their major tags.

The packed consumer runs in CI under Node and Bun, each selected by `LOOM_TEST_RUNTIME`: on Linux for every push to `main` and every pull request that changes TypeScript code, and on macOS for every push to `main` and every pull request whose author Hugi's allowlist admits. The macOS jobs, `node_macos` and `bun_macos`, sit in `.github/hugi/ci.yml` beside `rust_macos`, which runs the Rust tests. GitHub never runs that file. Hugi runs the three as the lanes `.github/hugi.yaml` declares, in virtual machines on its own host. They declare no `needs`, so they cannot skip a documentation-only change or one that touches only the other language.

## Release tool

The `plan` and `record` jobs run one copy of `@loomcli/loom`, installed outside the checkout so that the install leaves the working tree the plan reads untouched.

That copy is the published version `.github/release-tool` pins. The Rust workflow's `plan` job runs the same pinned copy, for `loom changelog notes`.

An explicit `release cut --target VERSION` or `changelog write --target VERSION` is recorded in the unit's manifests and changelog before merge. The PR guard builds the checkout's tool to validate that target. The `plan` and `record` commands read the committed version, so target selection requires no new workflow option or release-tool bootstrap.

`.github/release-tool/package.json` names `@loomcli/loom` at one exact version, and `.github/release-tool/package-lock.json` pins it and every package it depends on by integrity. Each job copies both files into `$RUNNER_TEMP/release-tool`, outside the checkout so the install leaves the working tree the plan reads untouched, and runs `npm ci --ignore-scripts` there. The jobs then run `$RUNNER_TEMP/release-tool/node_modules/.bin/loom` from the checkout.

Because the workflow runs a pinned copy, a change to `release plan` or `release record` reaches it one tool release later: a release publishes it, and then the pin moves to that version. The pinned version must carry every command and option the workflow calls. The `build` job still installs and builds the workspace, because it packs the release from the commit the run attests.

Dependabot proposes each new version of the release tool as a pull request. To move the pin by hand, set the exact version in `.github/release-tool/package.json`, then regenerate the lockfile from that directory, which npm treats as its own project:

```sh
cd .github/release-tool
npm install --package-lock-only --ignore-scripts
```

Move the pin when a release changes the release commands, and check that the workflow's calls still match the new version's options.

## Workspace directory

`release plan`, `release record`, `release cut`, and `pr check` run in the workspace directory: the directory that holds `pnpm-workspace.yaml`, beside `packages/`, `.changes/`, `CHANGELOG.md`, and `pnpm-lock.yaml`. The workspace directory can sit at the git root or in a directory below it, and no option names it: each command takes its working directory as the workspace directory.

Before it reads anything else, each command checks that its working directory holds `pnpm-workspace.yaml`. In any other directory, such as a package folder or the git root above a workspace, it writes nothing, exits with status 1, and prints `Run <command> from the workspace directory, the one that holds pnpm-workspace.yaml.`, with the command's name in place of `<command>`, such as `Run release plan from the workspace directory, the one that holds pnpm-workspace.yaml.` `release cut` refuses the same way with `--dry-run`.

Git prints changed paths from the top of the work tree, and the commands run git with `diff.relative` off, so a repository's setting cannot change that. The commands rewrite each changed path relative to the workspace directory, so each path they print or compare, and each `libraries[].directory` in a plan, is relative to the workspace directory. A path outside the workspace climbs to the git root first, as `../docs/README.md` does. The file paths an operator passes, such as `--output`, `--plan`, and `--narrative`, are read from the working directory, which is the workspace directory.

The commands give the same plan, cut, record, and verdict in both layouts:

- `libraries[].directory` in a plan names the library's directory relative to the workspace directory, such as `packages/core` in both layouts. The `build` job passes it to `pnpm --dir`, so the job's pack step runs in the workspace directory.
- The build-path policy judges a path inside the workspace from the workspace directory, and a path outside it from the git root. Under either, `docs/` and top-level Markdown files never affect a build. Inside the workspace, and at a git root that holds the workspace, any other path does. Outside a workspace that the judged revision holds below the git root, only `.github/`, such as `.github/workflows/ci.yml`, a top-level file that is not Markdown, and `rust/skills/` do, so a sibling directory such as `rust/` is otherwise not build input. `rust/skills/` holds the Rust authoring skill, which the `@loomcli/loom` build copies into the package.

The workspace can move from the git root to a directory below it, in one commit or with `.changes/` moved in a later first-parent commit of the same pull request than the rest, and the history before the move stays readable. The head `pr check` judges must hold `.changes/` in the new workspace directory, because the check reads the head's fragments before it reads its labels, so a split move lands as one pull request. `pnpm-workspace.yaml` and `packages/` move in the same commit, because a revision that holds the workspace file in one place and the libraries in the other holds no libraries, which can make the material-change baseline walk take the commit after it as the baseline in place of the release before the move. A command that reads the workspace at an earlier revision finds it where that revision held `pnpm-workspace.yaml`: in the working directory when the revision holds the file there, else at the git root when the revision holds it there, else in the working directory. That rule covers every read of a workspace file at a revision: the libraries' manifests, such as the version each earlier commit set and the libraries at a pull request's merge base, the change fragments, `CHANGELOG.md`, `pnpm-lock.yaml`, the authoring skill, and the files a release PR's lockfile is prepared from. Each path a command prints stays relative to the current workspace directory, so a file read where an earlier revision held the workspace at the git root reads as `../CHANGELOG.md`.

The material-change baseline walk follows each library's manifest at both places, the path in the current workspace directory and the same path at the git root, so the first cut after the move takes its baseline from the release before the move. A cut's landing order, which the release PR's check derives again, takes each pending fragment's newest first-parent commit that added it in the current workspace directory. When that commit carried the fragment from the git root, which its first parent shows by holding the fragment there, the fragment keeps the commit that added it at the git root, so a fragment that landed before the move keeps its landing order after it, whether one commit moves the whole workspace or a later commit moves `.changes/` after the rest. Every other fragment lands where the current workspace directory added it, so a fragment that reuses the name of one a cut consumed before the move sorts where it landed, and an uncommitted fragment fails the commit check whatever the git root's history holds.

The material report reads a file that the move carried to the same path in the workspace, with the same mode and content, as unchanged, so the move alone changes no library materially. A file the move edited or deleted counts against the library that held it, so the first cut after a move that edits one library's file reports the libraries the move left as they were unchanged.

Publish a pending cut before the move merges. `release plan` refuses a version cut before the move and published after it, because its diff from the cut commit to the head sees every file the move carried as changed.

## Commands

Both commands read `GH_TOKEN` from the environment. `plan` sends it as a bearer token when it is set, and `record` fails without it. Both accept `--registry` (default `https://registry.npmjs.org`) and `--github-api` (default `https://api.github.com`), each an http or https URL; a value with no scheme, such as `registry.npmjs.org`, is a usage error before any request.

Both also accept `--request-timeout-ms` (default 30000). Every request carries that deadline, and a tarball read carries four times it, because a tarball is larger than a JSON answer. A request that reaches its deadline fails with its method, its url, and the deadline, so a stalled connection ends the run instead of holding it. In `record` that failure counts as one attempt and the retry policy reads again.

### `loom release plan`

```sh
pnpm loom release plan --unit libraries --repository owner/name --output plan.json
```

`--unit`, `--repository` and `--output` are required. `--unit` takes `libraries` or `loom`. `--head` defaults to `HEAD`.

The command reads the unit's packages at the head, takes their version, and resolves the cut commit: the first-parent commit that set that version. It extracts the notes for the release from the `v<version>` section of the unit's changelog, and fails when the heading is absent or the section carries no notes. Each relative link in the notes resolves from the repository root, as the Release resolves it, so `../docs/core/host.md` in `typescript/CHANGELOG.md` becomes `docs/core/host.md`, as [`loom changelog notes`](../toolchain/changelog.md) states. It then reads each library from the registry, the tag, and the Release, and writes this plan to `--output`:

```json
{
  "unit": "libraries",
  "version": "0.2.0",
  "head": "<sha>",
  "cutCommit": "<sha>",
  "provenanceCommit": "<sha or null>",
  "notes": "<the section body>",
  "libraries": [{ "name": "@loomcli/core", "directory": "packages/core", "published": false }],
  "publish": true,
  "tag": { "present": false, "commit": null },
  "release": { "present": false },
  "record": true
}
```

Each `directory` is relative to the [workspace directory](#workspace-directory). `publish` is true when any library is absent from the registry. `record` is true when the tag is absent, the Release is absent, or the Release is incomplete. A draft Release counts as absent, so a run that stopped before it published the Release leaves work to record.

The manifests carry `0.0.0` until the initial cut. That version is never published, tagged, or released, so the command reports it as the unreleased version with nothing to reconcile and writes a plan with `publish: false`, `record: false`, and empty notes. It reads no registry and needs no changelog section. A tool version at or below 0.22.0 plans the same way, because the [libraries' releases](#release-units) carried it. Every other version carries the notes of its section.

A Release is incomplete when an expected asset is missing or unfinished. The expected assets are the npm pack names of the unit's packages and, for the tool, the six `loom-<platform>` binaries and `SHA256SUMS`, and an asset counts as finished only when GitHub reports its state as `uploaded` and its size above 0. One Release is complete despite carrying no expected asset: a Release that carries other assets and none of the expected ones was recorded by another process, and the workflow leaves it alone.

`provenanceCommit` is the commit the registry attests for the published libraries, and it is null while the version is unpublished or the registry reports no attestation yet. Every published library must attest the same commit.

The tag is checked on every run. A published version fails the run when the tag names any commit other than `provenanceCommit`. An unpublished version fails the run when the tag names any commit other than the head.

Before it plans a publication of the tool, the command reads each library from the registry at the version the tool carries. If one is absent, it fails, names the libraries and the version, and says to publish them first.

Before it plans a publication, the command also confirms that the bytes at the head are the bytes of the cut. It refuses when anything under `packages/`, which holds the libraries and the private packages they bundle, `pnpm-lock.yaml`, `package.json`, `pnpm-workspace.yaml`, `tsconfig.json`, `scripts/build.mjs`, `scripts/build-loom.mjs`, `scripts/bundle-libraries.mjs`, `scripts/bundle-notices.mjs`, `scripts/clean.mjs`, `scripts/readme-links.mjs`, or the Rust authoring skill in `rust/skills/loom-rust/` changed between the cut commit and the head, because npm provenance names the head commit. The set is the same for both units, because the tool's bundle carries library code. Changes under `docs/` and to root Markdown files are not in that set, so they do not refuse a publication that has not started.

A version that a release run published in part must finish from the commit its published packages attest, because every package must attest one commit and npm never takes a version back. When the head is any other commit, even one that changes only `docs/`, the command refuses and names the commit whose release run to re-run. A package that joined the unit after that commit does not make the version partly published. While the registry reports no provenance for the published packages, the command refuses until the registry does.

A refusal over changed inputs names the version, the commits, and the changed paths, and states that the version must be abandoned as unpublished and superseded by the next cut.

Success prints a summary of the version, the two commits, each library, the tag, the Release, and the two decisions. A failure exits with status 1. Invalid command arguments exit with status 2.

### `loom release record`

```sh
pnpm loom release record --repository owner/name --plan plan.json
```

`--repository` and `--plan` are required. The plan names the unit. `--binaries` is required for the tool's plan and refused for the libraries'. `--retry-attempts` defaults to 8, and `--retry-delay-ms` defaults to 5000. The delay doubles for each attempt and stops at 60000, because the registry and the GitHub API both propagate a write with a delay.

The command reconciles in this order, and reads before each write:

1. For each library it reads the published version, its `dist.tarball`, and its `dist.integrity`. It reads the npm provenance attestation and takes the commit the build resolved. The attestation must pass three checks: its subject must carry the package URL of the released version, `pkg:npm/<name with @ percent-encoded as %40>@<version>`; its first resolved dependency must name exactly `git+https://github.com/<repository>@refs/heads/main`; and the commit it resolved must be the head of the checkout or an ancestor of it. Every library must name the same commit, and the downloaded tarball must match its integrity digest.
2. It creates the unit's annotated tag at the attested commit when the tag is absent, reuses a tag that already names that commit, and fails on a tag that names any other commit.
3. It creates the Release on that tag, as a draft with the plan's notes, when the tag has neither a published Release nor a draft. It reuses either one and never edits its notes. Only an account that can write to the repository sees a draft, and GitHub never makes a draft the latest release.
4. For each library the expected asset carries the npm pack name: the package name without its leading `@` and with `/` replaced by `-`, then the version and `.tgz`. `@loomcli/core` at 0.2.0 gives `loomcli-core-0.2.0.tgz`. It uploads the asset when no asset carries that name. An asset that GitHub does not report as `uploaded` with a size above 0 is an interrupted upload: the command deletes it and uploads again. A finished asset is kept and never replaced. Before it sends the token, the command checks that the Release's `upload_url` names the origin of `--github-api` or `https://uploads.github.com`.
5. For the tool, it reads `SHA256SUMS` in the folder and checks that it lists each of the six `loom-<platform>` binaries, and that each binary's digest matches its line, before the first write. Each `loom-<platform>` binary and `SHA256SUMS` the Release already carries as finished must match the folder too: `SHA256SUMS` byte for byte, and a binary by its digest in the folder's `SHA256SUMS`. A mismatch fails the command before it writes. It then uploads each binary and `SHA256SUMS` as in step 4: a missing or unfinished asset is uploaded, and a finished one is kept, so a later run never replaces a binary a Release already carries. A folder that lacks a binary, or whose `SHA256SUMS` disagrees with one, fails the command before it writes.
6. It publishes the draft as its last write, once GitHub reports every expected asset as finished, and then reads the Release by its tag until it appears. The same request sets `make_latest`: `false` for the libraries, and `true` for the tool unless GitHub's latest release is a newer version of the tool. The command reads the latest release for the tool just before this request. So a re-run that finishes an old version, after a newer one was released, publishes the old one and leaves the newer one as the latest. The root `install.sh` installs `loom` from the repository's latest release when no version is named, so it keeps installing the previous version until the new Release carries every binary and `SHA256SUMS`. Every other language's workflow creates its Release so that it never becomes the latest.

A run that stops after it creates the draft and before it publishes it leaves the draft, and the next run finds it and finishes it. A run that stops earlier leaves at most the tag, and the next run creates the draft. A Release that is already published but lacks an asset gets the asset in place: the command neither returns it to a draft nor changes which release is the latest.

The command prints every read, reuse, and write it made.

## The Cargo launcher

The `loomcli` crate in `rust/launcher/` is the [Cargo launcher](../toolchain/install.md#install-loom-with-cargo). Without a pin it runs the CLI version it was built with, which is its own crate version, so it is published at the tool's version and only after the tool's Release holds the binaries it downloads.

- **One version.** `rust/launcher/Cargo.toml` and the `loomcli` entry of `rust/Cargo.lock` carry the version of `typescript/packages/loom/package.json`. A tool cut sets all three, and the [PR guard](pr-guards.md#the-cargo-launcher) fails a pull request that leaves them apart. The version is independent of the Rust libraries'.
- **No release of its own.** The launcher is not a release unit. It has no fragments, changelog, tag or GitHub Release. A change to it takes a fragment in `typescript/packages/loom/.changes/` and reaches crates.io with the next tool release, because crates.io never takes a version twice.
- **The launcher's commit.** This is the first-parent commit on `main` that set the version in `rust/launcher/Cargo.toml`. Every run packages, checks and publishes that commit, whatever landed on `main` after it. For 0.23.0, the launcher's first version, it is later than the commit `loom/v0.23.0` names. After that it is the tool's cut commit.

`rust/scripts/release.mjs` carries the logic, with `--unit launcher` on its `commit`, `plan`, `package` and `publish` commands. Without `--unit`, those commands act on the eight library crates and never on the launcher. `package --unit launcher` installs the packaged crate and runs both of its commands, unless `--no-verify` is given, and `publish --unit launcher` checks the tool's release itself, so a [publication by hand](#publish-the-launcher-by-hand) passes the same checks. Like the Rust workflow, each job runs the script of the commit that started the run on the sources of the launcher's commit.

- **`launcher_plan`** reads the crates.io index. When the index lists the launcher's version, the job downloads that crate, checks it against the index's checksum, and reads the commit cargo recorded in it. The launcher's commit means that nothing is missing, and the run ends there. Any other commit, a crate that records none, or one packaged from a changed checkout fails the job. When the index lacks the version, the job checks [what the launcher needs](#the-release-behind-the-launcher).
- **`launcher_check`** runs the launcher's tests at its commit, then `package --unit launcher`, which installs the crate from its package into an empty folder, with an empty cache and outside any project, and runs `loom --version` and `cargo-loom loom --version`. Each must print the launcher's version, so the published binary for the runner's platform is downloaded and verified as an operator's would be. The job hands on the package's SHA-256.
- **`launcher_publish`** compiles nothing and restores no cache, so it never runs a dependency's code while it can ask for a token. It repeats the checks of `launcher_plan`, and leaves a version that has reached the index from the launcher's commit as it is. Otherwise it packages the launcher again without building it, stops unless the SHA-256 matches, exchanges GitHub's OIDC token for a crates.io token, and publishes.

### The release behind the launcher

A launcher is published only when all of these hold:

- The tag `loom/v<version>` exists, names a commit on `main` as GitHub holds it, and `typescript/packages/loom/package.json` at that commit carries the version.
- The GitHub Release of that tag is published, not a draft.
- The Release holds the six `loom-<platform>` binaries and `SHA256SUMS`, each one that GitHub reports as `uploaded` with a size above 0.
- `SHA256SUMS` lists each of the six binaries with one digest, and it is the digest GitHub computed for that asset.
- crates.io lists a version of `loomcli-style` that satisfies the requirement in `rust/Cargo.toml` at the launcher's commit. The launcher is built from it.

A failure names each condition that does not hold. Nothing is uploaded to crates.io.

### When the launcher stops

The tool and the libraries are already released, so only the launcher waits. Until it is published or superseded, each push to `main` stops in the same place.

- **A network failure or a lost runner.** Re-run the failed jobs with `gh run rerun <run-id> --failed`. An upload that reached crates.io before the failure is found in the index and kept.
- **crates.io refuses the token exchange or the upload.** Compare the [trusted publisher](#the-launchers-trusted-publisher) with its table, then re-run the failed job.
- **The SHA-256 differs between `launcher_check` and `launcher_publish`.** A newer compatible `loomcli-style` reached crates.io between them, and cargo records it in the package. Re-run every job with `gh run rerun <run-id>`, because the failed job alone compares with the old checksum again.
- **crates.io lacks the `loomcli-style` the launcher requires.** The Rust version on `main` is cut and not published. [Finish that release](../../rust/docs/maintaining/release.md#when-the-workflow-stops), or publish the patch that supersedes it, then re-run every job. The launcher needs no new version.
- **The tool's release fails a condition.** Correct that release with the [recovery](#recovery) of this page. A finished asset is never replaced, so a Release whose binaries and `SHA256SUMS` disagree is superseded by the next tool release.
- **A defect in the workflow or in `release.mjs`.** Fix it on `main` through an ordinary PR. The merge starts a run that publishes the same launcher's commit.
- **The launcher fails its tests or cannot be packaged.** Fix it on `main` with a tool fragment and cut the next tool version, which publishes the next launcher. The earlier version stays off crates.io, and its CLI release is unaffected.
- **crates.io holds the version from another source.** Publish nothing more at that version, because crates.io never replaces one. Find out who published it from the crate's page. Yank it if its contents are wrong, and cut the next tool version.

### Publish the launcher by hand

To publish by hand while GitHub Actions or trusted publishing is unavailable, use an account that owns `loomcli`, `cargo login`, and a signed-in `gh`. From the root of a clean checkout with full history:

```sh
git fetch origin && git switch --detach origin/main
repository=$(pwd -P)
mkdir -p .scratch/tmp .scratch/launcher && export TMPDIR="$repository/.scratch/tmp"
cp rust/scripts/release.mjs .scratch/launcher/
release="$repository/.scratch/launcher/release.mjs"
node "$release" plan --unit launcher
git switch --detach "$(node "$release" commit --unit launcher)"
cd rust && cargo test --locked -p loomcli -j 4
node "$release" package --unit launcher --sums "$repository/.scratch/launcher/SHA256SUMS"
```

Stop here when any command failed. Nothing has been published. Otherwise publish:

```sh
node "$release" publish --unit launcher --sums "$repository/.scratch/launcher/SHA256SUMS"
```

To rehearse, run the same commands in a scratch clone against [a local registry](../../rust/docs/maintaining/release.md#rehearsing-a-release), with `--registry loom-local` on `package` and with `--registry loom-local --index "file://<registry root>"` on `publish`, and `--index` alone on `plan`. The launcher's one Loom dependency, `loomcli-style`, still comes from crates.io. A rehearsal reads the tool's release from GitHub and writes nothing there.

## Recovery

This section covers the two release units. [When the launcher stops](#when-the-launcher-stops) covers the Cargo launcher.

Recovery has three modes. Take them in order.

1. **Re-run the failed job.** A network failure, a registry timeout, or a cancelled runner needs nothing else. The run reads the current state and continues from it. When the `outcome` job failed, re-run every job with `gh run rerun <run-id>`, or dispatch the workflow from `main`. That job repeats what the `plan` job reported, and a re-run of the failed job alone does not plan again.
2. **Fix the workflow on `main`, then dispatch it.** A defect in the workflow is fixed through an ordinary PR. Dispatch the workflow from `main` afterwards. It publishes only while no package of the version is on the registry and every build input that `loom release plan` compares is unchanged since the cut commit. A version published in part finishes from a re-run of its own release run, which runs the workflow file of that commit.

   Because the workflow runs a pinned copy, a defect in the release commands lives in the published CLI, so a fix in `typescript/packages/loom` reaches the workflow only after a release publishes it. When an earlier published version works, a PR moves the pin back to it. When the defect blocks the release that would publish its fix, a PR switches the `plan` and `record` jobs to install the workspace and run `node packages/loom/dist/main.js` after `pnpm build` for that release, and a later PR restores the release tool and moves its pin to the fixed version.
3. **Fix forward with a new cut.** Nothing is ever repaired in place. What the next cut says depends on whether bytes reached the registry.

A version that never published is abandoned as unpublished. This happens when the plan refuses publication, for example after a tag landed at the wrong commit or a participating file changed after the cut. The version never reaches the registry, the material-change baseline stays the commit that set it, and the next cut supersedes it. Say so in the narrative of the next cut.

A version published in part that its own release run cannot finish is superseded by the next cut. Its published packages stay on the registry without a tag or a Release. Say in the narrative of the next cut that the version was published in part, and which packages carry it.

A version whose published bytes are defective stays on the registry with its tag and its Release. npm forbids a republication of the same version, so the next cut supersedes it in the ordinary way.

A version whose packages are all published can still hold only a draft Release, when its `record` job stopped before it published the draft. Finish it before the next cut, by the first two modes. If a newer version was released all the same, a re-run of the old release run still finishes and publishes the old version, whether or not the draft is there, and [step 6](#loom-release-record) keeps a newer tool version as the latest. If the old version then needs no Release, leave its run alone and delete the draft. Keep the tag.

## Repository settings

The workflow depends on settings that live outside this repository's files.

- The repository allows squash merges and rebase merges, and no merge commits. An ordinary PR merges with squash, and the squash title is the PR title followed by ` (#NNN)`. A PR that lands several tasks as one commit per task merges with rebase, so each commit lands on `main` as its own. Branch protection on `main` stays required for administrators, and it requires a branch to be up to date with `main`, so a PR whose base moves rebases and passes CI again before it merges.
- Branch protection requires seven status checks: `Node LTS / verify`, `Bun / verify`, `Rust / verify`, `PR / fragment and version guards`, `hugi / node_macos`, `hugi / bun_macos`, and `hugi / rust_macos`. The list is a repository setting, outside the repository's files, and the owner sets it. The Node and Bun verify checks cover the TypeScript jobs GitHub runs on Linux, except `bun 1.5 / ubuntu-latest`, which runs the tests on a newer Bun and gates nothing, and do not wait on macOS. `Node LTS / verify` also requires the [website job](../../website/README.md#what-ci-does) when a change affects the site. A pull request that changes only `website/` skips the Linux TypeScript and Rust build and test jobs in `ci.yml`. The separate [PR guard](../../.github/workflows/pr.yml) still builds the Loom CLI. Hugi posts the three `hugi /` statuses from the macOS jobs in `.github/hugi/ci.yml` for every push to `main` and every pull request whose author Hugi's allowlist admits, so a merge waits for all three. A pull request from another author, such as Dependabot, gets no `hugi /` status and cannot merge. While Hugi is down, the owner swaps those three for the hosted macOS checks, `node / macos-latest`, `bun / macos-latest`, and `rust / macos-latest`, so macOS stays a merge gate. A commit then moves the three jobs back into `.github/workflows/ci.yml` and into the `needs` of the Node, Bun, and Rust verify checks. Its own pull request runs the hosted jobs, so it can merge. Open pull requests get their hosted run at their next push. `Rust / verify` requires the Rust lint, minimum version, and Linux jobs when the change touches `rust/` or a path both implementations share, and reports success with none of them run for a change that touches only `typescript/` or the documentation.
- The `release` environment exists, holds no secrets, has no reviewers, and its deployment branch policy allows `main` alone. That policy is the only control that pins publication, the tag, and the Release to `main`, because a dispatch can name any ref.
- Each library has an npm trusted publisher configured on npmjs.com or through `npm trust` in npm 11.15.0 or newer. The publisher carries exactly these values:

  | Field                | Value                       |
  | -------------------- | --------------------------- |
  | Organization or user | `dbtlr`                     |
  | Repository           | `loomcli`                   |
  | Workflow filename    | `release.yml`               |
  | Environment name     | `release`                   |
  | Allowed actions      | `npm publish` enabled       |

  A card that does not match fails the `publish` job for that library. A workflow filename that differs, such as `release.yaml`, fails with `ENEEDAUTH`. A card that allows only `npm stage publish`, which npm always allows, fails with `E403 OIDC permission denied`. The workflow publishes directly because the `record` job reads the registry right after the publish, and a staged version waits for a maintainer's approval before it reaches the registry. Correct the card on npmjs.com, then run `gh run rerun <run-id> --failed`. The re-run reads the current state and publishes only what is missing.

  npm attaches a trusted publisher only to a name that already exists on the registry, so a library joining the release set is first published by the maintainer as a placeholder `0.0.0`, from a directory outside this repository, and its publisher is configured on that record before the cut that carries it merges. The workflow reads only the version the manifests carry, so the placeholder never enters a plan, and the maintainer can deprecate it or unpublish it within npm's window once the first real version is on the registry.

  Configure the publisher when the cut that first publishes the library is ready to merge. After the placeholder is visible, an authenticated maintainer can configure and inspect its publisher through the CLI. Run outside this repository, replacing `<package>` with its full name:

  ```sh
  npm trust github <package> --file release.yml --repo dbtlr/loomcli --env release --allow-publish --yes
  npm trust list <package> --json
  ```

  Check that the result names the repository, workflow, and environment above and includes `createPackage`, the direct publication permission. npm also grants staged publication. These commands can require interactive two-factor authentication, even after `npm login`. See the [npm trust reference](https://docs.npmjs.com/cli/v11/commands/npm-trust/).

  A new configuration must complete its first successful trusted publication within 48 hours. That publication validates the configuration; validated configurations do not expire under this rule. If the window lapses, delete the expired configuration and create a matching replacement before re-running the failed release job. See [trusted publisher configuration expiry](https://docs.npmjs.com/trusted-publishers/#trusted-publisher-configuration-expiry).

### The launcher's trusted publisher

The `loomcli` crate has a trusted publisher on crates.io, under **Settings**, then **Trusted Publishing**, on the crate's page. An owner of the crate adds it once, with exactly these values:

| Field | Value |
| --- | --- |
| Publisher | GitHub |
| Repository owner | `dbtlr` |
| Repository name | `loomcli` |
| Workflow filename | `release.yml` |
| Environment | `release` |

The eight library crates name `release-rust.yml` instead, so neither workflow can publish the other's crates. A missing publisher or a value that differs fails `launcher_publish`, except an empty Environment, which fails nothing and removes the crate's pin to `main`. Read the saved publisher back.

## Accepted risks

The `record` job runs third-party code while it holds `contents: write`: the pinned `@loomcli/loom` and the packages it depends on. Every one of them is integrity-pinned by the release tool's lockfile and installed with scripts disabled, and the job installs and builds nothing from the checkout, so a new dependency version reaches the job only through a reviewed pull request.

Two jobs of this workflow can ask for the credentials of both registries: `publish` and `launcher_publish`. npm and crates.io match a trusted publisher on the workflow file and the environment, not on the job. Neither job may compile anything, restore a cache, or run a dependency's code.

## A run with nothing to do

When each unit's version is on the registry with its tag and its Release, both plans report `publish=false` and `record=false`. The `build`, `publish`, `binaries`, and `record` jobs are all skipped. When crates.io also lists the launcher from its commit, `launcher_plan` ends the run, and `launcher_check` and `launcher_publish` are skipped. The plan summaries are the run's result. No permission beyond `contents: read` is used, and no external record changes.

A release unit whose manifests still carry `0.0.0` plans the same way. Before the initial cut there is no version to publish and no section to read, so its plan reports that `0.0.0` is the unreleased version and asks for nothing.
