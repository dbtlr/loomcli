---
description: The map of TypeScript-specific documentation for Loom CLI: principles, authoring, testing, lint, public exports, decisions, and workspace maintenance.
binds: typescript
---

# TypeScript documentation

These pages bind the TypeScript implementation under `typescript/` alone. The repository's shared documentation under [docs/](../../docs/README.md) holds the operator contract, [principles](../../docs/principles.md), [glossary](../../docs/glossary.md), and shared [decision records](../../docs/decisions/README.md) that bind every implementation.

## Principles and decisions

- [Principles in TypeScript](principles.md): how the eight shared principles apply to TypeScript, Node, Bun, Standard Schema, and ESLint/oxlint.
- [Decision records (TypeScript)](decisions/README.md): the architecture decision records that bind the TypeScript implementation alone.

## Authoring and libraries

- [TypeScript authoring](reference/authoring.md): `Register` module augmentation (`EnvironmentOf`, `PathsOf`), modular Commands, lazy `import()` loading, and compile-time typed `invoke()` paths.
- [Testing](reference/testing.md): `@loomcli/testing` — `assertAssembles`, `mockProcess`, unit-test context builders, `assertSkillsMatch`, and mocking providers.
- [ESLint plugin](reference/eslint-plugin.md): `@loomcli/eslint-plugin` lint rules for ESLint flat config and oxlint.
- [Patch console](reference/patch-console.md): `@loomcli/plugins/patch-console`, routing global `console` writes above live regions in Node and Bun.
- [Public exports](reference/public-exports.md): `@loomcli/*` npm exports, `@public`/`@sealed` TSDoc tags, API Extractor reports, and breaking-change rules.

## Maintaining the TypeScript workspace

- [Core source modules](maintaining/core-modules.md): where each concept lives under `typescript/packages/core/src/`.
- [Changelog compiler](maintaining/changelog-compiler.md): the TypeScript workspace's synchronized `loom release cut` and dry run.
