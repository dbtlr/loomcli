import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, expect, test, vi } from 'vite-plus/test';
import { z } from 'zod';

import { commit, put, removeRoots, repository } from './fixture.js';
import {
  asset,
  binaryAssets,
  elsewhere,
  extraLibrary,
  library,
  notes,
  owner,
  plan,
  record,
  releaseRepository,
  tool,
  uploaded,
} from './release-helpers.js';
import { run } from './run.js';
import { startServices, stopServices } from './services.js';
import type { PackageState } from './services.js';

afterEach(() => {
  vi.restoreAllMocks();
  stopServices();
  removeRoots();
});

const tarball = 'core tarball bytes';

// Recording checks the provenance commit against the checkout, so its fixture is a repository.
function recordRepository() {
  return repository({
    files: { 'README.md': '# Fixture\n', 'pnpm-workspace.yaml': 'packages:\n  - packages/*\n' },
    prefix: 'loom-record-',
  });
}

const coreLibrary = { directory: 'packages/core', name: library, published: true };

function writePlan(
  root: string,
  head: string,
  libraries = [coreLibrary],
  { unit = 'libraries', version = '0.2.0' } = {},
) {
  writeFileSync(
    join(root, 'plan.json'),
    JSON.stringify({
      cutCommit: head,
      head,
      libraries,
      notes,
      provenanceCommit: head,
      publish: true,
      record: true,
      release: { present: false },
      tag: { commit: null, present: false },
      unit,
      version,
    }),
  );
}

// A checkout whose own commit is the one the registry attests for the published library.
function recordFixture(overrides: Partial<PackageState> = {}) {
  const { base, root } = recordRepository();
  writePlan(root, base);
  return {
    packages: { [library]: { provenanceCommit: base, published: true, tarball, ...overrides } },
    published: base,
    root,
  };
}

test('an absent tag and Release are created at the provenance commit with the notes and the asset', async () => {
  const { packages, published, root } = recordFixture();
  const endpoints = await startServices({ packages, repository: owner, version: '0.2.0' });
  await expect(record(root, endpoints)).resolves.toMatchObject({ status: 0, stderr: '' });
  await expect(endpoints.writes()).resolves.toMatchObject([
    {
      body: {
        message: 'v0.2.0',
        object: published,
        tag: 'v0.2.0',
        type: 'commit',
      },
      method: 'POST',
    },
    { body: { ref: 'refs/tags/v0.2.0', sha: `tagobject-${published}` }, method: 'POST' },
    {
      body: {
        body: notes,
        draft: true,
        make_latest: 'false',
        name: 'v0.2.0',
        prerelease: false,
        tag_name: 'v0.2.0',
      },
      method: 'POST',
    },
    { contentType: 'application/gzip', name: asset, size: tarball.length },
    { body: { draft: false, make_latest: 'false' }, method: 'PATCH' },
  ]);
  // A version through 0.20.0 keeps the bare tag of its historical release and never gains a typescript/v one.
  const writes = JSON.stringify(await endpoints.writes());
  expect(writes).not.toContain('typescript/v');
});

test('a head past the published commit tags the commit the run published from', async () => {
  const { base, root } = recordRepository();
  put(root, 'docs/guide.md', '# Guide\n');
  const head = commit(root);
  writePlan(root, base);
  const endpoints = await startServices({
    packages: { [library]: { provenanceCommit: base, published: true, tarball } },
    repository: owner,
    version: '0.2.0',
  });
  const runResult = await record(root, endpoints);
  expect(runResult.status).toBe(0);
  const writes = await endpoints.writes();
  expect(writes[0]).toMatchObject({ body: { object: base } });
  expect(JSON.stringify(writes)).not.toContain(head);
});

test('a tag already at the provenance commit is reused without a tag write', async () => {
  const { packages, published, root } = recordFixture();
  const endpoints = await startServices({
    packages,
    repository: owner,
    tag: { annotated: true, commit: published },
    version: '0.2.0',
  });
  const runResult = await record(root, endpoints);
  expect(runResult.status).toBe(0);
  const writes = await endpoints.writes();
  expect(writes.filter((write) => write.path.includes('/git/'))).toEqual([]);
  expect(writes.map(({ method }) => method)).toEqual(['POST', 'POST', 'PATCH']);
});

test('a tag at another commit fails before any write', async () => {
  const { packages, published, root } = recordFixture();
  const endpoints = await startServices({
    packages,
    repository: owner,
    tag: { annotated: true, commit: elsewhere },
    version: '0.2.0',
  });
  const result = await record(root, endpoints);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(elsewhere);
  expect(result.stderr).toContain(published);
  await expect(endpoints.writes()).resolves.toEqual([]);
});

