import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  binaryDigestMismatch,
  binaryListedTwice,
  binaryMissing,
  binaryUnlisted,
} from '../commands/release/messages.js';
import { releaseAssetName } from './build-facts.js';
import { npmPlatforms } from './loom-config.js';
import { cannotUseFile } from './messages.js';
import { followsBareTags } from './release-tag.js';
import { listedDigests } from './sha256sums.js';
import { systemErrorFacts } from './system-error.js';

/** The checksum file a Release carries beside its binaries. */
const sumsAsset = 'SHA256SUMS';

/**
 * The compiled `loom` binary of each release asset platform, `loom-<platform>`, which every
 * TypeScript release after 0.20.0 carries, under ADR-0223.
 */
const loomBinaries: readonly string[] = npmPlatforms.map((platform) =>
  releaseAssetName('loom', platform),
);

/**
 * The assets a version's Release carries beside its libraries' tarballs: the six `loom` binaries
 * and their `SHA256SUMS` for a version after 0.20.0, and none for an earlier one.
 */
function binaryAssets(version: string): readonly string[] {
  return followsBareTags(version) ? [...loomBinaries, sumsAsset] : [];
}

/** One file of the folder `--binaries` names: its asset name, its bytes, and their SHA-256 digest. */
interface BinaryFile {
  readonly bytes: Buffer;
  readonly digest: string;
  readonly name: string;
}

/** The folder `--binaries` names: as the operator typed it, and absolute. */
interface BinaryFolder {
  readonly folder: string;
  readonly path: string;
}

/** The SHA-256 digest of bytes, in lowercase hex, as `SHA256SUMS` lists it. */
function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * One file of the folder. A file the folder lacks names the folder and the file, and any other
 * cause the read failed on names the file's path.
 */
function readFolderFile({ folder, path }: BinaryFolder, name: string): Buffer {
  try {
    return readFileSync(join(folder, name));
  } catch (error) {
    const facts = systemErrorFacts(error);
    if (facts === undefined) {
      throw error;
    }
    const sentence =
      facts.code === 'ENOENT'
        ? binaryMissing(path, name)
        : cannotUseFile('read', join(path, name), facts.code);
    throw new Error(sentence, { cause: error });
  }
}

/** The one digest the folder's `SHA256SUMS` lists for a binary. */
function listedDigest(sums: string, text: string, name: string): string {
  const [digest, ...others] = listedDigests(text, name);
  if (others.length > 0) {
    throw new Error(binaryListedTwice(sums, name));
  }
  if (digest === undefined) {
    throw new Error(binaryUnlisted(sums, name));
  }
  return digest;
}

/**
 * The six `loom` binaries and the `SHA256SUMS` beside them, in the order a Release receives them,
 * `SHA256SUMS` last, under step 5 of `loom release record`. `SHA256SUMS` must list one digest
 * for each binary, and each binary's digest must match its line, or the read fails before anything is written.
 */
function readBinaryFolder(folder: BinaryFolder): BinaryFile[] {
  const sums = readFolderFile(folder, sumsAsset);
  const sumsPath = join(folder.path, sumsAsset);
  const text = sums.toString('utf8');
  const binaries = loomBinaries.map((name) => {
    const listed = listedDigest(sumsPath, text, name);
    const bytes = readFolderFile(folder, name);
    const digest = sha256(bytes);
    if (digest !== listed) {
      throw new Error(binaryDigestMismatch(join(folder.path, name), digest, listed));
    }
    return { bytes, digest, name };
  });
  return [...binaries, { bytes: sums, digest: sha256(sums), name: sumsAsset }];
}

export { binaryAssets, loomBinaries, readBinaryFolder, sumsAsset };
export type { BinaryFile, BinaryFolder };
