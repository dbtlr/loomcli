import {
  array,
  boolean,
  looseObject,
  minLength,
  nullish,
  number,
  pipe,
  string,
  transform,
} from 'valibot';
import type { InferOutput } from 'valibot';

import { tagObjectMissing, uploadOriginRefused } from '../commands/release/messages.js';
import { readBytes, readJson, removeResource, writeBytes, writeJson } from './http.js';
import type { HttpPolicy } from './http.js';
import { parseOrThrow } from './parse-or-throw.js';

// GitHub serves uploads from its own host, and a self-hosted API serves them from the API host.
const uploadOrigin = 'https://uploads.github.com';

// The largest page the GitHub API serves.
const pageSize = 100;

const nonEmpty = pipe(string(), minLength(1));

const objectSchema = looseObject({ sha: nonEmpty, type: string() });

const referenceSchema = looseObject({ object: objectSchema });

const targetSchema = looseObject({ sha: nonEmpty });

const tagObjectSchema = looseObject({ object: targetSchema, sha: nonEmpty });

// GitHub reports `digest`, `sha256:<hex>`, for each asset uploaded since it began to, and none for an older one.
const assetSchema = looseObject({
  digest: nullish(string()),
  id: number(),
  name: string(),
  size: number(),
  state: string(),
});

const assetsSchema = array(assetSchema);

const releaseSchema = pipe(
  looseObject({
    assets: assetsSchema,
    draft: boolean(),
    id: number(),
    tag_name: string(),
    upload_url: nonEmpty,
  }),
  transform((release) => ({
    assets: release.assets,
    draft: release.draft,
    id: release.id,
    tag: release.tag_name,
    uploadUrl: release.upload_url,
  })),
);

const releasesSchema = array(releaseSchema);

function repositoryUrl(target: { api: string; repository: string }, path: string) {
  return `${target.api.replace(/\/+$/u, '')}/repos/${target.repository}/${path}`;
}

/** The Release at a path of the repository's API, or `undefined` while GitHub serves none there. */
async function readReleaseAt(target: GitHubTarget, path: string) {
  const { data } = await readJson(target.policy, repositoryUrl(target, path), target.token);
  return data === undefined ? undefined : parseOrThrow(releaseSchema, data);
}

export interface GitHubTarget {
  api: string;
  policy: HttpPolicy;
  repository: string;
  token: string | undefined;
}

// Every write needs a token, which the record command requires before it reads anything.
export interface GitHubWriter extends GitHubTarget {
  token: string;
}

// An upload finishes when GitHub reports the uploaded state and the bytes it received.
// A Release asset in any other state is an interrupted upload that recording replaces.
export function isUploadedAsset(asset: InferOutput<typeof assetSchema>) {
  return asset.state === 'uploaded' && asset.size > 0;
}

/** One asset of a Release as the API lists it. */
export type ReleaseAsset = InferOutput<typeof assetSchema>;

// The tag reference names an annotated tag object or the commit itself, and callers want the commit.
export async function readTagCommit(target: GitHubTarget, tag: string) {
  const { data } = await readJson(
    target.policy,
    repositoryUrl(target, `git/ref/tags/${tag}`),
    target.token,
  );
  if (data === undefined) {
    return undefined;
  }
  const { object } = parseOrThrow(referenceSchema, data);
  if (object.type !== 'tag') {
    return object.sha;
  }
  const url = repositoryUrl(target, `git/tags/${object.sha}`);
  const dereferenced = await readJson(target.policy, url, target.token);
  // The reference exists, so an absent tag object is a damaged record rather than an absent tag.
  // Reporting it as an absent tag would let recording create a second tag over the first.
  if (dereferenced.data === undefined) {
    throw new Error(tagObjectMissing(tag, object.sha));
  }
  return parseOrThrow(tagObjectSchema, dereferenced.data).object.sha;
}

/** The published Release of a tag. GitHub answers this read as if a draft were absent. */
export async function readRelease(target: GitHubTarget, tag: string) {
  return readReleaseAt(target, `releases/tags/${tag}`);
}

/** The Release of an id, draft or published. */
export async function readReleaseById(target: GitHubWriter, id: number) {
  return readReleaseAt(target, `releases/${String(id)}`);
}

