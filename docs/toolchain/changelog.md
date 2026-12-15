---
description: "The package changelog: change fragments and the changelog loom compiles from them."
binds: mixed
---

# The package changelog

```text
loom changelog check
loom changelog write [--target VERSION] [--date YYYY-MM-DD] [--narrative FILE] [--dry-run]
loom changelog notes <version>
```

```sh
mkdir -p .changes
printf -- '- Add the `--tag` option to `notes list`.\n' > .changes/feature.list-by-tag.md
loom changelog check
git add .changes && git commit -m 'Add list-by-tag fragment'
loom changelog write --dry-run        # prints the section and 1.5.0, writes nothing
loom changelog write --date 2026-10-07
loom changelog notes 1.5.0            # prints the 1.5.0 section's body for the release page

loom changelog write --target 2.0.0-rc.1   # sets the version, keeps the fragments pending
loom changelog notes 2.0.0-rc.1            # prints the pending fragments
loom changelog write                       # finalizes 2.0.0 and consumes them
```

A package's changelog cuts its version from its pending fragments. `.changes/` and `CHANGELOG.md` live in the package directory unless the [configuration file](build.md#the-configuration-file)'s `paths.changes` and `paths.changelog` name other places, the version is the package's `package.json` `version`, or its `Cargo.toml` version in a Rust package, under **A Rust package** below, and git tags never enter. Every mention of `.changes/` and `CHANGELOG.md` on this page means the configured folder and file. [ADR-0067](../decisions/0067-a-packages-changelog-cuts-its-version-from-three-fragment-kinds.md), [ADR-0145](../decisions/0145-below-1-0-0-a-feature-fragment-advances-the-minor.md), and [ADR-0132](../decisions/0132-a-packages-changelog-cut-may-choose-its-version-cut-a-prerelease-and-set-a-shared-version.md) record the decisions.

