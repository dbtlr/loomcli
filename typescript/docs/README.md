---
description: TypeScript principles, authoring, testing, lint, public exports and workspace maintenance for Loom CLI.
binds: typescript
---

# TypeScript documentation

Start with the [shared principles](../../docs/principles.md), [architecture](../../docs/core/architecture.md) and [operator contract](../../docs/README.md). [Principles in TypeScript](principles.md) explains how Loom applies them to the type system, runtime and package boundaries. These pages cover the TypeScript implementation alone.

## Authoring and libraries

- [TypeScript authoring](reference/authoring.md): `Register` module augmentation (`EnvironmentOf`, `PathsOf`), modular Commands, lazy `import()` loading, and compile-time typed `invoke()` paths.
- [Testing](reference/testing.md): `@loomcli/testing` — `assertAssembles`, `mockProcess`, unit-test context builders, `assertSkillsMatch`, and mocking providers.
- [ESLint plugin](reference/eslint-plugin.md): `@loomcli/eslint-plugin` lint rules for ESLint flat config and oxlint.
- [Patch console](reference/patch-console.md): `@loomcli/plugins/patch-console`, routing global `console` writes above live regions in Node and Bun.
- [Public exports](reference/public-exports.md): `@loomcli/*` npm exports, `@public`/`@sealed` TSDoc tags, API Extractor reports, and breaking-change rules.

## Maintaining the TypeScript workspace

- [Core source modules](maintaining/core-modules.md): where each concept lives under `typescript/packages/core/src/`.
- [Changelog compiler](maintaining/changelog-compiler.md): the TypeScript workspace's synchronized `loom release cut` and dry run.
