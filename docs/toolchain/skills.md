---
description: Export an application's declared skills and generated command references into a repository.
binds: mixed
---

# loom skills export

`loom skills export` writes the files an application's `skills install` writes, including generated command references, into a directory for committing to a repository.

```sh
loom skills export committed-skills
loom skills export committed-skills --skill notes --skill review
```

The positional directory is required and resolves against the working directory. Each declared skill becomes a subfolder named for that skill. Repeat `--skill` to select skills; omitting it exports all declared skills. An unknown name fails before writing anything. Every selected folder that already holds a `SKILL.md`, as a regular file, is replaced whole, so stale files disappear. Export refuses a destination that is a file, a link, or a directory whose `SKILL.md` is missing or is not a regular file. It also refuses output that would write into the application's source skills folder: a directory that is that folder or lies inside it, and a directory in which a skill folder export would replace holds it. A skill whose `files` loader throws, rejects, or answers something other than a list of files fails the export with the Developer Diagnostic [`@loomcli/loom/skill-loader-failed`](../core/diagnostics.md#loomcliloomskill-loader-failed), which names the skill, and nothing is written. A throw from `@loomcli/plugins` while no loader runs fails it with [`@loomcli/loom/skills-read-failed`](../core/diagnostics.md#loomcliloomskills-read-failed) instead. An earlier `@loomcli/plugins`, whose reader does not report its loaders, gives the loader diagnostic without the skill's name, under [Which loader is running](../plugins/skills.md#reading-skills-outside-an-install). All destinations are checked before anything is written. Other folders and files in the output directory stay as they are. Repeating an export produces the same files, bytes, and executable modes.

In a TypeScript package, the command reads `--application` relative to the working directory, otherwise `paths.application` from `loom.config.json` relative to the package directory, otherwise `src/application.ts` (following `paths.source` when set). It imports the module under Bun with the package's dependencies and calls the one exported Application's public `inspect()`. A relative skills `folder` resolves against the application module's directory. The command runs no application action, but importing the module, building the graph, and loading skills execute author code.

In a Rust package, `loom skills export` reads the graph through a reader crate. It writes a throwaway crate under the package's Cargo target directory that depends on the application's library target by path and resolves Loom's crates exactly as the application does, the same versions and the same sources, its patches included, so it reads the graph through the same crates the application ships. `loom` builds and runs it with cargo: it calls `application()`, the Application's `inspect()`, and the skills plugin's renderers, writes the projection as JSON to a result file `loom` names, so nothing the application prints can corrupt it, and runs no application action, and `loom` writes the files from it. The application exports `application()` from a library target, as [`loom init`](init.md#a-rust-package) scaffolds in `src/lib.rs`. Nothing is added to the binary an operator runs. Rust support is proposed in [ADR-0223](../decisions/0223-loom-serves-each-language-through-a-language-adapter.md).

In a Rust package, the application's source skills folder is the folder `Skills::folder` names, and the reader crate reads the skills through the `loomcli-plugins` the package resolves, with its `skills` feature on. A package with no library target, a reader crate that cargo cannot build, and an `application()` that panics fail as [loom docs](docs.md) states for a Rust package. The Rust skills plugin does not report which loader runs, so a skill whose loader fails gives [`@loomcli/loom/skill-loader-failed`](../core/diagnostics.md#loomcliloomskill-loader-failed) without the skill's name, as an earlier `@loomcli/plugins` does, and a declaration fault in a skill's files fails with that fault's report.

No declared skills, no recorded skills plugin (including an older plugin without the graph record), or a name not declared each fails with exit 1 and a correction. A module that cannot load fails with the application reader's report. File-system failures name the path and the cause in Loom's words. Invalid or missing command options and invalid configuration fail with exit 2.

[`assertSkillsMatch`](../../typescript/docs/reference/testing.md#assertskillsmatch) checks the committed copy in the application's test suite. [`skills install`](../plugins/skills.md) remains the operator's installation command.
