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
  unit: z.string(),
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
      ...(args.includes('--unit') ? [] : ['--unit', 'libraries']),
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

/** The six `loom` binaries and their `SHA256SUMS`, which the tool's Release carries, in upload order. */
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

/** The loom tool's package in a fixture, which its directory makes the tool whatever its name. */
export const tool = '@sample/loom';

/** The version of the authoring skill's frontmatter, written as the skill holds it. */
export function skillAt(version: string) {
  return `---\nname: loom\ndescription: The authoring skill.\nmetadata:\n  version: '${version}'\n---\n\n# Author\n`;
}

/**
 * A repository of this one's shape: the workspace in `typescript/` holds two libraries and the
 * `loom` tool, each unit at its own version, beside the installer and the Rust skill the tool ships.
 * The tool has no changelog, as before its first own cut. `workspace` is the workspace directory and
 * `loom` the tool's package.
 */
export function unitsRepository({
  libraries = '0.22.0',
  loom = '0.22.0',
  skill = libraries,
}: { libraries?: string; loom?: string; skill?: string } = {}) {
  const { base, root } = repository({
    files: {
      '.github/workflows/ci.yml': 'name: CI\n',
      'install.sh': '#!/bin/sh\n',
      'rust/skills/loom-rust/SKILL.md': '# Rust\n',
      'typescript/.changes/README.md': '# Guide\n',
      'typescript/CHANGELOG.md': changelogFile([section(libraries, notes), earlierSection]),
      'typescript/package.json': '{"name":"fixture","private":true}\n',
      'typescript/packages/core/index.js': 'export const value = 1;\n',
      'typescript/packages/core/package.json': manifest(libraries),
      'typescript/packages/extra/package.json': manifest(libraries, extraLibrary),
      'typescript/packages/loom/.changes/README.md': '# Guide\n',
      'typescript/packages/loom/package.json': manifest(loom, tool),
      'typescript/packages/loom/skills/loom-typescript/SKILL.md': skillAt(skill),
      'typescript/packages/loom/src/main.ts': 'export {};\n',
      'typescript/pnpm-lock.yaml': 'lockfileVersion: "9.0"\n',
      'typescript/pnpm-workspace.yaml': 'packages:\n  - packages/*\n',
      'typescript/scripts/build-loom.mjs': '// Build.\n',
      'typescript/tsconfig.json': '{}\n',
    },
    prefix: 'loom-units-',
    tag: `typescript/v${libraries}`,
  });
  const workspace = join(root, 'typescript');
  return { base, loom: join(workspace, 'packages/loom'), root, workspace };
}

/** Cuts the tool with the public command, from one fix fragment, and commits the cut. */
export async function cutTool(units: { loom: string; root: string }, ...args: string[]) {
  put(units.loom, '.changes/pin.md', '- Pin the [CLI](../../../docs/guide.md).\n');
  const base = commit(units.root);
  const written = await run(['changelog', 'write', '--date', '2026-12-01', ...args], {
    cwd: units.loom,
  });
  if (written.status !== 0) {
    throw new Error(written.stderr);
  }
  return { base, cut: commit(units.root) };
}
