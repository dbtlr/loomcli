/**
 * Every lesson under examples/ is checked by `tsc -b examples`, which reads only the projects that
 * examples/tsconfig.json references, while the root tsconfig.json names the conformance inputs it
 * checks. This script fails when a lesson, a folder with a package.json or a tsconfig.json, has no
 * tsconfig.json or is not referenced, so no lesson goes unchecked.
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const examples = fileURLToPath(new URL('../examples/', import.meta.url));

/** The conformance inputs, which the root tsconfig.json checks until their cases have replacements. */
const conformanceInputs = new Set(['doctor', 'explain', 'jsonkit', 'textstat']);

/** The tsconfig.json a project reference names, as an absolute path. */
function referencedConfig(path) {
  const project = resolve(examples, path);
  return project.endsWith('.json') ? project : join(project, 'tsconfig.json');
}

// The solution file holds `//` comments, which JSON.parse rejects.
const solution = JSON.parse(
  readFileSync(join(examples, 'tsconfig.json'), 'utf8').replaceAll(/^\s*\/\/.*$/gmu, ''),
);
const referenced = new Set(solution.references.map(({ path }) => referencedConfig(path)));

const lessons = readdirSync(examples, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && !conformanceInputs.has(entry.name))
  .map((entry) => entry.name)
  .filter(
    (name) =>
      existsSync(join(examples, name, 'package.json')) ||
      existsSync(join(examples, name, 'tsconfig.json')),
  );

const unconfigured = lessons.filter((name) => !existsSync(join(examples, name, 'tsconfig.json')));
assert.deepEqual(
  unconfigured,
  [],
  `Give each lesson a tsconfig.json that extends ../tsconfig.lesson.json: ${unconfigured.join(', ')}`,
);

const unreferenced = lessons.filter(
  (name) => !referenced.has(join(examples, name, 'tsconfig.json')),
);
assert.deepEqual(
  unreferenced,
  [],
  `Add each lesson to the references in examples/tsconfig.json: ${unreferenced.join(', ')}`,
);
process.stdout.write(`Every lesson is in examples/tsconfig.json.\n`);
