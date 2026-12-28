---
description: Which changes take a fragment for the loom tool, and how its fragments differ from the libraries'.
---

# Change fragments for the Loom tool

This directory holds the pending entries for the changelog of `@loomcli/loom`, which [releases apart from the libraries](../../../../docs/maintaining/release-workflow.md#release-units). Follow the [library fragment guide](../../../.changes/README.md) for names, wording, breaking changes, and skip decisions. Two rules differ here:

- **What belongs here.** Add a fragment for a change that someone who runs `loom` can observe: its commands, its output, the files `loom init` writes, or what the authoring skills teach. A change to the [Cargo launcher](../../../../docs/maintaining/release-workflow.md#the-cargo-launcher) in `rust/launcher/` belongs here too, and review asks for it, because the guard does not. A library change that also changes what `loom` does takes a fragment in both folders.
- **Links.** Write links relative to `typescript/packages/loom/`, which holds the compiled changelog. A link to the shared documentation starts with `../../../docs/`.

From `typescript/packages/loom/`, run `node dist/main.js changelog check` after a build to validate the pending fragments.
