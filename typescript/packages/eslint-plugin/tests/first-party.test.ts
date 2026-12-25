import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import tsParser from '@typescript-eslint/parser';
import { Linter } from 'eslint';
import { expect, test } from 'vite-plus/test';

import { conformanceApps } from '../../../scripts/conformance-apps.mjs';
import plugin from '../src/index.js';

const root = fileURLToPath(new URL('../../../', import.meta.url));

/**
 * The source directories of the packages Loom ships and of the conformance inputs, which the rules
 * must pass. Lessons stay out, so a change made to teach cannot fail this package's tests.
 */
const sourceDirectories = [
  'packages/plugins/src',
  'packages/prompts/src',
  'packages/loom/src',
  ...conformanceApps().map((name) => `conformance/apps/${name}/src`),
];

/** The TypeScript files under a source directory, relative to the repository root. */
function sourceFiles(directory: string): string[] {
  return readdirSync(join(root, directory), { encoding: 'utf8', recursive: true })
    .filter((path) => path.endsWith('.ts'))
    .map((path) => join(directory, path));
}

const linter = new Linter({ configType: 'flat' });
const config: Linter.Config[] = [
  {
    files: ['**/*.ts'],
    languageOptions: { parser: tsParser, sourceType: 'module' as const },
    ...plugin.configs.recommended,
  },
  {
    // These are the exceptions the repository's own process rule names.
    // They are the YAML guard and the plugins' built-in loader.
    // They are also the toolchain's application readers, each its own program.
    files: [
      'packages/plugins/src/built-ins.ts',
      'packages/plugins/src/config/yaml.ts',
      'packages/loom/src/read-application.ts',
      'packages/loom/src/read-skills.ts',
    ],
    rules: { '@loomcli/host-bypass': 'off' },
  },
];

/** The time to lint every file in `sourceDirectories` in one test, which a busy host slows past 30 seconds. */
const lintTimeout = 120_000;

test(
  'the declarations Loom ships in its own packages and conformance inputs pass every rule',
  () => {
    expect(sourceDirectories).toContain('conformance/apps/sources/src');
    const files = sourceDirectories.flatMap((directory) => sourceFiles(directory));
    expect(files.length).toBeGreaterThan(50);
    const reports = files.flatMap((path) =>
      linter
        .verify(readFileSync(join(root, path), 'utf8'), config, path)
        .map(({ line, message, ruleId }) => `${path}:${line} ${ruleId}: ${message}`),
    );
    expect(reports).toEqual([]);
  },
  lintTimeout,
);

test('the same configuration reports a declaration that breaks a rule, so a pass is not vacuous', () => {
  const code =
    "import { Command } from '@loomcli/core';\nexport const bad = new Command('bad name');\n";
  const ids = linter.verify(code, config, 'packages/loom/src/bad.ts').map(({ ruleId }) => ruleId);
  expect(ids.toSorted((first, second) => String(first).localeCompare(String(second)))).toEqual([
    '@loomcli/name-shape',
    '@loomcli/undescribed',
  ]);
});
