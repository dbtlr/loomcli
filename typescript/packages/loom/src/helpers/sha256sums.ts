/*
 * The lines of a release's `SHA256SUMS`, in the form docs/toolchain/install.md#the-release-shape
 * states: 64 lowercase hexadecimal digits, two spaces or a space and `*`, and the asset's file
 * name. `loom build` writes a line, and `loom release formula` and `loom release record` read one.
 */

/** One line of `SHA256SUMS`: the digest and the file name it lists. */
interface SumsEntry {
  readonly digest: string;
  readonly file: string;
}

/** The entry a line of `SHA256SUMS` lists, or `undefined` for a line that lists none. */
function sumsEntry(line: string): SumsEntry | undefined {
  const entry = /^(?<digest>[\da-f]{64}) [ *](?<file>.+)$/u.exec(line)?.groups;
  return entry?.digest === undefined || entry.file === undefined
    ? undefined
    : { digest: entry.digest, file: entry.file };
}

/** The distinct digests a `SHA256SUMS` text lists for a file: none, one, or several that conflict. */
function listedDigests(text: string, file: string): ReadonlySet<string> {
  const digests = new Set<string>();
  for (const line of text.split(/\r?\n/u)) {
    const entry = sumsEntry(line);
    if (entry?.file === file) {
      digests.add(entry.digest);
    }
  }
  return digests;
}

/**
 * A `SHA256SUMS` text with the file's line set to the digest: every line that lists the file is
 * removed, every other line is kept as it was, and the file's line is added last, as `sha256sum`
 * writes it, so one build per target in one directory gathers one line per asset.
 */
function withSumsLine(text: string, file: string, digest: string): string {
  const kept = text.split(/\r?\n/u).filter((line) => line !== '' && sumsEntry(line)?.file !== file);
  return [...kept, `${digest}  ${file}`].map((line) => `${line}\n`).join('');
}

export { listedDigests, sumsEntry, withSumsLine };
export type { SumsEntry };