test.each([
  ['an empty', 0, 'uploaded'],
  ['an unfinished', 40, 'starter'],
])('%s asset is deleted and uploaded again', async (_label, size, state) => {
  const { packages, published, root } = recordFixture();
  const endpoints = await startServices({
    packages,
    release: { assets: [{ id: 11, name: asset, size, state }], id: 900 },
    repository: owner,
    tag: { annotated: true, commit: published },
    version: '0.2.0',
  });
  const runResult = await record(root, endpoints);
  expect(runResult.status).toBe(0);
  await expect(endpoints.writes()).resolves.toMatchObject([
    { method: 'DELETE', path: `/repos/${owner}/releases/assets/11` },
    { method: 'POST', name: asset, size: tarball.length },
  ]);
});

test('an uploaded asset is kept and never replaced', async () => {
  const { packages, published, root } = recordFixture();
  const endpoints = await startServices({
    packages,
    release: { assets: [{ id: 11, name: asset, size: 40 }], id: 900 },
    repository: owner,
    tag: { annotated: true, commit: published },
    version: '0.2.0',
  });
  const result = await record(root, endpoints);
  expect(result.status).toBe(0);
  expect(result.stdout).toContain(`Kept the ${asset} asset.`);
  await expect(endpoints.writes()).resolves.toEqual([]);
});

test('an uploaded asset past the first page of the assets list is still kept', async () => {
  const { packages, published, root } = recordFixture();
  const earlier = Array.from({ length: 34 }, (unused, index) =>
    uploaded(`other-${String(index)}.tgz`),
  );
  const endpoints = await startServices({
    packages,
    release: { assets: [...earlier, uploaded()], id: 900 },
    repository: owner,
    tag: { annotated: true, commit: published },
    version: '0.2.0',
  });
  const result = await record(root, endpoints);
  expect(result.status).toBe(0);
  expect(result.stdout).toContain(`Kept the ${asset} asset.`);
  await expect(endpoints.writes()).resolves.toEqual([]);
});

const binaryVersion = '0.23.0';
const binaryTag = 'loom/v0.23.0';
const binaryTarball = 'sample-loom-0.23.0.tgz';
const toolPackage = { directory: 'packages/loom', name: tool, published: true };
const loomBinaries = binaryAssets.slice(0, -1);

function sha256(text: string) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** The bytes of each compiled binary in the fixture's folder. */
function binaryBytes(name: string) {
  return `${name} program bytes`;
}

/** The `SHA256SUMS` that lists each binary, as `sha256sum` writes it. */
function binarySums(names = loomBinaries) {
  return names.map((name) => `${sha256(binaryBytes(name))}  ${name}\n`).join('');
}

/**
 * A record fixture of the tool at 0.23.0 whose checkout holds the `binaries` folder: each binary and the
 * `SHA256SUMS` that lists them, unless the fixture's own files replace them.
 */
function binaryFixture(files: Record<string, string | undefined> = {}) {
  const { base, root } = recordRepository();
  writePlan(root, base, [toolPackage], { unit: 'loom', version: binaryVersion });
  const folder: Record<string, string | undefined> = {
    SHA256SUMS: binarySums(),
    ...Object.fromEntries(loomBinaries.map((name) => [name, binaryBytes(name)])),
    ...files,
  };
  mkdirSync(join(root, 'binaries'));
  for (const [name, bytes] of Object.entries(folder)) {
    if (bytes !== undefined) {
      writeFileSync(join(root, 'binaries', name), bytes);
    }
  }
  return {
    packages: { [tool]: { provenanceCommit: base, published: true, tarball } },
    published: base,
    root,
  };
}

/** One finished asset a Release already carries, with the digest GitHub reports for its bytes. */
function carried(id: number, name: string, content: string) {
  return { content, digest: `sha256:${sha256(content)}`, id, name, size: content.length };
}

test('--binaries uploads the six loom binaries and then SHA256SUMS after the tarball', async () => {
  const { packages, published, root } = binaryFixture();
  const endpoints = await startServices({
    packages,
    repository: owner,
    tagName: binaryTag,
    version: binaryVersion,
  });
  const result = await record(root, endpoints, undefined, '--binaries', 'binaries');
  expect(result).toMatchObject({ status: 0, stderr: '' });
  const writes = await endpoints.writes();
  expect(writes.slice(0, 3)).toMatchObject([
    { body: { object: published, tag: binaryTag }, method: 'POST' },
    { body: { ref: `refs/tags/${binaryTag}` }, method: 'POST' },
    { body: { tag_name: binaryTag }, method: 'POST' },
  ]);
  expect(writes.slice(3, -1)).toEqual([
    expect.objectContaining({ contentType: 'application/gzip', name: binaryTarball }),
    ...loomBinaries.map((name) =>
      expect.objectContaining({
        contentType: 'application/octet-stream',
        name,
        size: binaryBytes(name).length,
      }),
    ),
    expect.objectContaining({
      contentType: 'text/plain',
      name: 'SHA256SUMS',
      size: binarySums().length,
    }),
  ]);
  expect(result.stdout).toContain('Verified the loom binaries in binaries against its SHA256SUMS.');
  expect(result.stdout).toContain('Uploaded the SHA256SUMS asset.');
});

