import { defineConfig } from 'vite-plus';

/*
 * A worker that runs a process test waits on its child, so one worker per core leaves cores idle.
 * Vitest caps a percentage at the core count, so the worker count is computed from this ratio.
 * On CI (small runners) keep the full ratio; locally cap at 8 so parallel agent sessions do not
 * oversubscribe CPU and RAM, with VITEST_MAX_WORKERS available as an explicit override.
 */
const workersPerCore = 1.5,
  localMaxWorkersCap = 8,
  minimumWorkers = 1,
  decimalRadix = 10,
  resolveMaxWorkers = (): number => {
    const computed = Math.ceil(navigator.hardwareConcurrency * workersPerCore),
      requested = Number.parseInt(process.env.VITEST_MAX_WORKERS ?? '', decimalRadix);
    if (Number.isInteger(requested) && requested >= minimumWorkers) {
      return requested;
    }
    if (process.env.CI) {
      return computed;
    }
    return Math.min(localMaxWorkersCap, computed);
  },
  maxWorkers = resolveMaxWorkers(),
  /** The message every ban of the process global names: the run's host or its handle. */
  processMessage = 'Read the host of the run, or its process handle, instead.',
  /** The global `process`, which only the real handle's module reads. */
  processGlobal = { message: processMessage, name: 'process' },
  /** The global `require`, which would load node:child_process around the bans below. */
  requireGlobal = {
    message: 'Import the module instead, and start a child program through host.spawn.',
    name: 'require',
  },
  /** The imports of the process module. */
  processImports = [
    { message: processMessage, name: 'node:process' },
    { message: processMessage, name: 'process' },
  ],
  /** The process global read through the global object. */
  processProperties = [
    { message: processMessage, object: 'globalThis', property: 'process' },
    { message: processMessage, object: 'global', property: 'process' },
  ],
  /** What each node:os call that reads the user's folders is replaced by. */
  osReplacements = {
    homedir: 'Read host.home instead.',
    tmpdir: 'Read host.tmpdir instead.',
    userInfo: 'Read host.uid for who the user is, and host.env.USER for the name to show, instead.',
  },
  /** The named imports of the node:os calls, under both specifiers. */
  osImports = ['node:os', 'os'].flatMap((name) =>
    Object.entries(osReplacements).map(([member, message]) => ({
      importNames: [member],
      message,
      name,
    })),
  ),
  /** The node:os calls read off the module's default or namespace import, conventionally `os`. */
  osProperties = Object.entries(osReplacements).map(([property, message]) => ({
    message,
    object: 'os',
    property,
  })),
  /** Every import of the child-process module, and the require that would load it. */
  childMessage = 'Start the child program through host.spawn instead.',
  childImports = [
    { message: childMessage, name: 'node:child_process' },
    { message: childMessage, name: 'child_process' },
    {
      importNames: ['createRequire'],
      message: 'Import the module instead, and start a child program through host.spawn.',
      name: 'node:module',
    },
  ],
  /**
   * The migrate-a-command lesson keeps this file unchanged from the program it migrates, so neither
   * the formatter nor the linter rewrites it. `check:types` still compiles it.
   */
  keptOriginals = ['examples/migrate-a-command/src/programme.ts'];

