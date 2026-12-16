import { spawnSync } from 'node:child_process';
import { setTimeout as after } from 'node:timers/promises';

import { expect } from 'vite-plus/test';

import { execute, fixturePackage, loom } from './package.js';

/** How long a test that compiles a binary or watches a build may take. */
export const slow = 180_000;

/** An application whose `facts` prints the release facts its run reads and whose `throw` breaks. */
export const application = `import { Application, Command } from '@loomcli/core';

const label = '';

export const probe = new Application('probe', { description: 'Probe the release facts.' })
  .command(
    new Command('facts', { description: 'Print the release facts.' }).action(({ host, out }) =>
      out.print(label + JSON.stringify(host.release)),
    ),
  )
  .command(
    new Command('program', { description: 'Print the program.' }).action(({ host, out }) =>
      out.print(JSON.stringify(host.program)),
    ),
  )
  .command(
    new Command('throw', { description: 'Throw a defect.' }).action(() => {
      throw new TypeError('The probe failed.');
    }),
  );
`;

/** The entry, which runs the probe. */
export const entry = `#!/usr/bin/env node
import { probe } from './application.js';

await probe.run();
`;

/** A probe package with the supplied manifest, its application module, and its entry. */
export function probePackage(
  manifest: Record<string, unknown> = {},
  files: Record<string, string> = {},
) {
  return fixturePackage({
    'package.json': `${JSON.stringify({ name: '@acme/probe', type: 'module', version: '1.0.0', ...manifest })}\n`,
    'src/application.ts': application,
    'src/main.ts': entry,
    ...files,
  });
}

/** The release facts an artifact's `facts` Command printed under one runtime. */
export function factsOf(file: string, runtime?: string): unknown {
  const result = execute(file, ['facts'], runtime === undefined ? {} : { runtime });
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);
  return JSON.parse(result.stdout);
}

/** The program an artifact's `program` Command printed under one runtime, or as a binary. */
export function programOf(file: string, runtime?: string): unknown {
  const result = execute(file, ['program'], runtime === undefined ? {} : { runtime });
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);
  return JSON.parse(result.stdout);
}

/** A runtime's own executable, which a bundle's `host.program` names first. */
export function executableOf(runtime: string): string {
  return spawnSync(runtime, ['-e', 'process.stdout.write(process.execPath)'], {
    encoding: 'utf8',
  }).stdout;
}

/** What `loom build` printed when it built nothing but the facts. */
export async function printed(root: string, args: string[]) {
  const result = await loom(root, ['build', ...args]);
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);
  return result.stdout;
}

export const generic = { status: 1, stderr: 'probe: Something went wrong.\n', stdout: '' };

export const foreignThrow =
  /^-- UNHANDLED EXCEPTION -+ @loomcli\/core\/foreign-throw\n\nThe probe failed\.\n/u;

/** The compile target Bun names for the host this test runs on. */
export function hostTarget() {
  const os = process.platform;
  const report = spawnSync(
    'bun',
    ['-e', 'process.stdout.write(process.report.getReport().header.glibcVersionRuntime ?? "")'],
    { encoding: 'utf8' },
  );
  const musl = process.platform === 'linux' && report.stdout === '' ? '-musl' : '';
  return `bun-${os}-${process.arch}${musl}`;
}

export async function until(condition: () => boolean) {
  const deadline = Date.now() + 60_000;
  while (!condition()) {
    if (Date.now() > deadline) {
      throw new Error('The condition never held.');
    }
    await after(100);
  }
}
