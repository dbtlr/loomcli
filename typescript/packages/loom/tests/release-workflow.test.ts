/*
 * Acceptance plan for the shell steps of `.github/workflows/release.yml` that read a plan. Each case
 * runs the step's own script with a stand-in for the installed release tool, so a refused plan of
 * the tool leaves the libraries free to publish, and no plan's text reaches a shell as code. The jobs of
 * the Cargo launcher are read for when they run and for what the one that can publish may do.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, expect, test } from 'vite-plus/test';
import { parse } from 'yaml';
import { z } from 'zod';

import { childEnvironment } from '../../../scripts/test-process.js';
import { put, removeRoots, temporaryRoot } from './fixture.js';

afterEach(removeRoots);

const workflow = z
  .object({
    jobs: z.record(
      z.string(),
      z.object({
        environment: z.string().optional(),
        if: z.string().optional(),
        needs: z.union([z.string(), z.array(z.string())]).optional(),
        permissions: z.record(z.string(), z.string()),
        steps: z.array(
          z.object({
            env: z.record(z.string(), z.string()).optional(),
            if: z.string().optional(),
            name: z.string(),
            run: z.string().optional(),
            uses: z.string().optional(),
          }),
        ),
      }),
    ),
  })
  .parse(
    parse(
      readFileSync(new URL('../../../../.github/workflows/release.yml', import.meta.url), 'utf8'),
    ),
  );

function script(job: string, step: string) {
  const found = workflow.jobs[job]?.steps.find(({ name }) => name === step)?.run;
  if (found === undefined) {
    throw new Error(`release.yml has no step ${step} in ${job}.`);
  }
  return found;
}

/**
 * What the stand-in answers for one unit: the plan it writes, after `refusals` refusals when given, or
 * the refusal it prints.
 */
type Answer = { plan: Record<string, unknown>; refusals?: number } | { refusal: string };

/** Runs one step as the runner does, with a stand-in tool that answers each unit's plan. */
function runStep(job: string, step: string, env: Record<string, string>, answers: Answer[] = []) {
  const temp = temporaryRoot('loom-workflow-');
  for (const [index, unit] of ['libraries', 'loom'].entries()) {
    const answer = answers[index];
    if (answer !== undefined) {
      put(temp, `answers/${unit}`, 'plan' in answer ? JSON.stringify(answer.plan) : answer.refusal);
      put(temp, `answers/${unit}.status`, 'plan' in answer ? '0' : '1');
      put(temp, `answers/${unit}.refusals`, String('plan' in answer ? (answer.refusals ?? 0) : 0));
    }
  }
  const loom = 'release-tool/node_modules/.bin/loom';
  put(
    temp,
    loom,
    `#!/bin/bash
echo "$*" >> "$RUNNER_TEMP/calls"
[ "$2" = record ] && exit 0
while [ $# -gt 0 ]; do
  case "$1" in --unit) unit="$2" ;; --output) output="$2" ;; esac
  shift
done
refusals="$(cat "$RUNNER_TEMP/answers/$unit.refusals")"
if [ "$refusals" -gt 0 ]; then echo $((refusals - 1)) > "$RUNNER_TEMP/answers/$unit.refusals"; echo "Not yet." >&2; exit 1; fi
status="$(cat "$RUNNER_TEMP/answers/$unit.status")"
if [ "$status" = 0 ]; then cp "$RUNNER_TEMP/answers/$unit" "$output"; else cat "$RUNNER_TEMP/answers/$unit" >&2; fi
exit "$status"
`,
  );
  chmodSync(join(temp, loom), 0o755);
  // A step that waits writes down how long and goes on at once.
  put(temp, 'bin/sleep', '#!/bin/bash\necho "$1" >> "$RUNNER_TEMP/waits"\n');
  chmodSync(join(temp, 'bin/sleep'), 0o755);
  put(temp, 'output', '');
  const result = spawnSync('bash', ['-e', '-c', script(job, step)], {
    cwd: temp,
    encoding: 'utf8',
    env: childEnvironment({
      GITHUB_OUTPUT: join(temp, 'output'),
      PATH: `${join(temp, 'bin')}:${process.env.PATH ?? ''}`,
      REPOSITORY: 'dbtlr/loomcli',
      RUNNER_TEMP: temp,
      ...env,
    }),
  });
  const read = (path: string) =>
    existsSync(join(temp, path)) ? readFileSync(join(temp, path), 'utf8') : '';
  return {
    calls: read('calls').replaceAll(`${temp}/`, '').split('\n').filter(Boolean),
    injected: existsSync(join(temp, 'injected')),
    output: outputs(read('output')),
    status: result.status,
    stdout: result.stdout,
    waits: read('waits').split('\n').filter(Boolean),
  };
}

