---
description: How the TypeScript implementation of Loom CLI applies the eight shared principles to TypeScript, Node, Bun, and the JavaScript ecosystem.
binds: typescript
---

# Principles in TypeScript

The [shared principles](../../docs/principles.md) govern every implementation. These choices apply them to TypeScript.

## Runtime and package boundaries

Bun builds Loom. Authors can run the published core on Node or Bun. Keep core portable ESM so choosing a build tool here never forces an application to adopt that runtime. A bundle still needs every runtime API it calls. Keep Bun-only work in the toolchain or behind an optional adapter.

Base runtime and platform support on checks of the installed packages, including `pnpm check:packed`. A version pinned in CI tells us what that job ran. It cannot establish the oldest version an author can use.

## Composition and inference

TypeScript inference carries each declaration’s types through the [command tree](reference/authoring.md) to the code that reads its inputs, results, providers and Command paths. Keep those types usable across modules so extracting a Command never requires a second declaration of its inputs.

A public type an author may construct must remain usable in their own code. Adding a required field can break every caller. Loom can add fields freely to values only Loom creates. Mark that distinction in the [public API](reference/public-exports.md) even when the two shapes happen to match.

## 1. Own what Loom ships; trust the author

- **Node and Bun are underneath.** An author who needs a timeout, a stream primitive, or a platform facility Loom does not offer uses Node or Bun directly.
- **What Loom ships here** is the published `@loomcli/*` packages, the private packages they bundle (such as `@loom/mcp`), and the files the configuration plugin and toolchain write. Author code — actions, Standard Schema validators, views, hooks, translators, and declared defaults — is trusted and fails through the ordinary failure path when wrong.

## 5. One system per concept

First-party plugins share a release in `@loomcli/plugins`. Each plugin has its own subpath and identity. An import installs nothing. An Application lists just the plugins it needs, in the order they should contribute. A plugin may read a sibling’s extension declarations without loading that sibling’s implementation. Keep costly dependencies off the launch path when only one Command needs them.

- **One operation per job.** A public operation is one method, not parallel methods per kind of input such as `overrideView`, `overrideRowView`, and `overrideFailure`. A signature that derives its parameter types from the key, through a conditional type or overloads, is one operation. Prefer a conditional type to a stack of overloads when it gives clearer type errors.

## 6. Ecosystem standards

Use the conventions authors already rely on in their TypeScript projects.

- **Validation and schemas:** Standard Schema and Standard JSON Schema (`@standard-schema/spec`), so compatible schema libraries work directly and `@loomcli/validators` ships ordinary Standard Schema values.
- **Linting:** ESLint flat config and oxlint's `jsPlugins` slot through `@loomcli/eslint-plugin`.
- **Testing:** Standard test runners (`vitest`, `bun test`) with `@loomcli/testing`'s assembly check, `mockProcess`, and built contexts, rather than a Loom-only check runner.
- **Detectors:** `ci-info`, `supports-color`, and `supports-hyperlinks` conventions for CI, color, and hyperlinks.

## 7. Guide with types, then lint, then diagnostics

1. **Types first.** TypeScript's compiler (`tsc --noEmit`) turns invalid authoring order, mismatched option shapes, invalid exit codes (`FailureExitCode`), and mismatched `invoke` paths into compile errors. Type assertions (`as`) are a last resort inside Loom itself (see [typescript/AGENTS.md](../AGENTS.md#type-assertions-are-a-last-resort)).
2. **Lint second.** What TypeScript types cannot express runs through ESLint or oxlint via `@loomcli/eslint-plugin` (see the [ESLint plugin reference](reference/eslint-plugin.md)), so authors see warnings in the editor as they type and in CI. Adding a new lint rule changes Loom's public surface.
3. **Developer Diagnostics third.** Runtime development diagnostics report plausible mistakes that only the assembled application reveals, such as two plugins claiming one spelling or a projection limit.
4. **No guards against bypassed types or hostile values.** A value that bypasses TypeScript — from plain JavaScript or through `any` — and a construction built to break the code, such as a `Proxy` whose trap throws or a getter that mutates mid-read, get no rule. The JavaScript runtime's own error reports them.
