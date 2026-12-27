import { createHash } from 'node:crypto';

import {
  binariesRefused,
  binariesRequired,
  carriedAssetDisagrees,
  commitOutsideCheckout,
  createdDraft,
  createdTag,
  deletedAsset,
  keptAsset,
  keptLatest,
  onRegistry,
  provenanceNotOurs,
  provenanceOf,
  publishedDraft,
  readFromRegistry,
  recorded,
  reusedDraft,
  reusedRelease,
  reusedTag,
  tagAwayFromPublication,
  tarballOf,
  theAsset,
  theAssetBytes,
  theDraft,
  theRelease,
  theTag,
  uploadedAsset,
  uploadsDisagree,
  verifiedBinaries,
  verifiedTarball,
} from '../commands/release/messages.js';
import {
  createDraftRelease,
  createTag,
  isUploadedAsset,
  publishRelease,
  readAssetBytes,
  readAssets,
  readListedRelease,
  readLatestTag,
  readRelease,
  readReleaseById,
  readTagCommit,
  removeAsset,
  uploadAsset,
} from './github.js';
import type { GitHubWriter, ReleaseAsset } from './github.js';
import { readBytes, until } from './http.js';
import type { RetryPolicy } from './http.js';
import { readProvenance, readPublished, tarballName, verifyIntegrity } from './registry.js';
import { readBinaryFolder, sumsAsset } from './release-binaries.js';
import type { BinaryFile, BinaryFolder } from './release-binaries.js';
import type { ReleasePlan } from './release-plan.js';
import { releaseTag, releaseUnits, tagsLaterVersion } from './release-units.js';
import { git, gitLine } from './repository.js';
import type { Checkout } from './repository.js';

// The bytes, the build commit, and the asset name of one published library.
async function readUpload(
  request: RecordRequest,
  library: ReleasePlan['libraries'][number],
  lines: string[],
) {
  const { plan, retry } = request;
  const registry = { policy: retry, registry: request.registry };
  const name = library.name;
  const subject = `${name}@${plan.version}`;
  const published = await until(retry, onRegistry(subject), async () =>
    readPublished(registry, name, plan.version),
  );
  lines.push(readFromRegistry(subject));
  const provenance = await until(retry, provenanceOf(subject), async () =>
    readProvenance(registry, name, plan.version),
  );
  const source = `git+https://github.com/${request.repository}@refs/heads/main`;
  if (provenance.uri !== source) {
    throw new Error(provenanceNotOurs(subject, provenance.uri, source));
  }
  const bytes = await until(retry, tarballOf(subject), async () =>
    readBytes(retry, published.tarball),
  );
  verifyIntegrity(subject, bytes, published.integrity);
  lines.push(verifiedTarball(subject, published.integrity));
  return { bytes, commit: provenance.commit, name: tarballName(name, plan.version), subject };
}

// Provenance attests a commit of this repository, and the checkout proves it is one this branch carries.
async function requireCommitInCheckout(checkout: Checkout, commit: string, subject: string) {
  const head = await gitLine(checkout, [
    'rev-parse',
    '--verify',
    '--end-of-options',
    'HEAD^{commit}',
  ]);
  if (head === commit) {
    return;
  }
  try {
    await git(checkout, ['merge-base', '--is-ancestor', commit, head]);
  } catch {
    checkout.signal.throwIfAborted();
    throw new Error(commitOutsideCheckout(subject, commit, head));
  }
}

/** One asset a Release receives: its name, its bytes, and the media type its upload names. */
interface Upload {
  readonly bytes: Buffer;
  readonly contentType: string;
  readonly name: string;
}

/** The media type of a binary or of `SHA256SUMS`, which a Release serves its download as. */
function binaryContentType(name: string): string {
  return name === sumsAsset ? 'text/plain' : 'application/octet-stream';
}

/**
 * The SHA-256 digest of a finished asset, in hex: the digest GitHub reports, or for an asset it
 * reports none for, the digest of its bytes, downloaded.
 */
