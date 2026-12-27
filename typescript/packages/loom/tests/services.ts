import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { z } from 'zod';

import { childEnvironment } from '../../../scripts/test-process.js';
import { temporaryRoot } from './fixture.js';

const writeSchema = z.object({
  body: z.unknown().optional(),
  contentType: z.string().optional(),
  method: z.string(),
  name: z.string().nullable().optional(),
  path: z.string(),
  size: z.number().optional(),
});

const reportSchema = z.object({
  heldPackumentRequests: z.number(),
  latestTag: z.string(),
  release: z
    .object({
      assets: z.array(z.object({ name: z.string(), state: z.string() })),
      draft: z.boolean(),
    })
    .optional(),
  tarballRequests: z.number(),
  writes: z.array(writeSchema),
});

const children: ChildProcess[] = [];

function announcedPort(child: ChildProcess) {
  return new Promise<number>((resolve, reject) => {
    const { stderr, stdout } = child;
    if (!stdout || !stderr) {
      reject(new Error('The fake services process has no pipes.'));
      return;
    }
    let text = '';
    stdout.setEncoding('utf8');
    stdout.on('data', (chunk: string) => {
      text += chunk;
      const end = text.indexOf('\n');
      if (end !== -1) {
        const announcement: unknown = JSON.parse(text.slice(0, end));
        resolve(z.object({ port: z.number() }).parse(announcement).port);
      }
    });
    stderr.setEncoding('utf8');
    stderr.on('data', (chunk: string) => reject(new Error(`Fake services failed: ${chunk}`)));
    child.on('error', reject);
    child.on('exit', (code) => reject(new Error(`Fake services exited with ${String(code)}.`)));
  });
}

/** The libraries' tag of a version: bare through 0.20.0, the last bare tag. */
function librariesTag(version: string) {
  const [, minor] = version.split('.').map(Number);
  return minor !== undefined && minor <= 20 ? `v${version}` : `typescript/v${version}`;
}

export interface PackageState {
  // Overrides the digest the registry reports, which is otherwise the digest of the served tarball.
  integrity?: string;
  // The number of 404 answers the packument gives before it reports the version.
  misses?: number;
  // The number of packument requests the registry holds without answering, so the client's deadline ends them.
  stalls?: number;
  provenanceCommit?: string;
  // Overrides the repository the provenance names in its resolved dependency uri.
  provenanceRepository?: string;
  // Overrides the reference the provenance names in its resolved dependency uri.
  provenanceRef?: string;
  // Overrides the subject the provenance statement attests.
  provenanceSubject?: string;
  published: boolean;
  tarball?: string;
  // The number of 503 answers the tarball endpoint gives before it serves the bytes.
  tarballMisses?: number;
  // The number of tarball requests the endpoint holds without answering, so the client's deadline ends them.
  tarballStalls?: number;
  // The version the registry carries of this package, when it is not the released one.
  version?: string;
}

export interface ServicesState {
  // A package absent from this map is absent from the registry.
  packages: Record<string, PackageState>;
  // The tag of the Release GitHub serves as the latest before the command runs, by default an earlier one's.
  latestTag?: string;
  // The number of other Releases the list holds before this one, by default none. The first is a draft.
  otherReleases?: number;
  // The number of 404 answers GitHub gives for a draft before it serves it.
  releaseMisses?: number;
  // The number of the write GitHub answers with 503 once, counted from 1, which stops the command there.
  refuseWrite?: number;
  release?:
    | {
        assets: {
          // The bytes the asset serves at its API URL, as text.
          content?: string;
          // The digest GitHub reports, `sha256:<hex>`; an asset without one reports none.
          digest?: string;
          id: number;
          name: string;
          size: number;
          state?: string;
        }[];
        // Whether the Release is a draft, which only the list serves.
        draft?: boolean;
        id: number;
        // Overrides the host of the Release's upload_url, which the uploader checks before it sends the token.
        uploadHost?: string;
      }
    | undefined;
  repository: string;
  tag?:
    | {
        annotated: boolean;
        commit: string;
        // Serves the tag reference while the tag object it names is absent from the API.
        missingObject?: boolean;
      }
    | undefined;
  // The number of 404 answers the read of a Release by its tag gives before it serves a published one.
  tagMisses?: number;
  // The tag the API serves, by default the libraries' tag of the version.
  tagName?: string;
  version: string;
}

export function stopServices() {
  for (const child of children.splice(0)) {
    child.kill();
  }
}

// Starts one process that answers both the registry and the GitHub API.
// The server stays responsive while a toolchain run synchronously starts real git or pnpm.
export async function startServices(state: ServicesState) {
  const configPath = join(temporaryRoot('loom-services-'), 'services.json');
  writeFileSync(configPath, JSON.stringify({ tagName: librariesTag(state.version), ...state }));
  const child = spawn(
    process.execPath,
    [fileURLToPath(new URL('fake-services.mjs', import.meta.url)), configPath],
    { env: childEnvironment(undefined), stdio: ['ignore', 'pipe', 'pipe'] },
  );
  children.push(child);
  const base = `http://127.0.0.1:${String(await announcedPort(child))}`;
  return {
    githubApi: `${base}/github`,
    // The packument requests the registry received and held without answering.
    heldPackumentRequests: async () => {
      const response = await fetch(`${base}/state`);
      return reportSchema.parse(await response.json()).heldPackumentRequests;
    },
    // The tag GitHub serves as the latest release, and the Release of the served tag, draft or published.
    published: async () => {
      const response = await fetch(`${base}/state`);
      const { latestTag, release } = reportSchema.parse(await response.json());
      return { latestTag, release };
    },
    registry: `${base}/registry`,
    tarballRequests: async () => {
      const response = await fetch(`${base}/state`);
      return reportSchema.parse(await response.json()).tarballRequests;
    },
    // Every write the services received, in the order they arrived.
    writes: async () => {
      const response = await fetch(`${base}/state`);
      const report: unknown = await response.json();
      return reportSchema.parse(report).writes;
    },
  };
}