test('a release of the libraries after 0.20.0 uploads their tarballs alone', async () => {
  const { packages, published, root } = recordFixture();
  writePlan(root, published, [coreLibrary], { version: '0.21.0' });
  const endpoints = await startServices({ packages, repository: owner, version: '0.21.0' });
  await expect(record(root, endpoints)).resolves.toMatchObject({ status: 0, stderr: '' });
  const writes = await endpoints.writes();
  const uploads = writes.filter((write) => write.name !== undefined);
  expect(uploads.map((write) => write.name)).toEqual(['sample-core-0.21.0.tgz']);
});

test('a --binaries folder that lacks a binary fails before any write and names it', async () => {
  const { packages, root } = binaryFixture({ 'loom-linux-arm64': undefined });
  const endpoints = await startServices({
    packages,
    repository: owner,
    tagName: binaryTag,
    version: binaryVersion,
  });
  const result = await record(root, endpoints, undefined, '--binaries', 'binaries');
  expect(result).toMatchObject({ status: 1, stdout: '' });
  expect(result.stderr).toContain('binaries holds no loom-linux-arm64');
  await expect(endpoints.writes()).resolves.toEqual([]);
});

test('a --binaries folder that holds no SHA256SUMS fails before any write and names it', async () => {
  const { packages, root } = binaryFixture({ SHA256SUMS: undefined });
  const endpoints = await startServices({
    packages,
    repository: owner,
    tagName: binaryTag,
    version: binaryVersion,
  });
  const result = await record(root, endpoints, undefined, '--binaries', 'binaries');
  expect(result).toMatchObject({ status: 1, stdout: '' });
  expect(result.stderr).toContain('binaries holds no SHA256SUMS');
  await expect(endpoints.writes()).resolves.toEqual([]);
});

test('a SHA256SUMS that lists no line for a binary fails before any write', async () => {
  const listed = loomBinaries.filter((name) => name !== 'loom-darwin-x64');
  const { packages, root } = binaryFixture({ SHA256SUMS: binarySums(listed) });
  const endpoints = await startServices({
    packages,
    repository: owner,
    tagName: binaryTag,
    version: binaryVersion,
  });
  const result = await record(root, endpoints, undefined, '--binaries', 'binaries');
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('binaries/SHA256SUMS lists no loom-darwin-x64');
  await expect(endpoints.writes()).resolves.toEqual([]);
});

test('a binary whose digest differs from its SHA256SUMS line fails before any write', async () => {
  const { packages, root } = binaryFixture({ 'loom-linux-x64': 'other bytes' });
  const endpoints = await startServices({
    packages,
    repository: owner,
    tagName: binaryTag,
    version: binaryVersion,
  });
  const result = await record(root, endpoints, undefined, '--binaries', 'binaries');
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(
    `binaries/loom-linux-x64 hashes to sha256:${sha256('other bytes')}`,
  );
  expect(result.stderr).toContain(sha256(binaryBytes('loom-linux-x64')));
  await expect(endpoints.writes()).resolves.toEqual([]);
});

test.each([
  ['a binary', 'loom-linux-x64'],
  ['SHA256SUMS', 'SHA256SUMS'],
])(
  '%s the Release already carries that differs from the folder fails before any write',
  async (_label, name) => {
    const { packages, published, root } = binaryFixture();
    const endpoints = await startServices({
      packages,
      release: { assets: [carried(11, name, 'earlier bytes')], id: 900 },
      repository: owner,
      tag: { annotated: true, commit: published },
      tagName: binaryTag,
      version: binaryVersion,
    });
    const result = await record(root, endpoints, undefined, '--binaries', 'binaries');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(
      `The ${binaryTag} Release already carries ${name} as sha256:${sha256('earlier bytes')}`,
    );
    await expect(endpoints.writes()).resolves.toEqual([]);
  },
);

