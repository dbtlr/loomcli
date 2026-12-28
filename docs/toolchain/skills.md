---
description: Export an application's declared skills and generated command references into a repository.
binds: mixed
---

# loom skills export

`loom skills export` writes the files an application's `skills install` writes for each skill, including generated command references, into a directory for committing to a repository.

```sh
loom skills export committed-skills
loom skills export committed-skills --skill notes --skill review
```

The positional directory is required and resolves against the working directory. Each declared skill becomes a subfolder named for that skill. Repeat `--skill` to select skills; omitting it exports all declared skills, the [optional](../plugins/skills.md#choosing-skills) ones included. An unknown name fails before writing anything. Every selected folder that already holds a `SKILL.md`, as a regular file, is replaced whole, so stale files disappear. Export refuses a destination that is a file, a link, or a directory whose `SKILL.md` is missing or is not a regular file. It also refuses output that would write into the application's source skills folder: a directory that is that folder or lies inside it, and a directory in which a skill folder export would replace holds it. A skill whose `files` loader throws, rejects, or answers something other than a list of files fails the export with the Developer Diagnostic [`@loomcli/loom/skill-loader-failed`](../core/diagnostics.md#loomcliloomskill-loader-failed), which names the skill, and nothing is written. A throw from `@loomcli/plugins` while no loader runs fails it with [`@loomcli/loom/skills-read-failed`](../core/diagnostics.md#loomcliloomskills-read-failed) instead. An earlier `@loomcli/plugins`, whose reader does not report its loaders, gives the loader diagnostic without the skill's name, under [Which loader is running](../plugins/skills.md#reading-skills-outside-an-install). All destinations are checked before anything is written. Other folders and files in the output directory stay as they are. Repeating an export produces the same files, bytes, and executable modes.

The [application reader](README.md#reading-the-application) locates the TypeScript module or Rust library and inspects the graph. Loading the application and its skills executes author code. In TypeScript, a relative skills `folder` resolves against the application module's directory.

In a Rust package, the application's source skills folder is the folder `Skills::folder` names, and the reader crate reads the skills through the `loomcli-plugins` the package resolves, with its `skills` feature on. `--application`, a package that resolves no `loomcli-plugins`, a package with no library target, a reader crate that cargo cannot build, an `application()` that panics, and an `inspect()` that returns a declaration fault fail as [loom docs](docs.md) states for a Rust package, with each correction saying to run `loom skills export` again. An application that records no skills plugin fails with exit 1, and the correction says to add `loomcli-plugins` with its `skills` feature and declare `skills()`. A declaration fault from reading the skills, in the `Skills::folder` setting or in a skill's files, fails with that fault's own Developer Diagnostic. The Rust skills plugin does not report which loader runs, and a failed read of the skills folder returns the same kind of error a loader does, so any other failure gives [`@loomcli/loom/skill-loader-failed`](../core/diagnostics.md#loomcliloomskill-loader-failed) without the skill's name, as a reader that does not report does under [Which loader is running](../plugins/skills.md#reading-skills-outside-an-install), and its reason carries the failure's own words, such as the path a read could not open. `@loomcli/loom/skills-read-failed` does not occur in a Rust package.

No declared skills, no recorded skills plugin (including an older plugin without the graph record), or a name not declared each fails with exit 1 and a correction. A module that cannot load fails with the application reader's report. File-system failures name the path and the cause in Loom's words. Invalid or missing command options and invalid configuration fail with exit 2.

[`assertSkillsMatch`](../../typescript/docs/reference/testing.md#assertskillsmatch) checks the committed copy in the application's test suite. [`skills install`](../plugins/skills.md) remains the operator's installation command.

The export writes the application's own skills, which teach an operator's agent to use the application. The skills `loom init` manages, the changelog skill and the authoring skill, teach the author's agent to build the application instead, and init writes them under the [skill root](init.md#the-skill-root), with a Claude Code link for each, never through `loom skills export`.