- **Three kinds.** A fragment named `breaking.<slug>.md` is a breaking change, `feature.<slug>.md` a feature, and `<slug>.md` a fix. A bare `breaking.md` or `feature.md` is invalid. A fragment's body follows the grammar of the fragment guide `loom init` writes: Markdown bullets with no frontmatter or headings, and for a breaking fragment one `### Migration` section with the five labels. A subdirectory or a non-Markdown file in `.changes/` is invalid. A hidden entry, one whose name starts with `.`, is not a fragment and is ignored. `.changes/README.md` is the guide, not a fragment.
- **Safe characters.** A fragment is UTF-8 text whose only control characters are tab and line feed, because `write` copies its prose into `CHANGELOG.md` and `notes` onto a release page, where a terminal escape or a hidden reordering would travel with it. A fragment fails when a line holds bytes that are not valid UTF-8, a carriage return, so CRLF line endings fail too, any other control character from U+0000 through U+001F or U+007F through U+009F, one of the format characters the [failure message voice](../core/failures.md#failure-message-voice) escapes, U+202A through U+202E, U+2066 through U+2069, U+200E, U+200F, and U+061C, or the zero-width space U+200B. The failure names the fragment, the line, and the first such character by its code point, and never prints the character, as in `.changes/fix.md: line 3 holds the control character U+001B. Remove it, because a fragment accepts no control character but tab and line feed.` A leading byte order mark, a zero-width joiner inside an emoji, a soft hyphen, and right-to-left text are content.
- **A safe narrative.** The file `--narrative` names follows the same rule, because `write` copies its prose into `CHANGELOG.md` too, and a stable release's notes carry it onto the release page. A refused byte or character fails the cut before any file changes, for a prerelease cut as well. The failure names the file as `--narrative` gave it, the line, and the first such character by its code point, and its fix says the narrative, as in `narrative.md: line 1 holds the carriage return U+000D. Save the narrative with LF line endings.`
- **The bump.** The highest kind present decides the next version.

  | Current version | Highest kind present | Next version |
  | --------------- | -------------------- | ------------ |
  | `0.0.0`         | Any                  | `0.1.0`      |
  | `0.4.7`         | Breaking or feature  | `0.5.0`      |
  | `0.4.7`         | Fix                  | `0.4.8`      |
  | `1.4.7`         | Breaking             | `2.0.0`      |
  | `1.4.7`         | Feature              | `1.5.0`      |
  | `1.4.7`         | Fix                  | `1.4.8`      |

  This is the version `write` cuts without `--target`. A current version with a prerelease part finalizes instead, as below. A current version in any other form fails the cut.
- **A chosen version.** `--target` cuts the version it names, such as `0.11.0` or `0.11.0-rc.1`: `MAJOR.MINOR.PATCH`, optionally followed by `-` and a SemVer prerelease part. A leading `v`, leading zeroes, and build metadata are refused. The target must rank above the current version under SemVer precedence, and its release part, the version without its prerelease part, must meet or exceed the *fragment minimum*: the version the table gives from the last release and the highest kind present. The last release is the current version when it is stable, and while the version is a prerelease it is the highest version among the changelog's release sections, or `0.0.0` when the changelog holds none. A release section's version is the first word of its level-two heading when that word is `v` and a `MAJOR.MINOR.PATCH` version, as in `## v1.4.0 - 2026-10-07`; any other level-two heading names no release. A fragment keeps its kind whatever version the cut takes, so a breaking fragment still carries its migration section. A malformed target, or one that fails either rule, fails the cut before any file changes and names the minimum.

  | Current version | Highest kind present | Target `0.11.0` | Target `0.9.5` |
  | --------------- | -------------------- | --------------- | -------------- |
  | `0.9.4`         | Fix                  | Cuts `0.11.0`   | Cuts `0.9.5`   |
  | `0.9.4`         | Breaking or feature  | Cuts `0.11.0`   | Fails: at least `0.10.0` |
  | `0.11.0`        | Any                  | Fails: not above `0.11.0` | Fails |
- **A prerelease cut.** A target with a prerelease part sets the version and writes no section, and every fragment stays pending until a stable cut consumes it. It neither creates nor writes `CHANGELOG.md`; the checks below that the file has a title, no `Unreleased` section, and no section for the version apply at the stable cut. A prerelease cut from a stable version other than `0.0.0` fails, before any file changes, unless `CHANGELOG.md` holds that version's release section, because once the version is a prerelease that section is how the cut finds its last release; cut a stable release first, or add the section. A package whose version is already a prerelease when it adopts `loom changelog`, with no release section `loom` can read, adds its last release's `## v<version> - <date>` section first; otherwise the last release reads as `0.0.0`. `--date` and `--narrative` are still validated, and they shape no section. A later prerelease must rank above the one before it, so `0.11.0-rc.1` can be followed by `0.11.0-rc.2` but not by `0.11.0-beta.1`.
- **Finalizing.** From a prerelease, `write` without `--target` cuts the release part, `0.11.0-rc.2` to `0.11.0`, writing its section and consuming the fragments as any stable cut does. When a fragment that landed after the prerelease raises the fragment minimum past the release part, the cut fails, names the minimum, and asks for `--target`.
- **`check`.** It validates every fragment in `.changes/` and exits 1 for any invalid one, naming it. It accepts an empty set and a missing `.changes/`, and it needs no git history, so it runs in CI.
- **`write`.** It validates the fragments, takes the next version from `--target` or the table, and for a stable version renders one section: `## v<version> - <date>`, the narrative when given, then `### Breaking Changes`, `### Features`, and `### Fixes`, each omitted when empty. Each breaking fragment keeps its migration section beside its entries. Within a group, fragments sort by the first-parent commit that added each one and then by file name, so `write` needs full git history, and a shallow clone or a fragment no commit added fails it. It prepends the section above the earlier release sections of `CHANGELOG.md`, keeping its frontmatter, title, and history, and creates the file with a `# Changelog` title when it is missing. An existing `CHANGELOG.md` without a level-one title, with an `Unreleased` section, or that already holds a section for the next version fails the cut and changes no file. It sets `version` in `package.json` and in each file `sharedVersion` lists, changing nothing else in them, and deletes the consumed fragments. In a Rust package it sets the version in `Cargo.toml` and the requirements **A Rust package** names. It writes every file through a temporary copy and replaces them together, so a failure before the replacement changes nothing.
- **Options.** `--date` is the release date, by default the current UTC date, and an invalid calendar date fails. `--narrative` copies the prose of a Markdown file above the entries, and the file cannot be empty, hold a level-one or level-two heading, or hold a character the safe narrative rule above refuses. `--dry-run` prints the section and the next version and writes nothing; for a prerelease it prints the version and how many fragments stay pending. A stable cut prints the section and then `Next version: <version>`, and a prerelease cut prints `Next version: <version>` and then `<count> fragments stay pending for <release part>.`, or `1 fragment stays pending for <release part>.` for one.
- **An empty set.** `write` with no fragments fails, `0.0.0` and a prerelease cut included, because a cut with nothing to release changes nothing a consumer can read.
- **A shared version.** The configuration file's `sharedVersion` lists `package.json` files that carry this package's version, so one cut sets every binary a repository ships from one tag. Before it changes anything, `write`, `--dry-run` included, fails when the value is not a list of nonempty strings, because the schema passes the value through as written, and reads each listed file and fails, naming `sharedVersion` and the file, when one is missing, is not a regular file, cannot be read, does not parse, has no `version` string, or holds a version other than this package's. A file that cannot be read names the cause and a step, as in `sharedVersion lists ../hub/package.json, which cannot be read, because permission was denied. Give your user read access to it, and execute access to each folder above it, then cut again.` The cut sets `version` in each listed file in the same replacement as `package.json`, so a failure changes none of them.

  ```jsonc
  // packages/collector/loom.config.json: one root changelog, three binaries
  {
    "paths": { "changes": "../../.changes", "changelog": "../../CHANGELOG.md" },
    "sharedVersion": ["../hub/package.json", "../dashboard/package.json"]
  }
  ```

- **A Rust package.** A cut writes the version where cargo reads it: `[package] version` in the package's `Cargo.toml`, or `[workspace.package] version` in the manifest of [the workspace root](build.md#loom-build-in-a-rust-package) when the package inherits it. It writes no `Cargo.lock`, under **Left to other tools**. `sharedVersion` lists other `Cargo.toml` files, as it lists `package.json` files in a TypeScript package; each sets its own `[package] version`, is a workspace root whose `[workspace.package] version` the cut sets, or is a member that inherits its version from a root the cut versions, under **A member in `sharedVersion`** below. Every other rule on this page applies unchanged. [ADR-0230](../decisions/0230-loom-finds-a-cargo-workspace-root-as-cargo-does-and-a-cut-updates-the-requirements-on-the-packages-it-versions.md) records the root and the requirements below.
- **Requirements on the packages a cut versions.** Crates.io accepts a path dependency only with a `version` beside it, and a requirement left at the old version stops cargo from resolving the workspace. So a cut in a Rust package also sets the requirement of each path dependency on a package it versions, in the same replacement as the version:

  ```toml
  # Cargo.toml, the workspace root, before a feature cut from crates/app
  [workspace.package]
  version = "0.1.0"

  [workspace.dependencies]
  app-lib = { path = "crates/lib", version = "0.1.0" }   # the cut writes "0.2.0" here and above
  serde = { version = "1" }                              # no path: left as written
  ```

  - **The manifests it reads.** The package's own `Cargo.toml`, its workspace root's when the package has one, whether or not it inherits its version, and each `Cargo.toml` `sharedVersion` lists. The cut runs no cargo and expands no member list.
  - **The packages it versions.** Each package whose version is a string the cut sets: its own `[package] version`, or its workspace root's `[workspace.package] version` when it inherits it.
  - **The entries it sets.** In each of those manifests, every dependency entry that is a table with a string `path` and a string `version`, in `[dependencies]`, `[dev-dependencies]`, and `[build-dependencies]`, in the same tables under `[target.<name>]`, and in `[workspace.dependencies]`, whose `path`, resolved against the manifest's directory, holds the `Cargo.toml` of a package the cut versions. The requirement becomes the cut's version, keeping a leading `=`, `^`, or `~` and the space after it: `"0.1.0"` becomes `"0.2.0"`, `"=0.1.0"` becomes `"=0.2.0"`, and `"0.1"` becomes `"0.2.0"`. A prerelease cut writes the prerelease version.
  - **What it leaves.** A requirement with a comparison operator, a comma, or a wildcard, such as `">=0.1, <0.3"` or `"0.*"`, an entry with no `version`, an entry that inherits with `workspace = true`, an entry whose path holds no `Cargo.toml` the cut can read, and every entry on a package the cut does not version. When a range the author wrote no longer matches, cargo says so the next time it runs.
  - **The edit.** The cut replaces the one string and keeps every other byte of the file, as it does for the version. A requirement it cannot rewrite that way, such as one written with an escape, fails the cut before any file changes and names the manifest and the entry.
  - **A member in `sharedVersion`.** A listed `Cargo.toml` that inherits its version is accepted when the workspace root it inherits from holds a version the cut sets, the package's own root or a root the list names. The cut sets no version in that file and sets the requirements it holds. A listed member whose root the cut does not version is refused before any file changes, naming the entry and the root to list beside it. A workspace that keeps its internal requirements in the root's `[workspace.dependencies]` needs no entry, and one whose members hold them lists those members.
- **`notes`.** It prints one version's notes for a release page and changes nothing. For a stable version it prints the body of that version's changelog section, everything under its heading up to the next release section, and a version with no section fails with exit 1, because the version has not been cut. For a prerelease version it prints the pending fragments grouped as `write` renders a section, with no heading or narrative, so it needs full git history as `write` does. A prerelease version other than the package's current version fails with exit 1, as a stable version without a section does, and so does no pending fragment; `write --target <version> --dry-run` previews a candidate before its cut. The version takes `--target`'s form, so `v1.5.0` is an argument error. In a git repository, each relative link in the notes resolves from the repository root, because a GitHub Release resolves a relative link there: from `rust/CHANGELOG.md`, `docs/guide.md` prints as `rust/docs/guide.md`, and `../docs/guide.md` as `docs/guide.md`. An absolute URL, an anchor, a path that starts with `/`, and a target that climbs above the root print as written, and so does every link outside a git repository.
- **Left to other tools.** `write` refreshes no lockfile, which is the package manager's job, so the author runs it after the cut, cargo in a Rust package; a lockfile that records workspace members' versions needs it after a cut that sets them. It reports no material changes, expands no member list, so a Rust workspace member the cut is not told about keeps its requirements, publishes nothing, and checks no tags, PR titles, or pull requests for fragments.