test('a re-run keeps every finished asset that matches the folder and uploads the rest, SHA256SUMS last', async () => {
  const { packages, published, root } = binaryFixture();
  const kept = 'loom-darwin-arm64';
  const unfinished = 'loom-darwin-x64';
  const missing = loomBinaries.slice(2);
  const endpoints = await startServices({
    packages,
    release: {
      assets: [
        carried(11, binaryTarball, tarball),
        carried(12, kept, binaryBytes(kept)),
        { id: 13, name: unfinished, size: 3, state: 'starter' },
      ],
      id: 900,
    },
    repository: owner,
    tag: { annotated: true, commit: published },
    tagName: binaryTag,
    version: binaryVersion,
  });
  const result = await record(root, endpoints, undefined, '--binaries', 'binaries');
  expect(result).toMatchObject({ status: 0, stderr: '' });
  expect(result.stdout).toContain(`Kept the ${kept} asset.`);
  expect(result.stdout).toContain(`Deleted the unfinished ${unfinished} asset.`);
  await expect(endpoints.writes()).resolves.toEqual([
    expect.objectContaining({ method: 'DELETE', path: `/repos/${owner}/releases/assets/13` }),
    expect.objectContaining({ name: unfinished }),
    ...missing.map((name) => expect.objectContaining({ name })),
    expect.objectContaining({ name: 'SHA256SUMS' }),
  ]);
});

// The tag object, its reference, the draft, the tarball, the six binaries, SHA256SUMS, and the publication.
const toolWrites = 12;

test.each(Array.from({ length: toolWrites }, (_unused, index) => index + 1))(
  'a run stopped at write %i leaves nothing public, and the next run publishes one complete Release',
  async (refuseWrite) => {
    const { packages, root } = binaryFixture();
    const endpoints = await startServices({
      packages,
      refuseWrite,
      repository: owner,
      tagName: binaryTag,
      version: binaryVersion,
    });
    const stopped = await record(root, endpoints, undefined, '--binaries', 'binaries');
    expect(stopped.status).toBe(1);
    const left = await endpoints.published();
    expect(left.latestTag).toBe('earlier');
    expect(left.release?.draft ?? true).toBe(true);
    const repeated = await record(root, endpoints, undefined, '--binaries', 'binaries');
    expect(repeated).toMatchObject({ status: 0, stderr: '' });
    const { latestTag, release } = await endpoints.published();
    expect(latestTag).toBe(binaryTag);
    expect(release?.draft).toBe(false);
    expect(release?.assets.map(({ name }) => name).toSorted()).toEqual(
      [binaryTarball, ...binaryAssets].toSorted(),
    );
    expect(release?.assets.every(({ state }) => state === 'uploaded')).toBe(true);
    const writes = await endpoints.writes();
    expect(writes.filter(({ path }) => path === `/repos/${owner}/releases`)).toHaveLength(1);
    expect(writes.at(-1)).toMatchObject({
      body: { draft: false, make_latest: 'true' },
      method: 'PATCH',
    });
  },
);

test.each([
  ['its draft kept', { assets: [], draft: true, id: 900 }],
  ['its draft deleted', undefined],
])(
  'a tool version finished after a newer one was released, with %s, is published and leaves the newer one the latest',
  async (_label, release) => {
    const { packages, published, root } = binaryFixture();
    const endpoints = await startServices({
      latestTag: 'loom/v0.24.0',
      packages,
      release,
      repository: owner,
      tag: { annotated: true, commit: published },
      tagName: binaryTag,
      version: binaryVersion,
    });
    const result = await record(root, endpoints, undefined, '--binaries', 'binaries');
    expect(result).toMatchObject({ status: 0, stderr: '' });
    expect(result.stdout).toContain(
      'Published the loom/v0.23.0 Release.\nKept the newer loom/v0.24.0 Release as the latest.\n',
    );
    await expect(endpoints.published()).resolves.toMatchObject({
      latestTag: 'loom/v0.24.0',
      release: { draft: false },
    });
  },
);

test.each(['loom/v0.22.9', 'typescript/v0.24.0', 'rust/v0.24.0'])(
  'a tool version becomes the latest when the latest is %s, an older tool or no tool at all',
  async (latestTag) => {
    const { packages, root } = binaryFixture();
    const endpoints = await startServices({
      latestTag,
      packages,
      repository: owner,
      tagName: binaryTag,
      version: binaryVersion,
    });
    await record(root, endpoints, undefined, '--binaries', 'binaries');
    await expect(endpoints.published()).resolves.toMatchObject({ latestTag: binaryTag });
  },
);