export default defineConfig({
  fmt: {
    ignorePatterns: ['dist/**', '**/*.generated.ts', '**/*.{md,mdx,markdown}', ...keptOriginals],
    singleQuote: true,
    sortImports: { ignoreCase: true },
  },
  lint: {
    categories: {
      correctness: 'error',
      nursery: 'off',
      pedantic: 'off',
      perf: 'error',
      restriction: 'off',
      style: 'warn',
      suspicious: 'error',
    },
    ignorePatterns: ['dist/**', '**/*.generated.ts', ...keptOriginals],
    jsPlugins: [{ name: 'vite-plus', specifier: 'vite-plus/oxlint-plugin' }],
    options: {
      denyWarnings: true,
      maxWarnings: 0,
      typeAware: true,
      typeCheck: true,
    },
    overrides: [
      {
        files: ['packages/loom/src/**'],
        // Preserve compiler operation boundaries and Markdown/version constants.
        rules: {
          'eslint/max-params': 'off',
          'eslint/max-statements': 'off',
          'eslint/no-magic-numbers': 'off',
          'unicorn/no-null': 'off',
        },
      },
      {
        files: ['packages/validators/src/pipe.ts'],
        rules: {
          // Each pipe step is a positional parameter with its own overload, so the type of one step reads the output of the one before it.
          'eslint/max-params': 'off',
        },
      },
      {
        files: [
          'packages/*/src/**',
          'examples/*/src/**',
          'conformance/apps/*/src/**',
          'examples/*/scripts/**',
          'packages/*/tests/**',
          'examples/*/tests/**',
          'scripts/**',
        ],
        rules: {
          // Command contracts use named exports, Node streams, and ordered async calls.
          'eslint/func-style': ['error', 'declaration', { allowArrowFunctions: true }],
          'eslint/no-await-in-loop': 'off',
          'eslint/no-ternary': 'off',
          // The project turns one-var off on purpose, so a declaration may group or split variables.
          'eslint/one-var': 'off',
          'eslint/prefer-destructuring': 'off',
          'eslint/sort-imports': 'off',
          'import/group-exports': 'off',
          'import/no-named-export': 'off',
          'import/no-nodejs-modules': 'off',
          'import/prefer-default-export': 'off',
          'promise/avoid-new': 'off',
          'promise/prefer-await-to-callbacks': 'off',
          'promise/prefer-await-to-then': 'off',
          'typescript/method-signature-style': 'off',
        },
      },
      {
        files: [
          'packages/core/src/**',
          'packages/loom/src/**',
          'packages/plugins/src/**',
          'packages/prompts/src/**',
          'packages/testing/src/**',
          'packages/validators/src/**',
        ],
        // A run reads every process fact and makes every process effect through its process handle.
        // The home, the user, and the temporary folder are host facts.
        // Every child program starts through host.spawn, so these packages never ask the machine.
        rules: {
          'eslint/no-restricted-globals': ['error', processGlobal, requireGlobal],
          'eslint/no-restricted-imports': [
            'error',
            { paths: [...processImports, ...osImports, ...childImports] },
          ],
          'eslint/no-restricted-properties': ['error', ...processProperties, ...osProperties],
        },
      },
      {
        // Core's one module that builds the real process's handle.
        // It reads the process, asks node:os for the user's folders, and starts real children.
        files: ['packages/core/src/host/process-handle.ts'],
        rules: {
          'eslint/no-restricted-globals': 'off',
          'eslint/no-restricted-imports': 'off',
          'eslint/no-restricted-properties': 'off',
        },
      },
      {
        // The YAML library reads its debug variables from the global, so the guard must touch it.
        files: ['packages/plugins/src/config/yaml.ts'],
        rules: {
          'eslint/no-restricted-globals': ['error', requireGlobal],
          'eslint/no-restricted-properties': ['error', ...osProperties],
        },
      },
      {
        // The plugins' built-in loader reads process.getBuiltinModule and nothing else.
        // Its test pins the specifiers it names, and every other ban stays on it.
        files: ['packages/plugins/src/built-ins.ts'],
        rules: {
          'eslint/no-restricted-globals': ['error', requireGlobal],
          'eslint/no-restricted-properties': ['error', ...osProperties],
        },
      },
      {
        // The toolchain's application readers are their own child programs, so each reads its process.
        // Neither imports a child-process module or asks node:os for any of the user's folders.
        files: ['packages/loom/src/read-application.ts', 'packages/loom/src/read-skills.ts'],
        rules: {
          'eslint/no-restricted-globals': ['error', requireGlobal],
          'eslint/no-restricted-imports': ['error', { paths: [...osImports, ...childImports] }],
          'eslint/no-restricted-properties': ['error', ...osProperties],
        },
      },
      {
        files: ['packages/prompts/src/**'],
        rules: {
          // Keep reader and question state transitions together; numeric values are terminal protocol offsets and viewport rows.
          'eslint/max-statements': 'off',
          'eslint/no-continue': 'off',
          'eslint/no-magic-numbers': 'off',
        },
      },
      {
        files: ['packages/core/src/**'],
        rules: {
          // Exit codes, argv offsets, and the missing-index sentinel have fixed meanings.
          // 129, 130, 131, and 143 are the cancellation codes SIGHUP, SIGINT, SIGQUIT, and SIGTERM resolve.
          // 141 is a closed pipe's.
          // oxlint-disable-next-line eslint/no-magic-numbers
          'eslint/no-magic-numbers': ['warn', { ignore: [-1, 0, 1, 2, 129, 130, 131, 141, 143] }],
        },
      },
      {
        files: [
          'packages/core/src/application/application.ts',
          'packages/core/src/application/run.ts',
          'packages/core/src/application/doors.ts',
          'packages/core/src/output/output.ts',
          'packages/core/src/output/progress-events.ts',
          'packages/core/src/output/region.ts',
          'packages/core/src/invocation/chain.ts',
          'packages/core/src/commands/command.ts',
          'packages/core/src/commands/declaration.ts',
          'packages/core/src/commands/state.ts',
          'packages/core/src/commands/attach-hooks.ts',
          'packages/core/src/commands/attach.ts',
          'packages/core/src/commands/build.ts',
          'packages/core/src/commands/results.ts',
          'packages/core/src/commands/inputs.ts',
          'packages/core/src/invocation/prepare.ts',
          'packages/core/src/plugins/extension.ts',
          'packages/core/src/commands/globals.ts',
          'packages/core/src/inspection/inspect.ts',
          'packages/core/src/inputs/options.ts',
          'packages/core/src/plugins/plugin.ts',
          'packages/core/src/inputs/sources.ts',
          'packages/core/src/inputs/declarations.ts',
          'packages/core/src/inputs/declared-values.ts',
          'packages/core/src/inputs/supplied.ts',
          'packages/core/src/inputs/validation.ts',
        ],
        rules: {
          // Keep each ordered lifecycle and write-completion boundary in one method.
          // A declaration rule sequence and the `next()` lifecycle read the same way.
          // Splitting one rule out of its sequence hides which diagnostic answers first.
          // An absent spelling reports as `null`, as the inspected graph's public types state.
          'eslint/max-statements': 'off',
          'import/exports-last': 'off',
          'typescript/parameter-properties': 'off',
          'unicorn/no-null': 'off',
        },
      },
      {
        /*
         * A registry names each message module by the module's own type, and each concept
         * module's phrase maker binds its message module whole, because every export of a message
         * module is a sentence a phrasebook holds.
         */
        files: [
          'packages/core/src/localization/registry.ts',
          'packages/core/src/*/phrases.ts',
          'packages/validators/src/registry.ts',
          'packages/validators/src/phrases.ts',
        ],
        rules: {
          'import/no-namespace': 'off',
          'typescript/consistent-type-imports': 'off',
        },
      },
      {
        /*
         * The plugin pack's registry names each message module by the module's own type, and each
         * phrase maker binds its message module whole, as core's do.
         */
        files: [
          'packages/plugins/src/phrases.ts',
          'packages/plugins/src/registry.ts',
          'packages/plugins/src/*/phrases.ts',
        ],
        rules: {
          'import/no-namespace': 'off',
          'typescript/consistent-type-imports': 'off',
        },
      },
      {
        /*
         * Each public entry of the plugin pack, prompts, and validators re-exports no name from its
         * package's registry, so the entry's declarations load the package's member of
         * MessagePackages for an author who writes a phrasebook, and its surface gains nothing.
         * A side-effect import would load the module at run time as well.
         */
        files: [
          'packages/plugins/src/{box,heading,list,prose,records,rule,step,table}.ts',
          'packages/plugins/src/*/{extension,plugin,views}.ts',
          'packages/plugins/src/config/{toml,yaml}.ts',
          'packages/plugins/src/self-update/attestation.ts',
          'packages/prompts/src/{index,views}.ts',
          'packages/validators/src/index.ts',
        ],
        rules: { 'unicorn/require-module-specifiers': 'off' },
      },
      {
        files: ['packages/core/src/failures/errors.ts'],
        rules: {
          // Core captures its own failure classes' codes once every class is declared.
          // That capture runs below the exported classes, before any application code can run.
          'import/exports-last': 'off',
        },
      },
      {
        files: [
          'packages/loom/src/commands/build/command.ts',
          'packages/loom/src/commands/release/command.ts',
          'packages/plugins/src/background/plugin.ts',
          'packages/plugins/src/format/names.ts',
          'packages/plugins/src/manifest/document.ts',
          'packages/plugins/src/manifest/extension.ts',
          'packages/plugins/tests/manifest.test.ts',
          'packages/validators/src/**',
          'packages/validators/tests/catalog.test.ts',
        ],
        rules: {
          // The manifest document's key order is its wire contract, so its objects keep that order.
          // An input schema the document publishes keeps `type` first, then its keywords.
          'eslint/sort-keys': 'off',
        },
      },
      {
        files: ['packages/mcp/src/**'],
        rules: {
          // A message keeps the protocol's own member order, `jsonrpc` first and `_meta` last.
          // JSON-RPC answers `null` for an id it could not read, and the protocol names `_meta`.
          'eslint/no-underscore-dangle': ['error', { allow: ['_meta'] }],
          'eslint/sort-keys': 'off',
          'unicorn/no-null': 'off',
        },
      },
      {
        files: ['packages/core/src/shipping/release.ts'],
        rules: {
          // A bundler's define replaces `__LOOM_RELEASE__`, the one identifier the release facts contract names.
          'eslint/no-underscore-dangle': ['error', { allow: ['__LOOM_RELEASE__'] }],
        },
      },
      {
        files: ['packages/plugins/src/skills/carried.ts'],
        rules: {
          // A bundler's define replaces `__LOOM_SKILLS__`, the one identifier the skills folder contract names.
          'eslint/no-underscore-dangle': ['error', { allow: ['__LOOM_SKILLS__'] }],
        },
      },
      {
        files: ['packages/plugins/src/mcp/**'],
        rules: {
          // A tool, its input schema, and a text item keep the member order the protocol writes them in.
          'eslint/sort-keys': 'off',
        },
      },
      {
        files: [
          'packages/plugins/src/agent-hooks/**',
          'packages/plugins/tests/agent-hooks.test.ts',
        ],
        rules: {
          // An agent's hook entry and each row keep the member order the contract writes them in.
          'eslint/sort-keys': 'off',
        },
      },
      {
        files: ['packages/testing/src/hook-values.ts'],
        rules: {
          // The log contract spells a missing plugin and a missing stderr `null`, as core's log does.
          'unicorn/no-null': 'off',
        },
      },
      {
        files: ['packages/plugins/src/version/middleware.ts'],
        rules: {
          // The version document's key order is its contract: name, version, then the six facts.
          // The version document is JSON data, which spells an absent fact `null`.
          'eslint/sort-keys': 'off',
          'unicorn/no-null': 'off',
        },
      },
      {
        files: ['packages/core/src/inspection/locate.ts'],
        rules: {
          // A command position with no argument to fill reads `null`, as the graph's absent members do.
          'unicorn/no-null': 'off',
        },
      },
      {
        files: ['packages/core/src/output/log.ts'],
        rules: {
          // The log contract spells a missing plugin and a missing stderr `null`, and JSON data holds `null`.
          'unicorn/no-null': 'off',
        },
      },
      {
        files: ['packages/plugins/src/verbose/plugin.ts'],
        rules: {
          // The plugin declares verbose before quiet, the order help and the manifest list them in.
          'eslint/sort-keys': 'off',
        },
      },
      {
        files: ['packages/core/src/failures/form.ts'],
        rules: {
          // The failure form's key order is part of its contract: code, exitCode, message, hints.
          'eslint/sort-keys': 'off',
        },
      },
      {
        files: ['packages/plugins/src/manifest/document.ts'],
        rules: {
          // An absent scalar reads `null` in the document, as the contract states for every field.
          'unicorn/no-null': 'off',
        },
      },
      {
        files: [
          'packages/plugins/src/installation/record.ts',
          'packages/plugins/tests/installed-files.test.ts',
        ],
        rules: {
          // A plugin's file in the installation record keeps the member order the contract writes.
          'eslint/sort-keys': 'off',
        },
      },
      {
        files: ['packages/plugins/src/installation/**'],
        rules: {
          // A pending entry spells a file that held nothing, or will hold nothing, `null`, as the contract states.
          'unicorn/no-null': 'off',
        },
      },
      {
        files: [
          'packages/plugins/src/service/install.ts',
          'packages/plugins/src/service/status.ts',
          'packages/plugins/tests/service.test.ts',
          'packages/plugins/src/skills/status.ts',
        ],
        rules: {
          // Status and install results keep the documented JSON member order, pinned by Object.keys tests.
          'eslint/sort-keys': 'off',
        },
      },
      {
        files: [
          'packages/*/tests/message-voice.test.ts',
          'packages/core/tests/voice-reader.test.ts',
        ],
        rules: {
          // A voice test pins and reports each interpolation by its source text, which reads `${...}`.
          'eslint/no-template-curly-in-string': 'off',
        },
      },
      {
        files: [
          'packages/plugins/src/agent-hooks/messages.ts',
          'packages/plugins/src/mcp/messages.ts',
          'packages/plugins/src/skills/messages.ts',
        ],
        rules: {
          // A phrasebook implements each sentence's parameters, so a sentence that gains a value takes it last instead of gathering them in an object.
          'eslint/max-params': 'off',
        },
      },
      {
        files: ['examples/migrate-a-command/src/reel.ts'],
        // The lesson changes one route of an existing program and leaves the other lines as they read.
        rules: {
          'eslint/id-length': 'off',
          'eslint/max-statements': 'off',
          'eslint/no-magic-numbers': 'off',
        },
      },
      {
        files: ['packages/plugins/src/logging/directory.ts'],
        rules: {
          // A logging error with no directory to name reads `null` for its path, as the contract states.
          'unicorn/no-null': 'off',
        },
      },
      {
        files: ['packages/*/tests/**', 'examples/*/tests/**', 'scripts/**'],
        rules: {
          // Fixtures use literal expectations, stream sentinels, and callback failures.
          'eslint/max-params': 'off',
          'eslint/max-statements': 'off',
          'eslint/no-magic-numbers': 'off',
          'node/callback-return': 'off',
          'unicorn/no-null': 'off',
        },
      },
      {
        files: ['packages/*/tests/fixtures/**', 'packages/*/tests/type-consumer/**'],
        rules: {
          // These consumers exercise ignored promises, values, and rejected SDK calls.
          'eslint/no-new': 'off',
          'eslint/no-unused-expressions': 'off',
          'typescript/consistent-return': 'off',
          'typescript/no-floating-promises': 'off',
          // A type consumer discards a value it declares only to check its type.
          'typescript/no-meaningless-void-operator': 'off',
        },
      },
      {
        files: [
          '**/tests/**/*.ts',
          '**/tests/**/*.tsx',
          '**/*.test.ts',
          '**/*.test.tsx',
          '**/*.spec.ts',
          '**/*.spec.tsx',
        ],
        // The `vitest` plugin lives here, not in the whole-project `plugins` array.
        // So every vitest rule (matcher preferences + test-structure) applies to test files only.
        plugins: ['vitest'],
        rules: {
          // It is not-helpful to constrain the number of statements in a test
          'max-statements': 'off',

          // Nested expect matchers (objectContaining/arrayContaining trees) are the idiomatic way to assert structure.
          // Extracting them into named variables obscures the asserted shape.
          // The author's-call policy is the same as for the test-structure rules below.
          'unicorn/max-nested-calls': 'off',

          // These over-opinionated test rules are relaxed in test scope, dogfooded from a real adopter.
          // Most are test-structure style (max-expects, no-hooks, require-hook, require-top-level-describe).
          // The rule require-mock-type-parameters is oxlint-categorized correctness, but in practice it just enforces explicit mock type params, an ergonomic preference.
          // The two prefer-* rules are relaxed because their "safe" autofix is behavior-/type-breaking.
          // The rule prefer-describe-function-title passes a non-function title, and prefer-import-in-mock flips the mock overload.
          // The rules prefer-lowercase-title and prefer-todo legislate the author's call: how a test title reads and whether to write `it.todo()`.
          // So they're off by the same policy that retired the matcher-equivalence rules.
          'vitest/max-expects': 'off',
          'vitest/no-hooks': 'off',
          'vitest/no-importing-vitest-globals': 'off',
          // Where a blank line helps inside a test is the author's call.
          'vitest/padding-around-all': 'off',
          'vitest/padding-around-expect-groups': 'off',
          'vitest/prefer-called-exactly-once-with': 'off',
          'vitest/prefer-called-once': 'off',
          'vitest/prefer-called-times': 'off',
          'vitest/prefer-called-with': 'off',
          'vitest/prefer-describe-function-title': 'off',
          'vitest/prefer-expect-assertions': 'off',
          'vitest/prefer-import-in-mock': 'off',
          'vitest/prefer-importing-vitest-globals': 'off',
          'vitest/prefer-lowercase-title': 'off',
          'vitest/prefer-strict-boolean-matchers': 'off',
          'vitest/prefer-strict-equal': 'off',
          'vitest/prefer-to-be': 'off',
          'vitest/prefer-to-be-falsy': 'off',
          'vitest/prefer-to-be-truthy': 'off',
          'vitest/prefer-todo': 'off',
          'vitest/require-hook': 'off',
          'vitest/require-mock-type-parameters': 'off',
          'vitest/require-top-level-describe': 'off',
        },
      },
      {
        files: ['packages/core/src/style/**'],
        // ANSI codes, palette indices, framing, and tab stops are protocol constants.
        // Keep scanners and their ordered state transitions together.
        rules: {
          'eslint/max-statements': 'off',
          'eslint/no-continue': 'off',
          'eslint/no-magic-numbers': 'off',
          'eslint/no-nested-ternary': 'off',
          'typescript/consistent-indexed-object-style': 'off',
        },
      },
    ],
    plugins: ['typescript', 'import', 'eslint', 'unicorn', 'oxc', 'promise', 'node'],
    rules: {
      'eslint/no-duplicate-imports': ['warn', { allowSeparateTypeImports: true }],
      'node/no-sync': 'off',
      // The formatter writes hexadecimal digits in lowercase, which this rule would reverse.
      'unicorn/number-literal-case': 'off',
      'vite-plus/prefer-vite-plus-imports': 'error',

      // Sort keys in ascending order, but allow line-separated groups (e.g. for readability)
      'eslint/sort-keys': ['warn', 'asc', { allowLineSeparatedGroups: true }],
    },
  },
  run: {
    cache: true,
  },
  staged: {
    '*': 'vp check --fix',
  },
  test: {
    // The run fails when a test wrote under the developer's home.
    globalSetup: ['scripts/home-guard-setup.ts'],
    include: [
      'packages/*/tests/**/*.test.ts',
      'examples/*/tests/**/*.test.ts',
      'scripts/**/*.test.ts',
    ],
    maxWorkers,
    // A documentation-only pull request runs only the tests tagged docs, which read files under docs/.
    // A `// @module-tag docs` line in a test file tags every test in it.
    tags: [{ description: 'Reads a file under docs/', name: 'docs' }],
    // Process tests can run several children, each with its own ten-second deadline.
    testTimeout: 30_000,
  },
});
