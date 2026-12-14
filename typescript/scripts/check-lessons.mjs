// Every lesson under examples/ is checked by `tsc -b examples`, which reads only the folders
// Examples/tsconfig.json references, and the root tsconfig.json names the folders it checks. This
// Script fails when a folder with a tsconfig.json is in neither, so no lesson goes unchecked.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const examples = fileURLToPath(new URL('../examples/', import.meta.url));

/** The conformance inputs, which the root tsconfig.json checks until their cases have replacements. */
const conformanceInputs = new Set(['doctor', 'explain', 'jsonkit', 'textstat']);

// The solution file holds `//` comments, which JSON.parse rejects.
const solution = JSON.parse(
  readFileSync(join(examples, 'tsconfig.json'), 'utf8').replaceAll(/^\s*\/\/.*$/gmu, ''),
);
const referenced = new Set(solution.references.map(({ path }) => path));

const unreferenced = readdirSync(examples, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && existsSync(join(examples, entry.name, 'tsconfig.json')))
  .map((entry) => entry.name)
  .filter((name) => !conformanceInputs.has(name) && !referenced.has(name));

assert.deepEqual(
  unreferenced,
  [],
  `Add each lesson to the references in examples/tsconfig.json: ${unreferenced.join(', ')}`,
);
process.stdout.write(
  `Every lesson is in examples/tsconfig.json (${referenced.size} referenced).\n`,
);