test('a draft past the first page of the list is found and published, and no second one is created', async () => {
  const { packages, published, root } = recordFixture();
  const endpoints = await startServices({
    otherReleases: 100,
    packages,
    release: { assets: [uploaded()], draft: true, id: 900 },
    repository: owner,
    tag: { annotated: true, commit: published },
    version: '0.2.0',
  });
  const result = await record(root, endpoints);
  expect(result).toMatchObject({ status: 0, stderr: '' });
  expect(result.stdout).toContain('Reused the draft of the v0.2.0 Release.');
  expect(result.stdout).toContain('Published the v0.2.0 Release.');
  await expect(endpoints.writes()).resolves.toMatchObject([
    { body: { draft: false, make_latest: 'false' }, method: 'PATCH' },
  ]);
});

test('a new draft that GitHub serves late is waited for, and one that never appears is named', async () => {
  const { packages, root } = recordFixture();
  const late = await startServices({
    packages,
    releaseMisses: 1,
    repository: owner,
    version: '0.2.0',
  });
  await expect(record(root, late)).resolves.toMatchObject({ status: 0, stderr: '' });
  const never = await startServices({
    packages,
    releaseMisses: 100,
    repository: owner,
    version: '0.2.0',
  });
  const result = await record(root, never);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('the draft of the v0.2.0 Release did not appear after');
});

test('a --github-api with a wrong path fails on the first write, naming the request', async () => {
  const { packages, root } = recordFixture();
  const endpoints = await startServices({ packages, repository: owner, version: '0.2.0' });
  const result = await record(root, { ...endpoints, githubApi: `${endpoints.githubApi}/api` });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('/git/tags answered 404, so fix what it reported');
});

test('a published Release that the read by tag does not serve yet is found in the list and left alone', async () => {
  const { packages, published, root } = recordFixture();
  const endpoints = await startServices({
    packages,
    release: { assets: [uploaded()], id: 900 },
    repository: owner,
    tag: { annotated: true, commit: published },
    tagMisses: 1,
    version: '0.2.0',
  });
  const result = await record(root, endpoints);
  expect(result).toMatchObject({ status: 0, stderr: '' });
  expect(result.stdout).toContain('Reused the v0.2.0 Release.');
  await expect(endpoints.writes()).resolves.toEqual([]);
});

test('a published Release that lacks an asset gets it in place, and stays as public as it was', async () => {
  const { packages, published, root } = recordFixture();
  const endpoints = await startServices({
    packages,
    release: { assets: [], id: 900 },
    repository: owner,
    tag: { annotated: true, commit: published },
    version: '0.2.0',
  });
  await expect(record(root, endpoints)).resolves.toMatchObject({ status: 0, stderr: '' });
  await expect(endpoints.writes()).resolves.toMatchObject([{ name: asset }]);
});

test('a Release that carries every binary and SHA256SUMS as the folder holds them changes nothing', async () => {
  const { packages, published, root } = binaryFixture();
  const assets = [
    carried(11, binaryTarball, tarball),
    ...loomBinaries.map((name, index) => carried(20 + index, name, binaryBytes(name))),
    carried(30, 'SHA256SUMS', binarySums()),
  ];
  const endpoints = await startServices({
    packages,
    release: { assets, id: 900 },
    repository: owner,
    tag: { annotated: true, commit: published },
    tagName: binaryTag,
    version: binaryVersion,
  });
  const result = await record(root, endpoints, undefined, '--binaries', 'binaries');
  expect(result).toMatchObject({ status: 0, stderr: '' });
  expect(result.stdout).toContain('Kept the SHA256SUMS asset.');
  await expect(endpoints.writes()).resolves.toEqual([]);
});

test.each([
  ['matches the folder, it is kept', binaryBytes('loom-linux-x64'), 0],
  ['differs from the folder, the command fails', 'earlier bytes', 1],
])(
  'a carried binary GitHub reports no digest for is downloaded, and when it %s',
  async (_label, content, status) => {
    const { packages, published, root } = binaryFixture();
    const { digest: _digest, ...undigested } = carried(11, 'loom-linux-x64', content);
    const endpoints = await startServices({
      packages,
      release: { assets: [undigested], id: 900 },
      repository: owner,
      tag: { annotated: true, commit: published },
      tagName: binaryTag,
      version: binaryVersion,
    });
    const result = await record(root, endpoints, undefined, '--binaries', 'binaries');
    expect(result.status).toBe(status);
    const writes = await endpoints.writes();
    expect(writes.some((write) => write.name === 'loom-linux-x64')).toBe(false);
    expect(writes.length > 0).toBe(status === 0);
  },
);

test('a Release whose upload endpoint names another origin fails before any upload', async () => {
  const { packages, published, root } = recordFixture();
  const endpoints = await startServices({
    packages,
    release: { assets: [], id: 900, uploadHost: 'uploads.example.invalid' },
    repository: owner,
    tag: { annotated: true, commit: published },
    version: '0.2.0',
  });
  const result = await record(root, endpoints);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('uploads.example.invalid');
  await expect(endpoints.writes()).resolves.toEqual([]);
});

