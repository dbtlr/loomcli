---
type: adr
title: ADR-0014 - Acceptance evidence runs against the packed package through the public API
description: The example applications are the acceptance surface. They use only public core APIs, resolve core through the packed package, and run as real processes under every supported runtime. Passing tests alone do not accept a deliverable.
status: superseded
binds: typescript
superseded_by: ADR-0103
created: 2026-09-07
modified: 2026-10-21
---

# ADR-0014 - Acceptance evidence runs against the packed package through the public API

## Context

A framework's contract is what a consumer receives from the registry, not what its own tests can reach inside the workspace.

The `textstat` and `jsonkit` examples are the acceptance surface. They use only public core APIs, resolve core through the packed package's exports and emitted declarations rather than workspace source aliases, and run as real processes under Node and Bun on macOS, Linux, and Windows. A type consumer compiles against the packed declarations. Process fixtures drive the built examples through the public API.

A deliverable is not accepted because its tests pass. Its SDK syntax must also be acceptable on human review, because the authoring surface is the product.

## Considered options

- **Internal-reaching tests.** Rejected. A test that imports a private module proves the module, not the package a consumer installs.
- **Wrapper reimplementations of routing or parsing inside tests.** Rejected. A wrapper tests the wrapper.
- **Document-only claims of compatibility.** Rejected. A runtime or platform is supported when the examples run on it, not when a document says so.

## Consequences

Adding a runtime or platform to the support statement means adding it to the executable evidence first. A change that the examples cannot exercise needs a new example increment or a public-API fixture before it is accepted.

## Changelog

- 2026-09-08: The runtime check that ran the examples against packed tarballs was retired with the publication layer. `packages/core/tests/check-types.mjs` still compiles a consumer against the packed declarations. The examples now run as processes against the workspace build. The decision is unchanged.
- 2026-09-08: [ADR-0016](../../../docs/decisions/0016-a-release-merge-publishes-through-one-idempotent-workflow.md) proposes narrowing the Context sentence that has the examples resolve core through the packed package. That sentence is historical since the entry above. Under ADR-0016, packaging is proved by a runtime consumer that installs the packed tarball on Linux under Node and Bun, and behavior is proved by the examples against the workspace build on every supported platform. The narrowing binds when ADR-0016 is accepted; the decision text stays as written because accepted language changes only by supersession.
- 2026-09-08: Windows left the CI matrix. The examples now run as processes under Node and Bun on macOS and Linux only, and the support statement narrows to match, as this record requires. The platform list in Context is historical.
- 2026-09-09: [ADR-0016](../../../docs/decisions/0016-a-release-merge-publishes-through-one-idempotent-workflow.md) is accepted, so the narrowing recorded on 2026-09-08 binds: `pnpm check:packed` proves packaging with a runtime consumer on Linux under Node and Bun on every PR and before every publication, and the examples prove behavior against the workspace build on every supported platform.
- 2026-09-10: `pnpm check:packed` also packs `@loomcli/plugins` and installs both tarballs into the runtime consumer, which imports the `help`, `help/extension`, and `version` subpaths, compiles against their emitted declarations, and prints a help page and a version line under Node and Bun. This is the extension [ADR-0020](0020-first-party-plugins-ship-in-one-package-as-subpaths.md) requires before it can move to accepted.
- 2026-09-29: [ADR-0050](../../../docs/decisions/0050-a-packet-built-into-the-application-says-whether-it-is-in-development.md), proposed, builds each example application with `Bun.build` and `packet()`, so the built examples this record runs as processes under Node and Bun are bundles, and adds a source run under Bun for the development case. `@loomcli/loom` joins the packed packages, and a runtime consumer bundles a fixture with `packet()` from its packed tarball. It binds when accepted.
- 2026-09-30: [ADR-0050](../../../docs/decisions/0050-a-packet-built-into-the-application-says-whether-it-is-in-development.md) is accepted, so the entry above binds: `pnpm check:packed` packs `@loomcli/loom` beside the libraries, compiles the runtime consumer against its declarations, bundles a fixture with `packet()` from the tarball under Bun, and runs the bundle under Node and Bun.
- 2026-10-07: [ADR-0065](../../../docs/decisions/0065-release-facts-on-the-host-say-how-the-running-application-was-built.md) and [ADR-0066](../../../docs/decisions/0066-the-toolchain-acts-on-one-package-directory.md), proposed, change what `pnpm check:packed` proves for `@loomcli/loom`: the packed consumer runs the packed `loom` bin's `loom build --target node` in its fixture package, and the bundle reads `distributed` under Node and Bun while the source reads `source`. A bundle built with no define reads `source`. `@loomcli/loom` exports no `./build` subpath. They bind when accepted.
- 2026-10-09: `pnpm check:packed` also lints the four tarballs it packs. publint runs in strict mode on each, so a warning fails the check. `@arethetypeswrong/cli` resolves the declarations of `@loomcli/core`, `@loomcli/plugins`, and `@loomcli/validators` under its `esm-only` profile, because the packages are pure ESM and do not serve `node10` resolution or `require` from CommonJS. `@loomcli/loom` ships only its bin and exports no module, so it has no declarations to resolve. The decision is unchanged.
- 2026-10-20: [ADR-0100](../../../docs/decisions/0100-acceptance-plans-live-beside-the-tests.md), proposed, supersedes this record when it is accepted. Acceptance evidence still runs against what a consumer installs, through the public API, under Node and Bun, with a type consumer compiled against the packed declarations, and passing tests alone still do not accept a deliverable. Acceptance plans move out of the reference into the test suites that prove them, each example's README states what that example covers, and code that no CI entry runs comes out until one runs it. This record binds as written until then, and its status moves to superseded in an ordinary PR before the release cut that accepts that record, because the release-PR guard admits only acceptances, as ADR-0050's supersession did.
- 2026-10-21: Superseded by [ADR-0103](../../../docs/decisions/0103-process-acceptance-comes-from-looms-own-pipeline-and-the-packed-consumer.md), accepted, in place of the supersession by ADR-0100 the entry above describes. Real-process acceptance comes from Loom's own pipeline, which runs the `loom` CLI, and from `pnpm check:packed` under Node and Bun on Linux and macOS. The example applications move to in-process runs, and a process test covers only what a process has. The public-API rule, the human review of SDK syntax, the support-evidence rules, and the rejected options carry forward in ADR-0103. ADR-0100 keeps the acceptance plans and the removal of unverified support.