/** The tag of the repository's latest Release, or `undefined` when it has none. */
export async function readLatestTag(target: GitHubTarget) {
  const latest = await readReleaseAt(target, 'releases/latest');
  return latest?.tag;
}

/**
 * The Release of a tag from the list of Releases, which holds a draft too for a token that can write
 * to the repository, and a published Release that the read by tag may not serve yet. Every page is
 * read until one names the tag, because GitHub documents no order.
 */
export async function readListedRelease(target: GitHubWriter, tag: string) {
  for (let page = 1; ; page += 1) {
    const query = `releases?per_page=${String(pageSize)}&page=${String(page)}`;
    const { data } = await readJson(target.policy, repositoryUrl(target, query), target.token);
    if (data === undefined) {
      return undefined;
    }
    const releases = parseOrThrow(releasesSchema, data);
    const listed = releases.find((release) => release.tag === tag);
    if (listed !== undefined || releases.length < pageSize) {
      return listed;
    }
  }
}

// The assets list is paged, and its default page holds 30 of the 1000 assets a Release can carry.
// A Release with more assets than one page would hide the expected asset and provoke a needless upload.
export async function readAssets(target: GitHubTarget, id: number) {
  const url = repositoryUrl(target, `releases/${String(id)}/assets?per_page=${String(pageSize)}`);
  const { data } = await readJson(target.policy, url, target.token);
  return parseOrThrow(assetsSchema, data);
}

export async function createTag(target: GitHubWriter, tag: string, commit: string) {
  const tagObjects = repositoryUrl(target, 'git/tags');
  const created = await writeJson(target.policy, 'POST', tagObjects, target.token, {
    message: tag,
    object: commit,
    tag,
    type: 'commit',
  });
  const object = parseOrThrow(targetSchema, created);
  await writeJson(target.policy, 'POST', repositoryUrl(target, 'git/refs'), target.token, {
    ref: `refs/tags/${tag}`,
    sha: object.sha,
  });
}

/** Creates a tag's Release as a draft, which nobody without write access sees, and answers it. */
export async function createDraftRelease(target: GitHubWriter, tag: string, body: string) {
  const url = repositoryUrl(target, 'releases');
  const created = await writeJson(target.policy, 'POST', url, target.token, {
    body,
    draft: true,
    // A draft is never the latest, and publishing it decides whether the Release becomes so.
    make_latest: 'false',
    name: tag,
    prerelease: false,
    tag_name: tag,
  });
  return parseOrThrow(releaseSchema, created);
}

/**
 * Publishes a draft Release, and in the same request says whether it becomes the latest. GitHub
 * types `make_latest` as a string and refuses a boolean.
 */
export async function publishRelease(
  target: GitHubWriter,
  id: number,
  makeLatest: 'false' | 'true',
) {
  const url = repositoryUrl(target, `releases/${String(id)}`);
  await writeJson(target.policy, 'PATCH', url, target.token, {
    draft: false,
    make_latest: makeLatest,
  });
}

export async function removeAsset(target: GitHubWriter, id: number) {
  await removeResource(
    target.policy,
    repositoryUrl(target, `releases/assets/${String(id)}`),
    target.token,
  );
}

// The bytes of a Release asset, which its API URL serves to a request that accepts a binary.
export async function readAssetBytes(target: GitHubWriter, id: number) {
  const url = repositoryUrl(target, `releases/assets/${String(id)}`);
  return readBytes(target.policy, url, { accept: 'application/octet-stream', token: target.token });
}

// The Release publishes its upload endpoint as a URI template whose parameters this call supplies.
// The endpoint arrives in the Release body, so its origin is checked before the token is sent to it.
export async function uploadAsset(
  target: GitHubWriter,
  uploadUrl: string,
  upload: { bytes: Buffer; contentType: string; name: string },
) {
  const { bytes, contentType, name } = upload;
  const origin = new URL(uploadUrl).origin;
  if (origin !== new URL(target.api).origin && origin !== uploadOrigin) {
    throw new Error(uploadOriginRefused(origin, new URL(target.api).origin, uploadOrigin));
  }
  const endpoint = `${uploadUrl.replace('{?name,label}', '')}?name=${encodeURIComponent(name)}`;
  await writeBytes(target.policy, endpoint, target.token, bytes, contentType);
}