test('a registry that answers 404 twice is read again until the version appears', async () => {
  const { packages, published, root } = recordFixture({ misses: 2 });
  const endpoints = await startServices({
    packages,
    release: { assets: [{ id: 11, name: asset, size: 40 }], id: 900 },
    repository: owner,
    tag: { annotated: true, commit: published },
    version: '0.2.0',
  });
  const runResult = await record(root, endpoints);
  expect(runResult.status).toBe(0);
});

test('a tarball endpoint that answers 503 twice is read again until it serves the bytes', async () => {
  const { packages, published, root } = recordFixture({ tarballMisses: 2 });
  const endpoints = await startServices({
    packages,
    release: { assets: [{ id: 11, name: asset, size: 40 }], id: 900 },
    repository: owner,
    tag: { annotated: true, commit: published },
    version: '0.2.0',
  });
  const runResult = await record(root, endpoints);
  expect(runResult.status).toBe(0);
});

/**
 * Holds the first request whose URL matches until the fake endpoint holds it, then ends it with its
 * deadline, and records the deadline in milliseconds each matching request was given. Each
 * `AbortSignal.timeout` becomes a signal the test aborts, because a real deadline of a few
 * milliseconds would also race the run's other requests against the worker's load. Returns the
 * deadlines, in the order the requests were made.
 */
function expireFirst(matches: (url: string) => boolean, held: () => Promise<boolean>) {
  const deadlines = new Map<AbortSignal, { controller: AbortController; ms: number }>();
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
    const controller = new AbortController();
    deadlines.set(controller.signal, { controller, ms });
    return controller.signal;
  });
  const given: (number | undefined)[] = [];
  const originalFetch = globalThis.fetch;
  let expired = false;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const response = originalFetch(input, init);
    const signal = init?.signal;
    if (!matches(input instanceof Request ? input.url : input.toString()) || !signal) {
      return response;
    }
    const deadline = deadlines.get(signal);
    given.push(deadline?.ms);
    if (!expired) {
      expired = true;
      await vi.waitUntil(held, { timeout: 10_000 });
      deadline?.controller.abort(new DOMException('The operation timed out.', 'TimeoutError'));
    }
    return response;
  });
  return given;
}

test('a tarball endpoint that stalls past the deadline is read again until it serves the bytes', async () => {
  const { packages, published, root } = recordFixture({ tarballStalls: 1 });
  const endpoints = await startServices({
    packages,
    release: { assets: [{ id: 11, name: asset, size: 40 }], id: 900 },
    repository: owner,
    tag: { annotated: true, commit: published },
    version: '0.2.0',
  });
  const deadlines = expireFirst(
    (url) => url.includes('/tarballs/'),
    async () => (await endpoints.tarballRequests()) === 1,
  );
  const runResult = await record(root, endpoints, { requestTimeoutMs: 50, token: 'test-token' });
  expect(runResult.status).toBe(0);
  await expect(endpoints.tarballRequests()).resolves.toBe(2);
  // A tarball read waits four times the request deadline.
  expect(deadlines).toEqual([50 * 4, 50 * 4]);
});

test('a stalled registry read under plan fails with the url it waited on', async () => {
  const { root } = releaseRepository();
  const endpoints = await startServices({
    packages: { [library]: { published: true, stalls: 1 } },
    repository: owner,
    version: '0.2.0',
  });
  const deadlines = expireFirst(
    (url) => decodeURIComponent(url) === `${endpoints.registry}/${library}`,
    async () => (await endpoints.heldPackumentRequests()) === 1,
  );
  const result = await plan(root, endpoints, '--request-timeout-ms', '50');
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(`${endpoints.registry}/${library}`);
  expect(result.stderr).toContain('did not answer within 50 ms');
  expect(deadlines).toEqual([50]);
});

test("a registry that cannot be reached fails plan in the bin's words, with no runtime text", async () => {
  const { root } = releaseRepository();
  const endpoints = await startServices({
    packages: { [library]: { published: true } },
    repository: owner,
    version: '0.2.0',
  });
  const unreachable = `${endpoints.registry}/${library}`;
  const originalFetch = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    if (
      decodeURIComponent(input instanceof Request ? input.url : input.toString()) === unreachable
    ) {
      throw new TypeError('fetch failed', {
        cause: Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:9'), {
          code: 'ECONNREFUSED',
        }),
      });
    }
    return originalFetch(input, init);
  });
  await expect(plan(root, endpoints)).resolves.toEqual({
    status: 1,
    stderr: `GET ${unreachable} could not be reached. Check your network connection, then run the command again.\n`,
    stdout: '',
  });
});

