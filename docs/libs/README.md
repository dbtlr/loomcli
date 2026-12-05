---
description: The router into the companion libraries an application uses beside core: validators and prompts, plus links to TypeScript-specific testing and lint libraries.
binds: mixed
---

# Libraries

These companion libraries sit beside Loom's core. The behavioral contracts below bind every implementation (with TypeScript API signatures as the reference); language-specific libraries live under their language's docs root.

- [Validators](validators.md): open it when an input needs a ready-made validator, such as `port()`, `oneOf()`, `duration()`, or `path()`, or to read the catalog grammars and rejection sentences.
- [Prompts](prompts.md): open it when an action asks the operator a question or shows progress.

TypeScript-only companion libraries live under [TypeScript documentation](../../typescript/docs/README.md):

- [Testing](../../typescript/docs/reference/testing.md): `@loomcli/testing` — `assertAssembles`, `mockProcess`, and built contexts.
- [ESLint plugin](../../typescript/docs/reference/eslint-plugin.md): `@loomcli/eslint-plugin` — lint rules for oxlint and ESLint.
