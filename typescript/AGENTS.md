---
description: Conventions for changes under typescript/, the reference implementation: running tools, operator messages, tests inside their sandbox, type assertions, and the TypeScript cases of judging review findings.
---

# Loom CLI for TypeScript

TypeScript is Loom's reference implementation. Follow the repository's [AGENTS.md](../AGENTS.md), the [shared principles](../docs/principles.md) and their [TypeScript application](docs/principles.md). Read the [architecture](../docs/core/architecture.md) and the reference for the concept you are changing. Paths below are relative to `typescript/`.

## Running tools

Every `pnpm` command runs from `typescript/`. Run a package's tool with `pnpm exec <tool>`. `devEngines` in `package.json` pins pnpm, so `npx <tool>` fails with `EBADDEVENGINES`. A script that rebuilds before it measures, such as a mutation run, keeps the rebuild's exit status, because a failed rebuild leaves stale `dist` that every later step reads as current.

Tests read built `dist`. `pnpm test` builds first, and `pnpm verify` builds on a cache miss (a cached verification receipt hit skips the build, so run `pnpm run build` before a single-file `pnpm exec vp test` when `dist` is missing or stale). A `tsc` run that fails on `rootDir` still emits `.js` and `.d.ts` files into `src`. Delete them before lint.

`pnpm run build` and `pnpm run build:conformance` share a content-addressed `dist/` cache across worktrees under `${LOOM_BUILD_CACHE_DIR:-${XDG_CACHE_HOME:-$HOME/.cache}/loomcli/ts-build}` (off on `CI` unless `LOOM_BUILD_CACHE_DIR` is set; disable with `--no-cache` or `LOOM_BUILD_CACHE=0`, rebuild with `--force`). `pnpm verify`, `pnpm verify:bun`, `pnpm run check:conformance` (except `--update`/`--only`), and `pnpm run check:packed` check and record git-tree receipts through `../scripts/verify-gate.mjs` and honor `LOOM_BUILD_SLOTS` alongside `pnpm test`.

`pnpm verify` runs the test workers under Node. A change to timers, the mock process handle, fake-timer tests, or other runtime-specific code also runs `pnpm verify:bun` before its PR opens, and a builder's brief for such a change names it as a proving check.