/** The outputs a step wrote, in the runner's `name=value` and `name<<delimiter` forms. */
function outputs(text: string) {
  const found: Record<string, string> = {};
  const lines = text.split('\n');
  while (lines.length > 0) {
    const line = lines.shift() ?? '';
    const block = /^(?<name>\w+)<<(?<delimiter>.+)$/u.exec(line)?.groups;
    if (block?.name !== undefined && block.delimiter !== undefined) {
      const end = lines.indexOf(block.delimiter);
      found[block.name] = lines
        .splice(0, end + 1)
        .slice(0, -1)
        .join('\n');
    } else if (line !== '') {
      const at = line.indexOf('=');
      found[line.slice(0, at)] = line.slice(at + 1);
    }
  }
  return found;
}

function planOf(directories: string[], publish: boolean, record: boolean, commit: string | null) {
  return {
    plan: {
      libraries: directories.map((directory) => ({ directory, name: directory, published: false })),
      notes: '$(touch injected)',
      provenanceCommit: commit,
      publish,
      record,
      version: '0.23.0',
    },
  };
}

const planStep = ['plan', 'Plan the reconciliation'] as const;
const libraries = ['packages/core', 'packages/plugins'];

test('the plan step reports what both units publish together and what each records', () => {
  const published = runStep(...planStep, {}, [
    planOf(libraries, false, false, 'abc'),
    planOf(['packages/loom'], true, true, null),
  ]);
  expect(published.status).toBe(0);
  expect(published.output).toEqual({
    libraries: '["packages/loom"]',
    publish: 'true',
    recordLibraries: 'false',
    recordTool: 'true',
    toolPlan: 'made',
    toolProvenanceCommit: '',
    toolPublish: 'true',
    toolReason: '',
    toolVersion: '0.23.0',
  });
  expect(published.calls.map((call) => call.split(' ').slice(0, 4).join(' '))).toEqual([
    'release plan --unit libraries',
    'release plan --unit loom',
  ]);
  const idle = runStep(...planStep, {}, [
    planOf(libraries, false, false, 'abc'),
    planOf(['packages/loom'], false, true, 'def'),
  ]);
  expect(idle.output).toMatchObject({
    libraries: '[]',
    publish: 'false',
    recordTool: 'true',
    toolProvenanceCommit: 'def',
    toolPublish: 'false',
  });
});

const refusal = 'The registry lacks `touch injected`.\ntoolPlan=made\nEOF\n$(touch injected) 100%';

test('a refused plan of the tool leaves the libraries to publish and record, and carries its reason as data', () => {
  const result = runStep(...planStep, {}, [planOf(libraries, true, true, null), { refusal }]);
  expect(result.status).toBe(0);
  expect(result.output).toEqual({
    libraries: JSON.stringify(libraries),
    publish: 'true',
    recordLibraries: 'true',
    recordTool: 'false',
    toolPlan: 'refused',
    toolProvenanceCommit: '',
    toolPublish: 'false',
    toolReason: refusal,
    toolVersion: '',
  });
  expect(result.injected).toBe(false);
});

test("a refused plan of the libraries stops the step before the tool's", () => {
  const result = runStep(...planStep, {}, [
    { refusal },
    planOf(['packages/loom'], true, true, null),
  ]);
  expect(result.status).not.toBe(0);
  expect(result.output).toEqual({});
  expect(result.calls).toHaveLength(1);
});