test("an answer whose body breaks off fails plan in the bin's words, with no runtime text", async () => {
  const { root } = releaseRepository();
  const endpoints = await startServices({
    packages: { [library]: { published: true } },
    repository: owner,
    version: '0.2.0',
  });
  const broken = `${endpoints.registry}/${library}`;
  const originalFetch = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    if (decodeURIComponent(input instanceof Request ? input.url : input.toString()) === broken) {
      const body = new ReadableStream({
        start(controller) {
          controller.error(new TypeError('terminated'));
        },
      });
      return new Response(body, { status: 200 });
    }
    return originalFetch(input, init);
  });
  await expect(plan(root, endpoints)).resolves.toEqual({
    status: 1,
    stderr: `GET ${broken} stopped before its answer ended. Check your network connection, then run the command again.\n`,
    stdout: '',
  });
});

test('a provenance statement that is not JSON names the request it came from', async () => {
  const { cut, root } = releaseRepository();
  const endpoints = await startServices({
    packages: { [library]: { provenanceCommit: cut, published: true } },
    repository: owner,
    version: '0.2.0',
  });
  const attestations = `${endpoints.registry}/-/npm/v1/attestations/${library}@0.2.0`;
  const originalFetch = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    if (
      decodeURIComponent(input instanceof Request ? input.url : input.toString()) === attestations
    ) {
      const payload = Buffer.from('not json', 'utf8').toString('base64');
      return Response.json({
        attestations: [
          {
            bundle: { dsseEnvelope: { payload } },
            predicateType: 'https://slsa.dev/provenance/v1',
          },
        ],
      });
    }
    return originalFetch(input, init);
  });
  await expect(plan(root, endpoints)).resolves.toEqual({
    status: 1,
    stderr: `GET ${attestations} answered with a provenance statement that is not JSON, so check that --registry names an npm registry, then run the command again.\n`,
    stdout: '',
  });
});

test('a tarball that does not match its integrity fails before any write', async () => {
  const { packages, root } = recordFixture({ integrity: 'sha512-Ym9ndXM=' });
  const endpoints = await startServices({ packages, repository: owner, version: '0.2.0' });
  const result = await record(root, endpoints);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('sha512-Ym9ndXM=');
  await expect(endpoints.writes()).resolves.toEqual([]);
});

test('provenance that names another repository fails before any write', async () => {
  const { packages, root } = recordFixture({ provenanceRepository: 'other/project' });
  const endpoints = await startServices({ packages, repository: owner, version: '0.2.0' });
  const result = await record(root, endpoints);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('other/project');
  await expect(endpoints.writes()).resolves.toEqual([]);
});

test('provenance that names another branch fails before any write', async () => {
  const { packages, root } = recordFixture({ provenanceRef: 'refs/heads/other' });
  const endpoints = await startServices({ packages, repository: owner, version: '0.2.0' });
  const result = await record(root, endpoints);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('refs/heads/other');
  await expect(endpoints.writes()).resolves.toEqual([]);
});

test('provenance that attests another package fails before any write', async () => {
  const subject = 'pkg:npm/%40other/core@0.2.0';
  const { packages, root } = recordFixture({ provenanceSubject: subject });
  const endpoints = await startServices({ packages, repository: owner, version: '0.2.0' });
  const result = await record(root, endpoints);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(subject);
  await expect(endpoints.writes()).resolves.toEqual([]);
});

test('a provenance commit the checkout does not carry fails before any write', async () => {
  const { packages, root } = recordFixture({ provenanceCommit: elsewhere });
  const endpoints = await startServices({ packages, repository: owner, version: '0.2.0' });
  const result = await record(root, endpoints);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(elsewhere);
  await expect(endpoints.writes()).resolves.toEqual([]);
});

test('two libraries published from different commits fail before any write', async () => {
  const { base, root } = recordRepository();
  writePlan(root, base, [
    coreLibrary,
    { directory: 'packages/extra', name: extraLibrary, published: true },
  ]);
  const endpoints = await startServices({
    packages: {
      [extraLibrary]: { provenanceCommit: elsewhere, published: true, tarball: 'extra bytes' },
      [library]: { provenanceCommit: base, published: true, tarball },
    },
    repository: owner,
    version: '0.2.0',
  });
  const result = await record(root, endpoints);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(elsewhere);
  expect(result.stderr).toContain(base);
  await expect(endpoints.writes()).resolves.toEqual([]);
});