async function carriedDigest(target: GitHubWriter, retry: RetryPolicy, asset: ReleaseAsset) {
  const prefix = 'sha256:';
  if (asset.digest?.startsWith(prefix) === true) {
    return asset.digest.slice(prefix.length);
  }
  const bytes = await until(retry, theAssetBytes(asset.name), async () =>
    readAssetBytes(target, asset.id),
  );
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * Checks that each binary and `SHA256SUMS` the Release already carries as finished matches the
 * folder, because recording never replaces a finished asset: `SHA256SUMS` byte for byte, through its
 * digest, and a binary by its digest. An unfinished asset is replaced, so it is not checked.
 */
async function requireCarriedBinariesAgree(
  target: GitHubWriter,
  retry: RetryPolicy,
  assets: readonly ReleaseAsset[],
  files: readonly BinaryFile[],
  tag: string,
) {
  for (const file of files) {
    const asset = assets.find((candidate) => candidate.name === file.name);
    if (asset !== undefined && isUploadedAsset(asset)) {
      const carried = await carriedDigest(target, retry, asset);
      if (carried !== file.digest) {
        throw new Error(carriedAssetDisagrees(tag, file.name, carried, file.digest));
      }
    }
  }
}

/**
 * Brings one asset onto the Release: a finished asset of the name is kept, an unfinished one is
 * deleted and uploaded again, and a missing one is uploaded, each upload read back until it appears.
 */
async function reconcileAsset(
  target: GitHubWriter,
  retry: RetryPolicy,
  release: { id: number; uploadUrl: string },
  upload: Upload,
  lines: string[],
) {
  const assets = await readAssets(target, release.id);
  const present = assets.find((asset) => asset.name === upload.name);
  if (present !== undefined && isUploadedAsset(present)) {
    lines.push(keptAsset(upload.name));
    return;
  }
  if (present !== undefined) {
    await removeAsset(target, present.id);
    lines.push(deletedAsset(upload.name));
  }
  await uploadAsset(target, release.uploadUrl, upload);
  await until(retry, theAsset(upload.name), async () => {
    const uploaded = await readAssets(target, release.id);
    return uploaded.find((asset) => asset.name === upload.name && isUploadedAsset(asset));
  });
  lines.push(uploadedAsset(upload.name));
}

export interface RecordRequest {
  /** The folder of compiled `loom` binaries and their `SHA256SUMS`, which `--binaries` names, for the tool alone. */
  binaries: BinaryFolder | undefined;
  checkout: Checkout;
  githubApi: string;
  plan: ReleasePlan;
  registry: string;
  repository: string;
  retry: RetryPolicy;
  token: string;
}

// Reconciles the tag, the Release, and its assets with the versions the registry already carries.
// Every step reads before it writes, and the bytes are verified before the first write.
// The tool's binaries are checked against their SHA256SUMS and the Release before the first write too.
// The installer reads the latest Release and fails on one that lacks a binary or SHA256SUMS.
// So a new Release stays a draft until it carries every asset, and publishing it is the last write.
export async function recordRelease(request: RecordRequest): Promise<string> {
  const { plan, retry } = request;
  const version = plan.version;
  const unit = releaseUnits[plan.unit];
  if (unit.binaries !== (request.binaries !== undefined)) {
    throw new Error(unit.binaries ? binariesRequired(unit.name) : binariesRefused(unit.name));
  }
  const tag = releaseTag(unit, version);
  const target = {
    api: request.githubApi,
    policy: retry,
    repository: request.repository,
    token: request.token,
  };
  const lines: string[] = [];
  const first = await readUpload(request, plan.libraries[0], lines);
  const uploads = [first];
  for (const library of plan.libraries.slice(1)) {
    const upload = await readUpload(request, library, lines);
    if (upload.commit !== first.commit) {
      throw new Error(uploadsDisagree(upload.subject, upload.commit, first.subject, first.commit));
    }
    uploads.push(upload);
  }
  const commit = first.commit;
  await requireCommitInCheckout(request.checkout, commit, tag);
  const binaries = request.binaries === undefined ? [] : readBinaryFolder(request.binaries);
  if (request.binaries !== undefined) {
    lines.push(verifiedBinaries(request.binaries.path));
  }
  const tagged = await readTagCommit(target, tag);
  if (tagged !== undefined && tagged !== commit) {
    throw new Error(tagAwayFromPublication(tag, tagged, version, commit));
  }
  const found = (await readRelease(target, tag)) ?? (await readListedRelease(target, tag));
  if (found !== undefined && binaries.length > 0) {
    await requireCarriedBinariesAgree(
      target,
      retry,
      await readAssets(target, found.id),
      binaries,
      tag,
    );
  }
  if (tagged === undefined) {
    await createTag(target, tag, commit);
    await until(retry, theTag(tag), async () => readTagCommit(target, tag));
    lines.push(createdTag(tag, commit));
  } else {
    lines.push(reusedTag(tag, commit));
  }
  const release = found ?? (await createDraftRelease(target, tag, plan.notes));
  if (found === undefined) {
    await until(retry, theDraft(tag), async () => readReleaseById(target, release.id));
    lines.push(createdDraft(tag));
  } else {
    lines.push(found.draft ? reusedDraft(tag) : reusedRelease(tag));
  }
  const assets: Upload[] = [
    ...uploads.map(({ bytes, name }) => ({ bytes, contentType: 'application/gzip', name })),
    ...binaries.map(({ bytes, name }) => ({ bytes, contentType: binaryContentType(name), name })),
  ];
  for (const upload of assets) {
    await reconcileAsset(target, retry, release, upload, lines);
  }
  if (release.draft) {
    // A re-run can finish an old version after a later one was released, and the later one stays the latest.
    const latest = unit.makeLatest === 'true' ? await readLatestTag(target) : undefined;
    const later =
      latest !== undefined && tagsLaterVersion(unit, latest, version) ? latest : undefined;
    await publishRelease(target, release.id, later === undefined ? unit.makeLatest : 'false');
    await until(retry, theRelease(tag), async () => readRelease(target, tag));
    lines.push(publishedDraft(tag));
    if (later !== undefined) {
      lines.push(keptLatest(later));
    }
  }
  lines.push(recorded(tag));
  return `${lines.join('\n')}\n`;
}
