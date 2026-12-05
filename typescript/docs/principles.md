---
description: How the TypeScript implementation of Loom CLI applies the eight shared principles to TypeScript, Node, Bun, and the JavaScript ecosystem.
binds: typescript
---

# Principles in TypeScript

This page applies Loom's [eight shared principles](../../docs/principles.md) to the TypeScript implementation under `typescript/`. The shared principles rank above this page and bind every implementation; this page states how they read in TypeScript's type system, runtimes, and ecosystem.

## Composition and inference

An application assembles the way a TanStack Router route tree does: immutable declarations compose into one typed tree, and TypeScript inference carries each declaration's types (arguments, options, globals, results, providers, and Command paths) to the code that reads them.

## 1. Own what Loom ships; trust the author

- **Node and Bun are underneath.** An author who needs a timeout, a stream primitive, or a platform facility Loom does not offer uses Node or Bun directly.
- **What Loom ships here** is the published `@loomcli/*` packages, the private packages they bundle (such as `@loom/mcp`), and the files the configuration plugin and toolchain write. Author code — actions, Standard Schema validators, views, hooks, translators, and declared defaults — is trusted and fails through the ordinary failure path when wrong.

## 5. One system per concept

- **One operation per job.** A public operation is one method, not parallel methods per kind of input such as `overrideView`, `overrideRowView`, and `overrideFailure`. A signature that derives its parameter types from the key, through a conditional type or overloads, is one operation. Prefer a conditional type to a stack of overloads when it gives clearer type errors.

## 6. Ecosystem standards

Beyond the shared command-line standards in [principle 6](../../docs/principles.md#6-standards-before-inventions), the TypeScript implementation follows the JavaScript and TypeScript ecosystem's accepted standards:

- **Validation and schemas:** Standard Schema and Standard JSON Schema (`@standard-schema/spec`), so any schema library works directly and `@loomcli/validators` ships ordinary Standard Schema values.
- **Linting:** ESLint flat config and oxlint's `jsPlugins` slot through `@loomcli/eslint-plugin`.
- **Testing:** Standard test runners (`vitest`, `bun test`) with `@loomcli/testing`'s assembly check, `mockProcess`, and built contexts, rather than a Loom-only check runner.
- **Detectors:** `ci-info`, `supports-color`, and `supports-hyperlinks` conventions for CI, color, and hyperlinks.

## 7. Guide with types, then lint, then diagnostics

1. **Types first.** TypeScript's compiler (`tsc --noEmit`) turns invalid authoring order, mismatched option shapes, invalid exit codes (`FailureExitCode`), and mismatched `invoke` paths into compile errors. Type assertions (`as`) are a last resort inside Loom itself (see [typescript/AGENTS.md](../AGENTS.md#type-assertions-are-a-last-resort)).
2. **Lint second.** What TypeScript types cannot express runs through ESLint or oxlint via `@loomcli/eslint-plugin` (see the [ESLint plugin reference](reference/eslint-plugin.md)), so authors see warnings in the editor as they type and in CI. Adding a new lint rule is a contract change.
3. **Developer Diagnostics third.** Runtime development diagnostics report plausible mistakes that only the assembled application reveals, such as two plugins claiming one spelling or a projection limit.
4. **No guards against bypassed types or hostile values.** A value that bypasses TypeScript — from plain JavaScript or through `any` — and a construction built to break the code, such as a `Proxy` whose trap throws or a getter that mutates mid-read, get no rule. The JavaScript runtime's own error reports them.