For runnable lessons, follow [Lessons and acceptance evidence](../AGENTS.md#lessons-and-acceptance-evidence). Run lesson tests only when they demonstrate how to test. A lesson's `tsconfig.json` extends `examples/tsconfig.lesson.json`, and the lesson adds its folder to the references in `examples/tsconfig.json`, which `check:types` checks with `tsc -b`, one program per lesson; `scripts/check-lessons.mjs` fails on a lesson left out. The lesson then gets a link in [examples/README.md](examples/README.md).

For changes to Loom's operator surface or a conformance input under `conformance/apps/`, run `pnpm run build:conformance` and then `pnpm run check:conformance` after the workspace build. Run them on Linux, where the shared expectations are captured. A change that alters expected output on purpose refreshes the shared expectations and Rust's list of cases it is behind on, as [Shared conformance cases](../conformance/README.md#check-the-typescript-applications) describes.

`pnpm check:fix`, which the pre-commit hook also runs, rewrites source in three ways a diff can hide:

- `eslint/sort-keys` sorts object literal keys, in source and in tests' expected objects alike. A module whose key order is a contract turns the rule off in a per-file override in `vite.config.ts` with a comment that says why, as the existing overrides do, and pins the order with a test the fixer cannot rewrite, such as a golden file or an `Object.keys` assertion.
- Each `//` line gains a capital first letter, so a sentence wrapped across two `//` lines comes back with a capital mid-sentence. Write each `//` line as a whole sentence, or use a `/** */` block for longer prose, and reread wrapped comments in the diff after a fix run.
- `await null` becomes a bare `null;`, which removes the wait and then fails `no-unused-expressions`. A test that needs a microtask tick writes `await Promise.resolve()`.

## Documentation and the public API

Check [public exports](docs/reference/public-exports.md) before changing a published entry point. An export used by another package is public, even when both packages ship together. After a surface or doc-comment change, update the API reports with `pnpm check:api --update` and inspect the diff.

Write complete examples in `ts` fences in the shared core, plugin, library and toolchain references, in `docs/reference/` and in `packages/loom/skills/loom-typescript/`. `pnpm check:types` compiles them against the packed libraries. Import from published specifiers. To show several files in one block, start each file with a path comment such as `// src/main.ts`. Reserve `ts sketch` for signatures and excerpts that cannot stand alone. The API check verifies the presence and fence of doc-comment examples without compiling them.

## Operator messages

A sentence Loom says to an operator goes in the internal `messages.ts` beside the code that raises or writes it, or in the `loom` bin, beside the command whose work it serves: a failure's sentence, a hint line under a failure, a `-v` or `-vv` line, a log call's message template, which `-v` shows, and a plugin's or the `loom` bin's notice, warning, or confirmation. Write it as a named export, a function of the values it repeats or a constant, and have the raising or writing code call it. Escape every value it repeats, once, for the text it enters, under [Values in marked text](../docs/core/styles.md#values-in-marked-text), and never read an error's `message`, `stack`, or `cause` in it. Developer Diagnostics stay where they are. Core renders no fixed label; another package's fixed labels, such as help headings, stay with the view that prints them until the package joins localization.

- **Marked text**, which is a `FatalError`'s sentence, a message handed to an `out` method, or a hint, takes `style.escape(escapeControlCharacters(value))` through the package's one helper: `shown` or `shownPath` in the plugin pack's `wording.ts`, and `literal` in the prompts package's.
- **Plain text** takes `escapeControlCharacters` or core's `quoted` alone: every other failure's sentence, an issue, a JSON note, an MCP reply, and a line written to a stream directly. The package's voice test lists each plain sentence with its reason, and treats every other one as marked.
- **The `loom` bin's sentences** are plain text. `report()` escapes what it prints whole, and so does a call that hands one to an `out` method.

In a package that supports [localization](../docs/core/localization.md), each message module export is a potential phrasebook entry. Follow these rules.

- A message module exports sentences alone: functions that declare the return type `string` and string or template constants, with no overload. Phrasing that other sentences or Developer Diagnostics compose, such as core's `quoted` and Command subjects, goes in the concept module's `wording.ts`, a wording module, which the voice test reads as a message module and no phrasebook covers. A log template is a constant, and the code that logs it builds its fields.
- Code says a sentence through a phrase, not by calling the export: `failurePhrase('unknownOption', spelling)`, from the concept module's `phrases.ts` maker. A failure of several lines takes a list of lines. An issue is built with `phrasedIssue`, and a copy of an issue core makes carries its phrase through `carriedIssue`. A sentence that repeats an issue passes `issuePhrase(issue) ?? issue.message`.
- A view's data that holds a sentence is made with `phrasedData`, and its view reads the sentence through `localizedText`. A package keeps the phrase of a sentence its data holds in no other way. A line the data does not hold, such as the one a `hooks install` or `hooks uninstall` row prints, keeps its phrase in the module that makes the row.
- A new message module joins the package's member of `MessagePackages`, in the package's registry file (core's `localization/registry.ts`, another package's `src/registry.ts`), under its concept module's name, or `common` for a `messages.ts` at the root of `src`. The voice test fails on a `messages.ts` the registry misses and on an export of any other shape.
- A sentence's export name and parameters are public through `MessagePackages`, so renaming one or changing its parameters is a breaking change for a phrasebook, and rewording one is named in the change fragment.

Each package's `tests/message-voice.test.ts` holds these rules, the banned words of [Failure message voice](../docs/core/failures.md#banned-words), and the rule that no failure constructor, out call, or log call outside a message module takes a literal sentence. In a package with a registry, the `message-import` check reserves value imports and re-exports from message modules for `phrases.ts`. A site that breaks a check and is right is pinned there, per file, by its source text and its count of sites, with the reason it holds.

The rule 6 check reads every source file, not only message modules, so it reaches the code that calls a message function. Code outside a message module that reads a member named `message`, `stack`, or `cause` reads a fact in its place, such as a system error's `code`, or the read is pinned in that package's voice test with the reason it is right, such as a failure's own message that core prints, a validator's issue sentence, a Developer Diagnostic's text, a log event's field, or a cause read to carry it on or to test what it is. The rule concerns what a sentence says, not what a failure carries. The scan reads no types, so a read of another value's member by one of those names is pinned with that reason too.

The `loom` bin may relay what another program or the author's code said, and its voice test pins each site with its reason:

- Ten sentences repeat text whole, with its control characters, as `output`: another program's output in `gitFailed`, `cargoAddFailed`, `bunCouldNotRead`, whose Bun report carries the error an author's module threw, `bunBuildFailed`, `skillMissing`, `skillInvalidYaml`, `lockfilePreparationFailed`, and `refusedRequest`, the plugin pack's judging of a skills folder in `skillsFolderJudged`, and the bin's own sentence about a skill's frontmatter in `skillVersionUnset`.
- `unloadedApplication` repeats, escaped, the first line of the sentence the read of an author's application module failed with, which carries the error the module threw.

The bin's own sentences never quote a Node.js or engine reason. A sentence about a file the bin cannot write, remove, or read, a program it cannot start, or a request that gets no response takes the system error's code from the code that caught it and names the cause in Loom's words, with a step, as in `Cannot write .changes/README.md, because .changes is a file. Remove or rename it, then run loom init again.` One table in `packages/loom/src/helpers/messages.ts`, `systemCause`, words each cause, so a new site words its cause through it. `report()` names the path, the call, and the cause of any other system error from its facts, or prints a general sentence that names the code when it carries no path. Every failure sentence states a step or what is accepted, under voice rule 2.

## Tests stay inside their sandbox

A test that walks up from a temporary directory, looking for `.git` or a configuration file, sets a ceiling at its sandbox root. Without one, a stray marker above the sandbox, such as an empty `/tmp/.git` another tool left behind, ends the walk outside it: the test fails intermittently and can write outside its sandbox. `packages/plugins/tests/fixtures/skills-run.mjs` shows the pattern for a child process, and `packages/loom/tests/ceiling.ts` for an in-process run. `childEnvironment` in `scripts/test-process.ts` sets `GIT_CEILING_DIRECTORIES` at the temporary directory, so git's own search stays inside. To reproduce such a failure, point `TMPDIR` at a private directory that holds a `.git`. A fake `package.json` above it needs `"type": "module"`, or core's bundle tests read `.js` files as CommonJS.

## Type assertions are a last resort

A type assertion (`as`) makes a call site read as type-safe while its inputs were narrowed by hand,
so a wrong claim surfaces as a JavaScript error instead of a compile error. Before writing one, look
for the typed path: derive a type parameter from the data that determines it instead of claiming it
freely, read runtime values through one typed accessor at the validation boundary, or assign a
generic class to its constructor interface. An explicit type argument over untyped state is an
assertion without a lint directive, not a typed path.

- An assertion survives only when no typed path exists.
- Each surviving assertion carries a comment, directly above its lint disable, that says it is a last
  resort, that no typed path exists, and why the claim holds (`It holds because ...`).
- An existing assertion is never justification for a new one.

`packages/core/tests/assertions.test.ts` pins the surviving sites per file, rejects blanket disables
and compiler escapes, and checks each comment.

## Upgrading

During an upgrade, read the [changelog](CHANGELOG.md) breaking sections between the installed and target versions and follow their migration instructions.

## Judging review findings here

The repository's [two tests](../AGENTS.md#judging-review-findings) read this way in this workspace.

What Loom ships is the published `@loomcli/*` packages, the private packages they bundle, such as `@loom/mcp`, and the files the configuration plugin writes. An author's values include a hand-written validator's output, a declared default, and an action's result.

The toolchain's configuration is `loom.config.json`. A solution-style `tsconfig.json` (`"files": []` with `references`) gives the `check` script's `tsc --noEmit` no files, so it passes without checking any. That layout is the author's, so a finding that asks for build mode (`tsc -b`) or other handling for one layout fails the first test.