test('a missing token fails before any read', async () => {
  const { packages, root } = recordFixture();
  const endpoints = await startServices({ packages, repository: owner, version: '0.2.0' });
  const result = await record(root, endpoints, { token: undefined });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('GH_TOKEN');
  await expect(endpoints.writes()).resolves.toEqual([]);
});

/** The plan file's own fields, so a test can overwrite some of them. */
function planRecord(value: unknown) {
  return z.record(z.string(), z.unknown()).parse(value);
}

test('a release plan with wrong values names each key and prints each problem on its own line', async () => {
  const { base, root } = recordRepository();
  writePlan(root, base);
  const written: unknown = JSON.parse(readFileSync(join(root, 'plan.json'), 'utf8'));
  writeFileSync(
    join(root, 'plan.json'),
    JSON.stringify({ ...planRecord(written), publish: 'yes', tag: { commit: null, present: 3 } }),
  );
  const unreachable = { githubApi: 'http://127.0.0.1:9', registry: 'http://127.0.0.1:9' };
  const result = await record(root, unreachable);
  expect(result.status).not.toBe(0);
  expect(result.stderr.split('\n')).toEqual(
    expect.arrayContaining([
      'publish: Invalid type: Expected boolean but received "yes"',
      'tag.present: Invalid type: Expected boolean but received 3',
    ]),
  );
});

/** One `loom release record` run whose `--plan` is the path as typed, against services no case reaches. */
async function recordPlanAt(root: string, path: string) {
  return await run(
    [
      'release',
      'record',
      '--repository',
      owner,
      '--plan',
      path,
      '--registry',
      'http://127.0.0.1:9',
      '--github-api',
      'http://127.0.0.1:9',
    ],
    { cwd: root, env: { GH_TOKEN: 'test-token' } },
  );
}

test.each([
  [
    'missing',
    () => undefined,
    'Cannot read plan.json, because it does not exist. Check the path and each folder on the way to it, then run the command again.',
  ],
  [
    'a folder',
    (root: string) => {
      mkdirSync(join(root, 'plan.json'));
    },
    'Cannot read plan.json, because it is a folder. Name a file, not a folder, then run the command again.',
  ],
  [
    'empty',
    (root: string) => {
      writeFileSync(join(root, 'plan.json'), '');
    },
    'plan.json is not valid JSON: line 1, column 1 needs a value, so write the plan again with loom release plan, then run loom release record again.',
  ],
  [
    'not JSON',
    (root: string) => {
      writeFileSync(join(root, 'plan.json'), 'not json\n');
    },
    'plan.json is not valid JSON: line 1, column 1 needs a value, so write the plan again with loom release plan, then run loom release record again.',
  ],
])(
  'a --plan that is %s names the file as typed, the cause, and a step',
  async (_shape, setup, sentence) => {
    const { root } = recordRepository();
    setup(root);
    await expect(recordPlanAt(root, 'plan.json')).resolves.toEqual({
      status: 1,
      stderr: `${sentence}\n`,
      stdout: '',
    });
  },
);

test('an --output whose folder is missing names the path and the cause', async () => {
  const { root } = releaseRepository();
  const endpoints = await startServices({
    packages: { [library]: { published: false } },
    repository: owner,
    version: '0.2.0',
  });
  const output = join(root, 'out/plan.json');
  await expect(
    run(
      [
        'release',
        'plan',
        '--unit',
        'libraries',
        '--repository',
        owner,
        '--output',
        output,
        '--registry',
        endpoints.registry,
        '--github-api',
        endpoints.githubApi,
      ],
      { cwd: root },
    ),
  ).resolves.toEqual({
    status: 1,
    stderr: `Cannot write ${output}, because its folder does not exist. Create the folder, then run the command again.\n`,
    stdout: '',
  });
});

test.each([
  ['plan', '--registry', ['--unit', 'libraries', '--output', 'plan.json']],
  ['plan', '--github-api', ['--unit', 'libraries', '--output', 'plan.json']],
  ['record', '--registry', ['--plan', 'plan.json']],
  ['record', '--github-api', ['--plan', 'plan.json']],
])(
  'release %s refuses a %s that is not an http or https URL before any request',
  async (command, option, rest) => {
    const { root } = releaseRepository();
    const fetched = vi.spyOn(globalThis, 'fetch');
    await expect(
      run(['release', command, '--repository', owner, ...rest, option, 'registry.npmjs.org'], {
        cwd: root,
        env: { GH_TOKEN: 'test-token' },
      }),
    ).resolves.toEqual({
      status: 2,
      stderr: `loom: Option "${option}": Use an http or https URL.\nRun "loom release ${command} --help" to see the usage.\n`,
      stdout: '',
    });
    expect(fetched).not.toHaveBeenCalled();
  },
);