test('the outcome step prints the reason of the tool in one annotation and fails', () => {
  const result = runStep('outcome', "Report the tool's refused plan", { REASON: refusal });
  expect(result.status).toBe(1);
  expect(result.stdout).toBe(
    `::error::The run published and recorded nothing for the loom tool, because its plan failed: ${refusal
      .replace('%', '%25')
      .replaceAll(
        '\n',
        '%0A',
      )}%0AUnless the reason says to abandon the version, re-run every job of this run, not the failed one alone, or dispatch the workflow.\n`,
  );
  expect(result.injected).toBe(false);
});

test.each([
  ['true', 'false', ['libraries']],
  ['false', 'true', ['loom']],
  ['true', 'true', ['libraries', 'loom']],
])(
  'the record step, with the libraries %s and the tool %s, plans and records each unit asked for',
  (recordLibraries, recordTool, units) => {
    const result = runStep(
      'record',
      'Record each tag and GitHub Release',
      { RECORD_LIBRARIES: recordLibraries, RECORD_TOOL: recordTool },
      [planOf(libraries, false, true, 'abc'), planOf(['packages/loom'], false, true, 'abc')],
    );
    expect(result.status).toBe(0);
    expect(result.calls).toEqual(
      units.flatMap((unit) => [
        `release plan --unit ${unit} --repository dbtlr/loomcli --output ${unit}.json`,
        `release record --repository dbtlr/loomcli --plan ${unit}.json${unit === 'loom' ? ' --binaries binaries' : ''}`,
      ]),
    );
  },
);

test('the record step plans again while the registry has not shown a publication yet', () => {
  const env = { RECORD_LIBRARIES: 'true', RECORD_TOOL: 'false' };
  const step = ['record', 'Record each tag and GitHub Release', env] as const;
  const late = runStep(...step, [{ ...planOf(libraries, false, true, 'abc'), refusals: 2 }]);
  expect(late.status).toBe(0);
  expect(late.waits).toHaveLength(2);
  expect(late.calls.at(-1)).toContain('release record');

  const refused = runStep(...step, [{ refusal: 'Never.' }]);
  expect(refused.status).toBe(1);
  expect(refused.calls.filter((call) => call.startsWith('release plan'))).toHaveLength(6);
  expect(refused.calls.join(',')).not.toContain('release record');
});

test('each artifact is uploaded over the one an earlier attempt of the run left', () => {
  const source = readFileSync(
    new URL('../../../../.github/workflows/release.yml', import.meta.url),
    'utf8',
  );
  const uploads = source.split('actions/upload-artifact@').slice(1);
  expect(uploads).toHaveLength(3);
  for (const upload of uploads) {
    expect(upload.split('- name:')[0]).toContain('overwrite: true');
  }
});

/** Evaluates a `${{ }}` expression of the workflow, whose operators mean the same in JavaScript here. */
function evaluate(expression: string | undefined, needs: Record<string, unknown>) {
  const inner = /^\$\{\{(?<inner>[\s\S]*)\}\}$/u.exec(expression?.trim() ?? '')?.groups?.inner;
  if (inner === undefined) {
    throw new Error('The workflow holds no such expression.');
  }
  const source = `const needs = ${JSON.stringify(needs)}; const cancelled = () => false; String(${inner})`;
  return spawnSync(process.execPath, ['-p', source], { encoding: 'utf8' }).stdout.trim();
}

test.each([
  ['failed binaries and libraries to record', 'true', 'true', 'failure', 'success', 'libraries'],
  ['failed binaries and the tool alone', 'false', 'true', 'failure', 'success', 'nothing'],
  ['compiled binaries and both units', 'true', 'true', 'success', 'success', 'both'],
  ['compiled binaries and the tool alone', 'false', 'true', 'success', 'skipped', 'loom'],
  ['no binaries asked for and libraries', 'true', 'false', 'skipped', 'success', 'libraries'],
  ['a failed publication', 'true', 'true', 'success', 'failure', 'nothing'],
])(
  'with %s, the record job records what it can',
  (_case, recordLibraries, recordTool, binaries, publish, recorded) => {
    const needs = {
      binaries: { result: binaries },
      build: { result: publish === 'skipped' ? 'skipped' : 'success' },
      plan: { outputs: { recordLibraries, recordTool }, result: 'success' },
      publish: { result: publish },
    };
    const job = workflow.jobs.record;
    const env = job?.steps.find(({ name }) => name === 'Record each tag and GitHub Release')?.env;
    const runs = evaluate(job?.if, needs) === 'true';
    const libraryRecord = runs && evaluate(env?.RECORD_LIBRARIES, needs) === 'true';
    const toolRecord = runs && evaluate(env?.RECORD_TOOL, needs) === 'true';
    expect({ libraryRecord, toolRecord }).toEqual({
      libraryRecord: recorded === 'libraries' || recorded === 'both',
      toolRecord: recorded === 'loom' || recorded === 'both',
    });
  },
);

