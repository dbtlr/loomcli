/*
 * A compiled `loom` binary carries the files the bundle reads beside itself, under ADR-0223. Bun
 * gives every module of a compiled binary the binary's own address in its embedded file system,
 * which it roots at `/$bunfs/`, so the address tells a run of the binary from a run of the bundle
 * or the source. A run outside the binary never loads what the binary carries.
 */

/** Bun's embedded file system, as a module address inside a compiled binary opens. */
const embeddedRoot = 'file:///$bunfs/';

/** Whether a module address lies inside a compiled binary. */
function insideCompiledBinary(address: string): boolean {
  return address.startsWith(embeddedRoot);
}

/** The files the compiled binary carries, loaded only inside it. */
async function carriedFiles() {
  const { carried } = await import('./embedded.js');
  return carried;
}

export { carriedFiles, insideCompiledBinary };
