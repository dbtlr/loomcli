import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { z } from 'zod';

import { commit, put, repository } from './fixture.js';
import { run } from './run.js';

export const owner = 'dbtlr/loomcli';
export const library = '@sample/core';
export const extraLibrary = '@sample/extra';
export const notes = '### Changes\n\n- Fix output.';
export const asset = 'sample-core-0.2.0.tgz';
export const elsewhere = '1111111111111111111111111111111111111111';

export function manifest(version: string, name = library) {
  return `${JSON.stringify({ name, version }, null, 2)}\n`;
}

export function section(version: string, body: string) {
  return `## v${version} - 2026-09-07\n\n${body}\n`;
}

export const earlierSection = section('0.1.0', '### Changes\n\n- Add output.');

export function changelogFile(sections: string[]) {
  return `---\ndescription: Releases.\n---\n\n# Changelog\n\nExisting introduction.\n\n${sections.join('\n')}`;
}

export function baseRepository(version = '0.1.0', sections = [earlierSection]) {
  return repository({
    files: {
      'CHANGELOG.md': changelogFile(sections),
      'package.json': '{"name":"fixture","private":true}\n',
      'packages/core/index.js': 'export const value = 1;\n',
      'packages/core/package.json': manifest(version),
      'pnpm-lock.yaml': 'lockfileVersion: "9.0"\n',
      'pnpm-workspace.yaml': 'packages:\n  - packages/*\n',
      'tsconfig.json': '{}\n',
    },
    prefix: 'loom-release-',
  }).root;
}

// A release cut sets the version in every participating manifest and adds the changelog section.
export function cutRelease(root: string, version: string, sections = [section(version, notes)]) {
  put(root, 'packages/core/package.json', manifest(version));
  put(root, 'CHANGELOG.md', changelogFile([...sections, earlierSection]));
  return commit(root);
}

export function releaseRepository(version = '0.2.0', sections?: string[]) {
  const root = baseRepository();
  const cut = cutRelease(root, version, sections);
  return { cut, root };
}

export const planSchema = z.object({
  cutCommit: z.string(),
  head: z.string(),
  libraries: z.array(z.object({ directory: z.string(), name: z.string(), published: z.boolean() })),
  notes: z.string(),
  provenanceCommit: z.string().nullable(),
  publish: z.boolean(),
  record: z.boolean(),
  release: z.object({ present: z.boolean() }),
  tag: z.object({ commit: z.string().nullable(), present: z.boolean() }),
  version: z.string(),
});

export function uploaded(name = asset, id = 11) {
  return { id, name, size: 40, state: 'uploaded' };
}

export interface Endpoints {
  githubApi: string;
  registry: string;
}

export function planned(root: string) {
  const input: unknown = JSON.parse(readFileSync(join(root, 'plan.json'), 'utf8'));
  return planSchema.parse(input);
}

export async function plan(root: string, endpoints: Endpoints, ...args: string[]) {
  return await run(
    [
      'release',
      'plan',
      '--repository',
      owner,
      '--output',
      join(root, 'plan.json'),
      '--registry',
      endpoints.registry,
      '--github-api',
      endpoints.githubApi,
      ...args,
    ],
    { cwd: root },
  );
}

/** The six `loom` binaries and their `SHA256SUMS`, which a Release after 0.20.0 carries, in upload order. */
export const binaryAssets = [
  'loom-darwin-arm64',
  'loom-darwin-x64',
  'loom-linux-arm64',
  'loom-linux-arm64-musl',
  'loom-linux-x64',
  'loom-linux-x64-musl',
  'SHA256SUMS',
];

export async function record(
  root: string,
  endpoints: Endpoints,
  options: { requestTimeoutMs?: number; token: string | undefined } = { token: 'test-token' },
  ...args: string[]
) {
  return await run(
    [
      'release',
      'record',
      '--repository',
      owner,
      '--plan',
      join(root, 'plan.json'),
      '--registry',
      endpoints.registry,
      '--github-api',
      endpoints.githubApi,
      '--retry-delay-ms',
      '10',
      ...(options.requestTimeoutMs === undefined
        ? []
        : ['--request-timeout-ms', String(options.requestTimeoutMs)]),
      ...args,
    ],
    { cwd: root, env: { GH_TOKEN: options.token } },
  );
}