const finished = { binaries: 'success', build: 'success', publish: 'success', record: 'success' };
const idle = { binaries: 'skipped', build: 'skipped', publish: 'skipped', record: 'skipped' };

test.each([
  ['a tool release that is recorded', finished, 'made', true],
  ['a run with nothing to do for either unit', idle, 'made', true],
  ['libraries released alone', { ...finished, binaries: 'skipped' }, 'made', true],
  ['a refused plan of the tool', finished, 'refused', false],
  ['a failed build', { ...idle, binaries: 'success', build: 'failure' }, 'made', false],
  ['a failed publication', { ...finished, publish: 'failure', record: 'skipped' }, 'made', false],
  [
    'failed binaries, with the libraries recorded',
    { ...finished, binaries: 'failure' },
    'made',
    false,
  ],
  ['a failed record', { ...finished, record: 'failure' }, 'made', false],
])('whether the launcher is planned after %s', (_case, results, toolPlan, runs) => {
  const job = workflow.jobs.launcher_plan;
  const needs = {
    ...Object.fromEntries(Object.entries(results).map(([name, result]) => [name, { result }])),
    plan: { outputs: { toolPlan }, result: 'success' },
  };
  expect(new Set([job?.needs].flat())).toEqual(new Set(Object.keys(needs)));
  expect(evaluate(job?.if, needs)).toBe(String(runs));
});

test('the launcher is checked only when it is missing, and published only once it is checked', () => {
  const { launcher_check: check, launcher_publish: publish } = workflow.jobs;
  for (const missing of ['true', 'false', '']) {
    const needs = { launcher_plan: { outputs: { publish: missing } } };
    expect(evaluate(check?.if, needs)).toBe(String(missing === 'true'));
  }
  for (const result of ['success', 'failure', 'skipped']) {
    const needs = { launcher_check: { result } };
    expect(evaluate(publish?.if, needs)).toBe(String(result === 'success'));
  }
});

test('a job that can ask for a token compiles nothing, restores no cache, and runs under the release environment', () => {
  const holders = Object.entries(workflow.jobs).filter(
    ([, { permissions }]) => permissions['id-token'] !== undefined,
  );
  expect(holders.map(([name]) => name)).toEqual(['publish', 'launcher_publish']);
  for (const [, { environment, steps }] of holders) {
    expect(environment).toBe('release');
    const actions = steps.flatMap(({ uses }) => (uses === undefined ? [] : [uses.split('@')[0]]));
    expect(actions.filter((action) => action?.includes('cache'))).toEqual([]);
    const commands = steps.map((step) => step.run ?? '').join('\n');
    expect(commands).not.toMatch(/cargo |pnpm |npm (?:ci|install)|release\.mjs" package/u);
  }
});

test('the launcher leaves the Rust workflow to the library crates', () => {
  const rust = readFileSync(
    new URL('../../../../.github/workflows/release-rust.yml', import.meta.url),
    'utf8',
  );
  expect(rust).not.toContain('--unit');
  for (const { steps } of [
    workflow.jobs.launcher_plan,
    workflow.jobs.launcher_check,
    workflow.jobs.launcher_publish,
  ].flatMap((job) => job ?? [])) {
    const calls = steps.flatMap(({ run }) => run?.match(/release\.mjs"? \w+.*/gu) ?? []);
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.filter((call) => !call.includes('--unit launcher'))).toEqual([]);
  }
});
